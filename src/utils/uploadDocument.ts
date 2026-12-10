import { storage, db } from "../firebase/firebase";
import { ref, uploadBytes, getDownloadURL } from "firebase/storage";
import { doc, updateDoc, arrayUnion } from "firebase/firestore";
import { v4 as uuidv4 } from "uuid";
import { toast } from "sonner";
import { compressFile } from "./compressFile";
import { formatBytes } from "./utils";

/** Two files in one upload can share a name (e.g. scan.png and scan.jpg both
 *  become scan.jpg after compression): suffix duplicates so neither is overwritten. */
const uniqueName = (name: string, taken: Set<string>) => {
  let candidate = name;
  const dot = name.lastIndexOf(".");
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  for (let i = 1; taken.has(candidate); i++) candidate = `${base} (${i})${ext}`;
  taken.add(candidate);
  return candidate;
};

/** Uploads continue in the background after the drawer closes; closing the
 *  tab would silently drop them, so ask the browser to confirm first. */
let uploadsInFlight = 0;
const warnBeforeUnload = (e: BeforeUnloadEvent) => {
  e.preventDefault();
  e.returnValue = ""; // required by some browsers to show the prompt
};
const trackUpload = async <T>(work: () => Promise<T>): Promise<T> => {
  if (uploadsInFlight++ === 0) window.addEventListener("beforeunload", warnBeforeUnload);
  try {
    return await work();
  } finally {
    if (--uploadsInFlight === 0) window.removeEventListener("beforeunload", warnBeforeUnload);
  }
};

export const uploadDocument = (
  userId: string,
  category: string,
  title: string,
  files: File[],
  compress = false
) => trackUpload(() => uploadDocumentNow(userId, category, title, files, compress));

const uploadDocumentNow = async (
  userId: string,
  category: string, // Categories value or a custom category id
  title: string,
  files: File[],
  compress = false
) => {
  if (!files || files.length === 0) throw new Error("No files selected");

  // The document id is the storage folder, so two documents with the same
  // title can no longer overwrite each other's files.
  const documentId = uuidv4();
  const uploadedFiles = [];
  const takenNames = new Set<string>();
  let bytesSaved = 0;

  toast.info(compress ? "Compressing and uploading your document..." : "Document uploading in progress!");

  for (const original of files) {
    const result = compress
      ? await compressFile(original)
      : { file: original, originalSize: original.size, compressed: false };
    const file = result.file;
    const name = uniqueName(file.name, takenNames);

    const fileRef = ref(storage, `documents/${userId}/${category}/${documentId}/${name}`);
    await uploadBytes(fileRef, file, { contentType: file.type || undefined });
    const url = await getDownloadURL(fileRef);

    bytesSaved += result.originalSize - file.size;
    uploadedFiles.push({
      name,
      url,
      type: file.type,
      size: file.size,
      ...(result.compressed && { originalSize: result.originalSize }),
    });
  }

  const userRef = doc(db, "users", userId);
  const docEntry = {
    id: documentId,
    title,
    files: uploadedFiles,
    uploadedAt: new Date().toISOString(),
  };

  await updateDoc(userRef, {
    [`documents.${category}`]: arrayUnion(docEntry),
  });

  if (bytesSaved > 0) toast.success(`Compression saved ${formatBytes(bytesSaved)}`);

  return docEntry;
};
