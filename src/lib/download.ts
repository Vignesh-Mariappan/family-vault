import { toast } from "sonner";
import type { StoredDocument, StoredFile } from "@/types";

const fetchBlob = async (file: Pick<StoredFile, "name" | "url">) => {
  const response = await fetch(file.url);
  if (!response.ok) throw new Error(`Failed to fetch ${file.name}: ${response.statusText}`);
  return response.blob();
};

const saveBlob = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  // Give the browser a moment to start the download before freeing the blob.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
};

/** Downloads every file of a document as "<title>.zip". JSZip and FileSaver load only when used. */
export const downloadDocumentAsZip = async (document: Pick<StoredDocument, "title" | "files">) => {
  if (!document.files?.length) {
    toast.warning("No files to download");
    return;
  }
  try {
    const [{ default: JSZip }, { saveAs }] = await Promise.all([import("jszip"), import("file-saver")]);
    const zip = new JSZip();
    await Promise.all(document.files.map(async (file) => zip.file(file.name, await fetchBlob(file))));
    saveAs(await zip.generateAsync({ type: "blob" }), `${document.title}.zip`);
  } catch (error) {
    console.error("Error creating or downloading zip file:", error);
    toast.error("Error downloading files. Please try again.");
  }
};

export const downloadFile = async (file: Pick<StoredFile, "name" | "url">) => {
  try {
    saveBlob(await fetchBlob(file), file.name);
  } catch (error) {
    console.error("Error downloading file:", error);
    toast.error("Error downloading file. Please try again.");
  }
};
