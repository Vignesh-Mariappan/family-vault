import { useMemo, useState } from "react";

/**
 * Client-side pagination. The page is derived, not synced with effects:
 * it goes back to 1 when `resetKey` changes (e.g. the search text) and is
 * clamped when the list shrinks (e.g. the last item of the last page was
 * deleted), without extra renders.
 */
export function usePagination<T>(data: readonly T[], pageSize = 10, resetKey: unknown = undefined) {
  const [state, setState] = useState({ page: 1, resetKey });
  const pageCount = Math.ceil(data.length / pageSize);
  const requested = Object.is(state.resetKey, resetKey) ? state.page : 1;
  const page = Math.max(1, Math.min(requested, pageCount || 1));

  const paginatedData = useMemo(() => data.slice((page - 1) * pageSize, page * pageSize), [data, page, pageSize]);
  const setPage = (next: number) => setState({ page: next, resetKey });

  return { page, setPage, pageCount, paginatedData };
}
