#!/usr/bin/env bash
# An extra backup right now, on top of the nightly one. Run it before anything
# risky: a data migration, a rules change, a big refactor of a service.
#
#   bash scripts/backup/backup-now.sh
#
# Firestore first, then files, so the copied files include everything the
# exported records point at. With PITR on, the export is a consistent snapshot
# of one minute; without it, writes during the export may or may not be in it.
source "$(dirname "$0")/lib.sh"

PREFIX="gs://${EXPORTS_BUCKET}/$(date -u +%Y-%m-%dT%H:%M:%S)_manual"
PITR="$(gcloud firestore databases describe --database='(default)' --project="$PROD_PROJECT" --format='value(pointInTimeRecoveryEnablement)')"

say "Exporting Firestore to $PREFIX"
if [[ "$PITR" == "POINT_IN_TIME_RECOVERY_ENABLED" ]]; then
  SNAPSHOT="$(date -u -d '1 minute ago' +%Y-%m-%dT%H:%M:00Z)"
  run gcloud firestore export "$PREFIX" --project="$PROD_PROJECT" --snapshot-time="$SNAPSHOT"
else
  warn "PITR is off: this export isn't a single point in time."
  run gcloud firestore export "$PREFIX" --project="$PROD_PROJECT"
fi

say "Copying files"
run gcloud transfer jobs run "$TRANSFER_JOB" --project="$BACKUP_PROJECT" --no-async

say "Done: $PREFIX (kept ${EXPORT_RETENTION_DAYS} days, can't be deleted for ${EXPORT_LOCK_DAYS})."
