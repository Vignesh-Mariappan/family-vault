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
  url: string;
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

export type PasswordType = {
  id: string;
  website: string;
  username: string;
  /** AES ciphertext (see lib/crypto.ts). */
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
  passwords?: PasswordType[];
}

/** families/{familyId} */
export interface FamilyDoc {
  createdBy: string;
  members: string[];
  invites: string[];
  /** Set by an Admin; unset means "<Admin>'s Family" (familyDisplayName). */
  name?: string;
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
