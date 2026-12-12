#!/usr/bin/env bash
# Are backups actually happening? Read only. Run it weekly, and after setup.
#
#   bash scripts/backup/status.sh
#
# Exit code 1 when the newest export or file copy is older than 26 hours or failed.
source "$(dirname "$0")/lib.sh"
problems=0
now="$(date -u +%s)"

say "Newest Firestore export"
LATEST="$(latest_export)"
if [[ -z "$LATEST" ]]; then
  warn "no export found in gs://$EXPORTS_BUCKET"; problems=1
else
  CREATED="$(gcloud storage objects describe "$LATEST/$(basename "$LATEST").overall_export_metadata" \
    --project="$BACKUP_PROJECT" --format='value(creation_time)')"
  age_h=$(( (now - $(date -u -d "$CREATED" +%s)) / 3600 ))
  echo "  $LATEST ($age_h hours old)"
  (( age_h <= 26 )) || { warn "older than 26 hours"; problems=1; }
fi

say "Recent export operations in $PROD_PROJECT (a failed one starts fine and fails later)"
gcloud firestore operations list --project="$PROD_PROJECT" --limit=5 \
  --format='table(metadata.startTime, metadata.operationState, metadata.outputUriPrefix, error.message)' || true
if gcloud firestore operations list --project="$PROD_PROJECT" --limit=1 --format='value(metadata.operationState)' | grep -qv SUCCESSFUL; then
  warn "the newest operation didn't succeed"; problems=1
fi

say "Scheduler job"
gcloud scheduler jobs describe "$SCHEDULER_JOB" --location="$SCHEDULER_REGION" --project="$BACKUP_PROJECT" \
  --format='value(state, lastAttemptTime, status.code)' | sed 's/^/  state, last attempt, error code (empty = ok): /'

say "Newest file copy"
gcloud transfer operations list --job-names="$TRANSFER_JOB" --project="$BACKUP_PROJECT" --limit=1 \
  --format='table(metadata.startTime, metadata.status, metadata.counters.objectsCopiedToSink, metadata.counters.objectsDeletedFromSink, metadata.counters.objectsFromSourceFailed)' || true
STS="$(gcloud transfer operations list --job-names="$TRANSFER_JOB" --project="$BACKUP_PROJECT" --limit=1 \
  --format='value(metadata.status, metadata.endTime)' || true)"
STS_STATUS="${STS%%$'\t'*}"; STS_END="${STS#*$'\t'}"
if [[ "$STS_STATUS" != "SUCCESS" ]]; then
  warn "newest file copy: ${STS_STATUS:-none}"; problems=1
elif (( (now - $(date -u -d "$STS_END" +%s)) / 3600 > 26 )); then
  warn "newest file copy is older than 26 hours"; problems=1
fi

say "Sizes"
gcloud storage du -s "gs://$PROD_BUCKET" "gs://$FILES_BUCKET" "gs://$EXPORTS_BUCKET" --project="$BACKUP_PROJECT" 2>/dev/null \
  | sed 's/^/  /' || true
echo "  (the mirror can be smaller than live while soft-deleted or old versions aren't counted; much smaller means files are missing)"

say "Newest sign-in (Auth) export"
gcloud storage ls -l "gs://$EXPORTS_BUCKET/auth/" --project="$BACKUP_PROJECT" 2>/dev/null | grep -v TOTAL | sort -k2 | tail -n 1 | sed 's/^/ /' \
  || { warn "none: run export-auth.sh"; problems=1; }

say "Newest restore drill"
gcloud storage ls "gs://$EXPORTS_BUCKET/drills/" --project="$BACKUP_PROJECT" 2>/dev/null | sort | tail -n 1 | sed 's/^/  /' \
  || warn "never: run restore-drill.sh"

if (( problems )); then say "PROBLEMS FOUND (see warnings above)"; exit 1; fi
say "All backups current."
