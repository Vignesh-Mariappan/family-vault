# shellcheck shell=bash
# Shared helpers for the FamilyVault backup scripts. Sourced, never run.
#
# How every setup script works:
#   1. discover: read-only gcloud calls find what already exists;
#   2. plan:     each missing or drifted setting adds one command to PLAN;
#   3. confirm:  the plan is printed and needs y (or --yes);
#   4. apply:    the commands run in order, stopping at the first failure.
# With --dry-run, step 1 prints each read instead of running it and assumes
# nothing exists yet, so the full plan is printed and no gcloud/curl ever runs.

# ----------------------------------------------------------------- settings ---
# shellcheck disable=SC2034  # used by the scripts that source this file
# Change a number here and docs/BACKUPS.md (retention table and the privacy
# sentence) in the same commit.

readonly TZ_NAME="Asia/Kolkata"
readonly EXPORT_CRON="0 2 * * *"               # 02:00 Asia/Kolkata
readonly TRANSFER_LOCAL_TIME="03:00:00"        # Asia/Kolkata
readonly TRANSFER_UTC_HOURS=21                 # 03:00 IST = 21:30 UTC the day before (India has no DST)
readonly TRANSFER_UTC_MINUTES=30
readonly IST_OFFSET="+05:30"

readonly SOFT_DELETE_DAYS=30                   # main bucket and both backup buckets
readonly NONCURRENT_DAYS=90                    # replaced/deleted file versions in the backup
readonly EXPORT_RETENTION_DAYS=90              # nightly Firestore exports
readonly DAILY_BACKUP_DAYS=7                   # Layer 1, daily schedule
readonly WEEKLY_BACKUP_DAYS=98                 # Layer 1, weekly schedule (14 weeks, Firestore's maximum)
readonly MAX_AGE_HOURS=36                      # status.sh: older than this is a failure

readonly SCHEDULER_JOB="firestore-nightly-export"
readonly SCHEDULER_SA_ID="firestore-export-scheduler"
readonly TRANSFER_JOB="familyvault-files-nightly"
readonly EXPORT_WRITER_ROLE="familyVaultExportWriter"     # in the backup project, on the exports bucket
readonly EXPORT_WRITER_PERMS="storage.buckets.get,storage.objects.create,storage.objects.list"
readonly EXPORTER_ROLE="familyVaultNightlyExporter"       # in the main project, for the scheduler's account
readonly EXPORTER_PERMS="datastore.databases.export,datastore.databases.getMetadata,datastore.operations.get,datastore.operations.list"

# ------------------------------------------------------------------- state ---

DRY_RUN=0
ASSUME_YES=0
SKIP_PERMISSION_CHECK=0
MAIN_BUCKET=""
SCHEDULER_REGION=""
POSITIONAL=()
PLAN=()        # shell-quoted commands, run with eval (every word went through printf %q)
PLAN_WHY=()    # one line per command: why it is in the plan
WORKDIR=""

die() { printf 'Error: %s\n' "$*" >&2; exit 1; }
usage_error() { printf 'Error: %s\n\n' "$1" >&2; usage >&2; exit 2; }
note() { printf '%s\n' "$*" >&2; }

# Every argument quoted so that eval runs exactly these words.
quote() {
  local out="" arg
  for arg in "$@"; do out+="$(printf '%q' "$arg") "; done
  printf '%s' "${out% }"
}

# parse_args "$@": the flags every script takes; positionals end up in POSITIONAL.
parse_args() {
  POSITIONAL=()
  while (($#)); do
    case "$1" in
      --dry-run) DRY_RUN=1 ;;
      --yes|-y) ASSUME_YES=1 ;;
      --skip-permission-check) SKIP_PERMISSION_CHECK=1 ;;
      --main-bucket=*) MAIN_BUCKET="${1#*=}" ;;
      --scheduler-region=*) SCHEDULER_REGION="${1#*=}" ;;
      -h|--help) usage; exit 0 ;;
      --) shift; POSITIONAL+=("$@"); break ;;
      -*) usage_error "unknown option: $1" ;;
      *) POSITIONAL+=("$1") ;;
    esac
    shift
  done
  if [[ -n "$MAIN_BUCKET" ]]; then valid_bucket_name "$MAIN_BUCKET" || usage_error "not a bucket name: $MAIN_BUCKET"; fi
  if [[ -n "$SCHEDULER_REGION" ]]; then [[ "$SCHEDULER_REGION" =~ ^[a-z]+-[a-z]+[0-9]+$ ]] || usage_error "not a region: $SCHEDULER_REGION"; fi
  return 0
}

# Google Cloud project ids: 6-30 characters, lowercase letters, digits, hyphens,
# starting with a letter and not ending with a hyphen.
valid_project_id() { [[ "$1" =~ ^[a-z][a-z0-9-]{4,28}[a-z0-9]$ ]]; }
valid_bucket_name() { [[ "$1" =~ ^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$ ]]; }
valid_location() { [[ "$1" =~ ^[A-Za-z]+[A-Za-z0-9-]*[A-Za-z0-9]$ ]]; }

require_project_arg() {
  local name=$1 value=$2
  [[ -n "$value" ]] || usage_error "missing $name"
  valid_project_id "$value" || usage_error "$name '$value' is not a valid Google Cloud project id (6-30 characters: a-z, 0-9, -)"
}

require_tools() {
  ((DRY_RUN)) && return 0
  local tool
  for tool in gcloud jq curl date; do
    command -v "$tool" >/dev/null 2>&1 || die "$tool is not installed. Run this script in Google Cloud Shell."
  done
  date -u -d "2026-01-01T00:00:00Z" +%s >/dev/null 2>&1 || die "GNU date is required. Run this script in Google Cloud Shell."
}

# ------------------------------------------------------------------- reads ---

# read_cmd CMD...: runs a read-only command and prints its stdout. In dry-run
# it prints the command to stderr instead and fails, which callers treat as
# "not there", so the plan shows everything that would be created.
read_cmd() {
  if ((DRY_RUN)); then
    note "  [dry-run] read: $(quote "$@")"
    return 1
  fi
  "$@" 2>/dev/null
}

# A value only a real project can give; a readable placeholder in dry-run.
placeholder() { printf '%s' "$1"; }

caller_account() {
  if ((DRY_RUN)); then placeholder "YOU@example.com"; return; fi
  local account
  account=$(gcloud config get-value account 2>/dev/null) || true
  [[ -n "$account" ]] || die "gcloud has no signed-in account. Run: gcloud auth login"
  printf '%s' "$account"
}

# project_number PROJECT: dies with a clear message when the project can't be seen.
project_number() {
  local project=$1 out
  if ((DRY_RUN)); then
    note "  [dry-run] read: $(quote gcloud projects describe "$project" --format='value(projectNumber,lifecycleState)')"
    placeholder "NUMBER_OF_${project}"
    return
  fi
  out=$(gcloud projects describe "$project" --format='value(projectNumber,lifecycleState)' 2>/dev/null) ||
    die "project '$project' does not exist, or $(caller_account) can't see it. Check the id, and that this account is an Owner of it."
  local number state
  read -r number state <<<"$out"
  [[ "$state" == "ACTIVE" ]] || die "project '$project' is $state, not ACTIVE."
  printf '%s' "$number"
}

# check_permissions PROJECT PERMISSION...: stops unless the caller holds all of them.
check_permissions() {
  local project=$1; shift
  local url="https://cloudresourcemanager.googleapis.com/v1/projects/${project}:testIamPermissions"
  if ((SKIP_PERMISSION_CHECK)); then note "  Skipping the permission check on $project (--skip-permission-check)."; return 0; fi
  if ((DRY_RUN)); then
    note "  [dry-run] read: curl -X POST $url (testIamPermissions: $*)"
    return 0
  fi
  local body token granted missing=() perm
  body=$(jq -cn '{permissions: $ARGS.positional}' --args "$@")
  token=$(gcloud auth print-access-token 2>/dev/null) || die "could not get an access token. Run: gcloud auth login"
  granted=$(curl -sS --fail-with-body -X POST -H @<(printf 'Authorization: Bearer %s\n' "$token") \
    -H "Content-Type: application/json" -d "$body" "$url") ||
    die "could not check your permissions on '$project': $granted
(If you are sure you are an Owner of it, rerun with --skip-permission-check.)"
  for perm in "$@"; do
    jq -e --arg p "$perm" '(.permissions // []) | index($p)' <<<"$granted" >/dev/null || missing+=("$perm")
  done
  ((${#missing[@]} == 0)) ||
    die "$(caller_account) can't administer project '$project'. Missing: ${missing[*]}.
Make this account an Owner of '$project' (IAM & Admin > IAM > Grant access), then rerun."
}

# firestore_location PROJECT: the (default) database's location, e.g. asia-south1 or nam5.
firestore_location() {
  local project=$1 loc
  if ((DRY_RUN)); then
    note "  [dry-run] read: $(quote gcloud firestore databases describe --database='(default)' --project="$project" --format='value(locationId)')"
    placeholder "asia-south1"
    return
  fi
  loc=$(gcloud firestore databases describe --database='(default)' --project="$project" --format='value(locationId)' 2>/dev/null) ||
    die "project '$project' has no (default) Firestore database (or the Firestore API is off)."
  [[ -n "$loc" ]] || die "could not read the location of the (default) database in '$project'."
  printf '%s' "$loc"
}

# The bucket location a Firestore export from this database location goes to.
# Firestore's own guide says to put the export bucket in the database's
# location; nothing official says another location works, so this is the only
# one the scripts accept: nam* multi-regions -> US, eur* -> EU, a region -> itself.
export_bucket_location_for() {
  local db=${1,,}
  case "$db" in
    nam*) printf 'US' ;;
    eur*) printf 'EU' ;;
    *) printf '%s' "${db^^}" ;;
  esac
}

# A Cloud Scheduler region for a bucket location (a multi-region has no scheduler).
scheduler_region_for() {
  local loc=${1^^}
  case "$loc" in
    US) printf 'us-central1' ;;
    EU) printf 'europe-west1' ;;
    *) printf '%s' "${loc,,}" ;;
  esac
}

# resolve_main_bucket PROJECT: --main-bucket, else <project>.firebasestorage.app, else <project>.appspot.com.
resolve_main_bucket() {
  local project=$1 candidate
  if [[ -n "$MAIN_BUCKET" ]]; then printf '%s' "$MAIN_BUCKET"; return; fi
  if ((DRY_RUN)); then printf '%s.firebasestorage.app' "$project"; return; fi
  for candidate in "${project}.firebasestorage.app" "${project}.appspot.com"; do
    if gcloud storage buckets describe "gs://${candidate}" --format='value(name)' >/dev/null 2>&1; then
      printf '%s' "$candidate"; return
    fi
  done
  die "could not find the app's Storage bucket (${project}.firebasestorage.app or ${project}.appspot.com). Pass it with --main-bucket=NAME (Firebase console > Storage shows it)."
}

exports_bucket_for() { printf '%s-firestore-exports' "$1"; }
files_bucket_for() { printf '%s-files' "$1"; }
firestore_agent_for() { printf 'service-%s@gcp-sa-firestore.iam.gserviceaccount.com' "$1"; }
transfer_agent_for() { printf 'project-%s@storage-transfer-service.iam.gserviceaccount.com' "$1"; }
scheduler_sa_for() { printf '%s@%s.iam.gserviceaccount.com' "$SCHEDULER_SA_ID" "$1"; }

hours_since() {
  local start now
  start=$(date -u -d "$1" +%s) || return 1
  now=$(date -u +%s)
  printf '%s' $(((now - start) / 3600))
}

make_workdir() {
  WORKDIR=$(mktemp -d "${TMPDIR:-/tmp}/familyvault-backup.XXXXXX")
  # shellcheck disable=SC2064  # expand now: the path is fixed
  trap "rm -rf '$WORKDIR'" EXIT
}

# ------------------------------------------------------------------ the plan ---

# plan "why" CMD...: queue one command.
plan() {
  local why=$1; shift
  PLAN_WHY+=("$why")
  PLAN+=("$(quote "$@")")
}

print_plan() {
  local i
  if ((${#PLAN[@]} == 0)); then
    printf '\nNothing to change: everything already matches.\n'
    return
  fi
  printf '\nPlan (%d change%s):\n' "${#PLAN[@]}" "$( ((${#PLAN[@]} == 1)) || printf s)"
  for i in "${!PLAN[@]}"; do
    printf '\n  %d. %s\n     %s\n' "$((i + 1))" "${PLAN_WHY[$i]}" "${PLAN[$i]}"
  done
  printf '\n'
}

# confirm_and_apply: prints the plan, asks, runs it. In dry-run: prints and returns.
confirm_and_apply() {
  print_plan
  if ((DRY_RUN)); then
    printf 'Dry run: nothing was changed and no gcloud command was run.\n'
    return 0
  fi
  ((${#PLAN[@]})) || return 0
  if ((!ASSUME_YES)); then
    [[ -t 0 ]] || die "no terminal to ask on. Rerun with --yes to apply the plan above."
    local answer
    read -r -p "Apply these changes? [y/N] " answer
    [[ "$answer" =~ ^[Yy]([Ee][Ss])?$ ]] || { printf 'Nothing changed.\n'; exit 1; }
  fi
  export CLOUDSDK_CORE_DISABLE_PROMPTS=1
  local i
  for i in "${!PLAN[@]}"; do
    printf '\n[%d/%d] %s\n' "$((i + 1))" "${#PLAN[@]}" "${PLAN_WHY[$i]}"
    eval "${PLAN[$i]}" || die "step $((i + 1)) failed: ${PLAN[$i]}
Everything before it was applied. Fix the cause and rerun: steps already done are skipped."
  done
  printf '\nDone.\n'
}

# with_retry CMD...: for steps that can fail while a fresh IAM grant propagates.
with_retry() {
  local attempt
  for attempt in 1 2 3 4 5 6; do
    "$@" && return 0
    ((attempt < 6)) || break
    note "  Retrying in 30 s (new permissions can take a minute or two to apply)..."
    sleep 30
  done
  return 1
}

# ----------------------------------------------------------- ensure helpers ---
# Each one reads the current state and plans only what is missing or different.

ensure_apis() {
  local project=$1; shift
  local enabled missing=() api
  enabled=$(read_cmd gcloud services list --enabled --project="$project" --format='value(config.name)') || enabled=""
  for api in "$@"; do
    grep -qx "$api" <<<"$enabled" || missing+=("$api")
  done
  ((${#missing[@]} == 0)) || plan "Enable ${missing[*]} in $project" gcloud services enable "${missing[@]}" --project="$project"
}

# ensure_custom_role PROJECT ROLE_ID TITLE DESCRIPTION PERMS_CSV
ensure_custom_role() {
  local project=$1 role=$2 title=$3 description=$4 perms=$5 json current wanted
  if ! json=$(read_cmd gcloud iam roles describe "$role" --project="$project" --format=json); then
    plan "Create custom role $role in $project ($perms)" \
      gcloud iam roles create "$role" --project="$project" --title="$title" --description="$description" --permissions="$perms" --stage=GA
    return
  fi
  if [[ "$(jq -r '.deleted // false' <<<"$json")" == "true" ]]; then
    plan "Undelete custom role $role in $project" gcloud iam roles undelete "$role" --project="$project"
  fi
  current=$(jq -r '(.includedPermissions // []) | sort | join(",")' <<<"$json")
  wanted=$(tr ',' '\n' <<<"$perms" | sort | paste -sd, -)
  [[ "$current" == "$wanted" ]] ||
    plan "Set the permissions of $role in $project to exactly $perms (was: ${current:-none})" \
      gcloud iam roles update "$role" --project="$project" --permissions="$perms"
}

ensure_service_account() {
  local project=$1 id=$2 display=$3
  read_cmd gcloud iam service-accounts describe "${id}@${project}.iam.gserviceaccount.com" --project="$project" --format='value(email)' >/dev/null ||
    plan "Create service account $id in $project" gcloud iam service-accounts create "$id" --project="$project" --display-name="$display"
}

ensure_project_binding() {
  local project=$1 member=$2 role=$3 found
  found=$(read_cmd gcloud projects get-iam-policy "$project" --flatten='bindings[].members' \
    --filter="bindings.role=${role} AND bindings.members=${member}" --format='value(bindings.role)') || found=""
  [[ -n "$found" ]] ||
    plan "Grant $role on project $project to $member" gcloud projects add-iam-policy-binding "$project" --member="$member" --role="$role" --condition=None
}

bucket_has_binding() {
  local bucket=$1 member=$2 role=$3 policy
  policy=$(read_cmd gcloud storage buckets get-iam-policy "gs://${bucket}" --format=json) || return 1
  jq -e --arg m "$member" --arg r "$role" 'any(.bindings[]?; .role == $r and any(.members[]?; . == $m))' <<<"$policy" >/dev/null
}

ensure_bucket_binding() {
  local bucket=$1 member=$2 role=$3
  bucket_has_binding "$bucket" "$member" "$role" ||
    plan "Grant $role on gs://$bucket to $member" gcloud storage buckets add-iam-policy-binding "gs://${bucket}" --member="$member" --role="$role"
}

# write_lifecycle FILE RULE_JSON...: a lifecycle file with these rules, for --lifecycle-file.
write_lifecycle() {
  local file=$1; shift
  local rules
  rules=$(IFS=,; printf '%s' "$*")
  printf '{"rule":[%s]}\n' "$rules" >"$file"
}

# ensure_backup_bucket PROJECT BUCKET LOCATION LIFECYCLE_FILE
# Standard class, uniform access, public access prevention, versioning, soft delete, lifecycle.
ensure_backup_bucket() {
  local project=$1 bucket=$2 location=$3 lifecycle=$4 json
  local soft_seconds=$((SOFT_DELETE_DAYS * 86400))
  if ! json=$(read_cmd gcloud storage buckets describe "gs://${bucket}" --format=json); then
    plan "Create gs://$bucket in $project ($location, Standard, uniform access, no public access, soft delete ${SOFT_DELETE_DAYS}d, lifecycle: $(lifecycle_summary "$lifecycle"))" \
      gcloud storage buckets create "gs://${bucket}" --project="$project" --location="$location" \
      --default-storage-class=STANDARD --uniform-bucket-level-access --public-access-prevention \
      --soft-delete-duration="${SOFT_DELETE_DAYS}d" --lifecycle-file="$lifecycle"
    plan "Turn on object versioning for gs://$bucket" gcloud storage buckets update "gs://${bucket}" --versioning
    return
  fi
  local have_location
  have_location=$(jq -r '.location // ""' <<<"$json")
  [[ "${have_location^^}" == "${location^^}" ]] ||
    die "gs://$bucket already exists in $have_location, not $location. A bucket can't move: delete it (after checking it holds nothing you need) or pick the location it has."
  local flags=() drift=()
  [[ "$(jq -r '.default_storage_class // ""' <<<"$json")" == "STANDARD" ]] || { flags+=(--default-storage-class=STANDARD); drift+=("storage class"); }
  [[ "$(jq -r '.uniform_bucket_level_access // false' <<<"$json")" == "true" ]] || { flags+=(--uniform-bucket-level-access); drift+=("uniform access"); }
  [[ "$(jq -r '.public_access_prevention // ""' <<<"$json")" == "enforced" ]] || { flags+=(--public-access-prevention); drift+=("public access prevention"); }
  [[ "$(jq -r '.versioning_enabled // false' <<<"$json")" == "true" ]] || { flags+=(--versioning); drift+=("versioning"); }
  [[ "$(jq -r '.soft_delete_policy.retentionDurationSeconds // "0" | tostring' <<<"$json")" == "$soft_seconds" ]] ||
    { flags+=(--soft-delete-duration="${SOFT_DELETE_DAYS}d"); drift+=("soft delete"); }
  same_lifecycle "$json" "$lifecycle" || { flags+=(--lifecycle-file="$lifecycle"); drift+=("lifecycle rules"); }
  ((${#flags[@]} == 0)) ||
    plan "Fix gs://$bucket: ${drift[*]}" gcloud storage buckets update "gs://${bucket}" "${flags[@]}"
}

same_lifecycle() {
  local json=$1 file=$2
  [[ "$(jq -S '[.lifecycle_config.rule // [] | .[]] | sort_by(tostring)' <<<"$json")" == \
     "$(jq -S '[.rule[]] | sort_by(tostring)' "$file")" ]]
}

lifecycle_summary() {
  jq -r '[.rule[] | .condition | to_entries[] | "\(.key)=\(.value)"] | join(", ")' "$1" 2>/dev/null ||
    sed -e 's/[{}"[]//g' -e 's/]//g' "$1"
}

# ensure_soft_delete BUCKET: the main bucket's soft delete, nothing else about it.
ensure_soft_delete() {
  local bucket=$1 have
  have=$(read_cmd gcloud storage buckets describe "gs://${bucket}" --format='value(soft_delete_policy.retentionDurationSeconds)') || have=""
  [[ "$have" == "$((SOFT_DELETE_DAYS * 86400))" ]] ||
    plan "Set soft delete on gs://$bucket to ${SOFT_DELETE_DAYS} days (now: ${have:-unknown} seconds)" \
      gcloud storage buckets update "gs://${bucket}" --soft-delete-duration="${SOFT_DELETE_DAYS}d"
}

# ------------------------------------------------------------- the IAM audit ---

# audit_backup_iam MAIN_PROJECT MAIN_NUMBER BACKUP_PROJECT: prints one line per
# problem and returns 1 if any identity of the main project holds anything in
# the backup project other than the Firestore agent's export role on the
# exports bucket, or if anything there is public.
audit_backup_iam() {
  local main=$1 main_number=$2 backup=$3
  local exports files agent writer_role problems=0 policy
  exports=$(exports_bucket_for "$backup"); files=$(files_bucket_for "$backup")
  if ((DRY_RUN)); then
    note "  [dry-run] read: $(quote gcloud storage buckets get-iam-policy "gs://${exports}" --format=json)"
    note "  [dry-run] read: $(quote gcloud storage buckets get-iam-policy "gs://${files}" --format=json)"
    note "  [dry-run] read: $(quote gcloud projects get-iam-policy "$backup" --format=json)"
    return 0
  fi
  agent="serviceAccount:$(firestore_agent_for "$main_number")"
  writer_role="projects/${backup}/roles/${EXPORT_WRITER_ROLE}"

  # A member "belongs to the main project" if it names its id or number.
  # (projectOwner:/projectEditor:/projectViewer:<main> stand for everyone with
  # that role in the main project.)
  local main_re="(@${main}\\.iam\\.gserviceaccount\\.com|${main}\\.svc\\.id\\.goog|-${main_number}@|^serviceAccount:${main_number}-|service-${main_number}@|project-${main_number}@|^project(Owner|Editor|Viewer):(${main}|${main_number})$)"
  local where target
  for target in "bucket:$exports" "bucket:$files" "project:$backup"; do
    where=${target#*:}
    if [[ $target == bucket:* ]]; then
      policy=$(read_cmd gcloud storage buckets get-iam-policy "gs://${where}" --format=json) || { printf 'FAIL  could not read the IAM policy of gs://%s\n' "$where"; problems=1; continue; }
    else
      policy=$(read_cmd gcloud projects get-iam-policy "$where" --format=json) || { printf 'FAIL  could not read the IAM policy of project %s\n' "$where"; problems=1; continue; }
    fi
    local line
    while IFS=$'\t' read -r role member; do
      [[ -n "$member" ]] || continue
      if [[ "$member" == allUsers || "$member" == allAuthenticatedUsers ]]; then
        printf 'FAIL  %s is public: %s has %s\n' "$where" "$member" "$role"; problems=1; continue
      fi
      [[ "$member" =~ $main_re ]] || continue
      if [[ "$where" == "$exports" && "$member" == "$agent" && "$role" == "$writer_role" ]]; then continue; fi
      line="FAIL  main-project identity $member has $role on $where"
      printf '%s\n' "$line"; problems=1
    done < <(jq -r '.bindings[]? | .role as $r | .members[]? | [$r, .] | @tsv' <<<"$policy")
  done

  # The export role itself must not be able to delete or overwrite anything.
  local perms
  if perms=$(read_cmd gcloud iam roles describe "$EXPORT_WRITER_ROLE" --project="$backup" --format=json); then
    perms=$(jq -r '(.includedPermissions // []) | join(",")' <<<"$perms")
    if [[ ",$perms," == *",storage.objects.delete,"* || ",$perms," == *",storage.objects.update,"* || ",$perms," == *"setIamPolicy"* ]]; then
      printf 'FAIL  role %s can delete or change objects: %s\n' "$EXPORT_WRITER_ROLE" "$perms"; problems=1
    fi
  fi
  ((problems == 0)) && printf 'OK    no main-project identity can delete or overwrite anything in %s\n' "$backup"
  return "$problems"
}
