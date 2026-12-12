/**
 * Vercel Function: POST /api/membership { action, uid? }
 * Everything that changes who is in a family. Firestore security rules let
 * no client change `members`, `role` or `familyId`, so it runs here with the
 * Admin SDK (FIREBASE_SERVICE_ACCOUNT, the service-account key JSON).
 *
 *  - remove { uid }   An Admin removes a Member. The member is not deleted:
 *                     they move to a new family of their own, as its Admin,
 *                     and keep their documents and passwords (they live on
 *                     users/{uid} and under documents/{uid}/ in Storage, so
 *                     nothing has to move). They are told by email.
 *  - promote { uid }  An Admin makes a Member an Admin.
 *  - leave            A member moves to a vault of their own, the same way.
 *                     The last Admin can't leave: they promote someone first.
 *  - revoke-links     An Admin finishes switching off old file links after a
 *                     remove or leave that ran out of time (see below).
 *  - delete-vault     Someone alone in their family deletes it for good: their
 *                     files, records (password vault included), the Household
 *                     and their sign-in account.
 *
 * The Household (households/{familyId}, household/{familyId}/ in Storage)
 * belongs to the family: whoever is removed or leaves loses it.
 *
 * Every check and write happens inside one Firestore transaction, so
 * concurrent changes can't slip between the check and the write.
 *
 * After a remove or a leave, every file of everyone who was in the family,
 * and of the family's Household, gets a new download token that nobody is
 * given (revokeFileLinks). Download URLs carry their token and bypass
 * security rules, so without this whoever left could keep opening any file
 * whose link they had seen or made, and the family could keep opening
 * theirs. The app itself never uses download URLs: records hold Storage
 * paths, read through the SDK under the rules.
 *
 * Revocation is resumable. The remove/leave transaction records the work on
 * the family (`linkRevocation: { id, folders }`, server-only: the rules let
 * no client write it). Each object done is marked with that id, so a later
 * run skips it. A run stops starting new objects after REVOKE_BUDGET_MS, so
 * it answers before the function's time limit; then `linksRevoked: false`,
 * and any Admin of the family can finish with `revoke-links`. A run that
 * gets through every folder clears `linkRevocation`.
 *
 * Self-contained on purpose: the package is ESM, and a relative import in a
 * function file can fail to resolve at runtime (see api/firebase-auth.ts).
 */

declare const process: { env: MembershipEnv };

export interface MembershipEnv {
  FIREBASE_SERVICE_ACCOUNT?: string;
  VITE_FIREBASE_PROJECT_ID?: string;
  /** Needed to revoke old file links (without it a removal still happens) and to delete a vault. */
  VITE_FIREBASE_STORAGE_BUCKET?: string;
  /** Optional: without them the member is removed but not emailed. */
  GMAIL_USER?: string;
  GMAIL_APP_PASSWORD?: string;
  APP_URL?: string;
  VERCEL_PROJECT_PRODUCTION_URL?: string;
}

type Data = Record<string, unknown>;

/** The slice of a Firestore transaction this needs (real: Admin SDK; tests: in memory). */
export interface Tx {
  get(path: string): Promise<Data | null>;
  set(path: string, data: Data): void;
  update(path: string, data: Data): void;
  delete(path: string): void;
}

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface MembershipDeps {
  verifyIdToken: (token: string, env: MembershipEnv) => Promise<{ uid: string }>;
  transaction: <T>(env: MembershipEnv, work: (tx: Tx) => Promise<T>) => Promise<T>;
  newFamilyId: () => string;
  sendMail: (message: MailMessage, env: MembershipEnv) => Promise<void>;
  /**
   * Replaces a Storage object's download token(s) with `token` and marks it
   * as done by revocation `mark`. Resolves false if the object no longer exists.
   */
  setDownloadToken: (path: string, token: string, mark: string, env: MembershipEnv) => Promise<boolean>;
  /** Every Storage object under `prefix`, with the revocation that last renewed its token, if any. */
  listFiles: (prefix: string, env: MembershipEnv) => Promise<{ path: string; mark?: string }[]>;
  /** Milliseconds, for the time budget (Date.now). */
  clock?: () => number;
  newToken: () => string;
  /** Deletes every Storage object under `prefix`. */
  deleteFiles: (prefix: string, env: MembershipEnv) => Promise<void>;
  /** Deletes the Firebase Auth account. */
  deleteAuthUser: (uid: string, env: MembershipEnv) => Promise<void>;
}

const json = (status: number, body: Data) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** Firebase uids are 1-128 characters; never a path separator. */
const isUid = (value: unknown): value is string => typeof value === "string" && /^[^/\s]{1,128}$/.test(value);

const str = (data: Data | null, key: string) => (typeof data?.[key] === "string" ? (data[key] as string) : "");

// ------------------------------------------------------------- the rules ---

export type Removal =
  | {
      ok: true;
      removed: { uid: string; email: string; name: string };
      by: { name: string };
      newFamilyId: string | null;
      familyId: string;
      /** Everyone who was in the family, the removed member included: their file links get revoked. */
      formerMembers: string[];
      /** The link revocation now pending on the family. */
      revocation: LinkRevocation;
    }
  | { ok: false; status: number; error: string };

/** Work recorded on families/{id}.linkRevocation until every object in `folders` got a new token. */
export interface LinkRevocation {
  id: string;
  /** With trailing slashes. */
  folders: string[];
}

const pendingRevocation = (family: Data | null): LinkRevocation | null => {
  const r = family?.linkRevocation as { id?: unknown; folders?: unknown } | null | undefined;
  return r && typeof r.id === "string" && Array.isArray(r.folders) && r.folders.every((f) => typeof f === "string")
    ? { id: r.id, folders: r.folders as string[] }
    : null;
};

/**
 * The revocation to record for these folders: a new id, and the folders of a
 * revocation that is still unfinished too (so none is dropped).
 */
const nextRevocation = (family: Data | null, folders: string[], id: string): LinkRevocation => ({
  id,
  folders: [...new Set([...folders, ...(pendingRevocation(family)?.folders ?? [])])],
});

/**
 * Checks the rules and queues the writes on `tx`. Reads come first, as
 * Firestore transactions require.
 */
export async function planRemoval(tx: Tx, callerUid: string, targetUid: string, newFamilyId: string, revocationId: string): Promise<Removal> {
  if (targetUid === callerUid) return { ok: false, status: 400, error: "cannot_remove_self" };

  const caller = await tx.get(`users/${callerUid}`);
  const familyId = str(caller, "familyId");
  if (str(caller, "role") !== "Admin" || !familyId) return { ok: false, status: 403, error: "not_admin" };

  const family = await tx.get(`families/${familyId}`);
  const members = Array.isArray(family?.members) ? (family.members as unknown[]).filter((m): m is string => typeof m === "string") : [];
  if (!members.includes(callerUid)) return { ok: false, status: 403, error: "not_admin" };
  if (!members.includes(targetUid)) return { ok: false, status: 404, error: "not_a_member" };

  const target = await tx.get(`users/${targetUid}`);
  if (target && str(target, "familyId") === familyId && str(target, "role") === "Admin")
    return { ok: false, status: 403, error: "cannot_remove_admin" };

  const revocation = nextRevocation(family, familyFolders(familyId, members), revocationId);
  tx.update(`families/${familyId}`, { members: members.filter((m) => m !== targetUid), linkRevocation: revocation });

  // A uid left behind without a record (e.g. deleted by hand in the console) is just dropped.
  const hasRecord = !!target && str(target, "familyId") === familyId;
  if (hasRecord) {
    tx.set(`families/${newFamilyId}`, { createdBy: targetUid, members: [targetUid], invites: [] });
    tx.update(`users/${targetUid}`, { familyId: newFamilyId, role: "Admin" });
  }

  return {
    ok: true,
    removed: { uid: targetUid, email: str(target, "email"), name: str(target, "nickName") || str(target, "displayName") },
    by: { name: str(caller, "displayName") || str(caller, "email") },
    familyId,
    formerMembers: members,
    newFamilyId: hasRecord ? newFamilyId : null,
    revocation,
  };
}

const memberList = (family: Data | null) =>
  Array.isArray(family?.members) ? (family.members as unknown[]).filter((m): m is string => typeof m === "string") : [];

export type Refusal = { ok: false; status: number; error: string };
const refuse = (status: number, error: string): Refusal => ({ ok: false, status, error });

interface Membership {
  caller: Data;
  family: Data | null;
  familyId: string;
  members: string[];
  /** The other members who still have a record in this family (a uid left behind without one doesn't count). */
  others: { uid: string; data: Data }[];
}

/** The caller's family as it stands, or null if they aren't in one. Only reads. */
async function readMembership(tx: Tx, callerUid: string): Promise<Membership | null> {
  const caller = await tx.get(`users/${callerUid}`);
  const familyId = str(caller, "familyId");
  if (!caller || !familyId) return null;
  const family = await tx.get(`families/${familyId}`);
  const members = memberList(family);
  if (!members.includes(callerUid)) return null;
  const others: Membership["others"] = [];
  for (const uid of members) {
    if (uid === callerUid) continue;
    const data = await tx.get(`users/${uid}`);
    if (data && str(data, "familyId") === familyId) others.push({ uid, data });
  }
  return { caller, family, familyId, members, others };
}

export type Promotion = { ok: true; promoted: string } | Refusal;

/** An Admin makes a Member of their family an Admin. */
export async function planPromotion(tx: Tx, callerUid: string, targetUid: string): Promise<Promotion> {
  const caller = await tx.get(`users/${callerUid}`);
  const familyId = str(caller, "familyId");
  if (str(caller, "role") !== "Admin" || !familyId) return refuse(403, "not_admin");
  const members = memberList(await tx.get(`families/${familyId}`));
  if (!members.includes(callerUid)) return refuse(403, "not_admin");
  if (targetUid === callerUid) return refuse(409, "already_admin");
  if (!members.includes(targetUid)) return refuse(404, "not_a_member");
  const target = await tx.get(`users/${targetUid}`);
  if (!target || str(target, "familyId") !== familyId) return refuse(404, "not_a_member");
  if (str(target, "role") === "Admin") return refuse(409, "already_admin");

  tx.update(`users/${targetUid}`, { role: "Admin" });
  return { ok: true, promoted: targetUid };
}

export type Leave = { ok: true; newFamilyId: string; familyId: string; formerMembers: string[]; revocation: LinkRevocation } | Refusal;

/**
 * The caller leaves their family for a vault of their own, keeping what they
 * stored. Someone alone has nowhere to leave (they delete the vault instead),
 * and the last Admin must make someone else an Admin first, so a family is
 * never left without one.
 */
export async function planLeave(tx: Tx, callerUid: string, newFamilyId: string, revocationId: string): Promise<Leave> {
  const m = await readMembership(tx, callerUid);
  if (!m) return refuse(404, "no_family");
  if (!m.others.length) return refuse(409, "alone");
  if (str(m.caller, "role") === "Admin" && !m.others.some((o) => str(o.data, "role") === "Admin")) return refuse(409, "last_admin");

  const revocation = nextRevocation(m.family, familyFolders(m.familyId, m.members), revocationId);
  tx.update(`families/${m.familyId}`, { members: m.members.filter((uid) => uid !== callerUid), linkRevocation: revocation });
  tx.set(`families/${newFamilyId}`, { createdBy: callerUid, members: [callerUid], invites: [] });
  tx.update(`users/${callerUid}`, { familyId: newFamilyId, role: "Admin" });
  return { ok: true, newFamilyId, familyId: m.familyId, formerMembers: m.members, revocation };
}

export type ResumeRevocation = { ok: true; familyId: string; revocation: LinkRevocation | null } | Refusal;

/** `revoke-links`: an Admin of a family whose link revocation didn't finish. Reads only. */
export async function planResumeRevocation(tx: Tx, callerUid: string): Promise<ResumeRevocation> {
  const m = await readMembership(tx, callerUid);
  if (!m || str(m.caller, "role") !== "Admin") return refuse(403, "not_admin");
  return { ok: true, familyId: m.familyId, revocation: pendingRevocation(m.family) };
}

export type VaultDeletion = { ok: true; familyId: string } | Refusal;

/**
 * Step 1 of deleting a vault: only someone alone in their family may. Pending
 * invites are cleared here, so nobody can join while the files are deleted.
 */
export async function planVaultDeletion(tx: Tx, callerUid: string): Promise<VaultDeletion> {
  const m = await readMembership(tx, callerUid);
  if (!m) return refuse(404, "no_family");
  if (m.others.length) return refuse(409, "not_alone");
  tx.update(`families/${m.familyId}`, { invites: [] });
  return { ok: true, familyId: m.familyId };
}

/** Step 3, once the files are gone: still alone in that same family? Then the records go too, the Household's included. */
export async function finishVaultDeletion(tx: Tx, callerUid: string, familyId: string): Promise<VaultDeletion> {
  const m = await readMembership(tx, callerUid);
  if (!m || m.familyId !== familyId) return refuse(409, "changed");
  if (m.others.length) return refuse(409, "not_alone");
  tx.delete(`users/${callerUid}`);
  tx.delete(`vaults/${callerUid}`); // their password vault (encrypted; only they could open it)
  tx.delete(`families/${familyId}`);
  tx.delete(`households/${familyId}`);
  return { ok: true, familyId };
}

// -------------------------------------------------------- file links ---

/** Every Storage folder of a family as it was (with trailing slashes): each member's, and the Household's. */
export const familyFolders = (familyId: string, uids: string[]): string[] => [
  ...uids.map((uid) => `documents/${uid}/`),
  `household/${familyId}/`,
];

/** Objects whose tokens are replaced at the same time. */
const TOKEN_CONCURRENCY = 24;
/**
 * No new object is started after this long, so the function answers well
 * before its 60 s limit (vercel.json) even after listing and the email.
 */
export const REVOKE_BUDGET_MS = 40_000;

/**
 * Every object in the revocation's folders gets a new download token that
 * nobody is given, and is marked with the revocation's id: download URLs made
 * before (from an old record, or by anyone who was allowed to read the file)
 * stop working. Firebase keeps at least one token per object, so tokens are
 * replaced, not deleted. Records aren't touched: they hold Storage paths, and
 * the app reads files only through the SDK, under the security rules. Every
 * object is covered, including files no record lists.
 *
 * Objects already marked with this id are skipped, so a run that stopped
 * (time budget, failure) picks up where it left off. Only a run that does
 * every object clears the family's `linkRevocation` (if it's still this one).
 * Returns whether that happened.
 */
export async function revokeFileLinks(
  familyId: string,
  revocation: LinkRevocation,
  env: MembershipEnv,
  deps: MembershipDeps
): Promise<boolean> {
  if (!env.VITE_FIREBASE_STORAGE_BUCKET?.trim()) return false;
  const clock = deps.clock ?? Date.now;
  const deadline = clock() + REVOKE_BUDGET_MS;
  let complete = true;
  for (const folder of revocation.folders) {
    if (clock() >= deadline) {
      complete = false;
      break;
    }
    try {
      const todo = (await deps.listFiles(folder, env)).filter((file) => file.mark !== revocation.id);
      let next = 0;
      const lane = async () => {
        while (next < todo.length) {
          if (clock() >= deadline) {
            complete = false;
            return;
          }
          const { path } = todo[next++];
          try {
            await deps.setDownloadToken(path, deps.newToken(), revocation.id, env); // false: deleted meanwhile, nothing to revoke
          } catch (error) {
            complete = false;
            console.error(`membership: replacing a download token under ${folder} failed`, error);
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(TOKEN_CONCURRENCY, todo.length) }, lane));
    } catch (error) {
      complete = false;
      console.error(`membership: listing ${folder} failed`, error);
    }
  }
  if (!complete) {
    console.warn(`membership: link revocation ${revocation.id} of family ${familyId} is unfinished; an Admin can finish it (revoke-links)`);
    return false;
  }
  try {
    await deps.transaction(env, async (tx) => {
      const family = await tx.get(`families/${familyId}`);
      if (family && pendingRevocation(family)?.id === revocation.id) tx.update(`families/${familyId}`, { linkRevocation: null });
    });
  } catch (error) {
    // Every object is done; a leftover record only means the next run skips them all.
    console.error("membership: clearing the finished link revocation failed", error);
  }
  return true;
}

// ------------------------------------------------------------- the email ---

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => ESCAPES[c]);
const oneLine = (value: string) => value.replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60);

export function appUrl(env: MembershipEnv): string | null {
  const raw = env.APP_URL?.trim() || (env.VERCEL_PROJECT_PRODUCTION_URL?.trim() && `https://${env.VERCEL_PROJECT_PRODUCTION_URL.trim()}`);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.hostname === "localhost" ? url.origin : null;
  } catch {
    return null;
  }
}

export function buildRemovalEmail({ to, removedBy, link }: { to: string; removedBy: string; link: string }): MailMessage {
  const who = oneLine(removedBy) || "Your family's Admin";
  const subject = `You're no longer in ${who}'s family on FamilyVault`;
  const url = `${link}/login`;
  const e = { who: escapeHtml(who), url: escapeHtml(url) };
  const font = "'Helvetica Neue',Arial,sans-serif";

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light only"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#f3f1ea;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f3f1ea;">
    <tr><td align="center" style="padding:32px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
        <tr><td style="background:#121317;border-radius:24px 24px 0 0;padding:28px 32px;">
          <div style="font:700 18px/24px ${font};color:#f5f5f2;">Family<span style="color:#c5f04d;">Vault</span></div>
          <h1 style="margin:24px 0 0 0;font:700 24px/30px ${font};color:#f5f5f2;">You're no longer in ${e.who}'s family</h1>
        </td></tr>
        <tr><td style="background:#ffffff;padding:32px;font:400 16px/24px ${font};color:#3a3d44;">
          <p style="margin:0 0 16px 0;">${e.who} removed you from their family on FamilyVault. You can no longer see the family's documents or passwords.</p>
          <p style="margin:0 0 24px 0;"><strong style="color:#14161a;">Everything you stored is still yours.</strong> Your documents and passwords are now in your own vault, where you are the Admin.</p>
          <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
            <td align="center" bgcolor="#c5f04d" style="border-radius:999px;">
              <a href="${e.url}" target="_blank" style="display:inline-block;padding:14px 28px;font:700 15px/18px ${font};color:#121317;text-decoration:none;border-radius:999px;">Open your vault &rarr;</a>
            </td>
          </tr></table>
          <p style="margin:24px 0 0 0;font-size:14px;color:#6b6e75;">To join a family again, ask its Admin to send you a new invitation.</p>
        </td></tr>
        <tr><td style="background:#ebe8de;border-radius:0 0 24px 24px;padding:20px 32px;font:400 12px/18px ${font};color:#6b6e75;">
          If the button doesn't work, copy this link: <a href="${e.url}" style="color:#6b6e75;">${e.url}</a>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  const text = [
    `${who} removed you from their family on FamilyVault. You can no longer see the family's documents or passwords.`,
    "",
    "Everything you stored is still yours: your documents and passwords are now in your own vault, where you are the Admin.",
    `Open it: ${url}`,
    "",
    "To join a family again, ask its Admin to send you a new invitation.",
  ].join("\n");

  return { to, subject, html, text };
}

// ------------------------------------------------------------- handler ---

const ACTIONS = ["remove", "promote", "leave", "revoke-links", "delete-vault"] as const;
type Action = (typeof ACTIONS)[number];
const isAction = (value: unknown): value is Action => ACTIONS.includes(value as Action);

export async function handleMembership(request: Request, env: MembershipEnv, deps: MembershipDeps = defaultDeps): Promise<Response> {
  if (request.method !== "POST") return json(405, { error: "method_not_allowed" });
  if (!env.FIREBASE_SERVICE_ACCOUNT || !env.VITE_FIREBASE_PROJECT_ID) return json(500, { error: "not_configured" });

  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return json(401, { error: "unauthenticated" });
  let callerUid: string;
  try {
    callerUid = (await deps.verifyIdToken(token, env)).uid;
  } catch {
    return json(401, { error: "unauthenticated" });
  }

  let body: { action?: unknown; uid?: unknown };
  try {
    body = ((await request.json()) ?? {}) as typeof body;
  } catch {
    body = {};
  }
  const { action, uid } = body;
  if (!isAction(action)) return json(400, { error: "invalid_action" });
  if ((action === "remove" || action === "promote") && !isUid(uid)) return json(400, { error: "invalid_uid" });
  const target = uid as string;

  try {
    switch (action) {
      case "remove":
        return await remove(callerUid, target, env, deps);
      case "promote": {
        const result = await deps.transaction(env, (tx) => planPromotion(tx, callerUid, target));
        return result.ok ? json(200, { promoted: true }) : json(result.status, { error: result.error });
      }
      case "leave": {
        const result = await deps.transaction(env, (tx) => planLeave(tx, callerUid, deps.newFamilyId(), deps.newToken()));
        if (!result.ok) return json(result.status, { error: result.error });
        return json(200, { left: true, linksRevoked: await revokeFileLinks(result.familyId, result.revocation, env, deps) });
      }
      case "revoke-links": {
        const result = await deps.transaction(env, (tx) => planResumeRevocation(tx, callerUid));
        if (!result.ok) return json(result.status, { error: result.error });
        if (!result.revocation) return json(200, { linksRevoked: true });
        return json(200, { linksRevoked: await revokeFileLinks(result.familyId, result.revocation, env, deps) });
      }
      case "delete-vault":
        return await deleteVault(callerUid, env, deps);
    }
  } catch (error) {
    console.error(`membership: ${action} failed`, error);
    return json(500, { error: "failed" });
  }
}

async function remove(callerUid: string, targetUid: string, env: MembershipEnv, deps: MembershipDeps): Promise<Response> {
  const result = await deps.transaction(env, (tx) => planRemoval(tx, callerUid, targetUid, deps.newFamilyId(), deps.newToken()));
  if (!result.ok) return json(result.status, { error: result.error });

  // The removal stands even if revoking links or the email fails.
  const linksRevoked = await revokeFileLinks(result.familyId, result.revocation, env, deps);

  let emailed = false;
  const link = appUrl(env);
  if (result.removed.email && link && env.GMAIL_USER && env.GMAIL_APP_PASSWORD) {
    try {
      await deps.sendMail(buildRemovalEmail({ to: result.removed.email, removedBy: result.by.name, link }), env);
      emailed = true;
    } catch (error) {
      console.error("membership: removal email failed", error);
    }
  }
  return json(200, { removed: true, emailed, linksRevoked });
}

/**
 * Files first, records after: if deleting files fails, the records (and the
 * links in them) are still there and the person can try again. The files are
 * swept once more after the records are gone, for an upload that raced in.
 * The sign-in account goes last; if that fails, signing in again simply
 * starts a new, empty vault.
 */
async function deleteVault(callerUid: string, env: MembershipEnv, deps: MembershipDeps): Promise<Response> {
  if (!env.VITE_FIREBASE_STORAGE_BUCKET?.trim()) return json(500, { error: "not_configured" });

  const check = await deps.transaction(env, (tx) => planVaultDeletion(tx, callerUid));
  if (!check.ok) return json(check.status, { error: check.error });

  // Their own files, and the Household's: it was a family of one.
  const folders = [`documents/${callerUid}/`, `household/${check.familyId}/`];
  for (const folder of folders) await deps.deleteFiles(folder, env);

  const done = await deps.transaction(env, (tx) => finishVaultDeletion(tx, callerUid, check.familyId));
  if (!done.ok) return json(done.status, { error: done.error });

  for (const folder of folders) {
    try {
      await deps.deleteFiles(folder, env);
    } catch (error) {
      console.error("membership: second file sweep failed", error);
    }
  }
  let accountDeleted = true;
  try {
    await deps.deleteAuthUser(callerUid, env);
  } catch (error) {
    accountDeleted = false;
    console.error("membership: deleting the auth account failed", error);
  }
  return json(200, { deleted: true, accountDeleted });
}

// ------------------------------------------------- real implementations ---

/**
 * Replaces every download token of a Storage object with `token`: URLs with
 * the old token(s) stop working. False if the object is gone. (Exported for the
 * emulator test in rules-tests/.)
 */
export async function replaceDownloadToken(
  file: { setMetadata(metadata: { metadata: Record<string, string | null> }): Promise<unknown> },
  token: string,
  mark?: string
): Promise<boolean> {
  try {
    // Clear first, then set: setting the key alone can add to the token list
    // instead of replacing it (the Storage emulator does), leaving old links alive.
    await file.setMetadata({ metadata: { firebaseStorageDownloadTokens: null } });
    await file.setMetadata({ metadata: { firebaseStorageDownloadTokens: token, ...(mark && { [REVOCATION_MARK]: mark }) } });
    return true;
  } catch (error) {
    if ((error as { code?: number }).code === 404) return false;
    throw error;
  }
}

/** Custom metadata key: the id of the link revocation that last renewed the object's token. */
export const REVOCATION_MARK = "familyvaultLinkRevocation";

let adminApp: import("firebase-admin/app").App | undefined;
const getAdminApp = async (env: MembershipEnv) => {
  if (adminApp) return adminApp;
  const { cert, getApps, initializeApp } = await import("firebase-admin/app");
  adminApp = getApps()[0] ?? initializeApp({ credential: cert(JSON.parse(env.FIREBASE_SERVICE_ACCOUNT!)), projectId: env.VITE_FIREBASE_PROJECT_ID });
  return adminApp;
};

const defaultDeps: MembershipDeps = {
  async verifyIdToken(token, env) {
    const { getAuth } = await import("firebase-admin/auth");
    const decoded = await getAuth(await getAdminApp(env)).verifyIdToken(token);
    return { uid: decoded.uid };
  },

  async transaction(env, work) {
    const { getFirestore } = await import("firebase-admin/firestore");
    const db = getFirestore(await getAdminApp(env));
    return db.runTransaction((t) =>
      work({
        async get(path) {
          const snap = await t.get(db.doc(path));
          return snap.exists ? (snap.data() as Data) : null;
        },
        set: (path, data) => void t.set(db.doc(path), data),
        update: (path, data) => void t.update(db.doc(path), data as Record<string, import("firebase-admin/firestore").FieldValue | Partial<unknown>>),
        delete: (path) => void t.delete(db.doc(path)),
      })
    );
  },

  newFamilyId: () => crypto.randomUUID(),
  newToken: () => crypto.randomUUID(),

  async setDownloadToken(path, token, mark, env) {
    const { getStorage } = await import("firebase-admin/storage");
    return replaceDownloadToken(getStorage(await getAdminApp(env)).bucket(env.VITE_FIREBASE_STORAGE_BUCKET).file(path), token, mark);
  },

  async listFiles(prefix, env) {
    const { getStorage } = await import("firebase-admin/storage");
    const [files] = await getStorage(await getAdminApp(env)).bucket(env.VITE_FIREBASE_STORAGE_BUCKET).getFiles({ prefix });
    return files.map((file) => {
      const mark = file.metadata.metadata?.[REVOCATION_MARK];
      return { path: file.name, ...(typeof mark === "string" && { mark }) };
    });
  },

  async deleteFiles(prefix, env) {
    const { getStorage } = await import("firebase-admin/storage");
    await getStorage(await getAdminApp(env)).bucket(env.VITE_FIREBASE_STORAGE_BUCKET).deleteFiles({ prefix, force: true });
  },

  async deleteAuthUser(uid, env) {
    const { getAuth } = await import("firebase-admin/auth");
    try {
      await getAuth(await getAdminApp(env)).deleteUser(uid);
    } catch (error) {
      if ((error as { code?: string }).code !== "auth/user-not-found") throw error;
    }
  },

  async sendMail(message, env) {
    const { createTransport } = await import("nodemailer");
    const transport = createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: { user: env.GMAIL_USER, pass: env.GMAIL_APP_PASSWORD?.replace(/\s+/g, "") },
    });
    await transport.sendMail({ from: { name: "FamilyVault", address: env.GMAIL_USER! }, ...message });
  },
};

export function POST(request: Request) {
  return handleMembership(request, process.env);
}
