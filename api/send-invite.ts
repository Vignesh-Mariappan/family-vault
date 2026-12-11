/**
 * Vercel Function: POST /api/send-invite { email }
 * Emails an invitation to someone the caller has already invited (their
 * address is in the family's `invites`). Sent through Gmail SMTP as
 * GMAIL_USER (familyvaultapp@gmail.com) with an app password.
 *
 * This must never become an open relay that sends mail as our address, so the
 * function only sends when all of these hold:
 *  1. The Authorization header carries a valid Firebase ID token for this
 *     project (signature, issuer, audience and expiry checked).
 *  2. The caller's users/{uid} doc says role "Admin"; the family comes from
 *     that doc, never from the request.
 *  3. That family's `invites` contains the address.
 * Firestore is read over REST with the caller's own token, so the security
 * rules apply and no service-account key is needed.
 *
 * Self-contained on purpose: the package is ESM, and a relative import in a
 * function file can fail to resolve at runtime (see api/firebase-auth.ts).
 */

declare const process: { env: InviteEnv };

export interface InviteEnv {
  GMAIL_USER?: string;
  GMAIL_APP_PASSWORD?: string;
  /** Link in the email. Falls back to Vercel's production URL. */
  APP_URL?: string;
  VERCEL_PROJECT_PRODUCTION_URL?: string;
  VITE_FIREBASE_PROJECT_ID?: string;
}

export interface Caller {
  uid: string;
}

/** Firestore REST "fields" object (only the shapes read here). */
type Fields = Record<string, { stringValue?: string; arrayValue?: { values?: { stringValue?: string }[] } }>;

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface InviteDeps {
  verifyIdToken: (token: string, projectId: string) => Promise<Caller>;
  /** Fields of the document at `path`, or null if it is missing or the rules deny it. */
  readDoc: (path: string, idToken: string, projectId: string) => Promise<Fields | null>;
  sendMail: (message: MailMessage, env: InviteEnv) => Promise<void>;
}

/** The same pattern as the invite form (src/features/family/InviteMemberForm.tsx). */
const EMAIL_PATTERN = /^(?!\.)(?!.*\.\.)([A-Za-z0-9_'+\-.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;
export const isValidEmail = (email: string) => email.length <= 254 && EMAIL_PATTERN.test(email);

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => ESCAPES[c]);

/** Display names come from Google and end up in a subject line: one line, bounded. */
export const cleanName = (value: string | undefined) =>
  (value ?? "")
    .replace(/\p{Cc}+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);

export function appUrl(env: InviteEnv): string | null {
  const raw = env.APP_URL?.trim() || (env.VERCEL_PROJECT_PRODUCTION_URL?.trim() && `https://${env.VERCEL_PROJECT_PRODUCTION_URL.trim()}`);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.hostname !== "localhost") return null;
    return url.origin;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------- the email ---

export interface InviteEmail {
  inviterName: string;
  inviterEmail: string;
  inviteeEmail: string;
  link: string;
}

export function buildInviteEmail({ inviterName, inviterEmail, inviteeEmail, link }: InviteEmail): MailMessage {
  const who = inviterName || inviterEmail || "A family member";
  const subject = `${who} invited you to their FamilyVault`;
  // ?invite= makes sign-in pre-select this account and refuse any other (src/lib/invite.ts).
  const loginUrl = `${link}/login?invite=${encodeURIComponent(inviteeEmail)}`;
  const e = {
    who: escapeHtml(who),
    inviterEmail: escapeHtml(inviterEmail),
    invitee: escapeHtml(inviteeEmail),
    url: escapeHtml(loginUrl),
    host: escapeHtml(new URL(link).host),
  };

  const step = (n: number, title: string, body: string) => `
            <tr>
              <td width="40" valign="top" style="padding:0 0 18px 0;">
                <div style="width:28px;height:28px;line-height:28px;border-radius:14px;background:#1b1d22;color:#c5f04d;font:600 13px/28px 'Helvetica Neue',Arial,sans-serif;text-align:center;">${n}</div>
              </td>
              <td valign="top" style="padding:3px 0 18px 0;font:400 15px/22px 'Helvetica Neue',Arial,sans-serif;color:#3a3d44;">
                <strong style="color:#14161a;">${title}</strong><br>${body}
              </td>
            </tr>`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light only">
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background:#f3f1ea;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${e.who} wants to share the family's documents and passwords with you. Sign in with ${e.invitee} to join.</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f3f1ea;">
    <tr>
      <td align="center" style="padding:32px 16px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
          <tr>
            <td style="background:#121317;border-radius:24px 24px 0 0;padding:28px 32px;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td style="width:36px;height:36px;border-radius:10px;background:#c5f04d;text-align:center;font:700 18px/36px 'Helvetica Neue',Arial,sans-serif;color:#121317;">&#9673;</td>
                  <td style="padding-left:12px;font:700 18px/36px 'Helvetica Neue',Arial,sans-serif;color:#f5f5f2;letter-spacing:-0.2px;">Family<span style="color:#c5f04d;">Vault</span></td>
                </tr>
              </table>
              <p style="margin:28px 0 6px 0;font:600 11px/16px 'Courier New',monospace;letter-spacing:2px;text-transform:uppercase;color:#c5f04d;">You're invited</p>
              <h1 style="margin:0;font:700 26px/32px 'Helvetica Neue',Arial,sans-serif;color:#f5f5f2;letter-spacing:-0.4px;">${e.who} wants you in the family vault</h1>
            </td>
          </tr>
          <tr>
            <td style="background:#ffffff;padding:32px;">
              <p style="margin:0 0 20px 0;font:400 16px/24px 'Helvetica Neue',Arial,sans-serif;color:#3a3d44;">
                ${e.who}${e.inviterEmail && e.inviterEmail !== e.who ? ` (<a href="mailto:${e.inviterEmail}" style="color:#3a3d44;">${e.inviterEmail}</a>)` : ""} invited you to <strong style="color:#14161a;">FamilyVault</strong>, a private place for your family's important documents (passports, insurance, health reports, certificates) and a shared password list.
              </p>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 28px 0;">
                <tr>
                  <td align="center" bgcolor="#c5f04d" style="border-radius:999px;">
                    <a href="${e.url}" target="_blank" style="display:inline-block;padding:15px 30px;font:700 16px/18px 'Helvetica Neue',Arial,sans-serif;color:#121317;text-decoration:none;border-radius:999px;">Join the family vault &rarr;</a>
                  </td>
                </tr>
              </table>
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
${step(1, "Open FamilyVault", `Tap the button above, or go to <a href="${e.url}" style="color:#4d7c0f;">${e.host}</a>.`)}
${step(2, "Sign in with Google", `Use <strong style="color:#14161a;">${e.invitee}</strong>, the address this email was sent to.`)}
${step(3, "You're in", `You join ${e.who}'s family automatically and can see what they share with you.`)}
              </table>
              <div style="margin-top:8px;padding:14px 16px;border-radius:14px;background:#fff6e5;font:400 14px/20px 'Helvetica Neue',Arial,sans-serif;color:#6b4a12;">
                <strong>Use this exact Google account.</strong> FamilyVault will only let you join as ${e.invitee}, so pick that account when Google asks.
              </div>
            </td>
          </tr>
          <tr>
            <td style="background:#ebe8de;border-radius:0 0 24px 24px;padding:20px 32px;font:400 12px/18px 'Helvetica Neue',Arial,sans-serif;color:#6b6e75;">
              You got this email because ${e.who} entered ${e.invitee} in FamilyVault. Not expecting it? Ignore it: nothing happens unless you sign in.<br>
              If the button doesn't work, copy this link: <a href="${e.url}" style="color:#6b6e75;">${e.url}</a>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const text = [
    `${who}${inviterEmail && inviterEmail !== who ? ` (${inviterEmail})` : ""} invited you to FamilyVault, a private place for your family's documents and passwords.`,
    "",
    "To join:",
    `1. Open ${loginUrl}`,
    `2. Sign in with Google using ${inviteeEmail}, the address this email was sent to.`,
    `3. You join ${who}'s family automatically.`,
    "",
    `Use this exact Google account: FamilyVault only lets you join as ${inviteeEmail}.`,
    "",
    "Not expecting this? Ignore it: nothing happens unless you sign in.",
  ].join("\n");

  return { to: inviteeEmail, subject, html, text };
}

// ------------------------------------------------------------- handler ---

const str = (fields: Fields | null, key: string) => fields?.[key]?.stringValue ?? "";

export async function handleSendInvite(request: Request, env: InviteEnv, deps: InviteDeps = defaultDeps): Promise<Response> {
  if (request.method !== "POST") return json(405, { error: "method_not_allowed" });

  const projectId = env.VITE_FIREBASE_PROJECT_ID?.trim();
  const link = appUrl(env);
  if (!projectId || !link || !env.GMAIL_USER || !env.GMAIL_APP_PASSWORD) return json(500, { error: "not_configured" });

  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return json(401, { error: "unauthenticated" });
  let caller: Caller;
  try {
    caller = await deps.verifyIdToken(token, projectId);
  } catch {
    return json(401, { error: "unauthenticated" });
  }

  let email: string;
  try {
    const body = (await request.json()) as { email?: unknown };
    email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  } catch {
    email = "";
  }
  if (!isValidEmail(email)) return json(400, { error: "invalid_email" });

  const user = await deps.readDoc(`users/${encodeURIComponent(caller.uid)}`, token, projectId);
  const familyId = str(user, "familyId");
  if (str(user, "role") !== "Admin" || !familyId) return json(403, { error: "forbidden" });

  const family = await deps.readDoc(`families/${encodeURIComponent(familyId)}`, token, projectId);
  const invites = family?.invites?.arrayValue?.values?.map((v) => v.stringValue) ?? [];
  if (!invites.includes(email)) return json(403, { error: "not_invited" });

  const message = buildInviteEmail({
    inviterName: cleanName(str(user, "displayName")),
    inviterEmail: str(user, "email"),
    inviteeEmail: email,
    link,
  });
  try {
    await deps.sendMail(message, env);
  } catch (error) {
    console.error("send-invite: SMTP failed", error);
    return json(502, { error: "send_failed" });
  }
  return json(200, { sent: true });
}

// ------------------------------------------------- real implementations ---

const GOOGLE_JWKS = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
let jwks: ReturnType<typeof import("jose").createRemoteJWKSet> | undefined;

const defaultDeps: InviteDeps = {
  async verifyIdToken(token, projectId) {
    const { createRemoteJWKSet, jwtVerify } = await import("jose");
    jwks ??= createRemoteJWKSet(new URL(GOOGLE_JWKS));
    const { payload } = await jwtVerify(token, jwks, {
      issuer: `https://securetoken.google.com/${projectId}`,
      audience: projectId,
      algorithms: ["RS256"],
    });
    if (!payload.sub) throw new Error("token has no subject");
    return { uid: payload.sub };
  },

  async readDoc(path, idToken, projectId) {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/${path}`;
    const res = await fetch(url, { headers: { authorization: `Bearer ${idToken}` } });
    if (!res.ok) return null;
    return ((await res.json()) as { fields?: Fields }).fields ?? null;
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
  return handleSendInvite(request, process.env);
}
