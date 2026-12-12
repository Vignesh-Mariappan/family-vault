import { fakeUrl, storage } from "../src/test/fakeFirebase";
import { demoFileFetch } from "./fakeFiles";
export const { getStorage, ref, uploadBytesResumable, getDownloadURL, deleteObject } = storage;
export type StorageReference = { fullPath: string };

/** The SDK read, with the same generated PDFs and images as the download URLs. */
export const getBlob = async (r: StorageReference) => {
  await storage.getBlob(r); // errors (missing, failRead) as the fake decides
  const response = await demoFileFetch(fakeUrl(r.fullPath));
  if (!response?.ok) throw Object.assign(new Error("not found"), { code: "storage/object-not-found" });
  return response.blob();
};
