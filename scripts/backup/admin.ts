/**
 * firebase-admin wiring for the backup scripts. Uses Application Default
 * Credentials (Cloud Shell has them for the signed-in user; elsewhere run
 * `gcloud auth application-default login`), never a key file.
 */
import { applicationDefault, initializeApp } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { replaceDownloadToken } from "../../api/membership.ts";
import { rewriteUrls, vaultFolder, type ObjectInfo, type VaultRecord } from "./files.ts";

export function connect(projectId: string, databaseId: string, bucketName: string) {
  const app = initializeApp({ credential: applicationDefault(), projectId }, `backup-${Date.now()}`);
  const db = getFirestore(app, databaseId);
  const bucket = getStorage(app).bucket(bucketName);

  async function stat(path: string): Promise<ObjectInfo | null> {
    try {
      const [meta] = await bucket.file(path).getMetadata();
      const tokens = String(meta.metadata?.firebaseStorageDownloadTokens ?? "")
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      return { size: Number(meta.size ?? 0), tokens };
    } catch (error) {
      if ((error as { code?: number }).code === 404) return null;
      throw error;
    }
  }

  async function setToken(path: string, token: string) {
    if (!(await replaceDownloadToken(bucket.file(path), token))) throw new Error(`object vanished: ${path}`);
  }

  async function commit(vaultPath: string, replacements: Map<string, string>) {
    return db.runTransaction(async (tx) => {
      const ref = db.doc(vaultPath);
      const snap = await tx.get(ref);
      const documents = snap.exists ? rewriteUrls(snap.data()?.documents, replacements) : null;
      if (!documents) return false;
      tx.update(ref, { documents });
      return true;
    });
  }

  return { db, stat, setToken, commit };
}

/** Every vault record that can hold files: users/* and households/*. */
export async function listVaults(db: Firestore): Promise<VaultRecord[]> {
  const out: VaultRecord[] = [];
  for (const collection of ["users", "households"] as const) {
    const snap = await db.collection(collection).get();
    for (const doc of snap.docs) out.push({ path: `${collection}/${doc.id}`, folder: vaultFolder(collection, doc.id), documents: doc.get("documents") });
  }
  return out;
}

/** Runs `work` over `items`, `limit` at a time. */
export async function pool<T>(items: T[], limit: number, work: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) await work(items[next++]);
    })
  );
}
