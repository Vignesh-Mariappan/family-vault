# CLAUDE.md

Guidance for anyone (human or agent) changing this repository. Read it before you touch the data layer.

## What this is

FamilyVault: a React 19 + Vite 7 + TypeScript (strict) SPA where a family stores documents (per category, including user-defined categories) and end-to-end encrypted passwords in Firebase (Auth with Google, Firestore, Cloud Storage). Mobile users can scan paper documents with the camera.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Vite dev server |
| `npm run demo` | Dev server with Firebase replaced by the test fake and a seeded family (`demo/`, `vite.demo.config.ts`). Use it for UI work and screenshots |
| `npm run build` | **Type-checks**, then builds to `dist/` (a type error fails the build) |
| `npm run typecheck` | `tsc -b --noEmit` for app, tests and Vite/Vitest config |
| `npm run lint` | ESLint (must stay at 0 errors) |
| `npm test` | Vitest, once (jsdom, in-memory Firebase fake, ~10 s) |
| `npm run test:coverage` | Same, with v8 coverage summary |
| `npm run check` | typecheck + lint + test: run this before every commit |
| `npm run test:rules` | Firestore + Storage security rules against the real emulators (`rules-tests/`, needs Java 11+). Run it whenever `firestore.rules`, `storage.rules` or a Firestore write changes |

Env (`.env.local`, never committed): `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`, `VITE_ENCRYPTION_KEY` (legacy only: public, see "Password vault"). Tests need none of them.

## Architecture

```
src/
  main.tsx            entry: StrictMode, router, stored theme, resumes pending Storage cleanup
  app/                App (routes, lazy pages, LazyMotion, the single <Toaster/>), Layout
  features/<feature>/ screens and the components only they use
    auth/  family/  categories/  documents/  passwords/  scanner/  pwa/
  components/
    brand/            VaultMark, Wordmark, VaultDial (the brand motif)
    layout/           Header, Dock (bottom nav), PageHeader, ThemeToggle, Footer
    ui/               shadcn/Radix primitives (generic, no app knowledge)
  hooks/              React hooks: data selectors (useFirestoreDoc, useFamily, useAuth) and UI helpers
  stores/             framework-free live state: docStore (Firestore docs), authStore, vaultKeyStore (unlocked password-vault key, memory only)
  services/           all writes and side effects (no React): auth, family, passwords, categories, documents/*, compression/*
  lib/                pure helpers + SDK setup: firebase, firebaseStorage, storedFile, fileFetch, vaultCrypto, legacyCrypto (lazy, to delete), format, download, share, pdf (lazy), localStore, structuralSharing, theme, utils (cn)
  config/             static config: built-in categories, category icons
  types/              shared domain types
  test/, __tests__/   test harness and suites
docs/                 Firestore data model
firestore.rules, storage.rules   security rules (the source of truth; deploy by pasting into the Firebase console)
rules-tests/          rules tests on the emulators
scripts/              one-off admin scripts, run by hand (migrate-storage-paths.ts)
```

Dependency direction: `features → hooks → stores → lib`, and `features → services → lib`. Services and stores never import React or features. `components/ui` imports nothing from the app.

### Data layer: the important part

* **Vaults.** Documents, categories and passwords live in a *vault*: a member's (`users/{uid}`, Storage `documents/{uid}/`) or the family's **Household** (`households/{familyId}`, Storage `household/{familyId}/`, same content fields). Services take a `VaultOwner` (`lib/vault.ts`: a uid, or `householdOwner(familyId)`) and use `vaultRef`/`ensureVault` (`services/vault.ts`; the Household record is created by its first write) and `vaultPath`/`vaultStorageRoot`. Pages under `/categories/:memberid` and `/password-vault/:memberid` get theirs from `useRouteVault()`: `:memberid` is a uid or `household`, and `canModify` is "it's mine" or "it's my family's Household". Never build `users/${uid}` or `documents/${uid}` for vault content by hand.
* **Reads** go through `useDocSelector(path, selector, isEqual?)` (`hooks/useFirestoreDoc.ts`) or the hooks built on it in `hooks/useFamily.ts` (`useFamilyId`, `useFamilyDoc`, `useFamilyMembers`, `useUserProfile`, `useMemberName`, ...).
* `stores/docStore.ts` keeps **one `onSnapshot` listener per document path** for the whole app, ref-counted, with a 5 s grace period before detaching. Do **not** call `onSnapshot`, `getDoc` for live data, or add a Context provider for Firestore data. Use the store.
* Each snapshot is **structurally shared** with the previous one (`lib/structuralSharing.ts`): unchanged subtrees keep their identity. So a selector such as `s => s.data?.documents?.PERSONAL` returns the same array when anything else in the user doc changes, and the component does not re-render.
* Selectors must return **stable references**. Return a field of the document (stable thanks to sharing), or build an object/array and pass `shallowEqual` (or a custom `isEqual`). Define selectors at module level or wrap them in `useCallback`: a new selector function every render defeats the cache.
* **Writes** go through `services/*`. Components call a service and show toasts. Use `runTransaction` for read-modify-write of arrays (documents, passwords, custom categories).
* **Files by path, never by URL.** A stored file is `{ name, path, type, size }` (`StoredFile`, path = its Storage path). Read it with `fetchStoredFile`/`fetchStoredFileBlob` (`lib/fileFetch.ts`, `getBlob` under the rules), identify it with `storagePath(file)` (`lib/storedFile.ts`, which also reads the path out of an old record's legacy `url`). **Never call `getDownloadURL`, never save, show, log or `fetch` a download URL**: its token skips `storage.rules` and outlives a removal (tests check `storageControl.downloadUrlRequests` stays empty). Deletes go through `ownFiles(owner, files)` (documents.service.ts): only paths inside that vault's own folder, since a Household record (any member writes it) could name someone's personal file. `storage.rules` allow `get`, never `list`. Old records are migrated by `scripts/migrate-storage-paths.ts` (README).
* **Security rules** (`firestore.rules`, `storage.rules`) are part of the code. A user writes only their own record and only its content fields (`documents`, `customCategories`, `nickName`, `displayName`, `photoURL`; the legacy `passwords` may only be deleted), never `role`, `familyId` or `email`. Family members read each other's records and files. Anyone whose record and the family's `members` both say they're in the family reads and writes its Household (content fields only; never deleted by a client; its retired `passwords` only deleted, by an Admin). Only an Admin edits `invites` and the family `name` (a trimmed string of 1–40 characters, or unset). `members` changes only when an invited new user joins (exactly themselves, consuming exactly their invite); everything else about membership is server-only. A new Firestore write, or a new field, needs a rule change and a test in `rules-tests/`, or it fails in production while the in-memory fake (which has no rules) passes. The UI hides what the rules refuse (others' categories, invite actions for Members).
* `stores/authStore.ts` holds the one `onAuthStateChanged` listener. When the signed-in account changes (sign-out included) it calls `lockVault("account")` and `resetDocStore()`, so one account never sees another's cached data or unlocked vault.

### Password vault (read before touching passwords)

* **Where:** a member's passwords are in `vaults/{uid}` (type `VaultDoc`), owner-only in the rules. Never read another uid's vault: `/password-vault/<someone else>` renders "private" and subscribes to nothing (tested via `metrics.subscribedPaths`).
* **No shared passwords.** The Household's old list (`households/{id}.passwords`, legacy key) is retired: the rules refuse adding to or changing it, and only an Admin of the family may delete it. While it exists, `SharedPasswords.tsx` (inside the unlocked vault) lets each member copy logins into their own vault (`copyHouseholdPasswords`, keeps the ids, so it's idempotent), and an Admin `retireHouseholdPasswords`: everything not yet in their vault moves in and the list is deleted, in one transaction. `/password-vault/household` just explains and links to your vault; Home's Household card links there only while the list has entries. Don't reintroduce shared passwords without a real shared key (PLAN.md).
* **Crypto:** `lib/vaultCrypto.ts`, WebCrypto only, no library. A random AES-GCM 256 data key (DEK); each entry is one JSON blob `{website, username, password, notes}` with a fresh 12-byte IV and `["familyvault", 1, "entry", uid, id]` as AAD. The DEK is stored wrapped by PBKDF2-SHA256 (600,000 rounds, 16-byte salt, count stored and raised on unlock by `unlockWithPassphrase`) and by HKDF of a 160-bit recovery key (Crockford base32, 8 groups of 4). Changing the passphrase re-wraps (new salt); entries are never re-encrypted. Don't add a field to an entry outside the ciphertext, don't reuse IVs, don't change the AAD layout without a version bump.
* **Key in memory only:** `stores/vaultKeyStore.ts` holds one **non-extractable** `CryptoKey` (it throws on an extractable one) plus the decrypted-entry cache. Never put a key, passphrase, recovery key or decrypted entry in localStorage, sessionStorage, IndexedDB, Firestore, a URL or a log. Extractable copies exist only inside a re-wrap (setup, change, recovery, iteration upgrade); that's why Change passphrase asks for the current one. Auto-lock: 15 min without input, 5 min hidden (re-checked on `visibilitychange`, since phones pause timers), sign-out, account change. Features reach the store through `hooks/useVault.ts`.
* **Writes:** `services/passwords.service.ts`, each a `runTransaction` on `vaults/{uid}`. Setup is two steps (`prepareVault`, then `saveNewVault` once the recovery key is confirmed; refuses if one exists). `migrateLegacyPasswords` moves `users/{uid}.passwords` in and `deleteField`s it in the same transaction; it's idempotent, skips ids already moved, and aborts (changing nothing) if any old entry fails to decrypt. Screens call it after every unlock (`features/passwords/vault/openVault.ts`).
* **Rules:** `users/{uid}` may only *lose* `passwords`; `vaults/{uid}` must keep both wrapped keys, `kdf` = PBKDF2/SHA-256 with ≥ 600,000 rounds, a 24-character salt and no extra fields. Tests: `rules-tests/rules.test.ts`.
* **Legacy:** `lib/legacyCrypto.ts` (crypto-js + `VITE_ENCRYPTION_KEY`, public) only decrypts, and is only ever `import()`ed, by `sealLegacy` in the service (own-list migration, Household copy/retire). TODO(legacy-vault): remove it, then un-skip `src/__tests__/vault.bundle.test.ts`.
* **Tests:** `src/test/setup.ts` lowers `kdfSettings.iterations` to 1,000 (`vault.crypto.test.ts` checks the real 600,000). `src/test/vault.ts`: `seedVault(uid, logins)` writes a real encrypted vault; `unlockInUi(user)` unlocks through the screen (unlocking before render doesn't stick: the page-load sign-in is an account change). `firestoreControl.failNextCommit` simulates an interrupted transaction.

### Rendering rules

* No components defined inside other components (they remount every render: this was a real bug in PasswordVault).
* No side effects during render (toasts, writes). Use event handlers, or effects as a last resort.
* List items are `memo` components with stable props. Pass ids/items to callbacks instead of creating closures per row.
* Use `useId()` for form ids: two drawers on one page must not share `id="password"`.
* Animations: import `m` from `framer-motion`, never `motion`. `LazyMotion strict` in `App` throws if you use `motion`, because `motion` pulls in the full feature bundle.
* Heavy or rare code is loaded on demand: Cloud Storage (`lib/firebaseStorage`), jszip/file-saver (`lib/download`), pdf-lib (compression worker), the document viewer and pdf.js (`lib/pdf`), the scanner (mobile only), routes other than Login/Home.

### Conventions

* `erasableSyntaxOnly` is on: no `enum`, no constructor parameter properties, no namespaces. Use `const` objects plus a type (see `types/index.ts`).
* Path alias `@/` maps to `src/`.
* `localStorage` only through `lib/localStore.ts` (`STORAGE_KEYS`, with try/catch for private mode).
* Shared domain types live in `types/`. Don't re-declare `UserDoc`/`StoredDocument` locally.
* Category metadata (labels, routes, titles, icons) comes from `config/categories.ts`. Never hard-code a category list.
* Tailwind v4 + shadcn. `cn()` from `lib/utils` merges class names.

## Design system ("Signal")

Dark is the default (`<html class="dark">` in index.html); light is a warm paper theme. The choice lives in `lib/theme.ts` (a tiny store, `useTheme()`), which also updates `<meta name="theme-color">`.

* **Tokens only.** Colors come from CSS variables in `src/index.css` (`bg-background`, `bg-card`, `bg-secondary`, `text-muted-foreground`, `bg-primary`, `text-signal`, `text-ember`, `text-destructive`, ...). No `text-white`, `bg-gray-*`, `indigo-*` etc. outside the camera UI. `text-signal` is the lime readable as text in both themes; `bg-primary` is the lime fill.
* **Hue system.** Categories, members and sites each get an OKLCH hue: set `style={{ "--hue": n }}` and use `.hue-tile` (card), `.hue-chip` (icon chip) or `.hue-ink` (text). Hues come from `hueForCategory()` (config/categories.ts), `siteHue()` (lib/passwordHints.ts) or `MEMBER_HUES`. Never pick ad-hoc colors per item.
* **Type.** `font-display` (Unbounded) for titles and big numbers, Geist for text, `.kicker` (Geist Mono, uppercase) for labels, `.figure` for tabular numbers. Fonts are self-hosted (`@fontsource-variable/*`), so no third-party font requests.
* **Surfaces.** `.panel` for cards, `rounded-[1.75rem]`/`rounded-[2rem]` for large containers, pill buttons. Page tops use `<PageHeader>`; empty states use `<InfoComponent>`.
* **Motion.** CSS first: `animate-rise` with `animationDelay` for staggered entrances, `.sheen` on primary CTAs. `MotionConfig reducedMotion="user"` and a `prefers-reduced-motion` block in index.css turn motion off for people who ask.
* **Layout.** The document scrolls (not an inner div). The fixed `Dock` needs `pb-36` on `<main>`; anything fixed to the bottom must add `.safe-bottom` for the iPhone home indicator.
* **Safe areas.** The app draws under the status bar / Dynamic Island and home indicator (`viewport-fit=cover`). Edge bars pad with the utilities in index.css: `safe-top`, `safe-bottom` (the inset alone) or `pt-safe-N`/`pb-safe-N`/`pl-safe-N`/`pr-safe-N` (inset + spacing N). Never put `p-*`/`py-*`/`pt-*` (any breakpoint) or a fixed `h-*` on the same side of the same element: it wins and the bar slides under the notch (this hid the viewer's Close/Download/Share in the installed app). They must stay `@utility`, not `@layer components`. `src/__tests__/safeArea.test.ts` enforces both.
* Tests query by role/label/text, so keep accessible names stable when restyling (e.g. "Upload Document", "Add Category", "Delete Invite").

## PWA

* `vite-plugin-pwa` (`vite.config.ts`) generates `manifest.webmanifest` and `sw.js`. `registerType: "prompt"`: `lib/pwa.ts` shows a "Reload" toast when an update is waiting.
* The service worker **precaches build files only**. Do not add `runtimeCaching` for Firestore, Storage or Google APIs: cached family data would outlive sign-out. All lazy chunks stay precached on purpose (an installed app runs its cached version until the user reloads, and old chunk hashes are gone from the server by then).
* `lib/installPrompt.ts` captures `beforeinstallprompt` at startup (Android/desktop Chromium) and detects iOS; `features/pwa/InstallAppCard` shows the right instructions.
* Sign-in: popup in browser tabs; redirect in any installed app (`isStandalone()`, lib/standalone.ts) or when the popup is blocked, finished by `resumeRedirectSignIn()` in main.tsx. An installed app sets `authDomain` to its own origin (`resolveAuthDomain`), and `api/firebase-auth.ts` (a Vercel Function, self-contained: the package is ESM, so no relative imports there) proxies `/__/auth/*` and `/__/firebase/*` to `<project>.firebaseapp.com`. Redirects only survive storage partitioning that way. The OAuth client must list `https://<domain>/__/auth/handler` (README).
* Invitation emails: `inviteMember` (services/family.service.ts) saves the invite, then POSTs to `api/send-invite.ts` (Vercel Function, self-contained like the auth proxy) with the user's ID token. The function verifies the token (jose, Google JWKS), reads `users/{uid}` and `families/{familyId}` over Firestore REST **with the caller's token** (rules apply, no service account), sends only if the caller is an Admin and the address is in their family's invites, and mails through Gmail SMTP (`GMAIL_USER`, `GMAIL_APP_PASSWORD`, `APP_URL`; server-only env, never `VITE_`). A failed email never fails the invite. The email links to `/login?invite=<address>` (`lib/invite.ts`): sign-in then passes `login_hint` to Google and `completeSignIn` refuses any other account, and never creates a family (`InviteSignInError`, user signed out, nothing written); the redirect path keeps the address in sessionStorage, falling back to the URL. Tests stub `fetch` for `/api/send-invite` (`inviteEmailApi` in test/setup.ts); demo mode fakes a success.
* Membership changes: `api/membership.ts` (one Vercel Function, `POST { action, uid? }`) does everything that changes `members`, `role` or `familyId`, with the **Admin SDK** (`firebase-admin`, `FIREBASE_SERVICE_ACCOUNT` = service-account key JSON, server-only) because the rules let no client do it. Client: `removeMember`, `makeAdmin`, `leaveFamily`, `deleteVault` in services/family.service.ts. Each action's rules are a `plan*` function run in one transaction (reads first, then writes):
  * `remove` (`planRemoval`, Remove in `FamilyMembersData.tsx`): the caller is an Admin of their family; the target is in it, isn't them and isn't an Admin. The target leaves `members`, gets `families/<new>` alone and `familyId`/`role: "Admin"` there. A uid with no record is just dropped. Best-effort email.
  * `promote` (`planPromotion`, Make Admin): an Admin makes a Member of their family an Admin. There is no demote.
  * `leave` (`planLeave`, `VaultMembership.tsx`): same move for the caller. Refused when they're alone (`alone`) or the last Admin (`last_admin`). Only members whose record still points at the family count.
  * `delete-vault` (`planVaultDeletion` → delete `documents/{uid}/` and `household/{familyId}/` → `finishVaultDeletion` → sweep files again → delete the Auth user): only someone alone. Step 1 clears invites so nobody joins meanwhile; step 3 re-checks and deletes `users/{uid}`, `vaults/{uid}`, the family and its Household. Files go before records so a failure can be retried. The client then signs out.
  * **Nothing is deleted** on remove/leave: documents and passwords stay on `users/{uid}` and in `documents/{uid}/`. The Household stays with the family. After a remove or leave, `revokeFileLinks(familyFolders(...))` lists every object in every former member's folder and the Household's (records aren't consulted, so orphans are covered too) and gives each a new download token nobody is told (`replaceDownloadToken`: clear, then set `firebaseStorageDownloadTokens`). No record is rewritten: records hold paths. Firebase keeps ≥ 1 token per object and makes one on any allowed read, so anyone in the family could have made a link; this is what kills those. `linksRevoked: false` makes the UI warn. The Storage emulator merges tokens instead of replacing them, so `rules-tests/downloadTokens.test.ts` can't show old links dying: that's checked once on production (README).
  * A member whose family changes with the app open gets a toast and goes Home (`FamilyChangeNotice` in Layout), unless they left themselves (`consumeExpectedFamilyChange`). Tests and demo mode run the real handler on the fake (`src/test/fakeMembershipApi.ts`, `membershipApi` for requests and failures).
* Move to Household: `api/household.ts` (`POST { action: "move", category, documentId, toCategory }`, Admin SDK, same env plus `VITE_FIREBASE_STORAGE_BUCKET`). `planMove` (reads only) checks the caller is in the family by both records, the document is theirs with every file under `documents/{uid}/`, and the target category exists in the Household. Then: copy each file to `household/{fid}/<cat>/<docId>/`, replacing the inherited token with an unpublished one → `commitMove` (writes `path`s, drops any legacy `url`) (re-reads; refuses `changed` if the document or membership moved meanwhile) → delete the originals, best effort. Any failure before the commit deletes the copies. Client: `moveToHousehold` (services/household.service.ts, holds the edit lock), `MoveToHouseholdDialog`. Tests and demo run the real handler on the fake (`src/test/fakeHouseholdApi.ts`, `householdApi`).
* Scanner destination: `ScanFooter` saves to the user's uid or `householdOwner(familyId)` (`STORAGE_KEYS.scannerDestination`), with that vault's custom categories; the Household record is only listened to while the scanner is open on it.
* Document viewer: View opens `features/documents/viewer/DocumentViewer.tsx` (lazy, preloaded on hover/focus of the button), a full-screen dialog over one document's files: images in `<img>`, PDFs through pdf.js (`lib/pdf.ts`, legacy build for older iOS, `import()`ed by `PdfView` only), anything else (or an image the browser can't decode, e.g. HEIC outside Safari) a Download card. Files are fetched into memory by `lib/fileFetch.ts` (`useFileCache`: the file on screen, then the next one; aborted and freed on close; never written to any cache: `cache: "no-store"`). `fetchStoredFile` reads **only** with the Storage SDK's `getBlob(ref(storage, storagePath(file)))`, under the rules (a network failure is retried once, a refusal isn't); the error screen says why (missing, no access, offline) with the SDK code, never the path. Share and Download use the same fetcher. PDF pages render one at a time, only near the viewport, to an image blob, then the canvas is freed (a canvas per page crashes iOS Safari on long PDFs); they re-render sharper in steps (`detail`) as you zoom. Zoom (`useZoom.ts`): the stage is a native scroll container (`touch-action: pan-x pan-y`) whose content the views size as fit × zoom; pinch uses touch events, plus ctrl/⌘+wheel (trackpad pinch), double-tap/double-click, buttons and `+ - 0`; swipes and ← → change file (swipes only at fit). pdf.js loads its wasm image decoders (JBIG2/JPEG 2000, i.e. scanned PDFs: without them those pages are blank) and standard fonts by URL from `/pdfjs/<version>/`: the `pdfjsAssets` plugin in vite.config.ts serves them from node_modules in dev and emits them on build (not the scripting sandbox, never enabled). They are not precached (`globIgnores`); the pdf.js chunk and its worker (`.mjs`, hence `mjs` in `globPatterns`) are. `vercel.json` keeps `/pdfjs/` out of the SPA fallback. Tests mock `@/lib/pdf` (no canvas or worker in jsdom); check real PDFs with `npm run demo`, whose `getBlob` serves generated PDFs and images (`demo/fakeFiles.ts`).
* Sharing documents: the Share button (`ShareDocumentDialog.tsx`, any viewer, like Download) lets you tick files and sends them to the system share sheet (`lib/share.ts`, Web Share API level 2). It shares **file bytes only, never download URLs** (those bypass the rules and outlive a removal from the family). Ticked files are fetched as the dialog opens and `navigator.share` is called straight from the click, with no `await` before it, or Safari refuses for lack of user activation. Hidden where `navigator.canShare` doesn't exist (Firefox desktop, Chrome on Linux). Tests stub `navigator.share`/`canShare`.
* Family name: `families/{id}.name`, else `defaultFamilyName()` ("<founding Admin, else first Admin>'s Family", nickname first) via `useFamilyName(profiles)`. Edited in `FamilyName.tsx` (Admin only), shown on Home and in the welcome.
* Welcome: two one-time scenes after a first sign-in, both marked by `completeSignIn` through `markWelcome(uid, kind)` (`lib/welcome.ts`, a tiny store over `STORAGE_KEYS.welcomePending`: `"<uid>"` for a join, `"create:<uid>"` for a new family; another account's mark is ignored). Layout lazy-loads `WelcomeCelebration` (joined by invitation: the vault opens onto the family) or `VaultCreatedCelebration` (created a family: the vault is built and sealed, empty seats for the family, three first steps that navigate) until it's dismissed. Both share `features/family/celebration.ts` (`useCelebration`: clock, haptic, scroll lock, Escape, exit) and `CelebrationScene.tsx` (backdrop, burst, avatar). `m` only, timings in seconds at the top of each file; reduced motion jumps to the final frame. On short screens the scene scrolls inside an `overflow-y-auto` box whose child is `min-h-full` and centred: never `justify-center` on the scrolling box itself (it cuts the top off). `npm run demo` with `?welcome` replays the join; `?founded` signs in a new person who creates a family through the real `completeSignIn`.
* Family storage (Profile): `useFamilyStats(owners)` (hooks/useVaultStats.ts) sums `selectStats` over every member's vault and the Household, from the store, like `useUserProfiles`. Members' passwords are private, so neither it nor Home counts them. Firebase has no client usage API (Cloud Monitoring is bucket-wide and a day late), so sizes come from the records. It costs Profile one listener (the Household), shared with Home's.
* Icons are in `public/icons/` (any, maskable, apple-touch, favicon), drawn from the vault mark. `vercel.json` routes `/__/auth|firebase/*` to the proxy first, then sends unknown paths to index.html except `/api/*`, `/__/*`, `/assets/*`, `sw.js` and the manifest (tested in `pwa.signin.test.ts`), with no-cache headers on `sw.js`.

## Testing

* Firebase is replaced at the SDK boundary (`vi.mock("firebase/*")` in `src/test/setup.ts`) by `src/test/fakeFirebase.ts`: an in-memory Firestore with async `onSnapshot`, transactions, `arrayUnion`/`arrayRemove`/`deleteField` and dotted-path updates, plus Storage and Auth. It also exposes `metrics` (subscriptions, active listeners) used by perf tests.
* `src/test/fixtures.ts` provides `seedFamily()` (alice = Admin, bob, carol, one invite). `src/test/renderApp.tsx` mounts the real `<App/>` in a `MemoryRouter` under a `Profiler` that counts commits.
* Suites: `app.*.test.tsx` (user-visible behavior per screen), `documents.service.test.ts`, `units.test.ts`, `stores.test.tsx` (store, structural sharing, selector hook), `regressions.test.tsx` (bugs fixed in the refactor; each failed on the old code), `perf.metrics.test.tsx` (render commits and listener counts; set `METRICS_OUT=file.json` to save them).
* Every test starts from a fresh "page load": setup resets the fake, both stores and `localStorage`.
* jsdom doesn't fire `animationend`, so CSS animations are disabled in tests (otherwise closed vaul drawers stay mounted).
* The scanner (camera, canvas, WebGL, workers) and the PDF/image compression path are not covered by tests. Verify changes there on a real phone.
* The service worker only exists in production builds. To check installability: `npx vite build --config vite.demo.config.ts && npx vite preview --config vite.demo.config.ts`, then Chrome DevTools → Application → Manifest.
* Add a test with every behavior change; add a regression test with every bug fix.

## Before you commit

`npm run check` must pass, and `npm run build` must succeed. If you changed data flow, look at the `perf.metrics` table: listener counts and commits must not go up.
