export enum UserRole {
  Admin = 'Admin',
  Member = 'Member',
}

export enum Categories {
  PERSONAL = 'PERSONAL',
  PROFESSIONAL = 'PROFESSIONAL',
  HEALTH = 'HEALTH',
  INVESTMENTS = 'INVESTMENTS',
  EDUCATIONAL = 'EDUCATIONAL',
  HOME = 'HOME',
}

/** User-defined category stored in users/{uid}.customCategories */
export type CustomCategory = {
  id: string;        // also the key under users/{uid}.documents and the Storage folder
  title: string;     // 1–20 chars, unique per user (case-insensitive)
  icon: string;      // key of CATEGORY_ICONS in utils/categoryIcons.tsx
  createdAt: string; // ISO-8601
  updatedAt?: string; // ISO-8601, set on edit
};

export type PasswordType = {
  id: string;
  website: string;
  username: string;
  password: string;
  notes: string;
  createdAt: Date;
  updatedAt: Date;
}
