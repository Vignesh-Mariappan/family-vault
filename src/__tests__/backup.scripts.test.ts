// The backup scripts (scripts/backup/*.sh) are run for real with bash, with
// `gcloud` and `curl` replaced on PATH by scripts/backup/test/fake-gcloud.cjs.
// Nothing here reaches Google. What the fake can't show (the real API's
// output shapes and permissions) is listed in docs/BACKUPS.md, "Checked only
// on a real project".
import { spawn } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPTS = resolve(__dirname, "../../scripts/backup");
const FAKE = join(SCRIPTS, "test/fake-gcloud.cjs");

const MAIN = "main-proj";
const BACKUP = "fv-backup-proj";
const MAIN_NUMBER = "111111111111";
const BACKUP_NUMBER = "222222222222";
const MAIN_BUCKET = `${MAIN}.firebasestorage.app`;
const EXPORTS = `${BACKUP}-firestore-exports`;
const FILES = `${BACKUP}-files`;
const FS_AGENT = `service-${MAIN_NUMBER}@gcp-sa-firestore.iam.gserviceaccount.com`;
const STS_AGENT = `project-${BACKUP_NUMBER}@storage-transfer-service.iam.gserviceaccount.com`;
const SCHED_SA = `firestore-export-scheduler@${BACKUP}.iam.gserviceaccount.com`;
const EXPORT_URI = `https://firestore.googleapis.com/v1/projects/${MAIN}/databases/(default):exportDocuments`;
const DAY = 86_400;

type State = Record<string, unknown>;
type Call = { tool: string; args: string[] };

/** The calls that change something (everything the fake doesn't answer as a read). */
const READS = [
  /^config get-value/, /^auth print-access-token/, /^projects describe/, /^projects get-iam-policy/, /^services list/,
  /^firestore databases describe/, /^firestore backups (schedules )?list/, /^storage buckets (describe|get-iam-policy)/,
  /^storage ls/, /^iam roles describe/, /^iam service-accounts describe/, /^scheduler jobs describe/,
  /^transfer (jobs describe|operations list)/,
];

/**
 * Runs a script in its own temporary folder (so tests can run concurrently),
 * with gcloud/curl/gsutil on PATH replaced by the fake. With no state, any
 * call to them fails the fake (exit 97).
 */
async function run(script: string, args: string[], state?: State) {
  // At most two scripts at a time: each spawns dozens of processes, and more
  // would starve the timing-sensitive UI suites running alongside.
  while (running >= 2) await new Promise<void>((wake) => waiting.push(wake));
  running++;
  try {
    return await runNow(script, args, state);
  } finally {
    running--;
    waiting.shift()?.();
  }
}
let running = 0;
const waiting: (() => void)[] = [];

async function runNow(script: string, args: string[], state?: State) {
  const dir = mkdtempSync(join(tmpdir(), "backup-scripts-"));
  try {
    const log = join(dir, "calls.log");
    writeFileSync(log, "");
    for (const tool of ["gcloud", "curl", "gsutil"]) {
      const shim = join(dir, tool);
      writeFileSync(shim, `#!/bin/sh\nexec node ${JSON.stringify(FAKE)} ${tool} "$@"\n`);
      chmodSync(shim, 0o755);
    }
    const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${dir}:${process.env.PATH}`, FAKE_LOG: log, TZ: "UTC" };
    delete env.FAKE_STATE;
    if (state) {
      env.FAKE_STATE = join(dir, "state.json");
      writeFileSync(env.FAKE_STATE, JSON.stringify(state));
    }
    const { code, out, err } = await new Promise<{ code: number | null; out: string; err: string }>((done, fail) => {
      const child = spawn("bash", [join(SCRIPTS, script), ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      let err = "";
      child.stdout.on("data", (chunk) => (out += chunk));
      child.stderr.on("data", (chunk) => (err += chunk));
      child.on("error", fail);
      child.on("close", (code) => done({ code, out, err }));
    });
    const calls = readFileSync(log, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Call);
    const changes = calls
      .filter((c) => c.tool === "gcloud")
      .map((c) => c.args.join(" "))
      .filter((line) => !READS.some((re) => re.test(line)));
    return { code, out, err, all: out + err, calls, changes };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Plan lines ("     gcloud ...") printed by a setup script. */
const plannedCommands = (out: string) =>
  out
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /^(with_retry )?gcloud /.test(l));

const iso = (secondsAgo: number) => new Date(Date.now() - secondsAgo * 1000).toISOString();
const deleteRule = (condition: Record<string, number>) => ({ action: { type: "Delete" }, condition });
const backupBucket = (rules: object[]) => ({
  location: "ASIA-SOUTH1",
  default_storage_class: "STANDARD",
  uniform_bucket_level_access: true,
  public_access_prevention: "enforced",
  versioning_enabled: true,
  soft_delete_policy: { retentionDurationSeconds: String(30 * DAY), effectiveTime: iso(10 * DAY) },
  lifecycle_config: { rule: rules },
});

/** Both projects exactly as the scripts set them up, with fresh backups. */
function configured(): State {
  const folder = new Date(Date.now() - 8 * 3600_000).toISOString().slice(0, 19) + "_42";
  return {
    account: "me@example.com",
    projects: { [MAIN]: MAIN_NUMBER, [BACKUP]: BACKUP_NUMBER },
    apis: {
      [MAIN]: ["firestore.googleapis.com", "storage.googleapis.com", "iam.googleapis.com"],
      [BACKUP]: ["storage.googleapis.com", "cloudscheduler.googleapis.com", "storagetransfer.googleapis.com", "iam.googleapis.com", "firestore.googleapis.com"],
    },
    dbLocation: "asia-south1",
    schedules: [
      { name: `projects/${MAIN}/databases/(default)/backupSchedules/daily-1`, retention: `${7 * DAY}s`, dailyRecurrence: {} },
      { name: `projects/${MAIN}/databases/(default)/backupSchedules/weekly-1`, retention: `${98 * DAY}s`, weeklyRecurrence: { day: "SUNDAY" } },
    ],
    backups: [
      { name: `projects/${MAIN}/locations/asia-south1/backups/old`, database: `projects/${MAIN}/databases/(default)`, snapshotTime: iso(60 * 3600), state: "READY" },
      { name: `projects/${MAIN}/locations/asia-south1/backups/new`, database: `projects/${MAIN}/databases/(default)`, snapshotTime: iso(10 * 3600), expireTime: iso(-7 * DAY), state: "READY" },
    ],
    buckets: {
      [MAIN_BUCKET]: { location: "ASIA-SOUTH1", soft_delete_policy: { retentionDurationSeconds: String(30 * DAY) } },
      [EXPORTS]: backupBucket([deleteRule({ age: 90 }), deleteRule({ daysSinceNoncurrentTime: 1 })]),
      [FILES]: backupBucket([deleteRule({ daysSinceNoncurrentTime: 90 })]),
    },
    bucketIam: {
      [MAIN_BUCKET]: [
        { role: "roles/storage.objectViewer", members: [`serviceAccount:${STS_AGENT}`] },
        { role: "roles/storage.legacyBucketReader", members: [`serviceAccount:${STS_AGENT}`] },
        { role: "roles/storage.legacyBucketOwner", members: [`projectOwner:${MAIN}`] },
      ],
      [EXPORTS]: [
        { role: `projects/${BACKUP}/roles/familyVaultExportWriter`, members: [`serviceAccount:${FS_AGENT}`] },
        { role: "roles/storage.legacyBucketOwner", members: [`projectOwner:${BACKUP}`, `projectEditor:${BACKUP}`] },
      ],
      [FILES]: [
        { role: "roles/storage.legacyBucketWriter", members: [`serviceAccount:${STS_AGENT}`] },
        { role: "roles/storage.objectViewer", members: [`serviceAccount:${STS_AGENT}`] },
        { role: "roles/storage.legacyBucketOwner", members: [`projectOwner:${BACKUP}`] },
      ],
    },
    roles: {
      [`${BACKUP}/familyVaultExportWriter`]: { includedPermissions: ["storage.buckets.get", "storage.objects.create", "storage.objects.list"] },
      [`${MAIN}/familyVaultNightlyExporter`]: {
        includedPermissions: ["datastore.databases.export", "datastore.databases.getMetadata", "datastore.operations.get", "datastore.operations.list"],
      },
    },
    serviceAccounts: [SCHED_SA],
    projectIam: {
      [MAIN]: [
        { role: "roles/owner", members: ["user:me@example.com"] },
        { role: `projects/${MAIN}/roles/familyVaultNightlyExporter`, members: [`serviceAccount:${SCHED_SA}`] },
      ],
      [BACKUP]: [
        { role: "roles/owner", members: ["user:backup-owner@example.com", "user:me@example.com"] },
        { role: "roles/cloudscheduler.serviceAgent", members: [`serviceAccount:service-${BACKUP_NUMBER}@gcp-sa-cloudscheduler.iam.gserviceaccount.com`] },
      ],
    },
    schedulerJob: {
      name: `projects/${BACKUP}/locations/asia-south1/jobs/firestore-nightly-export`,
      schedule: "0 2 * * *",
      timeZone: "Asia/Kolkata",
      state: "ENABLED",
      lastAttemptTime: iso(9 * 3600),
      httpTarget: {
        uri: EXPORT_URI,
        httpMethod: "POST",
        oauthToken: { serviceAccountEmail: SCHED_SA, scope: "https://www.googleapis.com/auth/datastore" },
        body: Buffer.from(`{"outputUriPrefix":"gs://${EXPORTS}"}`).toString("base64"),
      },
    },
    transferJob: {
      name: "transferJobs/familyvault-files-nightly",
      status: "ENABLED",
      transferSpec: {
        gcsDataSource: { bucketName: MAIN_BUCKET },
        gcsDataSink: { bucketName: FILES, path: "files/" },
        transferOptions: { deleteObjectsUniqueInSink: true },
      },
      schedule: { scheduleStartDate: { year: 2026, month: 12, day: 13 }, startTimeOfDay: { hours: 21, minutes: 30 }, repeatInterval: "86400s" },
    },
    transferOps: [
      { name: "transferOperations/old", metadata: { status: "SUCCESS", startTime: iso(60 * 3600), endTime: iso(60 * 3600 - 60), counters: { objectsFoundFromSource: "118" } } },
      {
        name: "transferOperations/new",
        metadata: {
          status: "SUCCESS",
          startTime: iso(7 * 3600 + 300),
          endTime: iso(7 * 3600 + 60),
          counters: { objectsFoundFromSource: "120", objectsCopiedToSink: "3", objectsDeletedFromSink: "1", bytesCopiedToSink: "52000" },
        },
      },
    ],
    exportListing: [
      `      2310  ${iso(32 * 3600)}  gs://${EXPORTS}/older_1/older_1.overall_export_metadata`,
      `      2310  ${iso(8 * 3600)}  gs://${EXPORTS}/${folder}/${folder}.overall_export_metadata`,
      "TOTAL: 2 objects, 4620 bytes (4.51kiB)",
    ].join("\n"),
  };
}

const SCRIPT_NAMES = ["setup-in-project.sh", "setup-offsite.sh", "status.sh"];

describe.concurrent("argument validation", () => {
  it.each(SCRIPT_NAMES)("%s: no arguments is a usage error, with usage", async (script) => {
    const r = await run(script, []);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/Usage:/);
  });

  it.each([
    ["setup-in-project.sh", ["Bad_Project"]],
    ["setup-in-project.sh", ["abc"]],
    ["setup-in-project.sh", ["main-proj", "extra"]],
    ["setup-offsite.sh", [MAIN]],
    ["setup-offsite.sh", [MAIN, "UPPER-case"]],
    ["setup-offsite.sh", [MAIN, MAIN]],
    ["setup-offsite.sh", [MAIN, BACKUP, "asia-south1", "more"]],
    ["setup-offsite.sh", [MAIN, BACKUP, "not a location"]],
    ["status.sh", [MAIN]],
    ["status.sh", [MAIN, MAIN]],
    ["setup-offsite.sh", [MAIN, BACKUP, "--frobnicate"]],
    ["setup-offsite.sh", [MAIN, BACKUP, "--main-bucket=Bad Bucket"]],
    ["status.sh", [MAIN, BACKUP, "--scheduler-region=nowhere"]],
  ])("%s %j is refused before anything runs", async (script, args) => {
    const r = await run(script, [...args, "--dry-run"]);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/^Error: /);
    expect(r.calls).toEqual([]);
  });

  it.each(SCRIPT_NAMES)("%s --help exits 0", async (script) => {
    const r = await run(script, ["--help"]);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/Usage:/);
  });

  it("refuses a LOCATION the Firestore export would not accept", async () => {
    const r = await run("setup-offsite.sh", [MAIN, BACKUP, "us-east1", "--dry-run"]);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/LOCATION 'us-east1' would not work.*asia-south1/s);
  });

  it("accepts the database's own location in any case", async () => {
    expect((await run("setup-offsite.sh", [MAIN, BACKUP, "ASIA-SOUTH1", "--dry-run"])).code).toBe(0);
  });

  it("maps multi-region databases to the matching multi-region bucket", async () => {
    const state = { ...configured(), dbLocation: "nam5" };
    const refused = await run("setup-offsite.sh", [MAIN, BACKUP, "us-central1"], state);
    expect(refused.code).toBe(1);
    expect(refused.err).toMatch(/must go to a bucket in US/);
  });

  it("stops with a clear message when a project doesn't exist", async () => {
    const state = configured();
    state.projects = { [MAIN]: MAIN_NUMBER };
    const r = await run("setup-offsite.sh", [MAIN, BACKUP, "--yes"], state);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/project 'fv-backup-proj' does not exist, or me@example.com can't see it/);
    expect(r.changes).toEqual([]);
  });

  it("stops when the caller can't administer a project, naming what's missing", async () => {
    const state = { ...configured(), deniedPermissions: ["resourcemanager.projects.setIamPolicy"] };
    const r = await run("setup-offsite.sh", [MAIN, BACKUP, "--yes"], state);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/can't administer project 'main-proj'. Missing: resourcemanager.projects.setIamPolicy/);
    expect(r.changes).toEqual([]);
  });

  it("won't apply without a terminal or --yes", async () => {
    const state = configured();
    (state.buckets as Record<string, Record<string, unknown>>)[FILES].versioning_enabled = false;
    const r = await run("setup-offsite.sh", [MAIN, BACKUP], state);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/Rerun with --yes/);
    expect(r.changes).toEqual([]);
  });
});

describe.concurrent("--dry-run", () => {
  it.each([
    ["setup-in-project.sh", [MAIN]],
    ["setup-offsite.sh", [MAIN, BACKUP]],
    ["setup-offsite.sh", [MAIN, BACKUP, "asia-south1", "--main-bucket=custom-bucket", "--scheduler-region=asia-south2"]],
    ["status.sh", [MAIN, BACKUP]],
  ])("%s %j calls no gcloud, curl or gsutil", async (script, args) => {
    const r = await run(script, [...args, "--dry-run"]);
    expect(r.code, r.all).toBe(0);
    expect(r.calls).toEqual([]);
    expect(r.all).toMatch(/dry run/i);
  });

  it("Layers 1 and 2: daily (7 days) and weekly (14 weeks) backups, 30-day soft delete", async () => {
    const cmds = plannedCommands((await run("setup-in-project.sh", [MAIN, "--dry-run"])).out);
    expect(cmds).toContainEqual(expect.stringMatching(/firestore backups schedules create .*--recurrence=daily --retention=7d/));
    expect(cmds).toContainEqual(expect.stringMatching(/firestore backups schedules create .*--recurrence=weekly --day-of-week=SUN --retention=98d/));
    expect(cmds).toContainEqual(`gcloud storage buckets update gs://${MAIN_BUCKET} --soft-delete-duration=30d`);
  });

  describe("Layer 3 plan", () => {
    const plan = async () => {
      const r = await run("setup-offsite.sh", [MAIN, BACKUP, "--dry-run"]);
      expect(r.code, r.all).toBe(0);
      return { cmds: plannedCommands(r.out), all: r.all };
    };

    it("creates both backup buckets locked down, with versioning on", async () => {
      const { cmds } = await plan();
      for (const bucket of [EXPORTS, FILES]) {
        const create = cmds.find((c) => c.startsWith(`gcloud storage buckets create gs://${bucket} `));
        expect(create).toMatch(/--project=fv-backup-proj --location=ASIA-SOUTH1 --default-storage-class=STANDARD --uniform-bucket-level-access --public-access-prevention --soft-delete-duration=30d --lifecycle-file=/);
        expect(cmds).toContain(`gcloud storage buckets update gs://${bucket} --versioning`);
      }
    });

    it("has both lifecycle rules: noncurrent files after 90 days, exports after 90 days", async () => {
      const { all } = await plan();
      expect(all).toContain(`Lifecycle for gs://${FILES}: {"rule":[{"action":{"type":"Delete"},"condition":{"daysSinceNoncurrentTime":90}}]}`);
      expect(all).toContain(
        `Lifecycle for gs://${EXPORTS}: {"rule":[{"action":{"type":"Delete"},"condition":{"age":90}},{"action":{"type":"Delete"},"condition":{"daysSinceNoncurrentTime":1}}]}`
      );
    });

    it("exports every night at 02:00 Asia/Kolkata, straight to the Firestore API, into the exports bucket", async () => {
      const job = (await plan()).cmds.find((c) => c.startsWith("gcloud scheduler jobs create http firestore-nightly-export "));
      expect(job).toContain("--schedule=0\\ 2\\ \\*\\ \\*\\ \\* --time-zone=Asia/Kolkata");
      expect(job).toContain("--uri=https://firestore.googleapis.com/v1/projects/main-proj/databases/\\(default\\):exportDocuments");
      expect(job).toContain(`--message-body=\\{\\"outputUriPrefix\\":\\"gs://${EXPORTS}\\"\\}`);
      expect(job).toContain(`--oauth-service-account-email=${SCHED_SA}`);
      expect(job).toContain("--project=fv-backup-proj");
    });

    it("copies files every night at 03:00 Asia/Kolkata into files/ of their own bucket, mirroring deletions there only", async () => {
      const { cmds } = await plan();
      const job = cmds.find((c) => c.includes("gcloud transfer jobs create"));
      expect(job).toMatch(new RegExp(`gcloud transfer jobs create gs://${MAIN_BUCKET}/ gs://${FILES}/files/ `));
      expect(job).toMatch(/--schedule-starts=\d{4}-\d\d-\d\dT03:00:00\+05:30 --schedule-repeats-every=1d/);
      expect(job).toContain("--delete-from=destination-if-unique");
      expect(job).toContain("--project=fv-backup-proj");
      expect(job).not.toContain("--preserve-metadata"); // custom metadata is kept by default; acl would fail
      // Nothing that deletes is ever pointed at the exports bucket.
      expect(cmds.filter((c) => c.includes(EXPORTS) && /destination-if-unique|objects\.delete|objects\.update/.test(c))).toEqual([]);
    });

    it("never gives a main-project identity a way to delete or overwrite backups", async () => {
      const { cmds } = await plan();
      const mainIdentity = new RegExp(`(NUMBER_OF_${MAIN}|@${MAIN}\\.iam)`);
      const backupGrants = cmds.filter((c) => /add-iam-policy-binding/.test(c) && (c.includes(`gs://${BACKUP}-`) || c.includes(`add-iam-policy-binding ${BACKUP} `)));
      expect(backupGrants.length).toBeGreaterThan(0);
      for (const grant of backupGrants.filter((c) => mainIdentity.test(c))) {
        expect(grant).toBe(
          `gcloud storage buckets add-iam-policy-binding gs://${EXPORTS} --member=serviceAccount:service-NUMBER_OF_${MAIN}@gcp-sa-firestore.iam.gserviceaccount.com --role=projects/${BACKUP}/roles/familyVaultExportWriter`
        );
      }
      const role = cmds.find((c) => c.startsWith("gcloud iam roles create familyVaultExportWriter"))!;
      const perms = /--permissions=(\S+)/.exec(role)![1].replace(/\\/g, "").split(",");
      expect(perms.sort()).toEqual(["storage.buckets.get", "storage.objects.create", "storage.objects.list"]);
      // No grant in the backup project at all to anything of the main project.
      expect(cmds.filter((c) => c.startsWith(`gcloud projects add-iam-policy-binding ${BACKUP}`))).toEqual([]);
    });

    it("gives the scheduler export-only rights on the main project, not importExportAdmin", async () => {
      const { cmds, all } = await plan();
      expect(all).not.toContain("importExportAdmin");
      expect(cmds).toContain(
        `gcloud projects add-iam-policy-binding ${MAIN} --member=serviceAccount:${SCHED_SA} --role=projects/${MAIN}/roles/familyVaultNightlyExporter --condition=None`
      );
      const role = cmds.find((c) => c.startsWith("gcloud iam roles create familyVaultNightlyExporter"))!;
      expect(/--permissions=(\S+)/.exec(role)![1]).not.toMatch(/import/);
      expect(role).toContain("datastore.databases.export");
    });

    it("lets the transfer agent only read the app's bucket", async () => {
      const onMain = (await plan()).cmds.filter((c) => c.includes(`add-iam-policy-binding gs://${MAIN_BUCKET} `));
      expect(onMain.map((c) => /--role=(\S+)/.exec(c)![1]).sort()).toEqual(["roles/storage.legacyBucketReader", "roles/storage.objectViewer"]);
    });

    it("enables only the APIs it needs", async () => {
      const enables = (await plan()).cmds.filter((c) => c.startsWith("gcloud services enable"));
      expect(enables).toEqual([
        `gcloud services enable firestore.googleapis.com storage.googleapis.com iam.googleapis.com --project=${MAIN}`,
        `gcloud services enable storage.googleapis.com cloudscheduler.googleapis.com storagetransfer.googleapis.com iam.googleapis.com firestore.googleapis.com --project=${BACKUP}`,
      ]);
    });
  });
});

describe.concurrent("idempotency (against the fake, not dry-run)", () => {
  it("setup-offsite.sh on a project that's already set up changes nothing", async () => {
    const r = await run("setup-offsite.sh", [MAIN, BACKUP, "--yes"], configured());
    expect(r.code, r.all).toBe(0);
    expect(r.out).toContain("Nothing to change");
    expect(r.changes).toEqual([]);
    expect(r.out).toContain(`OK    no main-project identity can delete or overwrite anything in ${BACKUP}`);
  });

  it("setup-in-project.sh on a project that's already set up changes nothing", async () => {
    const r = await run("setup-in-project.sh", [MAIN, "--yes"], configured());
    expect(r.code, r.all).toBe(0);
    expect(r.out).toContain("Nothing to change");
    expect(r.changes).toEqual([]);
  });

  it("fixes drifted settings in place, and only those", async () => {
    const state = configured() as Record<string, never> & ReturnType<typeof configured>;
    const buckets = state.buckets as Record<string, Record<string, unknown>>;
    buckets[FILES].versioning_enabled = false;
    buckets[EXPORTS].lifecycle_config = { rule: [deleteRule({ age: 98 })] };
    buckets[MAIN_BUCKET].soft_delete_policy = { retentionDurationSeconds: String(7 * DAY) };
    (state.transferJob as { transferSpec: { transferOptions: Record<string, unknown> } }).transferSpec.transferOptions.deleteObjectsUniqueInSink = false;
    (state.roles as Record<string, { includedPermissions: string[] }>)[`${BACKUP}/familyVaultExportWriter`].includedPermissions.push("storage.objects.delete");
    (state.schedules as { retention: string }[])[0].retention = `${3 * DAY}s`;

    const offsite = await run("setup-offsite.sh", [MAIN, BACKUP, "--yes"], state);
    expect(offsite.code, offsite.all).toBe(0);
    const inProject = await run("setup-in-project.sh", [MAIN, "--yes"], state);
    expect(inProject.code, inProject.all).toBe(0);

    const changes = [...offsite.changes, ...inProject.changes];
    expect(changes).toEqual([
      `storage buckets update gs://${EXPORTS} --lifecycle-file=${changes[0].split("--lifecycle-file=")[1]}`,
      `storage buckets update gs://${FILES} --versioning`,
      `iam roles update familyVaultExportWriter --project=${BACKUP} --permissions=storage.buckets.get,storage.objects.create,storage.objects.list`,
      expect.stringMatching(
        new RegExp(`^transfer jobs update familyvault-files-nightly --status=enabled --source=gs://${MAIN_BUCKET}/ --destination=gs://${FILES}/files/ --project=${BACKUP} --schedule-starts=\\S+T03:00:00\\+05:30 --schedule-repeats-every=1d --delete-from=destination-if-unique --overwrite-when=different$`)
      ),
      `firestore backups schedules update --database=(default) --project=${MAIN} --backup-schedule=daily-1 --retention=7d`,
      `storage buckets update gs://${MAIN_BUCKET} --soft-delete-duration=30d`,
    ]);
  });

  it("refuses to reuse a deleted transfer job's name", async () => {
    const state = configured();
    (state.transferJob as Record<string, unknown>).status = "DELETED";
    const r = await run("setup-offsite.sh", [MAIN, BACKUP, "--yes"], state);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/never reuses a job name/);
  });

  it("refuses a backup bucket that already exists elsewhere", async () => {
    const state = configured();
    (state.buckets as Record<string, Record<string, unknown>>)[FILES].location = "US";
    const r = await run("setup-offsite.sh", [MAIN, BACKUP, "--yes"], state);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/already exists in US, not ASIA-SOUTH1/);
  });
});

describe.concurrent("status.sh", () => {
  const status = (state: State) => run("status.sh", [MAIN, BACKUP], state);

  it("reports every layer and exits 0 when all is fresh", async () => {
    const r = await status(configured());
    expect(r.code, r.all).toBe(0);
    expect(r.out).toMatch(/OK {4}latest backup is 10 h old/);
    expect(r.out).toMatch(/schedules: daily kept 604800s, weekly \(SUNDAY\) kept 8467200s/);
    expect(r.out).toMatch(/OK {4}soft delete keeps deleted files 30 days/);
    expect(r.out).toMatch(/OK {4}latest export is 8 h old/);
    expect(r.out).toMatch(/OK {4}last run succeeded 7 h ago/);
    expect(r.out).toMatch(/files in the app's bucket: 120; copied: 3 \(52000 bytes\); removed from the backup: 1; failed: 0/);
    expect(r.out).toMatch(/Delete when daysSinceNoncurrentTime=90/);
    expect(r.out).toMatch(/Delete when age=90; Delete when daysSinceNoncurrentTime=1/);
    expect(r.out).toContain("RESULT: OK");
    expect(r.changes).toEqual([]);
  });

  const failures: [string, (s: ReturnType<typeof configured>) => void, RegExp][] = [
    ["a Firestore backup older than 36 h", (s) => void ((s.backups as { snapshotTime: string }[])[1].snapshotTime = iso(40 * 3600)), /FAIL {2}latest backup is 40 h old/],
    ["no Firestore backup", (s) => void (s.backups = []), /FAIL {2}no finished backup/],
    ["an export older than 36 h", (s) => void (s.exportListing = `  1  ${iso(37 * 3600)}  gs://${EXPORTS}/x/x.overall_export_metadata`), /FAIL {2}latest export is 37 h old/],
    ["no export", (s) => void delete s.exportListing, /FAIL {2}no finished export/],
    ["a failed transfer", (s) => void ((s.transferOps as { metadata: Record<string, unknown> }[])[1].metadata.status = "FAILED"), /FAIL {2}last run FAILED/],
    ["a transfer older than 36 h", (s) => void (s.transferOps = [(s.transferOps as object[])[0]]), /FAIL {2}last successful run ended 59 h ago/],
    [
      "a transfer that removed most files",
      (s) => void ((s.transferOps as { metadata: { counters: Record<string, string> } }[])[1].metadata.counters = { objectsFoundFromSource: "3", objectsDeletedFromSink: "117" }),
      /FAIL {2}the last run removed 117 files/,
    ],
    ["versioning off", (s) => void ((s.buckets as Record<string, Record<string, unknown>>)[FILES].versioning_enabled = false), /FAIL {2}versioning is OFF/],
    ["soft delete off in the backup", (s) => void ((s.buckets as Record<string, Record<string, unknown>>)[EXPORTS].soft_delete_policy = { retentionDurationSeconds: "0" }), /FAIL {2}soft delete is OFF/],
    ["soft delete off in the app's bucket", (s) => void ((s.buckets as Record<string, Record<string, unknown>>)[MAIN_BUCKET].soft_delete_policy = {}), /FAIL {2}soft delete is OFF on gs:\/\/main-proj/],
    ["a paused scheduler", (s) => void ((s.schedulerJob as Record<string, unknown>).state = "PAUSED"), /FAIL {2}scheduler job firestore-nightly-export is PAUSED/],
    ["a failing export call", (s) => void ((s.schedulerJob as Record<string, unknown>).status = { code: 7, message: "Permission denied" }), /FAIL {2}the last export call failed \(code 7: Permission denied\)/],
    [
      "a main-project account with rights on the files bucket",
      (s) => void (s.bucketIam as Record<string, object[]>)[FILES].push({ role: "roles/storage.objectAdmin", members: [`serviceAccount:${MAIN_NUMBER}-compute@developer.gserviceaccount.com`] }),
      /FAIL {2}main-project identity serviceAccount:111111111111-compute@developer.gserviceaccount.com has roles\/storage.objectAdmin on fv-backup-proj-files/,
    ],
    [
      "the Firestore agent with more than its export role",
      (s) => void (s.bucketIam as Record<string, object[]>)[EXPORTS].push({ role: "roles/storage.objectAdmin", members: [`serviceAccount:${FS_AGENT}`] }),
      /FAIL {2}main-project identity serviceAccount:service-111111111111@gcp-sa-firestore.iam.gserviceaccount.com has roles\/storage.objectAdmin/,
    ],
    [
      "a main-project account in the backup project",
      (s) => void (s.projectIam as Record<string, object[]>)[BACKUP].push({ role: "roles/editor", members: [`serviceAccount:firebase-adminsdk-x@${MAIN}.iam.gserviceaccount.com`] }),
      /FAIL {2}main-project identity serviceAccount:firebase-adminsdk-x@main-proj.iam.gserviceaccount.com has roles\/editor on fv-backup-proj/,
    ],
    [
      "the main project's owners on a backup bucket",
      (s) => void (s.bucketIam as Record<string, object[]>)[EXPORTS].push({ role: "roles/storage.legacyBucketReader", members: [`projectViewer:${MAIN}`] }),
      /FAIL {2}main-project identity projectViewer:main-proj has roles\/storage.legacyBucketReader on fv-backup-proj-firestore-exports/,
    ],
    ["a public backup bucket", (s) => void (s.bucketIam as Record<string, object[]>)[FILES].push({ role: "roles/storage.objectViewer", members: ["allUsers"] }), /FAIL {2}fv-backup-proj-files is public/],
    ["an export role that can delete", (s) => void (s.roles as Record<string, { includedPermissions: string[] }>)[`${BACKUP}/familyVaultExportWriter`].includedPermissions.push("storage.objects.delete"), /FAIL {2}role familyVaultExportWriter can delete/],
  ];

  it.each(failures)("exits 1 on %s", async (_name, mutate, message) => {
    const state = configured();
    mutate(state);
    const r = await status(state);
    expect(r.code, r.all).toBe(1);
    expect(r.out).toMatch(message);
    expect(r.out).toContain("RESULT: FAIL");
  });
});
