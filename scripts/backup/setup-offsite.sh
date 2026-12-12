#!/usr/bin/env bash
# Layer 3 of the FamilyVault backups: a nightly off-site copy in a separate
# backup project, which PULLS from the main project. Nothing in the main
# project gets the right to delete or overwrite anything in the backup project.
#
#   gs://<backup>-firestore-exports  02:00 IST, Firestore export (started by
#                                    Cloud Scheduler in the backup project)
#   gs://<backup>-files/files/       03:00 IST, copy of the app's bucket (Storage
#                                    Transfer job in the backup project)
#
# Why two buckets and not firestore/ + files/ in one: Firestore refuses to reuse
# an export folder, and Cloud Scheduler can't put the date in the request, so
# each export goes to a folder Firestore names itself at the bucket's root. And
# a transfer that mirrors deletions then can't ever reach an export.
# Safe to run again: it only changes what is missing or different.
# See docs/BACKUPS.md.
set -euo pipefail

# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

usage() {
  cat <<EOF
Usage: setup-offsite.sh PROJECT_ID BACKUP_PROJECT_ID [LOCATION] [options]

  PROJECT_ID            the Firebase project the app runs in
  BACKUP_PROJECT_ID     the separate backup project (create it and link billing first)
  LOCATION              where the backup buckets go. Default, and the only value
                        accepted: the Firestore database's location (US for nam5,
                        EU for eur3, else the same region)
  --main-bucket=NAME    the app's Storage bucket, if it isn't
                        PROJECT_ID.firebasestorage.app or PROJECT_ID.appspot.com
  --scheduler-region=R  Cloud Scheduler region (default: from LOCATION)
  --dry-run             print every command; run nothing
  --yes                 apply without asking
  --skip-permission-check
                        don't check Owner-level permissions first

Run it with an account that is an Owner of BOTH projects.
EOF
}

parse_args "$@"
((${#POSITIONAL[@]} >= 2)) || usage_error "PROJECT_ID and BACKUP_PROJECT_ID are required"
((${#POSITIONAL[@]} <= 3)) || usage_error "too many arguments: ${POSITIONAL[*]}"
PROJECT=${POSITIONAL[0]}
BACKUP=${POSITIONAL[1]}
LOCATION_ARG=${POSITIONAL[2]:-}
require_project_arg PROJECT_ID "$PROJECT"
require_project_arg BACKUP_PROJECT_ID "$BACKUP"
[[ "$PROJECT" != "$BACKUP" ]] || usage_error "the backup project must be a different project from the app's"
if [[ -n "$LOCATION_ARG" ]]; then valid_location "$LOCATION_ARG" || usage_error "not a location: $LOCATION_ARG"; fi
require_tools
make_workdir

printf 'FamilyVault backups, Layer 3: %s pulls from %s\n' "$BACKUP" "$PROJECT"
((DRY_RUN)) && printf '(dry run: commands are printed, nothing is run)\n'
printf '\nChecking what exists...\n'

ACCOUNT=$(caller_account)
note "  Signed in as $ACCOUNT"
MAIN_NUMBER=$(project_number "$PROJECT")
BACKUP_NUMBER=$(project_number "$BACKUP")
check_permissions "$PROJECT" \
  serviceusage.services.enable resourcemanager.projects.setIamPolicy iam.roles.create iam.roles.update \
  storage.buckets.get storage.buckets.setIamPolicy datastore.databases.getMetadata
check_permissions "$BACKUP" \
  serviceusage.services.enable resourcemanager.projects.setIamPolicy iam.roles.create iam.roles.update \
  iam.serviceAccounts.create iam.serviceAccounts.actAs storage.buckets.create storage.buckets.update \
  storage.buckets.setIamPolicy cloudscheduler.jobs.create cloudscheduler.jobs.update \
  storagetransfer.jobs.create storagetransfer.jobs.update

DB_LOCATION=$(firestore_location "$PROJECT")
EXPORT_LOCATION=$(export_bucket_location_for "$DB_LOCATION")
if [[ -n "$LOCATION_ARG" && "${LOCATION_ARG^^}" != "$EXPORT_LOCATION" ]]; then
  die "LOCATION '$LOCATION_ARG' would not work: the Firestore database is in $DB_LOCATION, so its exports
must go to a bucket in $EXPORT_LOCATION (Firestore's guide puts the export bucket in the
database's location). Leave LOCATION out, or pass $EXPORT_LOCATION."
fi
LOCATION=$EXPORT_LOCATION
SCHED_REGION=${SCHEDULER_REGION:-$(scheduler_region_for "$LOCATION")}
MAIN=$(resolve_main_bucket "$PROJECT")
EXPORTS=$(exports_bucket_for "$BACKUP")
FILES=$(files_bucket_for "$BACKUP")
FS_AGENT=$(firestore_agent_for "$MAIN_NUMBER")
STS_AGENT=$(transfer_agent_for "$BACKUP_NUMBER")
SCHED_SA=$(scheduler_sa_for "$BACKUP")

note "  Firestore (default) database: $DB_LOCATION -> backup buckets in $LOCATION, scheduler in $SCHED_REGION"
note "  App bucket: gs://$MAIN"
if ((!DRY_RUN)); then
  main_location=$(gcloud storage buckets describe "gs://${MAIN}" --format='value(location)' 2>/dev/null) || main_location=""
  [[ -z "$main_location" || "${main_location^^}" == "$LOCATION" ]] ||
    note "  Note: gs://$MAIN is in $main_location, the backups in $LOCATION: the nightly copy pays network transfer between them (see docs/BACKUPS.md, cost)."
fi

# ------------------------------------------------------------------- APIs ---
# Main: Firestore (exports), Storage, IAM (one custom role).
# Backup: Storage, Scheduler, Storage Transfer, IAM (service account, custom
# role) and Firestore: a call made with a service account is counted against
# that account's project, so the API must be on there too. Turning it on
# creates no database.
ensure_apis "$PROJECT" firestore.googleapis.com storage.googleapis.com iam.googleapis.com
ensure_apis "$BACKUP" storage.googleapis.com cloudscheduler.googleapis.com storagetransfer.googleapis.com iam.googleapis.com firestore.googleapis.com

# ------------------------------------------------------------- the buckets ---
# Exports: live for EXPORT_RETENTION_DAYS. Nobody overwrites an export, so a
# noncurrent version only appears when the age rule deletes it; it goes a day
# later, so versioning never stretches the retention.
EXPORTS_LIFECYCLE="$WORKDIR/exports-lifecycle.json"
write_lifecycle "$EXPORTS_LIFECYCLE" \
  "{\"action\":{\"type\":\"Delete\"},\"condition\":{\"age\":${EXPORT_RETENTION_DAYS}}}" \
  '{"action":{"type":"Delete"},"condition":{"daysSinceNoncurrentTime":1}}'
# Files: a file deleted or replaced in the app becomes a noncurrent version here
# (the transfer mirrors deletions) and is removed NONCURRENT_DAYS later.
FILES_LIFECYCLE="$WORKDIR/files-lifecycle.json"
write_lifecycle "$FILES_LIFECYCLE" \
  "{\"action\":{\"type\":\"Delete\"},\"condition\":{\"daysSinceNoncurrentTime\":${NONCURRENT_DAYS}}}"

note "  Lifecycle for gs://$EXPORTS: $(cat "$EXPORTS_LIFECYCLE")"
note "  Lifecycle for gs://$FILES: $(cat "$FILES_LIFECYCLE")"
ensure_backup_bucket "$BACKUP" "$EXPORTS" "$LOCATION" "$EXPORTS_LIFECYCLE"
ensure_backup_bucket "$BACKUP" "$FILES" "$LOCATION" "$FILES_LIFECYCLE"

# ------------------------------------------------------- the database export ---
# The main project's Firestore service agent writes the export. On the exports
# bucket it gets a custom role: read the bucket, list and create objects. No
# delete and no update, so it can neither remove nor overwrite an export
# (overwriting needs delete). It gets nothing on the files bucket.
ensure_custom_role "$BACKUP" "$EXPORT_WRITER_ROLE" "FamilyVault export writer" \
  "Lets the main project's Firestore agent add exports; never delete or overwrite" "$EXPORT_WRITER_PERMS"
if ! bucket_has_binding "$EXPORTS" "serviceAccount:${FS_AGENT}" "projects/${BACKUP}/roles/${EXPORT_WRITER_ROLE}"; then
  # Makes sure the agent exists (it normally does once Firestore has been used).
  plan "Make sure the Firestore service agent of $PROJECT exists" \
    gcloud beta services identity create --service=firestore.googleapis.com --project="$PROJECT"
  plan "Let the Firestore agent of $PROJECT add (not delete or overwrite) exports in gs://$EXPORTS" \
    gcloud storage buckets add-iam-policy-binding "gs://${EXPORTS}" --member="serviceAccount:${FS_AGENT}" \
    --role="projects/${BACKUP}/roles/${EXPORT_WRITER_ROLE}"
fi

# The scheduler's service account lives in the backup project. In the main
# project it may start an export and read its progress, nothing else. Not
# roles/datastore.importExportAdmin: that role can also IMPORT, which would let
# whoever controls the backup project overwrite the live database.
ensure_service_account "$BACKUP" "$SCHEDULER_SA_ID" "Starts the nightly Firestore export of $PROJECT"
ensure_custom_role "$PROJECT" "$EXPORTER_ROLE" "FamilyVault nightly exporter" \
  "Start a Firestore export and read its status; no import" "$EXPORTER_PERMS"
ensure_project_binding "$PROJECT" "serviceAccount:${SCHED_SA}" "projects/${PROJECT}/roles/${EXPORTER_ROLE}"

# Cloud Scheduler can't put a date in the request, so the export goes to the
# bucket's root and Firestore names the folder after the export's start time
# (e.g. 2026-12-11T20:30:00_12345/, in UTC).
EXPORT_URI="https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default):exportDocuments"
EXPORT_BODY="{\"outputUriPrefix\":\"gs://${EXPORTS}\"}"
SCHEDULER_FLAGS=(--location="$SCHED_REGION" --project="$BACKUP" --schedule="$EXPORT_CRON" --time-zone="$TZ_NAME"
  --uri="$EXPORT_URI" --http-method=POST --message-body="$EXPORT_BODY"
  --oauth-service-account-email="$SCHED_SA" --oauth-token-scope="https://www.googleapis.com/auth/datastore")

# verify_first_export: runs the job once and waits for the export to land.
verify_first_export() {
  local before after waited=0
  before=$(gcloud storage ls "gs://${EXPORTS}/*/*.overall_export_metadata" 2>/dev/null | grep -c '^gs://' || true)
  gcloud scheduler jobs run "$SCHEDULER_JOB" --location="$SCHED_REGION" --project="$BACKUP"
  printf 'Waiting for the first export to land in gs://%s (up to 15 minutes)...\n' "$EXPORTS"
  while ((waited < 900)); do
    sleep 20; waited=$((waited + 20))
    after=$(gcloud storage ls "gs://${EXPORTS}/*/*.overall_export_metadata" 2>/dev/null | grep -c '^gs://' || true)
    if ((after > before)); then
      printf 'Export written:\n'
      gcloud storage ls "gs://${EXPORTS}/*/*.overall_export_metadata" | tail -n 1
      return 0
    fi
  done
  note "No export after 15 minutes. Look at:
  gcloud scheduler jobs describe $SCHEDULER_JOB --location=$SCHED_REGION --project=$BACKUP   (status: did the call fail?)
  gcloud firestore operations list --project=$PROJECT                                         (did the export fail? why?)
A PERMISSION_DENIED on the bucket means the Firestore agent needs one more permission in role
$EXPORT_WRITER_ROLE; docs/BACKUPS.md > Troubleshooting says how to add it."
  EXPORT_UNVERIFIED=1
  return 0   # the remaining steps don't depend on it: carry on, report at the end
}
EXPORT_UNVERIFIED=0

scheduler_json=$(read_cmd gcloud scheduler jobs describe "$SCHEDULER_JOB" --location="$SCHED_REGION" --project="$BACKUP" --format=json) || scheduler_json=""
if [[ -z "$scheduler_json" ]]; then
  plan "Cloud Scheduler job $SCHEDULER_JOB in $BACKUP: every night at 02:00 $TZ_NAME, export $PROJECT's database to gs://$EXPORTS" \
    gcloud scheduler jobs create http "$SCHEDULER_JOB" "${SCHEDULER_FLAGS[@]}" --headers=Content-Type=application/json \
    --max-retry-attempts=2 --min-backoff=300s --description="FamilyVault: nightly Firestore export of $PROJECT"
  plan "Run the export once now and wait for it, to prove the permissions work" verify_first_export
else
  body_b64=$(printf '%s' "$EXPORT_BODY" | base64 | tr -d '\n')
  if ! jq -e --arg s "$EXPORT_CRON" --arg tz "$TZ_NAME" --arg uri "$EXPORT_URI" --arg sa "$SCHED_SA" --arg body "$body_b64" '
      .schedule == $s and .timeZone == $tz and .httpTarget.uri == $uri and .httpTarget.httpMethod == "POST"
      and .httpTarget.oauthToken.serviceAccountEmail == $sa and .httpTarget.body == $body' <<<"$scheduler_json" >/dev/null; then
    plan "Fix Cloud Scheduler job $SCHEDULER_JOB (schedule, time zone, target or account changed)" \
      gcloud scheduler jobs update http "$SCHEDULER_JOB" "${SCHEDULER_FLAGS[@]}" --update-headers=Content-Type=application/json
  fi
  [[ "$(jq -r '.state // ""' <<<"$scheduler_json")" == "ENABLED" ]] ||
    plan "Resume Cloud Scheduler job $SCHEDULER_JOB (it is paused)" \
      gcloud scheduler jobs resume "$SCHEDULER_JOB" --location="$SCHED_REGION" --project="$BACKUP"
fi

# ---------------------------------------------------------------- the files ---
# The backup project's Storage Transfer agent reads the app's bucket (objects
# and bucket metadata, nothing else) and writes and deletes in the files bucket.
# It has nothing on the exports bucket.

# provision_transfer_agent: asks Storage Transfer for the project's agent, which creates it if needed.
provision_transfer_agent() {
  local token email
  token=$(gcloud auth print-access-token)
  email=$(curl -sS --fail-with-body -H @<(printf 'Authorization: Bearer %s\n' "$token") \
    "https://storagetransfer.googleapis.com/v1/googleServiceAccounts/${BACKUP}" | jq -r '.accountEmail // ""')
  [[ "$email" == "$STS_AGENT" ]] || die "Storage Transfer reported agent '$email', expected $STS_AGENT"
  printf 'Storage Transfer agent: %s\n' "$email"
}
sts_ready=1
for grant in "$MAIN roles/storage.objectViewer" "$MAIN roles/storage.legacyBucketReader" \
             "$FILES roles/storage.legacyBucketWriter" "$FILES roles/storage.objectViewer"; do
  bucket_has_binding "${grant% *}" "serviceAccount:${STS_AGENT}" "${grant#* }" || sts_ready=0
done
if ((!sts_ready)); then
  plan "Make sure the Storage Transfer agent of $BACKUP exists" provision_transfer_agent
fi
ensure_bucket_binding "$MAIN" "serviceAccount:${STS_AGENT}" roles/storage.objectViewer        # read objects
ensure_bucket_binding "$MAIN" "serviceAccount:${STS_AGENT}" roles/storage.legacyBucketReader  # bucket metadata, list
ensure_bucket_binding "$FILES" "serviceAccount:${STS_AGENT}" roles/storage.legacyBucketWriter # create, delete, list
ensure_bucket_binding "$FILES" "serviceAccount:${STS_AGENT}" roles/storage.objectViewer       # read what's there to compare

# The first nightly run is the next 03:00 in India (UTC+05:30, no daylight saving).
FIRST_RUN="$(TZ="$TZ_NAME" date -d tomorrow +%F)T${TRANSFER_LOCAL_TIME}${IST_OFFSET}"
# Custom metadata (firebaseStorageDownloadTokens included) is kept by default in
# bucket-to-bucket transfers, so no --preserve-metadata is needed (and "acl"
# would fail: the backup buckets use uniform access).
# --delete-from=destination-if-unique mirrors deletions, but only inside the
# job's destination, gs://$FILES/files/, and the exports live in another bucket.
TRANSFER_FLAGS=(--project="$BACKUP" --schedule-starts="$FIRST_RUN" --schedule-repeats-every=1d
  --delete-from=destination-if-unique --overwrite-when=different)

transfer_json=$(read_cmd gcloud transfer jobs describe "$TRANSFER_JOB" --project="$BACKUP" --format=json) || transfer_json=""
if [[ -z "$transfer_json" ]]; then
  plan "Storage Transfer job $TRANSFER_JOB in $BACKUP: every night at 03:00 $TZ_NAME, copy gs://$MAIN to gs://$FILES/files/ (mirroring deletions)" \
    with_retry gcloud transfer jobs create "gs://${MAIN}/" "gs://${FILES}/files/" --name="$TRANSFER_JOB" "${TRANSFER_FLAGS[@]}" \
    --description="FamilyVault: nightly copy of the app's files"
  plan "Start the first copy now (it can take a while; status.sh shows the result)" \
    with_retry gcloud transfer jobs run "$TRANSFER_JOB" --project="$BACKUP"
else
  [[ "$(jq -r '.status // ""' <<<"$transfer_json")" != "DELETED" ]] ||
    die "transfer job $TRANSFER_JOB was deleted, and Storage Transfer never reuses a job name. Change TRANSFER_JOB in scripts/backup/lib.sh (and nowhere else), then rerun."
  if ! jq -e --arg src "$MAIN" --arg dst "$FILES" --argjson h "$TRANSFER_UTC_HOURS" --argjson m "$TRANSFER_UTC_MINUTES" '
      .status == "ENABLED"
      and .transferSpec.gcsDataSource.bucketName == $src and ((.transferSpec.gcsDataSource.path // "") == "")
      and .transferSpec.gcsDataSink.bucketName == $dst and .transferSpec.gcsDataSink.path == "files/"
      and .transferSpec.transferOptions.deleteObjectsUniqueInSink == true
      and (.transferSpec.transferOptions.overwriteWhen // "DIFFERENT") == "DIFFERENT"
      and (.schedule.startTimeOfDay.hours // 0) == $h and (.schedule.startTimeOfDay.minutes // 0) == $m
      and .schedule.repeatInterval == "86400s"' <<<"$transfer_json" >/dev/null; then
    plan "Fix Storage Transfer job $TRANSFER_JOB (source, destination, schedule or options changed)" \
      with_retry gcloud transfer jobs update "$TRANSFER_JOB" --status=enabled --source="gs://${MAIN}/" \
      --destination="gs://${FILES}/files/" "${TRANSFER_FLAGS[@]}"
  fi
fi

confirm_and_apply

printf '\nChecking that no identity of %s can delete or overwrite anything in %s...\n' "$PROJECT" "$BACKUP"
audit_backup_iam "$PROJECT" "$MAIN_NUMBER" "$BACKUP" || die "the backup project's permissions are not as designed (see FAIL lines above)."

((DRY_RUN)) && exit 0
if ((EXPORT_UNVERIFIED)); then
  die "everything was applied, but the test export did not arrive. See the commands above, then run status.sh."
fi

cat <<EOF

Layer 3 is set up:
  exports  gs://$EXPORTS  (02:00 $TZ_NAME, kept $EXPORT_RETENTION_DAYS days)
  files    gs://$FILES/files/  (03:00 $TZ_NAME, deleted/replaced versions kept $NONCURRENT_DAYS days)

Next:
  1. Remove $ACCOUNT from $BACKUP if it is your everyday account (docs/BACKUPS.md, setup step 5).
  2. Tomorrow morning: scripts/backup/status.sh $PROJECT $BACKUP
EOF
