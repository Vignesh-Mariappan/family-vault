import { useCallback, useRef, useSyncExternalStore } from "react";
import { useDocSelector } from "@/hooks/useFirestoreDoc";
import { vaultPath, type VaultOwner } from "@/lib/vault";
import { shallowEqual } from "@/lib/structuralSharing";
import { getDocState, subscribeDoc, type DocState } from "@/stores/docStore";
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
 * Counts for one vault (a member's uid, or the Household's owner). Shares the
 * live document with every other reader and re-renders only when a number changes.
 */
export function useVaultStats(owner: VaultOwner | null | undefined): VaultStats {
  return useDocSelector(vaultPath(owner), selectStats, statsEqual);
}

export interface FamilyStats {
  loading: boolean;
  /** Sums over every vault. */
  total: Omit<VaultStats, "loading" | "byCategory">;
  /** One entry per owner, in the order given. */
  vaults: readonly VaultStats[];
}

const NO_VAULTS: FamilyStats = Object.freeze({
  loading: false,
  total: Object.freeze({ documents: 0, files: 0, bytes: 0, passwords: 0 }),
  vaults: Object.freeze([]) as readonly VaultStats[],
});

/**
 * Counts for several vaults at once (the family's members and its
 * Household), summed from the records already in the store: no Storage
 * listing, no extra reads beyond the listeners these vaults need anyway.
 * `owners` must be a stable array (useMemo). Re-renders only when a number changes.
 */
export function useFamilyStats(owners: readonly VaultOwner[]): FamilyStats {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const unsubscribes = owners.flatMap((owner) => {
        const path = vaultPath(owner);
        return path ? [subscribeDoc(path, onChange)] : [];
      });
      return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
    },
    [owners]
  );
  const cache = useRef<{ owners: readonly VaultOwner[]; states: DocState<UserDoc>[]; result: FamilyStats } | null>(null);

  const getSnapshot = (): FamilyStats => {
    if (owners.length === 0) return NO_VAULTS;
    const states = owners.map((owner) => getDocState<UserDoc>(vaultPath(owner)!));
    const cached = cache.current;
    if (cached && cached.owners === owners && cached.states.every((s, i) => s === states[i])) return cached.result;

    const prev = cached?.owners === owners ? cached.result : undefined;
    const fresh = states.map(selectStats);
    const vaults = prev && fresh.every((v, i) => statsEqual(v, prev.vaults[i])) ? prev.vaults : fresh;
    const result: FamilyStats =
      prev && vaults === prev.vaults
        ? prev
        : {
            loading: vaults.some((v) => v.loading),
            total: vaults.reduce(
              (sum, v) => ({ documents: sum.documents + v.documents, files: sum.files + v.files, bytes: sum.bytes + v.bytes, passwords: sum.passwords + v.passwords }),
              { documents: 0, files: 0, bytes: 0, passwords: 0 }
            ),
            vaults,
          };
    cache.current = { owners, states, result };
    return result;
  };

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
