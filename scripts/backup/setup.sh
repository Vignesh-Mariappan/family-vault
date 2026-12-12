#!/usr/bin/env bash
# One-time setup of FamilyVault backups. Run in Cloud Shell, signed in as an
# Owner of both projects, from the repo root:
#
#   DRY_RUN=1 bash scripts/backup/setup.sh   # print every command, change nothing
#   bash scripts/backup/setup.sh             # do it (asks before touching the live project)
#
# Safe to run again: existing pieces are left as they are.
# What it builds and why: docs/backups.md.
source "$(dirname "$0")/lib.sh"

say "Checking projects"
gcloud projects describe "$PROD_PROJECT" --format='value(projectId)' >/dev/null || die "Can't see $PROD_PROJECT."
gcloud projects describe "$BACKUP_PROJECT" --format='value(projectId)' >/dev/null \
  || die "Can't see $BACKUP_PROJECT. Create it first (docs/backups.md, step 1)."
[[ "$(gcloud billing projects describe "$BACKUP_PROJECT" --format='value(billingEnabled)')" == "True" ]] \
  || die "Billing is off on $BACKUP_PROJECT. Link a billing account first (docs/backups.md, step 1)."
[[ "$PROD_PROJECT" != "$BACKUP_PROJECT" ]] || die "The backup project must be a different project."

PROD_NUM="$(project_number "$PROD_PROJECT")"
BACKUP_NUM="$(project_number "$BACKUP_PROJECT")"
DB_LOCATION="$(db_location)"
LOCATION="${BACKUP_LOCATION:-$(bucket_location_for "$DB_LOCATION")}"
echo "  live: $PROD_PROJECT (Firestore in $DB_LOCATION, files in gs://$PROD_BUCKET)"
echo "  backups: $BACKUP_PROJECT, buckets in $LOCATION"
gcloud storage buckets describe "gs://$PROD_BUCKET" --format='value(name)' >/dev/null || die "Can't see gs://$PROD_BUCKET."

# ---------------------------------------------------------------- live project
say "1. Live project: point-in-time recovery and delete protection on Firestore"
echo "   PITR keeps every minute of the last 7 days (billed like stored data, no free tier)."
echo "   Delete protection stops anyone deleting the whole database by mistake. Both are reversible."
STATE="$(gcloud firestore databases describe --database='(default)' --project="$PROD_PROJECT" \
  --format='value(pointInTimeRecoveryEnablement,deleteProtectionState)')"
if [[ "$STATE" == *POINT_IN_TIME_RECOVERY_ENABLED*DELETE_PROTECTION_ENABLED* ]]; then
  echo "  already on"
elif [[ "$DRY_RUN" == "1" ]] || confirm "  Turn both on for $PROD_PROJECT?"; then
  run gcloud firestore databases update --database='(default)' --project="$PROD_PROJECT" --enable-pitr --delete-protection
else
  warn "skipped: no PITR, so the newest restore point is last night's export"
fi

# -------------------------------------------------------------- backup project
say "2. Backup project: APIs"
run gcloud services enable storage.googleapis.com storagetransfer.googleapis.com cloudscheduler.googleapis.com \
  firestore.googleapis.com iam.googleapis.com logging.googleapis.com monitoring.googleapis.com --project="$BACKUP_PROJECT"

say "3. Backup buckets (private, uniform access)"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

# Exports: nightly ("2026-..._12345") and manual ("2026-..._manual") folders start with "20".
cat > "$TMP/exports-lifecycle.json" <<JSON
{"rule": [
  {"action": {"type": "Delete"}, "condition": {"age": $EXPORT_RETENTION_DAYS, "matchesPrefix": ["20"]}},
  {"action": {"type": "Delete"}, "condition": {"age": $AUTH_RETENTION_DAYS, "matchesPrefix": ["auth/"]}}
]}
JSON
# Files: a mirror of the live bucket; replaced or deleted files are kept as old versions.
cat > "$TMP/files-lifecycle.json" <<JSON
{"rule": [
  {"action": {"type": "Delete"}, "condition": {"isLive": false, "daysSinceNoncurrentTime": $FILES_HISTORY_DAYS}}
]}
JSON

if gcloud storage buckets describe "gs://$EXPORTS_BUCKET" --format='value(name)' >/dev/null 2>&1; then
  echo "  gs://$EXPORTS_BUCKET exists"
else
  # The retention period refuses deletes of anything younger than EXPORT_LOCK_DAYS,
  # even by an Owner. It is NOT locked, so you can still change it.
  run gcloud storage buckets create "gs://$EXPORTS_BUCKET" --project="$BACKUP_PROJECT" --location="$LOCATION" \
    --uniform-bucket-level-access --public-access-prevention --default-storage-class=STANDARD \
    --retention-period="P${EXPORT_LOCK_DAYS}D" --soft-delete-duration=7d --lifecycle-file="$TMP/exports-lifecycle.json"
fi

if gcloud storage buckets describe "gs://$FILES_BUCKET" --format='value(name)' >/dev/null 2>&1; then
  echo "  gs://$FILES_BUCKET exists"
else
  run gcloud storage buckets create "gs://$FILES_BUCKET" --project="$BACKUP_PROJECT" --location="$LOCATION" \
    --uniform-bucket-level-access --public-access-prevention --default-storage-class=STANDARD \
    --soft-delete-duration=7d --lifecycle-file="$TMP/files-lifecycle.json"
  run gcloud storage buckets update "gs://$FILES_BUCKET" --versioning
fi

say "4. Who may write backups"
# A service account that can only start exports (in the live project).
if gcloud iam service-accounts describe "$BACKUP_SA" --project="$BACKUP_PROJECT" >/dev/null 2>&1; then
  echo "  $BACKUP_SA exists"
else
  run gcloud iam service-accounts create "$BACKUP_SA_NAME" --project="$BACKUP_PROJECT" \
    --display-name="FamilyVault nightly Firestore export"
  [[ "$DRY_RUN" == "1" ]] || sleep 20  # a new service account takes a moment to be grantable
fi
run gcloud projects add-iam-policy-binding "$PROD_PROJECT" --member="serviceAccount:$BACKUP_SA" \
  --role=roles/datastore.importExportAdmin --condition=None --quiet >/dev/null

# The live project's Firestore service agent writes the export files.
run gcloud storage buckets add-iam-policy-binding "gs://$EXPORTS_BUCKET" \
  --member="serviceAccount:service-${PROD_NUM}@gcp-sa-firestore.iam.gserviceaccount.com" --role=roles/storage.objectAdmin >/dev/null
# The backup project's Firestore service agent reads them for restore drills.
run gcloud beta services identity create --service=firestore.googleapis.com --project="$BACKUP_PROJECT" >/dev/null
[[ "$DRY_RUN" == "1" ]] || sleep 20
run gcloud storage buckets add-iam-policy-binding "gs://$EXPORTS_BUCKET" \
  --member="serviceAccount:service-${BACKUP_NUM}@gcp-sa-firestore.iam.gserviceaccount.com" --role=roles/storage.objectViewer >/dev/null

# Storage Transfer Service (backup project) reads the live bucket and writes the mirror.
STS_AGENT="project-${BACKUP_NUM}@storage-transfer-service.iam.gserviceaccount.com"
run gcloud transfer authorize --add-missing --project="$BACKUP_PROJECT" >/dev/null
run gcloud storage buckets add-iam-policy-binding "gs://$PROD_BUCKET" --member="serviceAccount:$STS_AGENT" --role=roles/storage.objectViewer >/dev/null
run gcloud storage buckets add-iam-policy-binding "gs://$PROD_BUCKET" --member="serviceAccount:$STS_AGENT" --role=roles/storage.legacyBucketReader >/dev/null
run gcloud storage buckets add-iam-policy-binding "gs://$FILES_BUCKET" --member="serviceAccount:$STS_AGENT" --role=roles/storage.objectAdmin >/dev/null
run gcloud storage buckets add-iam-policy-binding "gs://$FILES_BUCKET" --member="serviceAccount:$STS_AGENT" --role=roles/storage.legacyBucketWriter >/dev/null

say "5. Nightly Firestore export (Cloud Scheduler calls the export API; no code to run)"
EXPORT_URI="https://firestore.googleapis.com/v1/projects/${PROD_PROJECT}/databases/%28default%29:exportDocuments"
if gcloud scheduler jobs describe "$SCHEDULER_JOB" --location="$SCHEDULER_REGION" --project="$BACKUP_PROJECT" >/dev/null 2>&1; then
  echo "  $SCHEDULER_JOB exists"
else
  # A bucket with no folder: Firestore names the folder after the start time.
  run gcloud scheduler jobs create http "$SCHEDULER_JOB" --project="$BACKUP_PROJECT" --location="$SCHEDULER_REGION" \
    --schedule="$EXPORT_CRON" --time-zone="$TIME_ZONE" --uri="$EXPORT_URI" --http-method=POST \
    --headers=Content-Type=application/json --message-body="{\"outputUriPrefix\":\"gs://${EXPORTS_BUCKET}\"}" \
    --oauth-service-account-email="$BACKUP_SA" --oauth-token-scope=https://www.googleapis.com/auth/datastore \
    --attempt-deadline=60s --description="Nightly FamilyVault Firestore export to gs://${EXPORTS_BUCKET}"
fi

say "6. Nightly file copy (Storage Transfer Service, after the export)"
if gcloud transfer jobs describe "$TRANSFER_JOB" --project="$BACKUP_PROJECT" >/dev/null 2>&1; then
  echo "  $TRANSFER_JOB exists"
else
  # Next FILES_COPY_TIME_UTC from now (today if it's still ahead, else tomorrow).
  START_DAY="today"; [[ "$(date -u +%H:%M)" < "$FILES_COPY_TIME_UTC" ]] || START_DAY="tomorrow"
  START="$(date -u -d "$START_DAY ${FILES_COPY_TIME_UTC}" +%Y-%m-%dT%H:%M:%S+00:00)"
  # destination-if-unique: a file deleted in the app becomes an old version here
  # (kept FILES_HISTORY_DAYS), so the mirror doesn't keep deleted documents forever.
  # overwrite-when=different compares contents: a changed download token alone is
  # NOT copied, which is why every restore ends with relink.ts.
  run gcloud transfer jobs create "gs://$PROD_BUCKET" "gs://$FILES_BUCKET" --project="$BACKUP_PROJECT" \
    --name="$TRANSFER_JOB" --description="Nightly FamilyVault files mirror" \
    --schedule-starts="$START" --schedule-repeats-every=1d \
    --overwrite-when=different --delete-from=destination-if-unique \
    --log-actions=copy,delete --log-action-states=failed
fi

say "7. Alert on failure"
if [[ -z "${ALERT_EMAIL:-}" ]]; then
  warn "ALERT_EMAIL is empty: no alert. A backup that fails silently is the usual way backups die; run status.sh weekly at least."
else
  CHANNEL="$(gcloud beta monitoring channels list --project="$BACKUP_PROJECT" \
    --filter="type=email AND labels.email_address=$ALERT_EMAIL" --format='value(name)' | head -n 1)"
  if [[ -z "$CHANNEL" && "$DRY_RUN" != "1" ]]; then
    CHANNEL="$(gcloud beta monitoring channels create --project="$BACKUP_PROJECT" --display-name="FamilyVault backups" \
      --type=email --channel-labels=email_address="$ALERT_EMAIL" --format='value(name)')"
  fi
  if gcloud alpha monitoring policies list --project="$BACKUP_PROJECT" --filter='displayName="FamilyVault backup failed"' \
      --format='value(name)' | grep -q .; then
    echo "  alert exists"
  else
    cat > "$TMP/alert.json" <<JSON
{
  "displayName": "FamilyVault backup failed",
  "combiner": "OR",
  "conditions": [{
    "displayName": "Scheduler or transfer error",
    "conditionMatchedLog": {
      "filter": "(resource.type=\"cloud_scheduler_job\" AND resource.labels.job_id=\"$SCHEDULER_JOB\" AND severity>=ERROR) OR (resource.type=\"storage_transfer_job\" AND severity>=ERROR)"
    }
  }],
  "alertStrategy": {"notificationRateLimit": {"period": "3600s"}, "autoClose": "604800s"},
  "notificationChannels": ["${CHANNEL:-CHANNEL}"]
}
JSON
    run gcloud alpha monitoring policies create --project="$BACKUP_PROJECT" --policy-from-file="$TMP/alert.json"
  fi
fi

say "8. First backup now"
run gcloud scheduler jobs run "$SCHEDULER_JOB" --location="$SCHEDULER_REGION" --project="$BACKUP_PROJECT"
echo "  waiting 3 minutes for the export before copying files..."
[[ "$DRY_RUN" == "1" ]] || sleep 180
run gcloud transfer jobs run "$TRANSFER_JOB" --project="$BACKUP_PROJECT"

say "Done. In about 10 minutes run: bash scripts/backup/status.sh"
echo "Then: bash scripts/backup/export-auth.sh (sign-in accounts) and bash scripts/backup/restore-drill.sh."
