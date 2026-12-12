/**
 * After a restore: a fresh download token on every file, and every saved URL
 * rewritten to point at --bucket with it. Dry run unless --apply.
 *
 *   node scripts/backup/relink.ts --project <id> [--database <db>] --bucket <bucket> [--vault users/<uid>] [--apply]
 *
 * --vault limits it to one record (users/<uid> or households/<familyId>), e.g.
 * after putting back a single deleted document.
 * Always run it after restoring Firestore and/or Storage, BEFORE people use
 * the app again (see docs/backups.md):
 *  - files restored into a new bucket: the saved URLs still name the old one;
 *  - records and objects from different days: tokens don't match;
 *  - restored objects can carry tokens that were revoked on purpose when a
 *    member left, so their old links would work again.
 * Old links of every relinked file stop working. Safe to run again.
 * Needs Node 22.18+ (runs TypeScript directly).
 */
import { randomUUID } from "node:crypto";
import { connect, listVaults } from "./admin.ts";
import { parseArgs, relinkVault } from "./files.ts";

const args = parseArgs(process.argv.slice(2));
const project = args.project;
const database = typeof args.database === "string" ? args.database : "(default)";
const bucket = args.bucket;
const apply = args.apply === true;
const only = typeof args.vault === "string" ? args.vault : null;
if (typeof project !== "string" || typeof bucket !== "string" || args.vault === true) {
  console.error("usage: node scripts/backup/relink.ts --project <id> [--database <db>] --bucket <bucket> [--vault users/<uid>] [--apply]");
  process.exit(2);
}

const { db, stat, setToken, commit } = connect(project, database, bucket);
const deps = { stat, setToken, commit, newToken: () => randomUUID() };

console.log(`${apply ? "APPLYING" : "DRY RUN (add --apply to write)"}: ${project}/${database}, links to gs://${bucket}`);
let relinked = 0;
let failedVaults = 0;
const missing: string[] = [];
const skipped: string[] = [];

// One vault at a time: each ends with its own transaction, like revokeFileLinks.
const vaults = (await listVaults(db)).filter((v) => !only || v.path === only);
if (only && !vaults.length) {
  console.error(`No vault record ${only}`);
  process.exit(2);
}
for (const vault of vaults) {
  try {
    const result = await relinkVault(vault, bucket, deps, apply);
    relinked += result.relinked;
    missing.push(...result.missing);
    skipped.push(...result.skipped);
    if (result.relinked) console.log(`  ${vault.path}: ${result.relinked} file(s)${apply ? (result.committed ? ", saved" : ", record unchanged") : ""}`);
  } catch (error) {
    failedVaults++;
    console.error(`  ${vault.path}: FAILED`, error);
  }
}

console.log(`\n${apply ? "Relinked" : "Would relink"} ${relinked} file(s).`);
if (missing.length) console.log(`Not in gs://${bucket}, left as they were (${missing.length}):\n  ${missing.slice(0, 20).join("\n  ")}`);
if (skipped.length) console.log(`Outside their vault's folder or unreadable, left alone (${skipped.length}):\n  ${skipped.slice(0, 20).join("\n  ")}`);
if (failedVaults) console.log(`${failedVaults} vault(s) failed: run again.`);
process.exit(failedVaults ? 1 : 0);
