#!/usr/bin/env bash
# Health check of all three FamilyVault backup layers. Changes nothing.
# Exit 0: everything is fresh and protected. Exit 1: at least one FAIL line.
# Exit 2: wrong arguments. See docs/BACKUPS.md.
set -euo pipefail

# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

usage() {
  cat <<EOF
Usage: status.sh PROJECT_ID BACKUP_PROJECT_ID [--main-bucket=NAME] [--scheduler-region=R] [--dry-run]

Prints the state of every backup and exits 1 if any backup or export is older
than ${MAX_AGE_HOURS} hours, the last file copy failed or deleted an unusual
number of files, versioning or soft delete is off, or an identity of the main
project can delete or overwrite anything in the backup project.
Needs an account that can read both projects.
EOF
}

parse_args "$@"
((${#POSITIONAL[@]} == 2)) || usage_error "PROJECT_ID and BACKUP_PROJECT_ID are required"
PROJECT=${POSITIONAL[0]}
BACKUP=${POSITIONAL[1]}
require_project_arg PROJECT_ID "$PROJECT"
require_project_arg BACKUP_PROJECT_ID "$BACKUP"
[[ "$PROJECT" != "$BACKUP" ]] || usage_error "the backup project must be a different project from the app's"
require_tools

FAILED=0
ok() { printf 'OK    %s\n' "$*"; }
fail() { printf 'FAIL  %s\n' "$*"; FAILED=1; }
info() { printf '      %s\n' "$*"; }
section() { printf '\n== %s\n' "$*"; }

if ((DRY_RUN)); then
  printf '(dry run: the reads below are printed, nothing is run)\n'
fi

MAIN_NUMBER=$(project_number "$PROJECT")
project_number "$BACKUP" >/dev/null
MAIN=$(resolve_main_bucket "$PROJECT")
EXPORTS=$(exports_bucket_for "$BACKUP")
FILES=$(files_bucket_for "$BACKUP")
printf 'FamilyVault backups: %s -> %s   (%s)\n' "$PROJECT" "$BACKUP" "$(date -u '+%Y-%m-%d %H:%M UTC')"

# ------------------------------------------------------------------ Layer 1 ---
section "Layer 1: Firestore scheduled backups ($PROJECT)"
if backups=$(read_cmd gcloud firestore backups list --project="$PROJECT" --format=json); then
  latest=$(jq -r '[.[] | select(.state == "READY" and ((.database // "") | endswith("/databases/(default)")))]
                  | sort_by(.snapshotTime) | last // empty | "\(.snapshotTime)\t\(.name | split("/") | last)\t\(.expireTime // "")"' <<<"$backups")
  count=$(jq '[.[] | select(.state == "READY")] | length' <<<"$backups")
  if [[ -z "$latest" ]]; then
    fail "no finished backup of the (default) database"
  else
    IFS=$'\t' read -r snap id expires <<<"$latest"
    age=$(hours_since "$snap")
    if ((age > MAX_AGE_HOURS)); then fail "latest backup is ${age} h old (taken $snap)"; else ok "latest backup is ${age} h old (taken $snap)"; fi
    info "backup $id, expires $expires; $count backups kept"
  fi
else
  ((DRY_RUN)) || fail "could not list Firestore backups of $PROJECT"
fi
if schedules=$(read_cmd gcloud firestore backups schedules list --database='(default)' --project="$PROJECT" --format=json); then
  info "schedules: $(jq -r '[.[] | (if has("dailyRecurrence") then "daily" else "weekly (\(.weeklyRecurrence.day))" end) + " kept " + .retention] | join(", ")' <<<"$schedules")"
  [[ "$(jq '[.[] | select(has("dailyRecurrence"))] | length' <<<"$schedules")" -ge 1 ]] || fail "no daily backup schedule"
  [[ "$(jq '[.[] | select(has("weeklyRecurrence"))] | length' <<<"$schedules")" -ge 1 ]] || fail "no weekly backup schedule"
fi

# ------------------------------------------------------------------ Layer 2 ---
section "Layer 2: soft delete on gs://$MAIN"
if soft=$(read_cmd gcloud storage buckets describe "gs://${MAIN}" --format='value(soft_delete_policy.retentionDurationSeconds)'); then
  soft=${soft:-0}
  if ((soft > 0)); then ok "soft delete keeps deleted files $((soft / 86400)) days"; else fail "soft delete is OFF on gs://$MAIN"; fi
else
  ((DRY_RUN)) || fail "could not read gs://$MAIN"
fi

# ------------------------------------------------------- Layer 3: database ---
section "Layer 3: nightly Firestore export (gs://$EXPORTS)"
# Each export is a folder Firestore names after its start time; it is complete
# once its .overall_export_metadata file exists. `ls -l` gives creation times.
if listing=$(read_cmd gcloud storage ls -l "gs://${EXPORTS}/*/*.overall_export_metadata"); then
  latest=$(awk '$3 ~ /^gs:\/\// {print $2 "\t" $3}' <<<"$listing" | sort | tail -n 1)
  total=$(awk '$3 ~ /^gs:\/\//' <<<"$listing" | wc -l | tr -d ' ')
  if [[ -z "$latest" ]]; then
    fail "no finished export in gs://$EXPORTS"
  else
    IFS=$'\t' read -r created url <<<"$latest"
    age=$(hours_since "$created")
    folder=${url%/*}
    if ((age > MAX_AGE_HOURS)); then fail "latest export is ${age} h old: ${folder}/"; else ok "latest export is ${age} h old: ${folder}/"; fi
    info "$total exports kept"
  fi
else
  ((DRY_RUN)) || fail "no finished export in gs://$EXPORTS (or it can't be read)"
fi
region=${SCHEDULER_REGION:-}
if [[ -z "$region" ]]; then
  if loc=$(read_cmd gcloud storage buckets describe "gs://${EXPORTS}" --format='value(location)'); then region=$(scheduler_region_for "$loc"); fi
fi
if [[ -n "$region" ]] && job=$(read_cmd gcloud scheduler jobs describe "$SCHEDULER_JOB" --location="$region" --project="$BACKUP" --format=json); then
  state=$(jq -r '.state // ""' <<<"$job")
  code=$(jq -r '.status.code // 0' <<<"$job")
  last=$(jq -r '.lastAttemptTime // "never"' <<<"$job")
  [[ "$state" == "ENABLED" ]] || fail "scheduler job $SCHEDULER_JOB is $state"
  if [[ "$code" != "0" ]]; then fail "the last export call failed (code $code: $(jq -r '.status.message // ""' <<<"$job")), at $last"
  else info "scheduler: $(jq -r '.schedule + " " + .timeZone' <<<"$job"), last call $last succeeded"; fi
else
  ((DRY_RUN)) || fail "scheduler job $SCHEDULER_JOB not found in $BACKUP${region:+ ($region)}"
fi

# ---------------------------------------------------------- Layer 3: files ---
section "Layer 3: nightly file copy (gs://$MAIN -> gs://$FILES/files/)"
if job=$(read_cmd gcloud transfer jobs describe "$TRANSFER_JOB" --project="$BACKUP" --format=json); then
  [[ "$(jq -r '.status // ""' <<<"$job")" == "ENABLED" ]] || fail "transfer job $TRANSFER_JOB is $(jq -r '.status // "unknown"' <<<"$job")"
else
  ((DRY_RUN)) || fail "transfer job $TRANSFER_JOB not found in $BACKUP"
fi
if ops=$(read_cmd gcloud transfer operations list --job-names="$TRANSFER_JOB" --project="$BACKUP" --format=json); then
  # The newest run that has finished (one may be running right now).
  run=$(jq -c '[.[] | select((.metadata.status // "") | test("^(SUCCESS|FAILED|ABORTED)$"))] | sort_by(.metadata.startTime) | last // empty' <<<"$ops")
  if [[ -z "$run" ]]; then
    fail "no finished run of $TRANSFER_JOB yet"
  else
    status=$(jq -r '.metadata.status' <<<"$run")
    ended=$(jq -r '.metadata.endTime // .metadata.startTime' <<<"$run")
    age=$(hours_since "$ended")
    read -r found copied deleted failed_n bytes < <(jq -r '.metadata.counters // {} |
      [(.objectsFoundFromSource // "0"), (.objectsCopiedToSink // "0"), (.objectsDeletedFromSink // "0"),
       (.objectsFromSourceFailed // "0"), (.bytesCopiedToSink // "0")] | map(tostring) | join(" ")' <<<"$run")
    if [[ "$status" != "SUCCESS" ]]; then
      fail "last run $status, ended $ended: $(jq -r '[.metadata.errorBreakdowns[]? | "\(.errorCode) x\(.errorCount)"] | join(", ")' <<<"$run")"
    elif ((age > MAX_AGE_HOURS)); then
      fail "last successful run ended ${age} h ago ($ended)"
    else
      ok "last run succeeded ${age} h ago ($ended)"
    fi
    info "files in the app's bucket: $found; copied: $copied ($bytes bytes); removed from the backup: $deleted; failed: $failed_n"
    # Mirroring deletions also mirrors a wipe. The removed files survive as old
    # versions for 90 days, but someone has to notice: flag a mass removal.
    if ((deleted > 10 && deleted * 10 > found + deleted)); then
      fail "the last run removed $deleted files from the backup (over 10%). If nobody deleted that much on purpose, restore now: docs/BACKUPS.md, restore (d)"
    fi
    ((failed_n == 0)) || fail "$failed_n files could not be copied"
  fi
else
  ((DRY_RUN)) || fail "could not list the runs of $TRANSFER_JOB"
fi

# ------------------------------------------------- Layer 3: the buckets ---
for bucket in "$EXPORTS" "$FILES"; do
  section "Backup bucket gs://$bucket"
  if json=$(read_cmd gcloud storage buckets describe "gs://${bucket}" --format=json); then
    if [[ "$(jq -r '.versioning_enabled // false' <<<"$json")" == "true" ]]; then ok "versioning on"; else fail "versioning is OFF"; fi
    soft=$(jq -r '.soft_delete_policy.retentionDurationSeconds // "0" | tonumber' <<<"$json")
    if ((soft > 0)); then ok "soft delete keeps deleted objects $((soft / 86400)) days"; else fail "soft delete is OFF"; fi
    [[ "$(jq -r '.public_access_prevention // ""' <<<"$json")" == "enforced" ]] || fail "public access prevention is not enforced"
    info "location $(jq -r '.location' <<<"$json"), class $(jq -r '.default_storage_class' <<<"$json")"
    info "lifecycle: $(jq -r '[.lifecycle_config.rule[]? | "\(.action.type) when " + ([.condition | to_entries[] | "\(.key)=\(.value)"] | join(" and "))] | join("; ") | if . == "" then "NONE" else . end' <<<"$json")"
  else
    ((DRY_RUN)) || fail "gs://$bucket not found or not readable"
  fi
done

# --------------------------------------------------------------- the IAM ---
section "Who can touch the backups"
audit_backup_iam "$PROJECT" "$MAIN_NUMBER" "$BACKUP" || FAILED=1

if ((DRY_RUN)); then
  printf '\nDry run: no gcloud command was run.\n'
  exit 0
fi
if ((FAILED)); then
  printf '\nRESULT: FAIL. Something above needs a look (docs/BACKUPS.md, Troubleshooting).\n'
  exit 1
fi
printf '\nRESULT: OK. Every layer is fresh.\n'
