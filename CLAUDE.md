# CLAUDE.md

Guidance for anyone (human or agent) changing this repository. Read it before you touch the data layer.

## What this is

FamilyVault: a React 19 + Vite 7 + TypeScript (strict) SPA where a family stores documents (per category, including user-defined categories) and an encrypted password list in Firebase (Auth with Google, Firestore, Cloud Storage). Mobile users can scan paper documents with the camera.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Vite dev server |
| `npm run build` | **Type-checks**, then builds to `dist/` (a type error fails the build) |
| `npm run typecheck` | `tsc -b --noEmit` for app, tests and Vite/Vitest config |
| `npm run lint` | ESLint (must stay at 0 errors) |
| `npm test` | Vitest, once (jsdom, in-memory Firebase fake, ~10 s) |
| `npm run test:coverage` | Same, with v8 coverage summary |
| `npm run check` | typecheck + lint + test: run this before every commit |

Env (`.env.local`, never committed): `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`, `VITE_ENCRYPTION_KEY`. Tests need none of them.

## Architecture

```
src/
  main.tsx            entry: StrictMode, router, stored theme, resumes pending Storage cleanup
  app/                App (routes, lazy pages, LazyMotion, the single <Toaster/>), Layout
  features/<feature>/ screens and the components only they use
    auth/  family/  categories/  documents/  passwords/  scanner/
  components/
    layout/           Header, Footer
    ui/               shadcn/Radix primitives (generic, no app knowledge)
  hooks/              React hooks: data selectors (useFirestoreDoc, useFamily, useAuth) and UI helpers
  stores/             framework-free live state: docStore (Firestore docs), authStore
  services/           all writes and side effects (no React): auth, family, passwords, categories, documents/*, compression/*
  lib/                pure helpers + SDK setup: firebase, firebaseStorage, crypto, format, download, localStore, structuralSharing, theme, utils (cn)
  config/             static config: built-in categories, category icons
  types/              shared domain types
  test/, __tests__/   test harness and suites
docs/                 Firestore data model and (stale) rules reference
```

Dependency direction: `features → hooks → stores → lib`, and `features → services → lib`. Services and stores never import React or features. `components/ui` imports nothing from the app.

### Data layer: the important part

* **Reads** go through `useDocSelector(path, selector, isEqual?)` (`hooks/useFirestoreDoc.ts`) or the hooks built on it in `hooks/useFamily.ts` (`useFamilyId`, `useFamilyDoc`, `useFamilyMembers`, `useUserProfile`, `useMemberName`, ...).
* `stores/docStore.ts` keeps **one `onSnapshot` listener per document path** for the whole app, ref-counted, with a 5 s grace period before detaching. Do **not** call `onSnapshot`, `getDoc` for live data, or add a Context provider for Firestore data. Use the store.
* Each snapshot is **structurally shared** with the previous one (`lib/structuralSharing.ts`): unchanged subtrees keep their identity. So a selector such as `s => s.data?.documents?.PERSONAL` returns the same array when anything else in the user doc changes, and the component does not re-render.
* Selectors must return **stable references**. Return a field of the document (stable thanks to sharing), or build an object/array and pass `shallowEqual` (or a custom `isEqual`). Define selectors at module level or wrap them in `useCallback`: a new selector function every render defeats the cache.
* **Writes** go through `services/*`. Components call a service and show toasts. Use `runTransaction` for read-modify-write of arrays (documents, passwords, custom categories).
* `stores/authStore.ts` holds the one `onAuthStateChanged` listener. When the signed-in account changes it calls `resetDocStore()`, so one account never sees another's cached data.

### Rendering rules

* No components defined inside other components (they remount every render: this was a real bug in PasswordVault).
* No side effects during render (toasts, writes). Use event handlers, or effects as a last resort.
* List items are `memo` components with stable props. Pass ids/items to callbacks instead of creating closures per row.
* Use `useId()` for form ids: two drawers on one page must not share `id="password"`.
* Animations: import `m` from `framer-motion`, never `motion`. `LazyMotion strict` in `App` throws if you use `motion`, because `motion` pulls in the full feature bundle.
* Heavy or rare code is loaded on demand: Cloud Storage (`lib/firebaseStorage`), jszip/file-saver (`lib/download`), pdf-lib (compression worker), the scanner (mobile only), routes other than Login/Home.

### Conventions

* `erasableSyntaxOnly` is on: no `enum`, no constructor parameter properties, no namespaces. Use `const` objects plus a type (see `types/index.ts`).
* Path alias `@/` maps to `src/`.
* `localStorage` only through `lib/localStore.ts` (`STORAGE_KEYS`, with try/catch for private mode).
* Shared domain types live in `types/`. Don't re-declare `UserDoc`/`StoredDocument` locally.
* Category metadata (labels, routes, titles, icons) comes from `config/categories.ts`. Never hard-code a category list.
* Tailwind v4 + shadcn. `cn()` from `lib/utils` merges class names.

## Testing

* Firebase is replaced at the SDK boundary (`vi.mock("firebase/*")` in `src/test/setup.ts`) by `src/test/fakeFirebase.ts`: an in-memory Firestore with async `onSnapshot`, transactions, `arrayUnion`/`arrayRemove`/`deleteField` and dotted-path updates, plus Storage and Auth. It also exposes `metrics` (subscriptions, active listeners) used by perf tests.
* `src/test/fixtures.ts` provides `seedFamily()` (alice = Admin, bob, carol, one invite). `src/test/renderApp.tsx` mounts the real `<App/>` in a `MemoryRouter` under a `Profiler` that counts commits.
* Suites: `app.*.test.tsx` (user-visible behavior per screen), `documents.service.test.ts`, `units.test.ts`, `stores.test.tsx` (store, structural sharing, selector hook), `regressions.test.tsx` (bugs fixed in the refactor; each failed on the old code), `perf.metrics.test.tsx` (render commits and listener counts; set `METRICS_OUT=file.json` to save them).
* Every test starts from a fresh "page load": setup resets the fake, both stores and `localStorage`.
* jsdom doesn't fire `animationend`, so CSS animations are disabled in tests (otherwise closed vaul drawers stay mounted).
* The scanner (camera, canvas, WebGL, workers) and the PDF/image compression path are not covered by tests. Verify changes there on a real phone.
* Add a test with every behavior change; add a regression test with every bug fix.

## Before you commit

`npm run check` must pass, and `npm run build` must succeed. If you changed data flow, look at the `perf.metrics` table: listener counts and commits must not go up.
