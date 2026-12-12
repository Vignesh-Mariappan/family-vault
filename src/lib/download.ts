import { toast } from "sonner";
import type { StoredFile } from "@/types";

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

export const downloadFile = async (file: Pick<StoredFile, "name" | "url">) => {
  try {
    saveBlob(await fetchBlob(file), file.name);
  } catch (error) {
    console.error("Error downloading file:", error);
    toast.error("Error downloading file. Please try again.");
  }
};
