/**
 * Vercel Function: POST /api/household
 *   { action: "move", category, documentId, toCategory }
 * Moves one of the caller's own documents into their family's Household
 * (households/{familyId}, household/{familyId}/ in Storage).
 *
 * The files are copied inside Cloud Storage (Admin SDK), not through the
 * phone: no download and re-upload, and no dependence on the bucket's CORS
 * settings. Records keep each file's Storage path, never a download URL (its
 * token would skip the security rules); each copy's inherited token is
 * replaced with one nobody is given, so a link to the old file never opens it.
 *
 * Order, so nothing is ever lost:
 *  1. check (read only): the caller is in their family, the document is theirs
 *     and its files are in their own folder, the target category exists;
 *  2. copy every file to the Household's folder;
 *  3. one transaction: re-check, take the document off the caller's record
 *     and add it to the Household (created if needed);
 *  4. delete the originals (best effort; a leftover costs storage, not data).
 * If 2 or 3 fails, the copies are deleted and the document stays where it was.
 *
 * Self-contained on purpose: the package is ESM, and a relative import in a
 * function file can fail to resolve at runtime (see api/firebase-auth.ts).
 */

declare const process: { env: HouseholdEnv };

export interface HouseholdEnv {
  FIREBASE_SERVICE_ACCOUNT?: string;
  VITE_FIREBASE_PROJECT_ID?: string;
  VITE_FIREBASE_STORAGE_BUCKET?: string;
}

type Data = Record<string, unknown>;

/** The slice of a Firestore transaction this needs (real: Admin SDK; tests: in memory). */
export interface Tx {
  get(path: string): Promise<Data | null>;
  set(path: string, data: Data): void;
  /** Keys may be dotted field paths ("documents.HOME"). */
  update(path: string, data: Data): void;
  delete(path: string): void;
}

export interface HouseholdDeps {
  verifyIdToken: (token: string, env: HouseholdEnv) => Promise<{ uid: string }>;
  transaction: <T>(env: HouseholdEnv, work: (tx: Tx) => Promise<T>) => Promise<T>;
  /** LEGACY records: the Storage path a saved download URL points at, or null if it isn't one of this bucket's. */
  pathFromUrl: (url: string, env: HouseholdEnv) => string | null;
  /** Copies a Storage object, giving the copy a new download token that is never handed out. */
  copyFile: (from: string, to: string, env: HouseholdEnv) => Promise<void>;
  /** Deletes a Storage object; a missing one is fine. */
  deleteFile: (path: string, env: HouseholdEnv) => Promise<void>;
  /** A random id for one move attempt (its copies' object names start with it). */
  newAttemptId: () => string;
  now: () => string;
}

const json = (status: number, body: Data) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const str = (data: Data | null | undefined, key: string) => (typeof data?.[key] === "string" ? (data[key] as string) : "");

/** Category keys and document ids: no path separators or dots (they become Storage folders and field paths). */
const isKey = (value: unknown): value is string => typeof value === "string" && /^[\w-]{1,80}$/.test(value);

/** Keys of the built-in categories (src/types Categories). Every vault has them. */
export const BUILT_IN_CATEGORIES = ["PERSONAL", "PROFESSIONAL", "HEALTH", "INVESTMENTS", "EDUCATIONAL", "HOME"];

type StoredFile = { name?: unknown; path?: unknown; url?: unknown } & Data;
type StoredDocument = { id?: unknown; files?: StoredFile[] } & Data;

const list = (record: Data | null, category: string): StoredDocument[] => {
  const docs = (record?.documents as Record<string, unknown> | undefined)?.[category];
  return Array.isArray(docs) ? (docs as StoredDocument[]) : [];
};

/** Each file's Storage path: `path`, or for an old record the path inside its `url`. Null if neither. */
const filePaths = (doc: StoredDocument, pathFromUrl: (url: string) => string | null): (string | null)[] =>
  Array.isArray(doc.files)
    ? doc.files.map((f) => (typeof f?.path === "string" && f.path ? f.path : typeof f?.url === "string" ? pathFromUrl(f.url) : null))
    : [];

/** Inside `folder` (with its trailing slash), with no "." or ".." segment. */
const isUnder = (path: string, folder: string) => path.startsWith(folder) && !path.split("/").some((s) => s === "." || s === "..");

// ------------------------------------------------------------- the rules ---

export type Refusal = { ok: false; status: number; error: string };
const refuse = (status: number, error: string): Refusal => ({ ok: false, status, error });

export interface MoveRequest {
  category: string;
  documentId: string;
  toCategory: string;
}

export type MovePlan =
  | {
      ok: true;
      familyId: string;
      document: StoredDocument;
      /**
       * Each file's current and new Storage path, and its name in the record,
       * in order. Every `to` starts with this attempt's id, so two attempts at
       * the same move never write (or clean up) each other's objects.
       */
      copies: { from: string; to: string; name: string }[];
    }
  | Refusal;

/** Step 1: may this document move, and where do its files go? Reads only. */
export async function planMove(
  tx: Tx,
  callerUid: string,
  request: MoveRequest,
  pathFromUrl: (url: string) => string | null,
  attemptId: string
): Promise<MovePlan> {
  if (!/^[0-9a-f]{8}$/.test(attemptId)) throw new Error("bad attempt id");
  const caller = await tx.get(`users/${callerUid}`);
  const familyId = str(caller, "familyId");
  if (!caller || !familyId) return refuse(403, "not_in_family");
  const family = await tx.get(`families/${familyId}`);
  if (!Array.isArray(family?.members) || !family.members.includes(callerUid)) return refuse(403, "not_in_family");

  const document = list(caller, request.category).find((d) => d.id === request.documentId);
  if (!document) return refuse(404, "not_found");

  const household = await tx.get(`households/${familyId}`);
  if (!categoryExists(household, request.toCategory)) return refuse(400, "invalid_category");
  if (list(household, request.toCategory).some((d) => d.id === request.documentId)) return refuse(409, "already_there");

  const copies: { from: string; to: string; name: string }[] = [];
  const taken = new Set<string>();
  for (const from of filePaths(document, pathFromUrl)) {
    // Only the caller's own files: never copy someone else's into the Household.
    if (!from || !isUnder(from, `documents/${callerUid}/`)) return refuse(409, "cannot_move");
    const name = from.split("/").pop()!;
    let unique = name;
    for (let n = 2; taken.has(unique.toLowerCase()); n++) unique = `${n}_${name}`;
    taken.add(unique.toLowerCase());
    copies.push({ from, to: `household/${familyId}/${request.toCategory}/${request.documentId}/${attemptId}_${unique}`, name: unique });
  }
  if (!copies.length) return refuse(409, "cannot_move");
  return { ok: true, familyId, document, copies };
}

const categoryExists = (household: Data | null, key: string) =>
  BUILT_IN_CATEGORIES.includes(key) ||
  (Array.isArray(household?.customCategories) && (household.customCategories as { id?: unknown }[]).some((c) => c?.id === key));

/**
 * Step 3: nothing changed since step 1? Then the document leaves the caller's
 * record and joins the Household, with the copies' paths, in one transaction.
 * A legacy `url` is dropped: the moved record holds paths only.
 */
export async function commitMove(
  tx: Tx,
  callerUid: string,
  request: MoveRequest,
  plan: Extract<MovePlan, { ok: true }>,
  now: string,
  pathFromUrl: (url: string) => string | null
): Promise<{ ok: true } | Refusal> {
  const caller = await tx.get(`users/${callerUid}`);
  const family = await tx.get(`families/${plan.familyId}`);
  const household = await tx.get(`households/${plan.familyId}`);
  if (str(caller, "familyId") !== plan.familyId || !Array.isArray(family?.members) || !family.members.includes(callerUid))
    return refuse(409, "changed");
  const docs = list(caller, request.category);
  const current = docs.find((d) => d.id === request.documentId);
  // Edited in between (files added or removed)? Then the copies are stale.
  if (!current || JSON.stringify(filePaths(current, pathFromUrl)) !== JSON.stringify(filePaths(plan.document, pathFromUrl)))
    return refuse(409, "changed");
  if (!categoryExists(household, request.toCategory)) return refuse(400, "invalid_category");
  if (list(household, request.toCategory).some((d) => d.id === request.documentId)) return refuse(409, "already_there");

  const moved: StoredDocument = {
    ...current,
    files: (current.files ?? []).map((f, i) => ({
      ...Object.fromEntries(Object.entries(f).filter(([key]) => key !== "url")),
      name: plan.copies[i].name,
      path: plan.copies[i].to,
    })),
    updatedAt: now,
  };
  tx.update(`users/${callerUid}`, { [`documents.${request.category}`]: docs.filter((d) => d.id !== request.documentId) });
  if (household) tx.update(`households/${plan.familyId}`, { [`documents.${request.toCategory}`]: [...list(household, request.toCategory), moved] });
  else tx.set(`households/${plan.familyId}`, { documents: { [request.toCategory]: [moved] } });
  return { ok: true };
}

// ------------------------------------------------------------- handler ---

export async function handleHousehold(request: Request, env: HouseholdEnv, deps: HouseholdDeps = defaultDeps): Promise<Response> {
  if (request.method !== "POST") return json(405, { error: "method_not_allowed" });
  if (!env.FIREBASE_SERVICE_ACCOUNT || !env.VITE_FIREBASE_PROJECT_ID || !env.VITE_FIREBASE_STORAGE_BUCKET?.trim())
    return json(500, { error: "not_configured" });

  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return json(401, { error: "unauthenticated" });
  let callerUid: string;
  try {
    callerUid = (await deps.verifyIdToken(token, env)).uid;
  } catch {
    return json(401, { error: "unauthenticated" });
  }

  let body: { action?: unknown; category?: unknown; documentId?: unknown; toCategory?: unknown };
  try {
    body = ((await request.json()) ?? {}) as typeof body;
  } catch {
    body = {};
  }
  if (body.action !== "move") return json(400, { error: "invalid_action" });
  if (!isKey(body.category) || !isKey(body.documentId) || !isKey(body.toCategory)) return json(400, { error: "invalid_request" });
  const move: MoveRequest = { category: body.category, documentId: body.documentId, toCategory: body.toCategory };

  let plan: MovePlan;
  try {
    const attemptId = deps.newAttemptId();
    plan = await deps.transaction(env, (tx) => planMove(tx, callerUid, move, (url) => deps.pathFromUrl(url, env), attemptId));
  } catch (error) {
    console.error("household: checking the move failed", error);
    return json(500, { error: "failed" });
  }
  if (!plan.ok) return json(plan.status, { error: plan.error });

  const copied: string[] = [];
  const dropCopies = async () => {
    for (const path of copied) await deps.deleteFile(path, env).catch((error) => console.error("household: removing a copy failed", path, error));
  };

  let result: { ok: true } | Refusal;
  try {
    for (const { from, to } of plan.copies) {
      // Recorded first: a copy that fails partway can still leave an object behind.
      // Safe to delete on failure: `to` is unique to this attempt (see planMove).
      copied.push(to);
      await deps.copyFile(from, to, env);
    }
    result = await deps.transaction(env, (tx) => commitMove(tx, callerUid, move, plan, deps.now(), (url) => deps.pathFromUrl(url, env)));
  } catch (error) {
    console.error("household: move failed", error);
    await dropCopies();
    return json(500, { error: "failed" });
  }
  if (!result.ok) {
    await dropCopies();
    return json(result.status, { error: result.error });
  }

  // Moved. The originals are no longer referenced; a failure here leaves an orphan, not a problem.
  let cleanedUp = true;
  for (const { from } of plan.copies) {
    try {
      await deps.deleteFile(from, env);
    } catch (error) {
      cleanedUp = false;
      console.error("household: deleting an original failed", from, error);
    }
  }
  return json(200, { moved: true, cleanedUp });
}

// ------------------------------------------------- real implementations ---

const STORAGE_HOST = "firebasestorage.googleapis.com";

/** "documents/uid/..." from a Firebase download URL of `bucket`, or null for anything else. */
export function storagePathFromUrl(url: string, bucket: string): string | null {
  try {
    const u = new URL(url);
    const match = /^\/v0\/b\/([^/]+)\/o\/([^/]+)$/.exec(u.pathname);
    if (u.hostname !== STORAGE_HOST || !match || decodeURIComponent(match[1]) !== bucket) return null;
    return decodeURIComponent(match[2]);
  } catch {
    return null;
  }
}

let adminApp: import("firebase-admin/app").App | undefined;
const getAdminApp = async (env: HouseholdEnv) => {
  if (adminApp) return adminApp;
  const { cert, getApps, initializeApp } = await import("firebase-admin/app");
  adminApp = getApps()[0] ?? initializeApp({ credential: cert(JSON.parse(env.FIREBASE_SERVICE_ACCOUNT!)), projectId: env.VITE_FIREBASE_PROJECT_ID });
  return adminApp;
};

const bucketOf = async (env: HouseholdEnv) => {
  const { getStorage } = await import("firebase-admin/storage");
  return getStorage(await getAdminApp(env)).bucket(env.VITE_FIREBASE_STORAGE_BUCKET!.trim());
};

const defaultDeps: HouseholdDeps = {
  async verifyIdToken(token, env) {
    const { getAuth } = await import("firebase-admin/auth");
    return { uid: (await getAuth(await getAdminApp(env)).verifyIdToken(token)).uid };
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

  pathFromUrl: (url, env) => storagePathFromUrl(url, env.VITE_FIREBASE_STORAGE_BUCKET!.trim()),

  async copyFile(from, to, env) {
    const bucket = await bucketOf(env);
    const copy = bucket.file(to);
    await bucket.file(from).copy(copy);
    // The copy inherits the original's token: replace it (clear, then set, as
    // in api/membership.ts replaceDownloadToken) with one nobody is told, so an
    // old link never opens it. (Firebase keeps at least one token per object.)
    await copy.setMetadata({ metadata: { firebaseStorageDownloadTokens: null } });
    await copy.setMetadata({ metadata: { firebaseStorageDownloadTokens: crypto.randomUUID() } });
  },

  newAttemptId: () => crypto.randomUUID().slice(0, 8),

  async deleteFile(path, env) {
    await (await bucketOf(env)).file(path).delete({ ignoreNotFound: true });
  },

  now: () => new Date().toISOString(),
};

export function POST(request: Request) {
  return handleHousehold(request, process.env);
}
