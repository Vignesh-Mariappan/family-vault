# FamilyVault backup settings. Copy to config.sh (git-ignored) and fill in:
#   cp scripts/backup/config.example.sh scripts/backup/config.sh
# Nothing here is secret, but keep project ids out of public issues anyway.

# The live Firebase project: VITE_FIREBASE_PROJECT_ID in Vercel.
PROD_PROJECT=""
# The live Storage bucket: VITE_FIREBASE_STORAGE_BUCKET, e.g. <project>.firebasestorage.app
PROD_BUCKET=""

# A SEPARATE Google Cloud project that holds only backups, with billing on.
# Create it yourself first (docs/backups.md, step 1), e.g. "<project>-backup".
BACKUP_PROJECT=""

# Where backups are stored. Empty: the bucket location that matches the live
# Firestore database (asia-south1 stays asia-south1, nam5 becomes US, eur3 EU).
BACKUP_LOCATION=""

# Region for the Cloud Scheduler job that starts the nightly export.
SCHEDULER_REGION="asia-south1"
TIME_ZONE="Asia/Kolkata"
# Firestore export at 02:00, file copy at 02:30 (local time above): records first,
# so the files copied afterwards always include every file a record points at.
EXPORT_CRON="0 2 * * *"
FILES_COPY_TIME_UTC="21:00"   # 02:30 IST

# How long backups are kept.
EXPORT_RETENTION_DAYS=35      # nightly and manual Firestore exports
EXPORT_LOCK_DAYS=7            # nobody (you included) can delete an export younger than this
FILES_HISTORY_DAYS=30         # deleted or replaced files stay recoverable this long
AUTH_RETENTION_DAYS=400       # encrypted sign-in exports (made by hand, see export-auth.sh)

# Optional: an address that gets an email when a nightly job fails.
ALERT_EMAIL=""
