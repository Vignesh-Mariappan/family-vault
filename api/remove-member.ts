/**
 * Vercel Function: POST /api/remove-member { uid }
 * An Admin removes a member from their family. The member is not deleted:
 * they move to a new family of their own, as its Admin, and keep their
 * documents and passwords (they live on users/{uid} and under
 * documents/{uid}/ in Storage, so nothing has to move). Then they are told
 * by email.
 *
 * Rules (checked inside one Firestore transaction, so concurrent changes
 * can't slip between the check and the write):
 *  - the caller is signed in (Firebase ID token) and is an Admin of their family;
 *  - the target is a member of that same family, is not the caller and is
 *    not an Admin.
 *
 * Firestore security rules forbid every client from changing `members`,
 * `role` or `familyId`, so this runs with the Admin SDK
 * (FIREBASE_SERVICE_ACCOUNT, the service-account key JSON).
 *
 * Self-contained on purpose: the package is ESM, and a relative import in a
 * function file can fail to resolve at runtime (see api/firebase-auth.ts).
 */

declare const process: { env: RemoveEnv };

export interface RemoveEnv {
  FIREBASE_SERVICE_ACCOUNT?: string;
  VITE_FIREBASE_PROJECT_ID?: string;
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
}

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface RemoveDeps {
  verifyIdToken: (token: string, env: RemoveEnv) => Promise<{ uid: string }>;
  transaction: <T>(env: RemoveEnv, work: (tx: Tx) => Promise<T>) => Promise<T>;
  newFamilyId: () => string;
  sendMail: (message: MailMessage, env: RemoveEnv) => Promise<void>;
}

const json = (status: number, body: Data) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** Firebase uids are 1-128 characters; never a path separator. */
const isUid = (value: unknown): value is string => typeof value === "string" && /^[^/\s]{1,128}$/.test(value);

const str = (data: Data | null, key: string) => (typeof data?.[key] === "string" ? (data[key] as string) : "");

// ------------------------------------------------------------- the rules ---

export type Removal =
  | { ok: true; removed: { uid: string; email: string; name: string }; by: { name: string }; newFamilyId: string | null }
  | { ok: false; status: number; error: string };

/**
 * Checks the rules and queues the writes on `tx`. Reads come first, as
 * Firestore transactions require.
 */
export async function planRemoval(tx: Tx, callerUid: string, targetUid: string, newFamilyId: string): Promise<Removal> {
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

  tx.update(`families/${familyId}`, { members: members.filter((m) => m !== targetUid) });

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
    newFamilyId: hasRecord ? newFamilyId : null,
  };
}

// ------------------------------------------------------------- the email ---

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => ESCAPES[c]);
const oneLine = (value: string) => value.replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60);

export function appUrl(env: RemoveEnv): string | null {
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

export async function handleRemoveMember(request: Request, env: RemoveEnv, deps: RemoveDeps = defaultDeps): Promise<Response> {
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

  let targetUid: unknown;
  try {
    targetUid = ((await request.json()) as { uid?: unknown }).uid;
  } catch {
    targetUid = undefined;
  }
  if (!isUid(targetUid)) return json(400, { error: "invalid_uid" });

  let result: Removal;
  try {
    result = await deps.transaction(env, (tx) => planRemoval(tx, callerUid, targetUid, deps.newFamilyId()));
  } catch (error) {
    console.error("remove-member: transaction failed", error);
    return json(500, { error: "failed" });
  }
  if (!result.ok) return json(result.status, { error: result.error });

  // The removal stands even if the email fails.
  let emailed = false;
  const link = appUrl(env);
  if (result.removed.email && link && env.GMAIL_USER && env.GMAIL_APP_PASSWORD) {
    try {
      await deps.sendMail(buildRemovalEmail({ to: result.removed.email, removedBy: result.by.name, link }), env);
      emailed = true;
    } catch (error) {
      console.error("remove-member: email failed", error);
    }
  }
  return json(200, { removed: true, emailed });
}

// ------------------------------------------------- real implementations ---

let adminApp: import("firebase-admin/app").App | undefined;
const getAdminApp = async (env: RemoveEnv) => {
  if (adminApp) return adminApp;
  const { cert, getApps, initializeApp } = await import("firebase-admin/app");
  adminApp = getApps()[0] ?? initializeApp({ credential: cert(JSON.parse(env.FIREBASE_SERVICE_ACCOUNT!)), projectId: env.VITE_FIREBASE_PROJECT_ID });
  return adminApp;
};

const defaultDeps: RemoveDeps = {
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
      })
    );
  },

  newFamilyId: () => crypto.randomUUID(),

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
  return handleRemoveMember(request, process.env);
}
