import { storage } from "../src/test/fakeFirebase";
export const { getStorage, ref, uploadBytesResumable, getDownloadURL, deleteObject } = storage;
export type StorageReference = { fullPath: string };
