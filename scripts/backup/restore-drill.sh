#!/usr/bin/env bash
# Restore drill: proves the newest backup can actually be restored, without
# touching the live project. Run it after setup, then monthly.
#
#   bash scripts/backup/restore-drill.sh            # newest export
#   bash scripts/backup/restore-drill.sh gs://...   # a given export folder
#
# It imports the export into a throwaway database in the BACKUP project, checks
# every record's files against the backup mirror (verify.ts), times it, saves a
# one-line result to gs://<exports>/drills/, then offers to delete the database.
# Needs: `npm ci`, Node 22.18+. Cost: one write per document imported, plus
# the throwaway database's storage while it exists (cents for a family).
source "$(dirname "$0")/lib.sh"
cd "$HERE/../.."

EXPORT="${1:-$(latest_export)}"
[[ -n "$EXPORT" ]] || die "No export in gs://$EXPORTS_BUCKET yet."
DB_LOCATION="$(db_location)"
DRILL_DB="drill-$(date -u +%Y%m%d-%H%M)"
started="$(date -u +%s)"

say "Restoring $EXPORT into $BACKUP_PROJECT/$DRILL_DB ($DB_LOCATION)"
run gcloud firestore databases create --database="$DRILL_DB" --location="$DB_LOCATION" --project="$BACKUP_PROJECT"
run gcloud firestore import "$EXPORT" --database="$DRILL_DB" --project="$BACKUP_PROJECT"
imported="$(date -u +%s)"

say "Checking the restored records against gs://$FILES_BUCKET"
set +e
node scripts/backup/verify.ts --project "$BACKUP_PROJECT" --database "$DRILL_DB" --bucket "$FILES_BUCKET" | tee /tmp/familyvault-drill.txt
result=${PIPESTATUS[0]}
set -e
finished="$(date -u +%s)"

verdict=$([[ $result -eq 0 ]] && echo PASS || echo FAIL)
summary="$(date -u +%Y-%m-%dT%H:%M:%SZ) $verdict export=$EXPORT import=$((imported - started))s total=$((finished - started))s $(grep -E '^(Records|Files):' /tmp/familyvault-drill.txt | tr '\n' ' ')"
say "$summary"
if [[ "$DRY_RUN" != "1" ]]; then
  printf '%s\n' "$summary" | gcloud storage cp - "gs://$EXPORTS_BUCKET/drills/$(date -u +%Y-%m-%dT%H-%M-%SZ)-$verdict.txt" --project="$BACKUP_PROJECT"
fi
rm -f /tmp/familyvault-drill.txt

echo
echo "Look around before deleting it, if you like: Firebase console > $BACKUP_PROJECT > Firestore > database $DRILL_DB."
echo "Spot-check a file you know: gcloud storage cp gs://$FILES_BUCKET/<path shown in the record> . and open it."
if confirm "Delete the drill database $DRILL_DB now?"; then
  run gcloud firestore databases delete --database="$DRILL_DB" --project="$BACKUP_PROJECT" --quiet
else
  warn "Remember to delete it: gcloud firestore databases delete --database=$DRILL_DB --project=$BACKUP_PROJECT"
fi
exit "$result"
