#!/usr/bin/env bash
# Layers 1 and 2 of the FamilyVault backups, inside the main project:
#   Layer 1: Firestore scheduled backups of the (default) database
#            (daily kept 7 days, weekly kept 14 weeks).
#   Layer 2: soft delete on the app's Storage bucket (30 days).
# Safe to run again: it only changes what is missing or different.
# See docs/BACKUPS.md.
set -euo pipefail

# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

usage() {
  cat <<EOF
Usage: setup-in-project.sh PROJECT_ID [--main-bucket=NAME] [--dry-run] [--yes]

  PROJECT_ID           the Firebase project the app runs in
  --main-bucket=NAME   the app's Storage bucket, if it isn't
                       PROJECT_ID.firebasestorage.app or PROJECT_ID.appspot.com
  --dry-run            print every command; run nothing
  --yes                apply without asking
  --skip-permission-check
                       don't check Owner-level permissions first
EOF
}

parse_args "$@"
((${#POSITIONAL[@]} <= 1)) || usage_error "too many arguments: ${POSITIONAL[*]}"
PROJECT=${POSITIONAL[0]:-}
require_project_arg PROJECT_ID "$PROJECT"
require_tools

printf 'FamilyVault backups, Layers 1 and 2, in project %s\n' "$PROJECT"
((DRY_RUN)) && printf '(dry run: commands are printed, nothing is run)\n'
printf '\nChecking what exists...\n'

ACCOUNT=$(caller_account)
note "  Signed in as $ACCOUNT"
project_number "$PROJECT" >/dev/null
check_permissions "$PROJECT" \
  serviceusage.services.enable datastore.backupSchedules.create datastore.backupSchedules.update \
  datastore.backupSchedules.list storage.buckets.get storage.buckets.update

ensure_apis "$PROJECT" firestore.googleapis.com storage.googleapis.com

DB_LOCATION=$(firestore_location "$PROJECT")
note "  Firestore (default) database: $DB_LOCATION"
BUCKET=$(resolve_main_bucket "$PROJECT")
note "  App bucket: gs://$BUCKET"

# ------------------------------------------------------------------ Layer 1 ---
# Firestore allows one daily and one weekly schedule per database. Retention is
# the only thing `schedules update` can change; a weekly schedule on another
# day is kept (Firestore picks the time of day itself).

schedules=$(read_cmd gcloud firestore backups schedules list --database='(default)' --project="$PROJECT" --format=json) || schedules="[]"

ensure_schedule() {
  local kind=$1 days=$2 id="" have=""
  [[ "$schedules" == "[]" ]] || id=$(jq -r --arg k "${kind}Recurrence" '[.[] | select(has($k))][0].name // "" | split("/") | last' <<<"$schedules")
  [[ -z "$id" ]] || have=$(jq -r --arg k "${kind}Recurrence" '[.[] | select(has($k))][0].retention // ""' <<<"$schedules")
  if [[ -z "$id" ]]; then
    if [[ "$kind" == daily ]]; then
      plan "Layer 1: daily Firestore backup of (default), kept ${days} days" \
        gcloud firestore backups schedules create --database='(default)' --project="$PROJECT" --recurrence=daily --retention="${days}d"
    else
      plan "Layer 1: weekly Firestore backup of (default) on Sundays, kept ${days} days (14 weeks)" \
        gcloud firestore backups schedules create --database='(default)' --project="$PROJECT" --recurrence=weekly --day-of-week=SUN --retention="${days}d"
    fi
  elif [[ "$have" != "$((days * 86400))s" ]]; then
    plan "Layer 1: keep $kind backups ${days} days (now: ${have:-unknown})" \
      gcloud firestore backups schedules update --database='(default)' --project="$PROJECT" --backup-schedule="$id" --retention="${days}d"
  fi
}
ensure_schedule daily "$DAILY_BACKUP_DAYS"
ensure_schedule weekly "$WEEKLY_BACKUP_DAYS"

# ------------------------------------------------------------------ Layer 2 ---

ensure_soft_delete "$BUCKET"

confirm_and_apply

printf '\nBackup schedules now:\n'
if ((DRY_RUN)); then
  printf '  %s\n' "$(quote gcloud firestore backups schedules list --database='(default)' --project="$PROJECT")"
  printf '\nSoft-delete policy of gs://%s now:\n  %s\n' "$BUCKET" \
    "$(quote gcloud storage buckets describe "gs://${BUCKET}" --format='yaml(soft_delete_policy)')"
else
  gcloud firestore backups schedules list --database='(default)' --project="$PROJECT" \
    --format='table(name.basename():label=SCHEDULE,dailyRecurrence.yesno(yes=daily,no=""):label=DAILY,weeklyRecurrence.day:label=WEEKLY,retention)'
  printf '\nSoft-delete policy of gs://%s now:\n' "$BUCKET"
  gcloud storage buckets describe "gs://${BUCKET}" --format='yaml(soft_delete_policy)'
fi
printf '\nNext: scripts/backup/setup-offsite.sh %s <BACKUP_PROJECT_ID>\n' "$PROJECT"
