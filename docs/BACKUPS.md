# Backups

FamilyVault keeps everything in one Firebase project: the records in Firestore, and the files in Cloud Storage. This page covers how they're backed up, what the backups protect you from, how to restore, and what to check regularly.

**In one sentence:** every night a second, separate Google Cloud project, which nothing in the app can touch, pulls a copy of the database and of every file. Inside the app's own project, Firestore backups and Storage soft delete cover everyday mistakes.

Contents: [Architecture](#architecture) · [What protects you from what](#what-each-layer-protects-against) · [Who can do what](#who-can-read-or-delete-what) · [How long copies last](#retention) · [Cost](#monthly-cost) · [Setup](#setup-once) · [Daily check](#the-daily-check) · [Restores](#restores) · [Quarterly drill](#quarterly-restore-drill) · [Gaps](#what-the-backups-do-not-cover) · [Troubleshooting](#troubleshooting) · [Checked only on a real project](#checked-only-on-a-real-project)

In the commands below, replace these with your own values first (paste once into Cloud Shell):

```bash
MAIN=your-app-project-id                 # the Firebase project the app runs in
BACKUP=your-backup-project-id            # the separate backup project
MAIN_BUCKET=$MAIN.firebasestorage.app    # the app's bucket (older projects: $MAIN.appspot.com)
EXPORTS=$BACKUP-firestore-exports        # created by setup-offsite.sh
FILES=$BACKUP-files                      # created by setup-offsite.sh
```

---

## Architecture

```
            MAIN PROJECT (the app)                         BACKUP PROJECT (separate Google account)
 ┌──────────────────────────────────────────┐      ┌──────────────────────────────────────────────────┐
 │                                          │      │                                                  │
 │  Firestore (default) database            │      │  Cloud Scheduler, 02:00 India time               │
 │    users · families · vaults · households│◄─────┤    "export now" (an API call; it can only       │
 │    Layer 1: daily + weekly backups       │  ①   │     start an export, nothing else)               │
 │                                          │      │                                                  │
 │  Firestore's own export robot ───────────┼──②──►│  gs://BACKUP-firestore-exports/                  │
 │    (may only ADD files there)            │      │    one folder per night, kept 90 days            │
 │                                          │      │                                                  │
 │  Cloud Storage bucket                    │      │  Storage Transfer job, 03:00 India time          │
 │    documents/{uid}/ · household/{id}/    │◄─────┤    reads every file (read-only access)           │
 │    Layer 2: soft delete, 30 days         │  ③   │          │                                       │
 │                                          │      │          ▼                                       │
 └──────────────────────────────────────────┘      │  gs://BACKUP-files/files/                        │
                                                   │    same files; deleted/replaced ones kept 90 days│
                                                   │  Layer 3                                         │
                                                   └──────────────────────────────────────────────────┘
```

Which way the arrows go:

1. **① Backup → main.** The scheduler in the backup project asks the main project's Firestore to export. It may start an export and nothing else: it can't read your data, and it can't *import* (overwrite the live database).
2. **② Main → backup.** Firestore itself (Google's "Firestore service agent" for the main project) writes the export into the exports bucket. That's the **only** thing from the main project allowed into the backup project, and it can only **add** files: no delete, no overwrite.
3. **③ Backup → main.** The transfer job in the backup project **reads** the app's bucket and copies new and changed files. It writes only in the backup project.

**Why the backup project pulls.** Whoever controls the main project (a bug in the server code, a leaked service-account key, someone in your Google account) controls everything in it. If the main project *pushed* copies into the backup, it would need rights there, and those rights could be used to delete the copies. With a pull, the main project holds no such rights, so the off-site copy survives even if the main project is wiped or deleted. The backup project is owned by a different Google account so that losing one account doesn't lose both.

**Why two buckets, not `firestore/` and `files/` in one.** Cloud Scheduler sends the same request every night (it can't fill in a date), and Firestore refuses to export twice into the same folder. So each export goes to the bucket's top level, in a folder Firestore names after the export's start time in UTC, e.g. `2026-12-11T20:30:00_51234/`. Also, nothing official confirms that the transfer's "mirror deletions" option stays inside its `files/` folder. In a separate bucket it can never reach an export, whatever it does.

---

## What each layer protects against

| What happened | Layer 1: Firestore backups (main project) | Layer 2: soft delete (main project) | Layer 3: off-site copy (backup project) |
| --- | --- | --- | --- |
| **A bad bug** corrupts or deletes records | ✅ restore records from yesterday or a week back | – (files untouched) | ✅ last night's export, up to 90 nights back |
| **An accidental delete** of a document or file | ✅ the record | ✅ the file, up to 30 days | ✅ both, up to 90 days |
| **A wiped database or bucket** | ✅ the database | ✅ the files, up to 30 days | ✅ both |
| **The main project deleted** | ❌ gone with the project¹ | ❌ gone with the project¹ | ✅ untouched |
| **A compromised account or key** (your main Google account, the Vercel service-account key) | ❌ the attacker can delete these | ❌ the attacker can delete these | ✅ the main project has no rights that can delete or overwrite the backups |
| **Your backup account compromised** | ✅ untouched | ✅ untouched | ❌ the attacker owns the backups (why it must be a separate account with 2-step verification) |
| **A problem noticed too late** (after every retention window: about 4 months) | ❌ | ❌ | ❌ |

¹ Google keeps a deleted project for 30 days before erasing it, and an Owner can restore it from Cloud Console → *IAM & Admin → Manage resources → Pending deletion*. Don't count on that: an attacker who deleted it can also stop you restoring it.

The last row is why [the daily check](#the-daily-check) matters. A backup that quietly stopped working three months ago looks exactly like a healthy one until the day you need it.

---

## Who can read or delete what

**Main project** (unchanged by the backups except the three grants in bold):

| Who | Firestore | App's bucket |
| --- | --- | --- |
| Family members, through the app | their own records and their family's, as `firestore.rules` allows | their files, as `storage.rules` allows |
| The app's server functions (`FIREBASE_SERVICE_ACCOUNT` in Vercel) | everything (needed for membership changes) | everything |
| You (main account, Owner) | everything | everything |
| **Backup project's scheduler account** (`firestore-export-scheduler@BACKUP…`) | **start an export and read its progress. Can't read, change or import data** (custom role `familyVaultNightlyExporter`) | nothing |
| **Backup project's transfer agent** (`project-NNN@storage-transfer-service…`) | nothing | **read files and bucket details. Can't change or delete** |
| Firestore's export agent (Google-managed) | reads the database for exports and backups | nothing |

**Backup project:**

| Who | Exports bucket | Files bucket | Scheduler and transfer jobs |
| --- | --- | --- | --- |
| Your backup account (Owner) | everything | everything | everything |
| Main project's Firestore agent | **add** exports only (custom role `familyVaultExportWriter`: see the bucket, list and create objects). No delete, no overwrite | nothing | nothing |
| Transfer agent | nothing | create, replace and delete under `files/` (deletes just make old versions, kept 90 days) | – |
| Any other identity of the main project | **nothing** (`status.sh` checks this every day) | **nothing** | **nothing** |
| Your main account, *during setup only* | Owner, removed afterwards (see [Setup](#setup-once)) | | |
| Your main account, *afterwards*, optional | read-only, for the daily check | read-only | read-only |

Nobody, Owners included, can permanently erase a backup in one step: a deleted object stays in soft delete for 30 days. (An Owner *can* turn soft delete off first. That's why the owner must be a well-protected, separate account.)

---

## Retention

| Copy | Where | Kept |
| --- | --- | --- |
| Layer 1: daily Firestore backup | main project | 7 days |
| Layer 1: weekly Firestore backup (Sunday) | main project | 14 weeks (98 days, Firestore's maximum) |
| Layer 2: deleted file (soft delete) | app's bucket | 30 days |
| Layer 3: nightly database export | exports bucket | 90 days, then 30 days of soft delete |
| Layer 3: current files | files bucket | as long as they exist in the app |
| Layer 3: a file deleted or replaced in the app | files bucket, as an old version | 90 days, then 30 days of soft delete |

**The longest any deleted data survives: about 4 months.** A file deleted in the app is copied as an "old version" the next night (at most a day later), kept 90 days, removed by the lifecycle rule (Google runs it within about a day), then held 30 days in the backup bucket's soft delete: 1 + 90 + 1 + 30 ≈ 122 days. A deleted record is in every nightly export taken before it was deleted. The last of those is kept 90 days, removed a day later and soft-deleted for 30: again ≈ 122 days. Layer 1 (98 days at most) and Layer 2 (30 days) end sooner.

**For the privacy policy:**

> Deleted data may remain in backups for up to 4 months and is then permanently erased.

This matters for "delete my account" requests: deleting a vault in the app (Profile → Delete vault) removes it from the app at once, but its last copies stay in the backups for up to 4 months. That's normal and lawful when the policy says so. Don't promise immediate erasure.

> **If you change a retention number,** change it in `scripts/backup/lib.sh`, rerun the setup scripts, update the tables above, and redo the 4-month sum. If the sum goes past 4 months, change the privacy sentence (and the published privacy policy) in the same change.

*Why 90 days for exports and not 98?* With 98, the last export holding a deleted record would survive 98 + 1 + 30 = 129 days, past the 4 months the privacy sentence promises. Firestore's weekly backups (Layer 1) still reach back 14 weeks.

---

## Monthly cost

Assumptions (approximate Google list prices at the end of 2026; check the [pricing calculator](https://cloud.google.com/products/calculator) before relying on them):

* Cloud Storage, Standard class, in one region such as Mumbai (`asia-south1`): about **US$0.023 per GB per month**. Soft-deleted and old versions are billed like live data. A multi-region (`US`, `EU`) costs about 10–30% more.
* The Firestore database (records only, without files) is small: assume **10 MB**. 90 nightly exports ≈ 0.9 GB. 21 Firestore backups (7 daily + 14 weekly) ≈ 0.2 GB, billed at a similar rate.
* Each night's export reads every document once. A family has hundreds of documents, well inside Firestore's free 50,000 reads a day.
* About 10% of files are replaced or deleted within any 90 days (these stay as old versions).
* The transfer runs within one region: no network charge. Storage Transfer adds no fee for bucket-to-bucket copies; the per-file operation charges are fractions of a cent.
* Cloud Scheduler: the first 3 jobs per billing account are free. This is one.
* The backup buckets are in the same region as the app's bucket. If not, `setup-offsite.sh` warns you, and copying between regions costs about $0.01–0.08 per GB copied: a one-off for the first copy, then only for new files.

| Files in the app | Off-site copy of files (+10% old versions) | Exports + Firestore backups | Main bucket soft delete | **Total per month** |
| --- | --- | --- | --- | --- |
| 1 GB | 1.1 GB ≈ $0.03 | ≈ $0.03 | ≈ $0.00 | **≈ $0.06 (≈ ₹5)** |
| 10 GB | 11 GB ≈ $0.25 | ≈ $0.03 | ≈ $0.01 | **≈ $0.30 (≈ ₹25)** |
| 50 GB | 55 GB ≈ $1.27 | ≈ $0.03 | ≈ $0.05 | **≈ $1.35 (≈ ₹115)** |

In short, the backups cost about as much again as storing the files. Set a **budget alert** on the backup project's billing account (Billing → Budgets & alerts, e.g. ₹500/month), so a runaway cost or an unpaid card is noticed. If billing stops, Google suspends the project and eventually deletes it, backups included.

The main project must be on Firebase's **Blaze** (pay-as-you-go) plan; scheduled backups need it.

---

## Setup (once)

You need two Google accounts:

* **Main account**: your everyday account, Owner of the app's Firebase project.
* **Backup account**: a *new* Google account used only for this. Turn on **2-step verification** with a passkey or a security key (not SMS), and set a recovery phone and email. Don't use it for email or anything else, and don't sign into it on everyday devices. It owns the backup project **and its billing account**: if the main account could stop the billing, it could stop the backups.

Steps:

1. **Create the backup account** and turn on 2-step verification: [myaccount.google.com](https://myaccount.google.com) → Security → 2-Step Verification, then add a passkey or security key.
2. **As the backup account:** in [Cloud Console](https://console.cloud.google.com), create a project (e.g. `family-vault-backup`). Under Billing, create a billing account owned by this account and link it to the project. Add a budget alert. Note the **project id**.
3. **As the backup account:** IAM & Admin → IAM → **Grant access**: your main account, role **Owner**. This lets one Cloud Shell session set up both projects. It's temporary (step 6).
4. **As the main account:** open [Cloud Shell](https://shell.cloud.google.com) (top right of Cloud Console, `>_`). Get the scripts, either by cloning the repository (GitHub asks you to sign in; use a personal access token as the password):
   ```bash
   git clone https://github.com/vignesh-mariappan/family-vault.git && cd family-vault
   ```
   or with Cloud Shell's ⋮ → **Upload**, uploading the `scripts/backup` folder (keep the three `.sh` files and `lib.sh` together).
5. **Run the two setup scripts.** Each one shows its plan and asks before changing anything. Dry-run first:
   ```bash
   bash scripts/backup/setup-in-project.sh "$MAIN" --dry-run
   bash scripts/backup/setup-in-project.sh "$MAIN"
   bash scripts/backup/setup-offsite.sh "$MAIN" "$BACKUP" --dry-run
   bash scripts/backup/setup-offsite.sh "$MAIN" "$BACKUP"
   ```
   `setup-offsite.sh` ends by running one export and waiting for it (up to 15 minutes), then starts the first file copy and checks that no main-project identity has rights over the backups. Both scripts are safe to rerun: a second run changes nothing unless a setting has drifted, and then it fixes only that.
6. **As the backup account:** IAM & Admin → IAM → remove your main account's **Owner** role. For the daily check from your main account, give it read-only roles instead: **Viewer** and **Security Reviewer**. Neither can delete or change anything. (Or skip this and run the check as the backup account, which then needs Viewer on the main project.)
7. **The next morning:** `bash scripts/backup/status.sh "$MAIN" "$BACKUP"`. Every line should say `OK`.

To change the setup later (e.g. a retention number), temporarily make the main account an Owner of the backup project again, rerun step 5, and remove it again.

---

## The daily check

```bash
bash scripts/backup/status.sh "$MAIN" "$BACKUP"
```

It prints every layer and ends with `RESULT: OK`, or `RESULT: FAIL` and exit code 1 if:

* the newest Firestore backup or export is more than 36 hours old;
* the last file copy failed, is more than 36 hours old, couldn't copy some files, or **removed more than 10% of the backed-up files** (mirroring deletions also mirrors a wiped bucket. The removed files are still there as old versions for 90 days, so this is the moment to restore, not later);
* versioning, soft delete or public-access prevention is off on a backup bucket, or soft delete is off on the app's bucket;
* the scheduler job is paused or its last call failed;
* any identity of the main project has any role in the backup project other than the Firestore agent's add-only export role, or a backup bucket is public.

Run it every few days, and always after a release that touches Firestore or Storage.

---

## Restores

**First rule:** restores never write over the live database. You restore into a separate database, look, and copy back only what's missing. Anything written since the backup is kept.

Tell the family not to use the app while you restore, so nothing changes under you.

### (a) The whole Firestore database, from a scheduled backup

```bash
gcloud firestore backups list --project="$MAIN"            # pick a backup: its name ends in /backups/<ID>
gcloud firestore databases restore --project="$MAIN" \
  --source-backup="projects/$MAIN/locations/<LOCATION>/backups/<ID>" \
  --destination-database=restore-$(date +%Y%m%d)
gcloud firestore operations list --project="$MAIN" --database=restore-$(date +%Y%m%d)   # wait until done: true
```

The restored database sits next to `(default)`; the app doesn't see it. Look at it in Firebase console → Firestore (database picker at the top). Then choose:

* **Copy back (usually right).** Export the restored database and import it into `(default)`. The import overwrites every document that exists in the backup with the backup's version, brings back documents deleted since, and **leaves documents created since untouched**. Changes made since the backup *to those same documents* are lost; if that matters, use (b) for just the documents you need.
  ```bash
  gcloud storage buckets create "gs://$MAIN-restore-tmp" --project="$MAIN" --location=<the database's bucket location, e.g. asia-south1 or US>
  gcloud firestore export "gs://$MAIN-restore-tmp" --project="$MAIN" --database=restore-$(date +%Y%m%d)
  gcloud storage ls "gs://$MAIN-restore-tmp/"                          # the export folder
  gcloud firestore import "gs://$MAIN-restore-tmp/<FOLDER>" --project="$MAIN"   # into (default)
  ```
* **Switch over (last resort).** Make the backup *be* the live database: delete `(default)` and restore the backup under that name. Everything since the backup is lost, and the app is down in between. The app only talks to `(default)`, so pointing it at another database would need a code change.
  ```bash
  gcloud firestore databases delete --database='(default)' --project="$MAIN"
  gcloud firestore databases restore --project="$MAIN" --source-backup="projects/$MAIN/locations/<LOCATION>/backups/<ID>" --destination-database='(default)'
  ```
  Then paste `firestore.rules` into Firebase console → Firestore → Rules again and publish.

Clean up afterwards: `gcloud firestore databases delete --database=restore-YYYYMMDD --project="$MAIN"` and `gcloud storage rm -r "gs://$MAIN-restore-tmp"`.

### (b) One user's or one family's records only

1. **Get the old version into a side database**: either restore a scheduled backup as in (a), step 1, or load a nightly export (older ones, up to 90 days):
   ```bash
   gcloud storage ls "gs://$EXPORTS/"                                    # folders are named by start time, UTC
   gcloud storage buckets create "gs://$MAIN-restore-tmp" --project="$MAIN" --location=<as in (a)>
   gcloud storage cp -r "gs://$EXPORTS/<FOLDER>" "gs://$MAIN-restore-tmp/"   # needs read access to the backup project
   gcloud firestore databases create --database=restore-$(date +%Y%m%d) --location=<the database's location, e.g. asia-south1 or nam5> --project="$MAIN"
   gcloud firestore import "gs://$MAIN-restore-tmp/<FOLDER>" --database=restore-$(date +%Y%m%d) --project="$MAIN"
   ```
   (Copying the export into the main project means the backup bucket's permissions never change.)
2. **Find what you need.** A person's data is in `users/<uid>` (fields `documents`, `customCategories`) and `vaults/<uid>` (their password vault). A family's is in `families/<familyId>` and `households/<familyId>` (`documents`, `customCategories`). Find uids and family ids in Firebase console → Firestore → `users` (each record has `email` and `familyId`).
3. **Compare old with now**, so you know what you'd overwrite:
   ```bash
   RESTORE=restore-YYYYMMDD; DOC=users/<uid>; TOKEN=$(gcloud auth print-access-token)
   API=https://firestore.googleapis.com/v1/projects/$MAIN/databases
   curl -s -H "Authorization: Bearer $TOKEN" "$API/$RESTORE/documents/$DOC" > old.json
   curl -s -H "Authorization: Bearer $TOKEN" "$API/(default)/documents/$DOC" > now.json
   diff <(jq -S .fields.documents old.json) <(jq -S .fields.documents now.json)
   ```
4. **Write back only the fields you need.** `updateMask` limits the write to the named fields; everything else in the record, and every other record, is untouched. One category only: use the field path `documents.PERSONAL` (or a custom category id such as `documents.c_3f9a…`) in both places.
   ```bash
   jq '{fields: {documents: .fields.documents}}' old.json > patch.json
   curl -s -X PATCH -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d @patch.json \
     "$API/(default)/documents/$DOC?updateMask.fieldPaths=documents"
   ```
   * Never restore `role`, `familyId`, `email` or a family's `members`/`invites` this way. Membership only changes through the app (Profile), so the server keeps them consistent.
   * Restoring `vaults/<uid>` brings back the vault **as it was then**: it opens with the passphrase (or recovery key) the person had *at that time*, and loses passwords added since. Ask them first.
5. If the restored entries point to files that are gone, restore the files too ((c) or (d), to the **same path**), then check the links with (f).
6. Clean up as in (a).

### (c) A deleted file, from soft delete (within 30 days)

```bash
gcloud storage ls --soft-deleted --long "gs://$MAIN_BUCKET/documents/<uid>/**"     # or household/<familyId>/**
gcloud storage restore "gs://$MAIN_BUCKET/documents/<uid>/<category>/<docId>/<file>#<GENERATION>"
```

The file comes back at its old path. If the document's record was deleted as well, restore the record with (b). Then check the link with (f).

### (d) An older version of a file, from the backup bucket (up to 90 days)

In the backup bucket, each app path sits under `files/`: `documents/<uid>/…` is `gs://$FILES/files/documents/<uid>/…`.

```bash
gcloud storage ls --all-versions --long "gs://$FILES/files/documents/<uid>/**"    # each line ends in #<GENERATION>
gcloud storage cp "gs://$FILES/files/documents/<uid>/<category>/<docId>/<file>#<GENERATION>" \
                  "gs://$MAIN_BUCKET/documents/<uid>/<category>/<docId>/<file>"
```

This needs an account that can read the backup project and write the main one: temporarily make one account Owner of both, as during setup. If the version is older than 90 days but younger than 120, it's in the backup bucket's soft delete: `gcloud storage ls --soft-deleted --long "gs://$FILES/files/…"`, then `gcloud storage restore "gs://$FILES/files/…#<GENERATION>"`, then copy as above. Then check the link with (f).

**Many files after a wipe:** if `status.sh` reported a mass removal, the deleted files are the newest old versions. First pause the nightly copy, so it doesn't keep copying the damage, then restore before they expire:
```bash
gcloud transfer jobs update familyvault-files-nightly --status=disabled --project="$BACKUP"   # resume afterwards: --status=enabled
gcloud storage rsync -r "gs://$FILES/files" "gs://$MAIN_BUCKET"    # copies back what's still live in the backup (never deletes)
gcloud storage ls --all-versions "gs://$FILES/files/**" > versions.txt                  # the deleted ones: pick each path's newest generation
```
Then copy each chosen `…#<GENERATION>` back with `gcloud storage cp` as above. For more than a handful, ask for a small script. This is the step to rehearse once in a drill.

### (e) Everything, from the off-site project into a fresh project

For when the main project is gone. Budget a day.

1. Create a new Firebase project (call it `NEW`), upgrade it to Blaze, create the Firestore `(default)` database **in the same location**, and open Storage to create its bucket. Turn on Google sign-in.
2. **Database:**
   ```bash
   NEW=new-project-id
   gcloud storage buckets create "gs://$NEW-restore-tmp" --project="$NEW" --location=<same as before>
   gcloud storage ls "gs://$EXPORTS/"                                       # newest folder
   gcloud storage cp -r "gs://$EXPORTS/<FOLDER>" "gs://$NEW-restore-tmp/"
   gcloud firestore import "gs://$NEW-restore-tmp/<FOLDER>" --project="$NEW"
   ```
3. **Files:** `gcloud storage rsync -r "gs://$FILES/files" "gs://$NEW.firebasestorage.app"`
4. **Sign-in accounts:** see [What the backups do not cover](#what-the-backups-do-not-cover). Import the latest `auth-users.json` with `npx firebase-tools auth:import auth-users.json --project "$NEW"`, so everyone keeps their user id and finds their data.
5. **Rules and settings:** paste `firestore.rules` and `storage.rules` into the new project; add your domain to Authentication → Settings → Authorized domains; update the OAuth client (README, "Install on your phone"); in Vercel, set every `VITE_FIREBASE_*` variable and a new `FIREBASE_SERVICE_ACCOUNT` for the new project, then redeploy.
6. **Links:** every saved file link names the *old* bucket, so every file link is broken even though the files and their tokens are back. They need rewriting from `…/b/<old bucket>/o/…` to the new bucket. The app has no tool for that yet (see the gaps below).
7. Run `setup-in-project.sh` and `setup-offsite.sh` for the new project, with a **new** backup project or the same one.

### (f) After any file restore: check the download link

Each saved link carries a token (`…?alt=media&token=<TOKEN>`) that must match the file's `firebaseStorageDownloadTokens` metadata.

1. Find the saved link: Firebase console → Firestore → `users/<uid>` (or `households/<familyId>`) → `documents` → the document → `files` → `url`.
2. Check it:
   ```bash
   curl -s -o /dev/null -w "%{http_code}\n" "<saved url>"     # 200 = the link works
   gcloud storage objects describe "gs://$MAIN_BUCKET/<path>" --format="value(custom_fields.firebaseStorageDownloadTokens)"
   ```
3. If it doesn't work (403/404, or the token differs), give the file a **new** token and save the new link:
   ```bash
   NEW_TOKEN=$(cat /proc/sys/kernel/random/uuid)
   gcloud storage objects update "gs://$MAIN_BUCKET/<path>" --update-custom-metadata=firebaseStorageDownloadTokens="$NEW_TOKEN"
   echo "https://firebasestorage.googleapis.com/v0/b/$MAIN_BUCKET/o/$(jq -rn --arg p '<path>' '$p|@uri')?alt=media&token=$NEW_TOKEN"
   ```
   Paste the printed link into that file's `url` field in the Firebase console.

**Always use a new token after restoring from the backup project, even when the old link works.** When someone is removed or leaves a family, the app gives every file a new token, so the links they saw stop working. That only changes the file's *metadata*, so the nightly copy doesn't pick it up, and the backup keeps the token from when the file was first copied. A file restored from the backup can therefore carry a token the removed person still has. A file restored from soft delete (c) has the same problem if someone left after it was deleted.

The app's own version of this fix is `revokeFileLinks` → `replaceDownloadToken` in `api/membership.ts`: for every file of a vault it sets a new token (clearing the old one first) and rewrites the saved URLs in one transaction. It runs on every remove and leave, and covers files restored before that moment. There's no button to run it on its own. Use the commands above per file, and ask for a small runner around `revokeFileLinks` before you need it for hundreds of files.

---

## Quarterly restore drill

An untested backup isn't a backup. Every three months (put it in your calendar), with a **test account** that's a member of your family:

- [ ] `status.sh` says `RESULT: OK`.
- [ ] Upload a test document with a file as the test account. Wait for the next night (so it's in the backups), then delete it in the app.
- [ ] **(b)** Restore the test account's `documents` field from last night's **export** (not a scheduled backup) into `(default)`. The document is back in the app.
- [ ] **(d)** Restore its file from the **backup bucket** to its old path.
- [ ] **(f)** Give it a new token, save the new link, and open the document in the app: ✅ the file opens. Open the *old* link in a private window: ✅ it fails.
- [ ] Note how long it took and anything that surprised you, at the bottom of this file.
- [ ] Export the sign-in accounts (next section) and replace last quarter's copy.
- [ ] Check that every Firestore collection and Storage folder the app uses is in the backups: compare `docs/firestore-data-model.txt` with this page.
- [ ] Clean up the restore database and temporary bucket.
- [ ] Once a year, also rehearse (a) "copy back" into a scratch project.

---

## What the backups do not cover

* **Sign-in accounts (Firebase Authentication).** User ids come from Firebase Auth, and every record is keyed by them. A new project gives the same Google accounts **new** ids, so restored data wouldn't line up with the people signing in. Firebase has no scheduled Auth backup. Export the accounts by hand each quarter (drill checklist) and keep the file in the backup project:
  ```bash
  npx firebase-tools auth:export auth-users.json --format=json --project "$MAIN"
  gcloud storage cp auth-users.json "gs://$EXPORTS/auth/auth-users-$(date +%F).json" && rm auth-users.json
  ```
  The file holds names and emails, so keep it nowhere else. The exports bucket deletes it after 90 days, so the quarterly refresh keeps one current. (Without it, the records still hold each person's `email`, so ids could be re-mapped by hand. Slow, but possible.)
* **Configuration:** security rules (in this repository: `firestore.rules`, `storage.rules`), Vercel environment variables, the OAuth client, authorized domains. Keep a private note of the Vercel variable *names* and where each value comes from.
* **Saved file links after moving to a new project** (restore (e), step 6). A rewrite tool doesn't exist yet.
* **Anything noticed after its retention window** (about 4 months at most).
* **The backup project itself**, if its owner account is lost. Keep its recovery options current.

---

## Troubleshooting

| Symptom (in `status.sh` or the setup output) | What to do |
| --- | --- |
| `the last export call failed (code 7 …)` | The scheduler's account lacks a permission in the main project. Rerun `setup-offsite.sh` (it repairs grants). If it persists, `gcloud firestore operations list --project="$MAIN"` shows Firestore's own error. |
| Export call fails with "API has not been used in project …BACKUP…" | Calls made by the scheduler's account count against the backup project, so the Firestore API must be on there. `setup-offsite.sh` turns it on; rerun it. |
| No export, and `gcloud firestore operations list` says `PERMISSION_DENIED` on the bucket | The Firestore agent needs one more permission on the exports bucket. Add it (e.g. `storage.objects.get`) to `EXPORT_WRITER_PERMS` in `scripts/backup/lib.sh` and rerun `setup-offsite.sh`. **Never add `storage.objects.delete` or `storage.objects.update`**: those would let the main project erase or overwrite exports, and `status.sh` will fail. |
| `last run FAILED … PERMISSION_DENIED` (transfer) | New grants can take a few minutes. Wait, then `gcloud transfer jobs run familyvault-files-nightly --project="$BACKUP"`. Still failing: rerun `setup-offsite.sh`. |
| `the last run removed N files from the backup` | Check whether someone really deleted that much. If not, restore now: (d), "Many files after a wipe". The old versions expire 90 days after removal. |
| `main-project identity … has … on …` | Someone gave the main project a role in the backup project. As the backup account, remove it (IAM, or the bucket's Permissions tab). |
| `versioning is OFF` / `soft delete is OFF` | Rerun `setup-offsite.sh` (or `setup-in-project.sh` for the app's bucket); it puts the settings back. Then find out who turned it off. |
| `transfer job … was deleted, and Storage Transfer never reuses a job name` | Change `TRANSFER_JOB` in `scripts/backup/lib.sh` and rerun `setup-offsite.sh`. |
| Setup says `can't administer project …` | Make the account an Owner of that project (setup step 3) and rerun. |

---

## Checked only on a real project

The scripts are tested (`src/__tests__/backup.scripts.test.ts`) with a fake `gcloud`. Those tests cover arguments, `--dry-run`, the exact commands planned, idempotency, drift repair, and every `status.sh` failure. A fake can't prove what Google's services accept, so confirm these on the first real run (the setup's test export and the next morning's `status.sh` cover most of them):

1. The Firestore agent can export with only `storage.buckets.get`, `storage.objects.create`, `storage.objects.list` on the exports bucket. (Google's docs only say "grant access"; the setup's test export proves it.)
2. The scheduler's account can start exports with the custom role (`datastore.databases.export` and friends) instead of `roles/datastore.importExportAdmin`, and the Firestore API must be enabled in the backup project for its calls.
3. The bucket location: the scripts only accept the database's own location (US for `nam5`, EU for `eur3`). Google's guide says to put the export bucket near or in the database's location; it doesn't say what else is refused.
4. Download tokens survive the transfer, `gcloud storage cp`/`rsync` from the backup, and soft-delete restore. Google documents that bucket-to-bucket transfers keep custom metadata. Check once with (f) during the first drill.
5. The JSON field names `status.sh` reads from `gcloud` (`soft_delete_policy.retentionDurationSeconds`, `versioning_enabled`, `lifecycle_config`, transfer `counters`, scheduler `status`). A wrong one shows up as a FAIL on a healthy setup.
6. The permission check (`testIamPermissions` via `curl`) works from Cloud Shell. If it refuses wrongly, `--skip-permission-check` skips it.
7. The read-only roles in setup step 6 (Viewer + Security Reviewer) are enough for `status.sh`.
