import { lazy, Suspense } from "react";
import { Route, Routes } from "react-router-dom";
import { LazyMotion, MotionConfig } from "framer-motion";
import { BUILT_IN_CATEGORIES } from "@/config/categories";
import LoginPage from "@/features/auth/LoginPage";
import ProtectedRoute from "@/features/auth/ProtectedRoute";
import HomePage from "@/features/family/HomePage";
import PasswordVaultSkeleton from "@/features/passwords/PasswordVaultSkeleton";
import Layout from "./Layout";
import { AppToaster } from "./AppToaster";

// Route-level code splitting: the first screen (Login or Home) ships in the
// main bundle; everything else loads when first visited.
const ProfilePage = lazy(() => import("@/features/family/ProfilePage"));
const PasswordVaultPage = lazy(() => import("@/features/passwords/PasswordVaultPage"));
const CategoriesPage = lazy(() => import("@/features/categories/CategoriesPage"));
const CategoryDocumentsPage = lazy(() => import("@/features/documents/CategoryDocumentsPage"));
const CustomCategoryDocumentsPage = lazy(() => import("@/features/documents/CustomCategoryDocumentsPage"));

const loadMotionFeatures = () => import("@/lib/motionFeatures").then((m) => m.default);

export default function App() {
  return (
    <LazyMotion features={loadMotionFeatures} strict>
      <MotionConfig reducedMotion="user">
        <AppToaster />
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route
            path="/"
            element={
              <ProtectedRoute>
                <Layout />
              </ProtectedRoute>
            }
          >
            <Route index element={<HomePage />} />
            <Route path="profile" element={<ProfilePage />} />
            <Route
              path="password-vault/:memberid"
              element={
                <Suspense fallback={<PasswordVaultSkeleton />}>
                  <PasswordVaultPage />
                </Suspense>
              }
            />
            <Route path="categories/:memberid" element={<CategoriesPage />}>
              {BUILT_IN_CATEGORIES.map((category) => (
                <Route
                  key={category.key}
                  path={category.route}
                  element={<CategoryDocumentsPage category={category.key} title={category.title} />}
                />
              ))}
              <Route path="custom/:categoryId" element={<CustomCategoryDocumentsPage />} />
            </Route>
          </Route>
        </Routes>
      </MotionConfig>
    </LazyMotion>
  );
}
