import type { TimestampLike } from "@/types";

export function formatBytes(bytes: number, decimals = 0): string {
  if (!+bytes) return "0 Bytes";
  const k = 1024;
  const sizes = ["Bytes", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(decimals))} ${sizes[i]}`;
}

/** "1 file", "3 files" */
export const pluralize = (count: number, singular: string, plural = `${singular}s`) =>
  `${count} ${count === 1 ? singular : plural}`;

/** "3 Dec 2026" in the user's locale, or "" for a missing/invalid date. */
export const formatDocumentDate = (iso: string | undefined) => {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
};

export const toDate = (value: TimestampLike | string): Date =>
  value instanceof Date ? value : typeof value === "string" ? new Date(value) : new Date(value.seconds * 1000 + value.nanoseconds / 1_000_000);

/** "dd-mm-yyyy" for a Firestore timestamp, a Date or an ISO string. */
export const formatTimestamp = (value: TimestampLike | string | undefined | null): string => {
  if (!value) return "";
  const date = toDate(value);
  if (Number.isNaN(date.getTime())) return "";
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${day}-${month}-${date.getFullYear()}`;
};
