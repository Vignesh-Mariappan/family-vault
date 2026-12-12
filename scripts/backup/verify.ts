/**
 * Read-only check of a restored (or live) FamilyVault database against a bucket.
 *
 *   node scripts/backup/verify.ts --project <id> --database <db> --bucket <bucket>
 *
 * Counts the records, then checks that every file a vault record points at
 * exists in --bucket (by object path) with the saved size. Exit code 1 when a
 * file is missing or a record is unreadable: the backup can't restore it.
 * Writes nothing. Needs Node 22.18+ (runs TypeScript directly).
 */
import { connect, listVaults, pool } from "./admin.ts";
import { emptyReport, parseArgs, verifyVault } from "./files.ts";

const args = parseArgs(process.argv.slice(2));
const project = args.project;
const database = typeof args.database === "string" ? args.database : "(default)";
const bucket = args.bucket;
if (typeof project !== "string" || typeof bucket !== "string") {
  console.error("usage: node scripts/backup/verify.ts --project <id> [--database <db>] --bucket <bucket>");
  process.exit(2);
}

const { db, stat } = connect(project, database, bucket);
const started = Date.now();

const counts: Record<string, number> = {};
for (const collection of ["users", "families", "households", "vaults"]) {
  counts[collection] = (await db.collection(collection).count().get()).data().count;
}

// Every member's family must exist, or they land on a broken Home screen.
const families = new Set((await db.collection("families").select().get()).docs.map((d) => d.id));
const orphans = (await db.collection("users").select("familyId").get()).docs
  .filter((d) => typeof d.get("familyId") === "string" && !families.has(d.get("familyId")))
  .map((d) => d.id);

const vaults = await listVaults(db);
const report = emptyReport();
await pool(vaults, 8, (vault) => verifyVault(vault, stat, report));

const show = (title: string, list: string[]) => {
  if (!list.length) return;
  console.log(`\n${title} (${list.length}):`);
  for (const line of list.slice(0, 20)) console.log(`  ${line}`);
  if (list.length > 20) console.log(`  ... and ${list.length - 20} more`);
};

console.log(`Database ${project}/${database}, files checked against gs://${bucket}`);
console.log(`Records: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(", ")}`);
console.log(`Files: ${report.files} saved, ${report.present} present, ${report.missing.length} missing`);
console.log(`Saved links whose token isn't on the object: ${report.staleToken} (expected after a restore; relink.ts fixes them)`);
show("MISSING files (the backup can't restore these)", report.missing);
show("Unreadable file entries", report.unparseable);
show("Files outside their vault's folder (relink.ts leaves these alone)", report.outsideFolder);
show("Size differs from the record", report.sizeMismatch);
show("Members whose family record is missing", orphans);
console.log(`\nDone in ${((Date.now() - started) / 1000).toFixed(1)} s.`);

const ok = report.missing.length === 0 && report.unparseable.length === 0 && orphans.length === 0 && counts.users > 0;
console.log(ok ? "RESULT: PASS" : "RESULT: FAIL");
process.exit(ok ? 0 : 1);
