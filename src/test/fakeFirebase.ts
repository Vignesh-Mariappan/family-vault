/**
 * In-memory stand-in for the Firebase SDK subset this app uses
 * (firebase/app, firebase/auth, firebase/firestore, firebase/storage).
 *
 * It is wired in by src/test/setup.ts with vi.mock at the SDK boundary, so it
 * is independent of how the app organises its own Firebase code. It also
 * records listener metrics, which the benchmark tests use to compare
 * implementations.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

type Data = Record<string, any>;

// ------------------------------------------------------------- helpers ---

export class FakeTimestamp {
  seconds: number;
  nanoseconds: number;
  constructor(seconds: number, nanoseconds: number) {
    this.seconds = seconds;
    this.nanoseconds = nanoseconds;
  }
  static fromDate(date: Date) {
    const ms = date.getTime();
    return new FakeTimestamp(Math.floor(ms / 1000), (ms % 1000) * 1_000_000);
  }
  toDate() {
    return new Date(this.seconds * 1000 + this.nanoseconds / 1_000_000);
  }
  toMillis() {
    return this.toDate().getTime();
  }
}

const SENTINEL = Symbol("fieldValue");
type Sentinel =
  | { [SENTINEL]: true; op: "union"; items: unknown[] }
  | { [SENTINEL]: true; op: "remove"; items: unknown[] }
  | { [SENTINEL]: true; op: "delete" };

const isSentinel = (v: unknown): v is Sentinel => !!v && typeof v === "object" && SENTINEL in (v as object);

/** Deep clone that keeps timestamps as timestamps and turns Dates into them (like Firestore). */
const toStored = (value: any): any => {
  if (value instanceof Date) return FakeTimestamp.fromDate(value);
  if (value instanceof FakeTimestamp) return new FakeTimestamp(value.seconds, value.nanoseconds);
  if (Array.isArray(value)) return value.map(toStored);
  if (value && typeof value === "object") {
    const out: Data = {};
    for (const [k, v] of Object.entries(value)) if (v !== undefined) out[k] = toStored(v);
    return out;
  }
  return value;
};

const stable = (v: unknown) => JSON.stringify(v);

// ----------------------------------------------------------- firestore ---

const documents = new Map<string, Data>();
type Listener = { next: (snap: any) => void; error?: (e: unknown) => void };
const docListeners = new Map<string, Set<Listener>>();

export const metrics = {
  /** onSnapshot calls ever made. */
  subscriptions: 0,
  /** Every path a listener was ever attached to (since the last reset). */
  subscribedPaths: new Set<string>(),
  /** Snapshots delivered to listeners. */
  deliveries: 0,
  /** Currently attached listeners. */
  get active() {
    let n = 0;
    for (const set of docListeners.values()) n += set.size;
    return n;
  },
  /** Attached listeners per document path. */
  activeByPath() {
    return Object.fromEntries([...docListeners].filter(([, s]) => s.size).map(([p, s]) => [p, s.size]));
  },
  reset() {
    this.subscriptions = 0;
    this.subscribedPaths.clear();
    this.deliveries = 0;
  },
};

type DocRef = { type: "document"; path: string; id: string };
type CollRef = { type: "collection"; path: string };
type QueryRef = { type: "query"; collection: string; filters: { field: string; op: string; value: unknown }[] };

const snapshotOf = (ref: DocRef) => {
  const data = documents.get(ref.path);
  return {
    id: ref.id,
    ref,
    exists: () => data !== undefined,
    data: () => (data === undefined ? undefined : toStored(data)),
    metadata: { hasPendingWrites: false, fromCache: false },
  };
};

const notify = (path: string) => {
  const set = docListeners.get(path);
  if (!set) return;
  const id = path.split("/").pop()!;
  for (const listener of [...set]) {
    queueMicrotask(() => {
      if (!docListeners.get(path)?.has(listener)) return;
      metrics.deliveries++;
      listener.next(snapshotOf({ type: "document", path, id }));
    });
  }
};

const setPath = (target: Data, dotted: string, value: unknown) => {
  const keys = dotted.split(".");
  let node = target;
  for (const key of keys.slice(0, -1)) {
    if (!node[key] || typeof node[key] !== "object") node[key] = {};
    node = node[key];
  }
  const last = keys[keys.length - 1];
  if (isSentinel(value)) {
    if (value.op === "delete") delete node[last];
    else if (value.op === "union") {
      const arr: unknown[] = Array.isArray(node[last]) ? node[last] : [];
      for (const item of value.items) if (!arr.some((a) => stable(a) === stable(toStored(item)))) arr.push(toStored(item));
      node[last] = arr;
    } else {
      const arr: unknown[] = Array.isArray(node[last]) ? node[last] : [];
      node[last] = arr.filter((a) => !value.items.some((i) => stable(toStored(i)) === stable(a)));
    }
  } else {
    node[last] = toStored(value);
  }
};

const applyUpdate = (path: string, fields: Data) => {
  const current = documents.get(path);
  if (!current) throw Object.assign(new Error(`No document to update: ${path}`), { code: "not-found" });
  const next = toStored(current);
  for (const [k, v] of Object.entries(fields)) setPath(next, k, v);
  documents.set(path, next);
  notify(path);
};

const applySet = (path: string, data: Data) => {
  const next: Data = {};
  for (const [k, v] of Object.entries(data)) setPath(next, k, v);
  documents.set(path, next);
  notify(path);
};

const applyDelete = (path: string) => {
  documents.delete(path);
  notify(path);
};

export const firestore = {
  getFirestore: () => ({ type: "firestore" }),
  doc: (_db: unknown, ...segments: string[]): DocRef => {
    const path = segments.join("/");
    return { type: "document", path, id: path.split("/").pop()! };
  },
  collection: (_db: unknown, path: string): CollRef => ({ type: "collection", path }),
  where: (field: string, op: string, value: unknown) => ({ field, op, value }),
  query: (coll: CollRef, ...filters: QueryRef["filters"]): QueryRef => ({ type: "query", collection: coll.path, filters }),
  arrayUnion: (...items: unknown[]): Sentinel => ({ [SENTINEL]: true, op: "union", items }),
  arrayRemove: (...items: unknown[]): Sentinel => ({ [SENTINEL]: true, op: "remove", items }),
  deleteField: (): Sentinel => ({ [SENTINEL]: true, op: "delete" }),
  Timestamp: FakeTimestamp,
  DocumentReference: class {},
  getDoc: async (ref: DocRef) => snapshotOf(ref),
  getDocs: async (q: QueryRef) => {
    const docs = [...documents.entries()]
      .filter(([path]) => path.startsWith(`${q.collection}/`) && path.split("/").length === 2)
      .filter(([, data]) =>
        q.filters.every((f) => f.op === "array-contains" && Array.isArray(data[f.field]) && data[f.field].includes(f.value))
      )
      .map(([path]) => snapshotOf({ type: "document", path, id: path.split("/")[1] }));
    return { empty: docs.length === 0, docs, size: docs.length };
  },
  setDoc: async (ref: DocRef, data: Data) => applySet(ref.path, data),
  updateDoc: async (ref: DocRef, fields: Data) => applyUpdate(ref.path, fields),
  deleteDoc: async (ref: DocRef) => applyDelete(ref.path),
  onSnapshot: (ref: DocRef, next: Listener["next"] | { next: Listener["next"] }, error?: Listener["error"]) => {
    const listener: Listener = typeof next === "function" ? { next, error } : { next: next.next, error };
    metrics.subscriptions++;
    metrics.subscribedPaths.add(ref.path);
    if (!docListeners.has(ref.path)) docListeners.set(ref.path, new Set());
    docListeners.get(ref.path)!.add(listener);
    queueMicrotask(() => {
      if (!docListeners.get(ref.path)?.has(listener)) return;
      if (firestoreControl.denied.has(ref.path)) {
        listener.error?.(Object.assign(new Error("Missing or insufficient permissions."), { code: "permission-denied" }));
        return;
      }
      metrics.deliveries++;
      listener.next(snapshotOf(ref));
    });
    return () => void docListeners.get(ref.path)?.delete(listener);
  },
  runTransaction: async <T>(_db: unknown, fn: (tx: any) => Promise<T>): Promise<T> => {
    const writes: (() => void)[] = [];
    const tx = {
      get: async (ref: DocRef) => snapshotOf(ref),
      update: (ref: DocRef, fields: Data) => void writes.push(() => applyUpdate(ref.path, fields)),
      set: (ref: DocRef, data: Data) => void writes.push(() => applySet(ref.path, data)),
      delete: (ref: DocRef) => void writes.push(() => applyDelete(ref.path)),
    };
    const result = await fn(tx);
    // An interruption (lost connection, closed tab) after the work but before the commit: nothing is written.
    if (firestoreControl.failNextCommit) {
      firestoreControl.failNextCommit = false;
      throw Object.assign(new Error("The transaction was interrupted."), { code: "unavailable" });
    }
    writes.forEach((w) => w());
    return result;
  },
};

export const firestoreControl = {
  /** Paths whose listeners fail with permission-denied. */
  denied: new Set<string>(),
  /** Makes the next client transaction fail at commit time, writing nothing. */
  failNextCommit: false,
};

/** Seed or read documents directly, bypassing the app. */
/** A server-side (Admin SDK) transaction on the fake: reads now, writes applied together at the end. */
export const runFakeTransaction = async <T>(
  work: (tx: {
    get(path: string): Promise<Data | null>;
    set(path: string, data: Data): void;
    update(path: string, data: Data): void;
    delete(path: string): void;
  }) => Promise<T>
): Promise<T> => {
  const writes: (() => void)[] = [];
  const result = await work({
    get: async (path) => db.get(path) ?? null,
    set: (path, data) => void writes.push(() => db.set(path, data)),
    update: (path, data) => void writes.push(() => db.update(path, data)),
    delete: (path) => void writes.push(() => db.delete(path)),
  });
  writes.forEach((write) => write());
  return result;
};

export const db = {
  set(path: string, data: Data) {
    applySet(path, data);
  },
  update(path: string, fields: Data) {
    applyUpdate(path, fields);
  },
  delete(path: string) {
    applyDelete(path);
  },
  get(path: string): Data | undefined {
    const data = documents.get(path);
    return data && toStored(data);
  },
  /** Paths of every stored document. */
  keys(): string[] {
    return [...documents.keys()].sort();
  },
};

// ------------------------------------------------------------- storage ---

/** Download URLs in the real format (https://firebasestorage.googleapis.com/v0/b/<bucket>/o/<path>?alt=media&token=…). */
const URL_PREFIX = "https://firebasestorage.googleapis.com/v0/b/fake-bucket/o/";
/**
 * Stored objects. `token` is the download token, as Firebase keeps one per
 * object (it makes one on upload and on any allowed read of an object with
 * none); a download URL works only with the current one.
 */
/** `mark`: the link revocation (api/membership.ts) that last renewed the token. */
const objects = new Map<string, { size: number; type: string; token?: string; mark?: string }>();

export const storageControl = {
  /** Return true to make the upload of this path fail. */
  failUpload: (_path: string) => false,
  /** Return true to make deleting this path fail (as if offline). */
  failDelete: (_path: string) => false,
  /** How a `fetch` of this download URL fails: an HTTP status, "network" (never completes), or null for the real answer. */
  failFetch: (_url: string): number | "network" | null => null,
  /** Return a Storage error code to make an SDK read (getBlob) of this path fail. */
  failRead: (_path: string): string | null => null,
  /** Paths read through the SDK (getBlob), in order. */
  sdkReads: [] as string[],
  /** Paths whose download URL was asked for (getDownloadURL). The app must never do this. */
  downloadUrlRequests: [] as string[],
  objects,
};

type StorageRef = { fullPath: string };

const pathOf = (url: string) => decodeURIComponent(url.slice(URL_PREFIX.length).split("?")[0]);
const newToken = () => crypto.randomUUID();

export const storage = {
  getStorage: () => ({ type: "storage" }),
  ref: (_storage: unknown, pathOrUrl: string): StorageRef => ({
    fullPath: pathOrUrl.startsWith(URL_PREFIX) ? pathOf(pathOrUrl) : pathOrUrl,
  }),
  uploadBytesResumable: (ref: StorageRef, file: Blob) => ({
    on: (_event: string, progress: (s: any) => void, error: (e: unknown) => void, complete: () => void) => {
      setTimeout(() => {
        progress({ bytesTransferred: Math.floor(file.size / 2), totalBytes: file.size });
        if (storageControl.failUpload(ref.fullPath)) {
          error(Object.assign(new Error("upload failed"), { code: "storage/unknown" }));
          return;
        }
        objects.set(ref.fullPath, { size: file.size, type: file.type, token: newToken() });
        progress({ bytesTransferred: file.size, totalBytes: file.size });
        complete();
      }, 0);
    },
  }),
  getDownloadURL: async (ref: StorageRef) => {
    storageControl.downloadUrlRequests.push(ref.fullPath);
    const object = objects.get(ref.fullPath);
    if (!object) throw Object.assign(new Error("not found"), { code: "storage/object-not-found" });
    object.token ??= newToken();
    return fakeUrl(ref.fullPath, object.token);
  },
  /** An SDK read, which goes through the security rules (not the URL's token). */
  getBlob: async (ref: StorageRef) => {
    storageControl.sdkReads.push(ref.fullPath);
    const code = storageControl.failRead(ref.fullPath);
    if (code) throw Object.assign(new Error(code), { code });
    const object = objects.get(ref.fullPath);
    if (!object) throw Object.assign(new Error("not found"), { code: "storage/object-not-found" });
    object.token ??= newToken();
    return new Blob([new Uint8Array(object.size)], { type: object.type });
  },
  deleteObject: async (ref: StorageRef) => {
    if (storageControl.failDelete(ref.fullPath)) throw Object.assign(new Error("offline"), { code: "storage/retry-limit-exceeded" });
    if (!objects.has(ref.fullPath)) throw Object.assign(new Error("not found"), { code: "storage/object-not-found" });
    objects.delete(ref.fullPath);
  },
};

/** A download URL in the real format, as old records saved them. */
export const fakeUrl = (path: string, token = "legacy-token") => `${URL_PREFIX}${encodeURIComponent(path)}?alt=media&token=${token}`;

/**
 * `fetch` of a download URL, as Firebase answers it: the object's bytes (zeros
 * of its size) if the token is the object's current one, 403 for any other
 * token, 404 once it's deleted. No sign-in, no rules: that's the problem with them.
 */
export const fakeStorageFetch = (url: string): Response | null => {
  if (!url.startsWith(URL_PREFIX)) return null;
  const failure = storageControl.failFetch(url);
  if (failure === "network") throw new TypeError("Load failed");
  if (failure) return new Response("Denied", { status: failure });
  const object = objects.get(pathOf(url));
  if (!object) return new Response("Not Found", { status: 404 });
  if (!object.token || new URL(url).searchParams.get("token") !== object.token) return new Response("Forbidden", { status: 403 });
  return new Response(new Uint8Array(object.size), { status: 200, headers: { "content-type": object.type } });
};

// ---------------------------------------------------------------- auth ---

export type FakeUser = { uid: string; email: string | null; displayName: string | null; photoURL: string | null };

const authListeners = new Set<(user: FakeUser | null) => void>();
export const authState: {
  currentUser: FakeUser | null;
  popupUser: FakeUser | null;
  popupError: unknown;
  /** The provider of the last signInWithPopup/signInWithRedirect call. */
  lastProvider: FakeGoogleAuthProvider | null;
  /** Set by signInWithRedirect; a later getRedirectResult "returns from Google" with popupUser. */
  redirectStarted: boolean;
} = {
  currentUser: null,
  popupUser: null,
  popupError: null,
  lastProvider: null,
  redirectStarted: false,
};

export class FakeGoogleAuthProvider {
  customParameters: Record<string, string> = {};
  setCustomParameters(params: Record<string, string>) {
    this.customParameters = params;
    return this;
  }
}

const setUser = (user: FakeUser | null) => {
  authState.currentUser = user;
  for (const l of [...authListeners]) queueMicrotask(() => authListeners.has(l) && l(user));
};

const authInstance = {
  get currentUser() {
    return authState.currentUser;
  },
};

export const auth = {
  getAuth: () => authInstance,
  GoogleAuthProvider: FakeGoogleAuthProvider,
  onAuthStateChanged: (_auth: unknown, cb: (u: FakeUser | null) => void) => {
    authListeners.add(cb);
    queueMicrotask(() => authListeners.has(cb) && cb(authState.currentUser));
    return () => void authListeners.delete(cb);
  },
  signInWithPopup: async (_auth: unknown, provider: FakeGoogleAuthProvider) => {
    authState.lastProvider = provider;
    if (authState.popupError) throw authState.popupError;
    const user = authState.popupUser!;
    setUser(user);
    return { user };
  },
  signInWithRedirect: async (_auth: unknown, provider: FakeGoogleAuthProvider) => {
    authState.lastProvider = provider;
    authState.redirectStarted = true;
    // The real call navigates away and never resolves.
    return new Promise<never>(() => {});
  },
  getRedirectResult: async () => {
    if (!authState.redirectStarted) return null;
    authState.redirectStarted = false;
    const user = authState.popupUser!;
    setUser(user);
    return { user };
  },
  signOut: async () => setUser(null),
  getIdToken: async (user: FakeUser) => `fake-id-token:${user.uid}`,
};

export const authControl = { setUser };

// --------------------------------------------------------------- reset ---

export const resetFakeFirebase = () => {
  documents.clear();
  docListeners.clear();
  objects.clear();
  metrics.reset();
  firestoreControl.denied.clear();
  firestoreControl.failNextCommit = false;
  storageControl.failUpload = () => false;
  storageControl.failDelete = () => false;
  storageControl.failFetch = () => null;
  storageControl.failRead = () => null;
  storageControl.sdkReads = [];
  storageControl.downloadUrlRequests = [];
  authListeners.clear();
  authState.currentUser = null;
  authState.popupUser = null;
  authState.popupError = null;
  authState.lastProvider = null;
  authState.redirectStarted = false;
};
