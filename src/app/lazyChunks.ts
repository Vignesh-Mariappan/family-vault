/**
 * Everything the app loads on demand with import(), in one place, so the
 * test harness can load the same modules before a test starts
 * (src/test/renderApp.tsx). Otherwise the first test in each file paid for
 * compiling a route (over a second under load) out of a findBy* budget meant
 * for the app's own behavior.
 */
export const lazyChunks = {
  // Routes other than Login/Home (App.tsx).
  ProfilePage: () => import("@/features/family/ProfilePage"),
  PasswordVaultPage: () => import("@/features/passwords/PasswordVaultPage"),
  CategoriesPage: () => import("@/features/categories/CategoriesPage"),
  CategoryDocumentsPage: () => import("@/features/documents/CategoryDocumentsPage"),
  CustomCategoryDocumentsPage: () => import("@/features/documents/CustomCategoryDocumentsPage"),
  // Seen once each (Layout.tsx, lib/welcome.ts).
  WelcomeCelebration: () => import("@/features/family/WelcomeCelebration"),
  VaultCreatedCelebration: () => import("@/features/family/VaultCreatedCelebration"),
  // framer-motion's animation features (LazyMotion in App.tsx).
  motionFeatures: () => import("@/lib/motionFeatures"),
};
