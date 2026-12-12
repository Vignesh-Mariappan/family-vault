# Shared by the backup shell scripts. Source it; don't run it.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ ! -f "$HERE/config.sh" ]]; then
  echo "Missing $HERE/config.sh: cp $HERE/config.example.sh $HERE/config.sh and fill it in." >&2
  exit 2
fi
# shellcheck source=config.example.sh
source "$HERE/config.sh"

for var in PROD_PROJECT PROD_BUCKET BACKUP_PROJECT; do
  if [[ -z "${!var:-}" ]]; then echo "Set $var in $HERE/config.sh" >&2; exit 2; fi
done

EXPORTS_BUCKET="${BACKUP_PROJECT}-firestore-exports"
FILES_BUCKET="${BACKUP_PROJECT}-files"
BACKUP_SA_NAME="familyvault-backup"
BACKUP_SA="${BACKUP_SA_NAME}@${BACKUP_PROJECT}.iam.gserviceaccount.com"
SCHEDULER_JOB="familyvault-firestore-export"
TRANSFER_JOB="transferJobs/familyvault-files-nightly"

DRY_RUN="${DRY_RUN:-0}"

say()  { printf '\n\033[1m%s\033[0m\n' "$*"; }
warn() { printf '\033[33mWARNING:\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[31mERROR:\033[0m %s\n' "$*" >&2; exit 1; }

# Prints a command, then runs it (only prints it when DRY_RUN=1).
run() {
  printf '  $ %s\n' "$*" >&2
  if [[ "$DRY_RUN" != "1" ]]; then "$@"; fi
}

confirm() {
  local answer
  read -r -p "$1 [type yes] " answer
  [[ "$answer" == "yes" ]]
}

project_number() { gcloud projects describe "$1" --format='value(projectNumber)'; }

# Firestore location id of the live database (e.g. asia-south1, nam5).
db_location() { gcloud firestore databases describe --database='(default)' --project="$PROD_PROJECT" --format='value(locationId)'; }

# A Cloud Storage location that suits a Firestore location id.
bucket_location_for() {
  case "$1" in
    nam5|nam7) echo "US" ;;
    eur3) echo "EU" ;;
    *) echo "$1" ;;
  esac
}

# Newest export folder in the exports bucket (nightly or manual), e.g. gs://b/2026-12-12T20:30:00_12345
latest_export() {
  gcloud storage ls "gs://${EXPORTS_BUCKET}/**.overall_export_metadata" --project="$BACKUP_PROJECT" 2>/dev/null \
    | sed 's#/[^/]*\.overall_export_metadata$##' | sort | tail -n 1
}
