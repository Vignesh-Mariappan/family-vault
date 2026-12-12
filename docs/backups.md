# Backups and restore

FamilyVault holds families' passports, medical records and deeds. Until this
was set up, nothing backed it up: one bad migration, one wrong `deleteFiles`
prefix, or one compromised Google account, and it was gone. This page is the
design, what it costs, how to restore, and the monthly drill. The scripts are
in [`scripts/backup/`](../scripts/backup).

## Where the data lives

| What | Where | Backed up by |
| --- | --- | --- |
| Records: `users`, `families`, `households`, `vaults` (and anything added later) | Firestore `(default)` database of the Firebase project | PITR (7 days) + nightly export |
| Files: `documents/{uid}/…`, `household/{familyId}/…` | The Firebase Storage bucket (`VITE_FIREBASE_STORAGE_BUCKET`) | Nightly mirror with 30 days of history; the live bucket's own soft delete |
| Sign-in accounts (uid ↔ Google account) | Firebase Auth | `export-auth.sh`, by hand, encrypted |
| Security rules | `firestore.rules`, `storage.rules` in this repo | Git |
| Code | This GitHub repo | Git (keep a local clone) |
| Config and secrets: `VITE_FIREBASE_*`, `FIREBASE_SERVICE_ACCOUNT`, `GMAIL_APP_PASSWORD`, `APP_URL` | Vercel project settings | Not backed up on purpose: all can be re-issued (runbook C) |
| OAuth client redirect URI, Auth authorized domains, bucket CORS (`cors.json`) | Google Cloud / Firebase console | Written down in runbook C |

Every record is keyed by the Auth uid, and every file is reached through a
download URL saved in a record (bucket + path + token). That is why restoring
any one of the three parts alone isn't enough, and why every restore ends with
`relink.ts`.

## What runs

All backups go to a **separate Google Cloud project** (`BACKUP_PROJECT`), so
deleting, breaking or misconfiguring the live project doesn't touch them.

| Layer | When | Kept | Restores |
| --- | --- | --- | --- |
| Firestore point-in-time recovery (PITR) + delete protection, live project | Always | 7 days, every minute | Records as they were at any minute of the last week |
| Firestore export → `gs://<backup>-firestore-exports/` | 02:00 IST nightly (Cloud Scheduler calls the export API; no code runs) | 35 days; nothing younger than 7 days can be deleted, even by an Owner | All records |
| Files mirror → `gs://<backup>-files/` | 02:30 IST nightly (Storage Transfer Service), after the export so it covers every file the records point at | Current files, plus deleted or replaced ones for 30 days, plus 7 days of soft delete | All files |
| Auth export → `gs://<backup>-firestore-exports/auth/`, gpg-encrypted | By hand: after setup, monthly, whenever someone joins | 400 days | Sign-in accounts with their uids |
| Alert (if `ALERT_EMAIL` is set) | On a failed scheduler call or file copy | | |

`backup-now.sh` takes an extra backup on demand (with PITR on, the export is
one consistent minute). Run it before any data migration.

## What this does NOT cover (read this)

1. **Backups are not end-to-end encrypted.** Google encrypts them at rest, but
   anyone who can read the backup project reads every document in the clear,
   exactly as in the live project. Backups don't make the app less private;
   they double the places to protect. Password-vault entries are the
   exception: they are encrypted in the browser, so their backups are too.
2. **The exports contain live links.** Each file's download URL (with its
   token) is in the records, so whoever can read the exports bucket can
   download every *live* file, bypassing the security rules. Treat the exports
   bucket like the files themselves. Grant nobody else access to the backup project.
3. **Legacy passwords are effectively plain text in backups.** `users/*.passwords`
   and `households/*.passwords` are encrypted with `VITE_ENCRYPTION_KEY`, which
   is in the public JS bundle. They disappear from the live database as members
   unlock their vaults (and an Admin retires the Household list), but stay in
   backups for 35 days after that. Finish that migration.
4. **One Google account owns both projects.** Separate projects protect against
   mistakes and a deleted or broken live project, not against someone who takes
   over your Google account. Protect it with 2-Step Verification and a security
   key; consider a second Owner account kept offline. The 7-day lock means even
   a hijacked Owner can't delete fresh exports, but deleting the whole backup
   project is still possible (Google keeps a deleted project 30 days).
5. **Sign-in accounts are backed up by hand.** If you forget `export-auth.sh`
   after someone joins, a total-loss restore can't give that person their old
   uid, and their records won't open for them. `status.sh` shows the date of
   the newest Auth export.
6. **Same region by default.** The buckets sit where the Firestore database is,
   so this protects against mistakes, not a regional outage. To keep a copy in
   another region, set `BACKUP_LOCATION`; cross-region copies within Asia cost
   about $0.08/GB, and the first export from `setup.sh` shows whether Firestore
   accepts that bucket.
7. **A nightly export that starts and then fails isn't alerted.** The alert
   covers the scheduler call and the file copy; `status.sh` catches the rest.
   Run it weekly, or after a missed alert.
8. **A restore changes every file link.** `relink.ts` gives every file a new
   token; links copied out of the app before the restore stop working. That is
   the point (see `relink.ts`), but expect it.
9. **Nightly exports aren't one instant**, unlike `backup-now.sh` with PITR.
   For a family-sized database the export takes seconds, so the risk is small.
10. **Not yet run against the real projects.** `verify.ts` and `relink.ts` are
    tested against the Firebase emulators and in unit tests; the gcloud steps
    are checked by a dry run only. The first `setup.sh`, `status.sh` and
    `restore-drill.sh` are the real test.

## What it costs

List prices in USD for a single region (check the pricing pages; India
regions can differ slightly). The live project and the backup project both
need billing on (the Blaze plan): Firestore exports require it.

| Item | Price | For a family |
| --- | --- | --- |
| PITR | ≈ $0.15 per GB of database per month, no free tier | The database is a few MB: under $0.01/month |
| Nightly export | 1 document read per document (free quota: 50,000 reads/day) | Free |
| Backup storage (Standard, single region) | ≈ $0.02 per GB per month | Files size × ~1.1 (30 days of history) + tiny exports. 5 GB of files ≈ $0.11/month |
| Storage Transfer Service, bucket to bucket | No transfer fee; $0.005 per 1,000 new or changed files copied; free within one region | Cents |
| Cloud Scheduler | 3 jobs free per billing account, then $0.10 per job per month | Free |
| Restore drill | 1 write per document imported ($0.09 per 100,000; named databases get no free quota) | Cents |
| Full restore | ≈ $0.20 per GB for a PITR restore or clone; import writes as above | Under $1 |
| Alert | Cloud Monitoring may charge a small monthly fee per alert condition: check before setting `ALERT_EMAIL` | Small |

Set a budget alert on the backup project's billing (Billing → Budgets) at, say,
$5/month, so a mistake (a loop writing files) shows up on your phone, not your bill.

## Turn it on

Run these in [Cloud Shell](https://shell.cloud.google.com), signed in as the
Owner of the live project.

1. **Create the backup project** (console → New project), e.g.
   `<your-project>-backup`, and link your billing account to it
   (Billing → Link a billing account). Add a budget alert.
2. **Check the live bucket keeps deleted files**:
   `gcloud storage buckets describe gs://<live-bucket> --format='value(soft_delete_policy)'`
   should show a retention of 7 days (604800s), the default for newer buckets.
   If it's empty: `gcloud storage buckets update gs://<live-bucket> --soft-delete-duration=7d`.
3. **Configure**: `git clone` this repo, `npm ci`,
   `cp scripts/backup/config.example.sh scripts/backup/config.sh` and fill it in.
4. **Dry run**: `DRY_RUN=1 bash scripts/backup/setup.sh` prints every command
   without changing anything. Read it.
5. **Set up**: `bash scripts/backup/setup.sh`. It asks before changing the live
   project (PITR and delete protection) and starts the first backup.
6. **Check**: 10 minutes later, `bash scripts/backup/status.sh`.
7. **Accounts**: `npx firebase login --no-localhost`, then
   `bash scripts/backup/export-auth.sh`. Store the passphrase in a password
   manager that is **not** FamilyVault.
8. **Prove it**: `bash scripts/backup/restore-drill.sh` must end with `RESULT: PASS`.

## Restore runbooks

Before any restore into the live project: tell the family not to use the app
until you're done, and run `backup-now.sh` first so the restore itself can be
undone. Scripts need `npm ci` and Node 22.18+ (`node --version`; in Cloud
Shell, `nvm install 22` if older).

### A. One document or file deleted by mistake

1. **Get the record back.**
   * Last 7 days: clone the database at a minute before the deletion (UTC):
     `gcloud firestore databases clone --source-database='projects/<live>/databases/(default)' --snapshot-time=2026-12-12T10:05:00Z --destination-database=recover-1212 --project=<live>`
   * Older: `bash scripts/backup/restore-drill.sh gs://<backup>-firestore-exports/<folder>` and answer "no" to deleting the database.
   * In the Firebase console, open that database, find `users/<uid>` (or
     `households/<familyId>`) → `documents.<CATEGORY>`, and copy the entry back
     into the same array in the live `(default)` database.
2. **Get the files back** (paths are in the entry's `url`s):
   * Last 7 days, from the live bucket's soft delete:
     `gcloud storage ls --soft-deleted gs://<live-bucket>/documents/<uid>/<CAT>/<docId>/` then
     `gcloud storage restore gs://<live-bucket>/<path>#<generation>`.
   * Up to 30 days, from the mirror's history:
     `gcloud storage ls -a gs://<backup>-files/documents/<uid>/<CAT>/<docId>/` then
     `gcloud storage cp 'gs://<backup>-files/<path>#<generation>' gs://<live-bucket>/<path>`.
3. **Relink that vault**: `node scripts/backup/relink.ts --project <live> --bucket <live-bucket> --vault users/<uid>`,
   check the dry run, then again with `--apply`.
4. Delete the clone: `gcloud firestore databases delete --database=recover-1212 --project=<live>`.

### B. Bad deploy or bug damaged many records (last 7 days)

1. Find the last good minute (UTC) from Vercel's deployment times or Firestore's usage graph.
2. Export the live database as it was then:
   `gcloud firestore export gs://<backup>-firestore-exports/<that time>_pitr --snapshot-time=<time> --project=<live>`.
3. Check it: `bash scripts/backup/restore-drill.sh gs://<backup>-firestore-exports/<that time>_pitr`.
4. Import it into the live database: `gcloud firestore import gs://<backup>-firestore-exports/<that time>_pitr --project=<live>`.
   Import **overwrites** every document that exists in the export and **keeps**
   documents created since. Because each member's documents live in one
   `users/{uid}` record, anything they changed after that minute is lost.
5. `node scripts/backup/relink.ts --project <live> --bucket <live-bucket>`, then `--apply`.
6. `node scripts/backup/verify.ts --project <live> --bucket <live-bucket>` → `RESULT: PASS`.

Older than 7 days: same, with a nightly export folder in steps 3 and 4.

### C. The live project is gone or compromised

0. **Deleted?** `gcloud projects undelete <live>` works for 30 days and brings
   everything back. Try that first. **Compromised?** Rotate the service-account
   key (README → Membership changes) and the Gmail app password before anything else.
1. New Firebase project, Blaze plan. Create Firestore `(default)` in the **same
   location** as before, Storage (default bucket), and turn on Google sign-in.
2. Let the new project's Firestore read the backups:
   `gcloud storage buckets add-iam-policy-binding gs://<backup>-firestore-exports --member=serviceAccount:service-<NEW_NUMBER>@gcp-sa-firestore.iam.gserviceaccount.com --role=roles/storage.objectViewer`
3. Records: `gcloud firestore import gs://<backup>-firestore-exports/<newest folder> --project=<new>`.
4. Files: `gcloud storage rsync -r gs://<backup>-files gs://<new-bucket>`.
5. Accounts: `gcloud storage cp gs://<backup>-firestore-exports/auth/<newest> .`,
   `gpg -d <file> > accounts.json`, `npx firebase auth:import accounts.json --project <new>`,
   then `shred -u accounts.json`.
6. Links: `node scripts/backup/relink.ts --project <new> --bucket <new-bucket>`, then `--apply`.
7. `node scripts/backup/verify.ts --project <new> --bucket <new-bucket>` → `RESULT: PASS`.
8. Rules: `npx firebase deploy --only firestore:rules,storage --project <new>`
   (and accept the console's prompt letting Storage rules read Firestore).
9. CORS: `gcloud storage buckets update gs://<new-bucket> --cors-file=cors.json`.
10. Vercel: new `VITE_FIREBASE_*` values (Project settings → Your apps), a new
    `FIREBASE_SERVICE_ACCOUNT` key, then redeploy.
11. Sign-in: add your domain to Auth → Settings → Authorized domains, and
    `https://<domain>/__/auth/handler` to the OAuth client's redirect URIs (README → PWA).
12. Sign in as each member to check. Then point `scripts/backup/config.sh` at
    the new project and run `setup.sh` again.

## Monthly restore drill (15 minutes)

A backup nobody has restored is a hope, not a backup.

- [ ] `bash scripts/backup/status.sh` says all backups are current.
- [ ] `bash scripts/backup/restore-drill.sh` ends with `RESULT: PASS`. Note the import time: that's how long the database part of a real restore takes.
- [ ] Copy one file you know from the mirror and open it: `gcloud storage cp gs://<backup>-files/<path> .`
- [ ] Decrypt the newest Auth export (`gpg -d <file> | head -c 300`): the passphrase still works and the account count matches the family.
- [ ] After someone joined since last month: `export-auth.sh` was run.
- [ ] Every 3 months: rehearse runbook C into a throwaway project, to the point of signing in. It's the only test of the rules, Auth and Vercel steps. Then delete that project.

Drill results are kept in `gs://<backup>-firestore-exports/drills/`.

## When the app changes

* A new collection or Storage folder is backed up automatically (the export
  takes the whole database, the mirror the whole bucket).
* A new place that saves file URLs, outside `documents.<category>[].files[].url`
  of `users/*` and `households/*`, must be added to `scripts/backup/files.ts`
  and `admin.ts` (`listVaults`), or restores will leave its links broken.
* Moving documents to subcollections (PLAN.md) changes `listVaults` too.
