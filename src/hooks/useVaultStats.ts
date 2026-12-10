import { useDocSelector, userPath } from "@/hooks/useFirestoreDoc";
import { shallowEqual } from "@/lib/structuralSharing";
import type { DocState } from "@/stores/docStore";
import type { UserDoc } from "@/types";

export interface VaultStats {
  loading: boolean;
  documents: number;
  files: number;
  /** Bytes stored, after compression. */
  bytes: number;
  passwords: number;
  /** Documents per category key (built-in keys and custom category ids). */
  byCategory: Readonly<Record<string, number>>;
}

const NO_COUNTS: Readonly<Record<string, number>> = Object.freeze({});

const selectStats = (state: DocState<UserDoc>): VaultStats => {
  const data = state.data;
  let documents = 0;
  let files = 0;
  let bytes = 0;
  const byCategory: Record<string, number> = {};
  for (const [key, docs] of Object.entries(data?.documents ?? {})) {
    if (!Array.isArray(docs)) continue;
    byCategory[key] = docs.length;
    documents += docs.length;
    for (const doc of docs) {
      for (const file of doc.files ?? []) {
        files++;
        bytes += file.size || 0;
      }
    }
  }
  return {
    loading: state.status === "loading",
    documents,
    files,
    bytes,
    passwords: data?.passwords?.length ?? 0,
    byCategory: documents ? byCategory : NO_COUNTS,
  };
};

const statsEqual = (a: VaultStats, b: VaultStats) =>
  a.loading === b.loading &&
  a.documents === b.documents &&
  a.files === b.files &&
  a.bytes === b.bytes &&
  a.passwords === b.passwords &&
  shallowEqual(a.byCategory, b.byCategory);

/**
 * Counts for one member's vault. Shares the member's live document with every
 * other reader and re-renders only when a number changes.
 */
export function useVaultStats(uid: string | null | undefined): VaultStats {
  return useDocSelector(userPath(uid), selectStats, statsEqual);
}
