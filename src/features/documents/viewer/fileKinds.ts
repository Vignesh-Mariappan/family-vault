import type { StoredFile } from "@/types";

/** Shown with pdf.js. Older uploads may lack a type: trust the extension too. */
export const isPdf = (file: Pick<StoredFile, "name" | "type">) =>
  file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");

/** Shown with <img>; one the browser can't decode (HEIC outside Safari) falls back to Download. */
export const isImage = (file: Pick<StoredFile, "type">) => (file.type ?? "").startsWith("image/");
