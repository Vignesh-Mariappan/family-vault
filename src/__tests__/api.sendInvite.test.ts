import { describe, expect, it, vi } from "vitest";
import vercel from "../../vercel.json";
import { appUrl, buildInviteEmail, cleanName, escapeHtml, handleSendInvite, type InviteDeps, type InviteEnv, type MailMessage } from "../../api/send-invite";

const ENV: InviteEnv = {
  GMAIL_USER: "familyvaultapp@gmail.com",
  GMAIL_APP_PASSWORD: "abcd efgh ijkl mnop",
  APP_URL: "https://family.example.app",
  VITE_FIREBASE_PROJECT_ID: "demo-proj",
};

type Docs = Record<string, Record<string, unknown>>;
const str = (v: string) => ({ stringValue: v });
const arr = (vs: string[]) => ({ arrayValue: { values: vs.map(str) } });

const DOCS: Docs = {
  "users/alice": { role: str("Admin"), familyId: str("fam1"), displayName: str("Alice Admin"), email: str("alice@example.com") },
  "users/bob": { role: str("Member"), familyId: str("fam1"), displayName: str("Bob"), email: str("bob@example.com") },
  "users/mallory": { role: str("Admin"), familyId: str("fam2"), displayName: str("Mallory"), email: str("m@example.com") },
  "families/fam1": { invites: arr(["dave@example.com"]) },
  "families/fam2": { invites: arr([]) },
};

/** Tokens are "token:<uid>"; anything else fails verification, like a forged or expired token. */
const makeDeps = (docs: Docs = DOCS) => {
  const sent: MailMessage[] = [];
  const deps: InviteDeps = {
    verifyIdToken: vi.fn(async (token: string, projectId: string) => {
      if (projectId !== "demo-proj" || !token.startsWith("token:")) throw new Error("invalid token");
      return { uid: token.slice(6) };
    }),
    readDoc: vi.fn(async (path: string, idToken: string) => (idToken.startsWith("token:") ? ((docs[path] as never) ?? null) : null)),
    sendMail: vi.fn(async (message: MailMessage) => void sent.push(message)),
  };
  return { deps, sent };
};

const post = (body: unknown, token: string | null = "token:alice", method = "POST") =>
  new Request("https://family.example.app/api/send-invite", {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: method === "GET" ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });

describe("POST /api/send-invite", () => {
  it("emails an invitee of the caller's family, from the app's Gmail address", async () => {
    const { deps, sent } = makeDeps();
    const res = await handleSendInvite(post({ email: "Dave@Example.com" }), ENV, deps);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sent: true });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("dave@example.com");
    expect(sent[0].subject).toBe("Alice Admin invited you to their FamilyVault");
    // The link names the invited address, so sign-in can insist on that account.
    expect(sent[0].html).toContain('href="https://family.example.app/login?invite=dave%40example.com"');
    expect(sent[0].text).toContain("https://family.example.app/login?invite=dave%40example.com");
    expect(sent[0].text).toContain("Sign in with Google using dave@example.com");
    expect(deps.sendMail).toHaveBeenCalledWith(expect.anything(), ENV);
  });

  it("reads Firestore with the caller's own token, so security rules apply", async () => {
    const { deps } = makeDeps();
    await handleSendInvite(post({ email: "dave@example.com" }), ENV, deps);
    expect(deps.readDoc).toHaveBeenCalledWith("users/alice", "token:alice", "demo-proj");
    expect(deps.readDoc).toHaveBeenCalledWith("families/fam1", "token:alice", "demo-proj");
  });

  it.each([
    ["no Authorization header", null],
    ["a forged or expired token", "forged"],
  ])("refuses %s (401) and sends nothing", async (_label, token) => {
    const { deps, sent } = makeDeps();
    const res = await handleSendInvite(post({ email: "dave@example.com" }, token), ENV, deps);
    expect(res.status).toBe(401);
    expect(sent).toEqual([]);
  });

  it("refuses a Member: only an Admin can invite (403)", async () => {
    const { deps, sent } = makeDeps();
    const res = await handleSendInvite(post({ email: "dave@example.com" }, "token:bob"), ENV, deps);
    expect(res.status).toBe(403);
    expect(sent).toEqual([]);
  });

  it("refuses an address that is not in the caller's own family invites: not an open relay (403)", async () => {
    const { deps, sent } = makeDeps();
    expect((await handleSendInvite(post({ email: "victim@example.com" }), ENV, deps)).status).toBe(403);
    // Mallory is an Admin, but of another family: Dave is not her invite.
    expect((await handleSendInvite(post({ email: "dave@example.com" }, "token:mallory"), ENV, deps)).status).toBe(403);
    expect(sent).toEqual([]);
  });

  it("refuses a caller with no user record (403)", async () => {
    const { deps, sent } = makeDeps();
    expect((await handleSendInvite(post({ email: "dave@example.com" }, "token:ghost"), ENV, deps)).status).toBe(403);
    expect(sent).toEqual([]);
  });

  it.each([[{}], [{ email: 42 }], [{ email: "not-an-email" }], [{ email: "a@b.co\r\nBcc: x@y.com" }], ["not json"]])("rejects a bad body %j (400)", async (body) => {
    const { deps, sent } = makeDeps();
    expect((await handleSendInvite(post(body), ENV, deps)).status).toBe(400);
    expect(sent).toEqual([]);
  });

  it("only accepts POST", async () => {
    const { deps } = makeDeps();
    expect((await handleSendInvite(post(null, "token:alice", "GET"), ENV, deps)).status).toBe(405);
  });

  it.each(["GMAIL_USER", "GMAIL_APP_PASSWORD", "VITE_FIREBASE_PROJECT_ID", "APP_URL"] as const)("reports missing %s (500) before touching anything", async (key) => {
    const { deps } = makeDeps();
    const res = await handleSendInvite(post({ email: "dave@example.com" }), { ...ENV, [key]: undefined }, deps);
    expect(res.status).toBe(500);
    expect(deps.verifyIdToken).not.toHaveBeenCalled();
  });

  it("reports an SMTP failure as 502", async () => {
    const { deps } = makeDeps();
    deps.sendMail = vi.fn(async () => {
      throw new Error("535 bad credentials");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await handleSendInvite(post({ email: "dave@example.com" }), ENV, deps)).status).toBe(502);
  });

  it("is reachable: the SPA rewrite does not swallow /api/*", () => {
    const spa = vercel.rewrites.at(-1)!.source.replace("/(", "^/(").replace(/\)$/, ")$");
    expect(new RegExp(spa).test("/api/send-invite")).toBe(false);
  });
});

describe("invite email", () => {
  const base = { inviterName: "Alice Admin", inviterEmail: "alice@example.com", inviteeEmail: "dave@example.com", link: "https://family.example.app" };

  it("escapes the inviter's name, which comes from their Google profile", () => {
    const { html, subject } = buildInviteEmail({ ...base, inviterName: '<img src=x onerror="alert(1)">' });
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(subject).not.toMatch(/[\r\n]/);
  });

  it("falls back to the inviter's email when they have no name", () => {
    expect(buildInviteEmail({ ...base, inviterName: "" }).subject).toBe("alice@example.com invited you to their FamilyVault");
  });

  it("tells the invitee which Google account to use, in HTML and plain text", () => {
    const { html, text } = buildInviteEmail(base);
    expect(html).toContain("<strong style=\"color:#14161a;\">dave@example.com</strong>");
    expect(html).toContain("Use this exact Google account.");
    expect(text).toContain("Use this exact Google account");
  });

  it("cleanName strips control characters (no header injection) and bounds the length", () => {
    expect(cleanName("Alice\r\nBcc: x@y.com")).toBe("Alice Bcc: x@y.com");
    expect(cleanName("x".repeat(200))).toHaveLength(60);
    expect(cleanName(undefined)).toBe("");
  });

  it("escapeHtml covers the five HTML metacharacters", () => {
    expect(escapeHtml(`&<>"'`)).toBe("&amp;&lt;&gt;&quot;&#39;");
  });
});

describe("appUrl", () => {
  it("uses APP_URL, reduced to its origin", () => {
    expect(appUrl({ APP_URL: "https://vault.example.com/some/path/" })).toBe("https://vault.example.com");
  });
  it("falls back to Vercel's production domain", () => {
    expect(appUrl({ VERCEL_PROJECT_PRODUCTION_URL: "family-vault.vercel.app" })).toBe("https://family-vault.vercel.app");
  });
  it("refuses plain http (except localhost) and garbage", () => {
    expect(appUrl({ APP_URL: "http://vault.example.com" })).toBeNull();
    expect(appUrl({ APP_URL: "http://localhost:3000" })).toBe("http://localhost:3000");
    expect(appUrl({ APP_URL: "not a url" })).toBeNull();
    expect(appUrl({})).toBeNull();
  });
});
