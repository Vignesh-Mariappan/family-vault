/**
 * localStorage that never throws: private mode or a full quota just means a
 * preference isn't remembered.
 */
export const readLocal = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

export const writeLocal = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore
  }
};

export const removeLocal = (key: string) => {
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore
  }
};

/** localStorage keys, in one place so they are never mistyped or reused. */
export const STORAGE_KEYS = {
  theme: "theme",
  documentViewMode: "documentViewMode",
  compressUploads: "uploadCompressDocs",
  pendingStorageCleanup: "pendingStorageCleanup",
  scannerRemoveBackground: "scannerRemoveBackground",
  scannerEnhance: "scannerEnhance",
  scannerOutputFormat: "scannerOutputFormat",
  scannerLastCategory: "scannerLastCategory",
  scannerDestination: "scannerDestination",
  welcomePending: "welcomePending",
} as const;
