#!/usr/bin/env node
// A stand-in for `gcloud` and `curl` in the backup script tests
// (src/__tests__/backup.scripts.test.ts). Never talks to Google.
//
//   node fake-gcloud.cjs <gcloud|curl> ARGS...
//
// FAKE_LOG    file: every call is appended as one JSON line {tool, args}
// FAKE_STATE  file: JSON describing the projects (see the test); unset = every
//             call fails with exit 97, for "dry-run must not call gcloud".
//
// It answers the read-only calls the scripts make from the state, and accepts
// (logs, exit 0) everything else, which is how the tests see what would change.
// Output shapes follow `gcloud ... --format=json` as the scripts expect them;
// they are assumptions checked once on a real project (docs/BACKUPS.md).
"use strict";
const fs = require("node:fs");

const [tool, ...args] = process.argv.slice(2);
if (process.env.FAKE_LOG) fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ tool, args }) + "\n");
if (!process.env.FAKE_STATE) {
  process.stderr.write(`fake ${tool}: called in a test that allows no calls\n`);
  process.exit(97);
}
const state = JSON.parse(fs.readFileSync(process.env.FAKE_STATE, "utf8"));

const out = (value) => {
  process.stdout.write(typeof value === "string" ? value + "\n" : JSON.stringify(value, null, 2) + "\n");
  process.exit(0);
};
const missing = (what) => {
  process.stderr.write(`ERROR: (fake) ${what} not found\n`);
  process.exit(1);
};
/** --name=value or --name value */
const flag = (name) => {
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith(`--${name}=`)) return args[i].slice(name.length + 3);
    if (args[i] === `--${name}`) return args[i + 1];
  }
  return undefined;
};
const positional = args.filter((a) => !a.startsWith("--"));
const cmd = positional.slice(0, 4).join(" ");
const starts = (prefix) => cmd.startsWith(prefix);
const format = flag("format") ?? "";

// -------------------------------------------------------------------- curl ---
if (tool === "curl") {
  const url = args.find((a) => a.startsWith("https://")) ?? "";
  if (url.includes(":testIamPermissions")) {
    const body = JSON.parse(flag("d") ?? args[args.indexOf("-d") + 1] ?? "{}");
    const denied = new Set(state.deniedPermissions ?? []);
    out({ permissions: (body.permissions ?? []).filter((p) => !denied.has(p)) });
  }
  if (url.includes("/googleServiceAccounts/")) {
    const project = url.split("/").pop();
    out({ accountEmail: `project-${state.projects[project]}@storage-transfer-service.iam.gserviceaccount.com` });
  }
  process.exit(0);
}

// ------------------------------------------------------------------ gcloud ---
if (starts("config get-value account")) out(state.account ?? "me@example.com");
if (starts("auth print-access-token")) out("fake-token");

if (starts("projects describe")) {
  const number = state.projects[positional[2]];
  if (!number) missing(`project ${positional[2]}`);
  out(`${number}\tACTIVE`);
}
if (starts("projects get-iam-policy")) {
  const bindings = state.projectIam?.[positional[2]] ?? [];
  const filter = flag("filter");
  if (filter) {
    const [, role, member] = /bindings\.role=(\S+) AND bindings\.members=(\S+)/.exec(filter) ?? [];
    const found = bindings.some((b) => b.role === role && b.members.includes(member));
    out(found ? role : "");
  }
  out({ bindings });
}

if (starts("services list")) out((state.apis?.[flag("project")] ?? []).join("\n"));

if (starts("firestore databases describe")) {
  if (!state.dbLocation) missing("database");
  out(state.dbLocation);
}
if (starts("firestore backups schedules list")) out(state.schedules ?? []);
if (starts("firestore backups list")) out(state.backups ?? []);

if (starts("storage buckets describe")) {
  const name = positional[3].replace(/^gs:\/\//, "");
  const bucket = state.buckets?.[name];
  if (!bucket) missing(`bucket ${name}`);
  if (format === "json") out(bucket);
  const field = /^value\((.+)\)$/.exec(format)?.[1];
  if (field === "name") out(name);
  if (field) out(String(field.split(".").reduce((v, k) => v?.[k], bucket) ?? ""));
  out(bucket);
}
if (starts("storage buckets get-iam-policy")) {
  const name = positional[3].replace(/^gs:\/\//, "");
  if (!state.buckets?.[name]) missing(`bucket ${name}`);
  out({ bindings: state.bucketIam?.[name] ?? [] });
}
if (starts("storage ls")) {
  if (!state.exportListing) missing("objects");
  out(state.exportListing);
}

if (starts("iam roles describe")) {
  const role = state.roles?.[`${flag("project")}/${positional[3]}`];
  if (!role) missing(`role ${positional[3]}`);
  out(role);
}
if (starts("iam service-accounts describe")) {
  if (!(state.serviceAccounts ?? []).includes(positional[3])) missing(`service account ${positional[3]}`);
  out(positional[3]);
}

if (starts("scheduler jobs describe")) out(state.schedulerJob ?? missing("scheduler job"));
if (starts("transfer jobs describe")) out(state.transferJob ?? missing("transfer job"));
if (starts("transfer operations list")) out(state.transferOps ?? []);

// A role update is remembered, so a later read (the IAM audit) sees it.
if (starts("iam roles update")) {
  state.roles[`${flag("project")}/${positional[3]}`] = { includedPermissions: flag("permissions").split(",") };
  fs.writeFileSync(process.env.FAKE_STATE, JSON.stringify(state));
}

// Anything else changes something: accepted (and logged above).
process.exit(0);
