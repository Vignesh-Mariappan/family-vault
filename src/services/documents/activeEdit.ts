/**
 * Only one document is edited at a time, app-wide: a second edit is refused
 * until the first has saved (or failed). Components subscribe to show which
 * document is being saved and to disable the other Edit buttons.
 */
let activeEdit: string | null = null;
const editListeners = new Set<() => void>();
export const setActiveEdit = (documentId: string | null) => {
  activeEdit = documentId;
  editListeners.forEach((listener) => listener());
};
export const getActiveEdit = () => activeEdit;
export const subscribeActiveEdit = (listener: () => void) => {
  editListeners.add(listener);
  return () => void editListeners.delete(listener);
};
