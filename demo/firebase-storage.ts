import { storage } from "../src/test/fakeFirebase";
import { demoFileBlob } from "./fakeFiles";
export const { getStorage, ref, uploadBytesResumable, getDownloadURL, deleteObject } = storage;
export type StorageReference = { fullPath: string };

/** The SDK read, serving generated PDFs and images. */
export const getBlob = async (r: StorageReference) => {
  await storage.getBlob(r); // errors (missing, failRead) as the fake decides
  const blob = await demoFileBlob(r.fullPath);
  if (!blob) throw Object.assign(new Error("not found"), { code: "storage/object-not-found" });
  return blob;
};
