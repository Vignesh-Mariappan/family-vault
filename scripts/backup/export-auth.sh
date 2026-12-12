#!/usr/bin/env bash
# Backs up the sign-in accounts (Firebase Auth). Firestore exports don't include
# them, and every record is keyed by the account's uid: lose the accounts and
# a restored database belongs to nobody. Run it after setup, every month, and
# whenever someone joins the family.
#
#   bash scripts/backup/export-auth.sh
#
# Needs: `npm ci` (for the Firebase CLI) and `npx firebase login --no-localhost`.
# The export holds every member's email and Google account id, so it is
# encrypted (gpg, AES-256) before it leaves this machine. Keep the passphrase
# in a password manager that is NOT FamilyVault: if the vault is what you're
# restoring, a passphrase inside it is lost with it.
source "$(dirname "$0")/lib.sh"
command -v gpg >/dev/null || die "gpg is missing (Cloud Shell has it)."

umask 077
WORK="$(mktemp -d)"
trap 'shred -u "$WORK"/* 2>/dev/null; rm -rf "$WORK"' EXIT
STAMP="$(date -u +%Y-%m-%dT%H-%M-%SZ)"

say "Exporting accounts of $PROD_PROJECT"
npx --no-install firebase auth:export "$WORK/accounts.json" --format=json --project "$PROD_PROJECT"
COUNT="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).users.length)' "$WORK/accounts.json")"
echo "  $COUNT account(s)"
(( COUNT > 0 )) || die "the export is empty; not uploading it"

say "Encrypting (you'll be asked for the passphrase twice)"
gpg --symmetric --cipher-algo AES256 --output "$WORK/accounts.json.gpg" "$WORK/accounts.json"

DEST="gs://$EXPORTS_BUCKET/auth/accounts-$STAMP.json.gpg"
run gcloud storage cp "$WORK/accounts.json.gpg" "$DEST" --project="$BACKUP_PROJECT"
say "Done: $DEST ($COUNT accounts, kept ${AUTH_RETENTION_DAYS} days). The unencrypted copy is shredded."
