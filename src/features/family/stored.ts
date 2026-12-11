import { pluralize } from "@/lib/format";
import type { UserDoc } from "@/types";

/** How much someone has stored (documents across all categories, passwords). */
export const selectStored = (s: { data: UserDoc | null }) => ({
  documents: Object.values(s.data?.documents ?? {}).reduce((total, list) => total + (list?.length ?? 0), 0),
  passwords: s.data?.passwords?.length ?? 0,
});

/** "3 documents and 1 password", or "" for nothing. */
export const describeStored = ({ documents, passwords }: { documents: number; passwords: number }) =>
  [documents && pluralize(documents, "document"), passwords && pluralize(passwords, "password")].filter(Boolean).join(" and ");
