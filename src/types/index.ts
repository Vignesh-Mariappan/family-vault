/**
 * Shapes of the Firestore records the app reads and writes.
 * See docs/firestore-data-model.txt for the full layout.
 */

/** `const` objects instead of enums: the project compiles with erasableSyntaxOnly. */
export const UserRole = {
  Admin: "Admin",
  Member: "Member",
} as const;
export type UserRole = (typeof UserRole)[keyof typeof UserRole];

/** Keys of the built-in categories under users/{uid}.documents. */
export const Categories = {
  PERSONAL: "PERSONAL",
  PROFESSIONAL: "PROFESSIONAL",
  HEALTH: "HEALTH",
  INVESTMENTS: "INVESTMENTS",
  EDUCATIONAL: "EDUCATIONAL",
  HOME: "HOME",
} as const;
export type BuiltInCategoryKey = (typeof Categories)[keyof typeof Categories];

/** User-defined category stored in users/{uid}.customCategories */
export type CustomCategory = {
  id: string; // also the key under users/{uid}.documents and the Storage folder
  title: string; // 1–20 chars, unique per user (case-insensitive)
  icon: string; // key of CATEGORY_ICONS in config/categoryIcons.ts
  createdAt: string; // ISO-8601
  updatedAt?: string; // ISO-8601, set on edit
};

/** A file as stored in users/{uid}.documents.<category>[].files */
export interface StoredFile {
  name: string;
  /**
   * Storage path, e.g. documents/{uid}/{category}/{docId}/{name}. Files are
   * read only through the Storage SDK, under the security rules. Use
   * `storagePath(file)` (lib/storedFile.ts), which also handles old records.
   */
  path?: string;
  /**
   * LEGACY: a download URL, saved before `path`. Its token bypasses the
   * security rules, so it's never used: only the path inside it is. New
   * records don't have it; scripts/migrate-storage-paths.mjs removes it.
   */
  url?: string;
  type: string;
  size: number;
  /** Set only when the file was compressed before upload. */
  originalSize?: number;
}

/** One entry of users/{uid}.documents.<category> */
export interface StoredDocument {
  id: string;
  title: string;
  uploadedAt: string;
  updatedAt?: string;
  files: StoredFile[];
}

/** Firestore Timestamp, or a Date for records written before the server converted it. */
export type TimestampLike = { seconds: number; nanoseconds: number } | Date;

/**
 * A login in the Household (households/{id}.passwords), and in a member's
 * record before the move to vaults/{uid} (users/{uid}.passwords, legacy).
 */
export type PasswordType = {
  id: string;
  website: string;
  username: string;
  /** crypto-js AES ciphertext under the public VITE_ENCRYPTION_KEY (lib/legacyCrypto.ts). */
  password: string;
  notes: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
};

/** users/{uid} */
export interface UserDoc {
  email: string;
  displayName: string;
  nickName?: string;
  photoURL?: string;
  role: UserRole;
  familyId?: string;
  customCategories?: CustomCategory[];
  documents?: Record<string, StoredDocument[]>;
  /** Legacy: moved to vaults/{uid} (and deleted) on the first unlock. */
  passwords?: PasswordType[];
}

/** How the passphrase key is derived. */
export interface KdfParams {
  name: "PBKDF2";
  hash: "SHA-256";
  iterations: number;
}

/** A key wrapped with AES-GCM: base64 IV and ciphertext. */
export interface WrappedKey {
  iv: string;
  data: string;
}

/** The two wrapped copies of the vault's data key, and how to open the passphrase one. */
export interface VaultKeys {
  kdf: KdfParams;
  /** base64, 16 bytes; new on every passphrase change. */
  salt: string;
  wrappedDekByPassphrase: WrappedKey;
  wrappedDekByRecovery: WrappedKey;
}

/** One encrypted login: site, username, password and notes are all in `ciphertext`. */
export interface VaultEntry {
  id: string;
  /** base64, 12 bytes, fresh for every encryption. */
  iv: string;
  ciphertext: string;
  /** ISO 8601. */
  createdAt: string;
  updatedAt: string;
}

/** vaults/{uid}: a member's password vault. Only its owner reads or writes it. */
export interface VaultDoc extends VaultKeys {
  version: 1;
  entries: VaultEntry[];
  /** Set when passwords were moved here from users/{uid}; cleared when the notice is dismissed. */
  legacyNotice?: true;
}

/** families/{familyId} */
export interface FamilyDoc {
  createdBy: string;
  members: string[];
  invites: string[];
  /** Set by an Admin; unset means "<Admin>'s Family" (familyDisplayName). */
  name?: string;
  /**
   * Server-only (api/membership.ts): after a remove or leave, the folders whose
   * download tokens are still being replaced. Null or unset once done.
   */
  linkRevocation?: { id: string; folders: string[] } | null;
}

/** The public part of a user record that other family members see. */
export interface UserProfile {
  uid: string;
  displayName: string;
  nickName?: string;
  photoURL?: string;
  email: string;
  familyId?: string;
  role: UserRole;
}
