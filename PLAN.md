# PLAN.md

What was done in the refactor, what is still wrong, and what to do next, ordered by risk. The security section is not optional reading.

## 1. Done in this refactor

**Architecture**
* Replaced `FamilyContext` and six ad-hoc listener hooks with `stores/docStore.ts`: one ref-counted `onSnapshot` per document, structural sharing, and `useSyncExternalStore` selector hooks. A component re-renders only when the slice it selects changes.
* Feature-folder layout (`features/*`), a React-free `services/` layer for every write, shared `types/` and `config/`, a single `<Toaster/>`.
* Removed dead code: `blueprint.md`, `App.css`, unused UI primitives (form, badge, avatar wrapper), the `DataUsage` component, six copy-paste category wrapper components, and the unused dependencies `react-firebase-hooks`, `react-hook-form`, `@hookform/resolvers`, `zod`, `uuidv4`.

**Performance** (from `perf.metrics.test.tsx`)
* Documents page: 7 → 1 Firestore listener; 14 → 7 commits to first paint; a password save or a document change in another category now causes 0 re-renders (was 8 commits + 4 re-subscriptions).
* Home: 6 → 4 listeners; uploading a document re-renders nothing on Home (was 5 commits and 4 new listeners). Adding an invite re-subscribes nothing (was 3).
* Initial JS: 1,368 KB → 828 KB raw, 392 KB → 227 KB gzip. Firebase Storage, jszip and file-saver, framer-motion features, and every route except Login/Home now load on demand. React and Firebase sit in their own long-cache vendor chunks.
* Background image: 706 KB PNG → 171 KB WebP (max error after compositing ≤ 2/255).
* Google Fonts moved from a CSS `@import` (render-blocking chain) to `<link rel=preconnect>` + stylesheet in `index.html`.

**Bugs fixed** (each has a test in `regressions.test.tsx` that failed on the old code)
1. First sign-in for a new user crashed (`Cannot read properties of undefined (reading 'id')`): new admins never got a family.
2. Invites were matched case-sensitively; `Dave@Example.com` couldn't claim `dave@example.com`.
3. Home member cards reordered on every update.
4. Any change to your own user doc re-subscribed every family member's listener.
5. A signed-in user without a `familyId` saw a skeleton forever.
6. Sign-in errors were silent (no `<Toaster/>` on the login route).
7. Password list and Add-password drawer shared DOM ids (`#username`, `#password`): labels pointed at the wrong input.
8. `PasswordDetails` was declared inside the vault component, so it remounted on every keystroke and state change.
9. The password vault fired a toast during render (a side effect in render runs again on every re-render).
10. The selected password jumped back to the first entry on every snapshot.

**Tooling**: Vitest + Testing Library suite (100 tests); `npm run build` now type-checks (the old build shipped 18 type errors); ESLint at 0 errors (was 28); `npm ci` resolves cleanly.

## 1b. UI redesign + PWA (branch `claude/ui-redesign-2026`)

* New design system ("Signal"): dark by default with a light theme, a single electric-lime accent, per-category hues, Unbounded/Geist type, vault-dial brand motif, bottom dock navigation, animated entrances (reduced-motion aware). See CLAUDE.md § Design system.
* Every screen restyled with behavior unchanged: all 100 earlier tests pass unmodified. 25 tests added (shell, theme, install detection, redirect sign-in, helpers).
* Installable PWA: manifest, icons (incl. maskable + Apple touch), precaching service worker with update prompt, install card for Android/iOS/desktop. Chrome reports no installability errors; the shell loads offline (data still needs the network).
* Sign-in falls back to a redirect in installed iOS apps and when popups are blocked.
* `npm run demo` runs the real UI against the in-memory fake with a seeded family.

### Known gaps from the redesign

* **Installed-app sign-in** goes by redirect through the same-origin auth proxy (`api/firebase-auth.ts`). It needs `https://<domain>/__/auth/handler` in the Google OAuth client's redirect URIs (README). Verify on a real iPhone, Android phone and desktop install after each auth change.
* The scanner and crop editor got token colors only, not a full redesign. Test on a real phone.
* Offline: the app opens offline but shows loading states; Firestore offline persistence is deliberately off (a shared phone would keep a family's data on disk).
* One extra render commit on first paint (from mounting the dock). Steady-state re-renders and listener counts are unchanged; Home re-renders once on upload because it now shows live counts.
* The precache is about 2.4 MB, mostly Firebase and two copies of pdf-lib (worker + scanner). Deduplicating pdf-lib would save about 180 KB gzip.

## 2. Security: fix before trusting this with real data

1. **The vault encryption key ships in the JS bundle.** `VITE_*` variables are inlined at build time, so anyone who loads the site can read `VITE_ENCRYPTION_KEY` and decrypt every stored password. Today the AES layer is obfuscation, not protection.
   *Fix:* derive a per-user key client-side from a vault passphrase (PBKDF2/Argon2 via WebCrypto, salt stored per user, key never persisted), or move decryption behind a Cloud Function with per-user KMS keys. Replace crypto-js with WebCrypto (AES-GCM, authenticated) at the same time. Plan a migration: decrypt with the old key, re-encrypt with the new one on first unlock.
2. **Passwords live in `users/{uid}.passwords`.** Every family member who can read your user doc (needed to list your documents) downloads your encrypted vault too. Move them to `users/{uid}/private/vault` (or a `vaults/{uid}` collection) with owner-only rules. This also shrinks the user doc every member streams.
3. **`docs/firestore-rules-reference.txt` contradicts the app**, so the deployed rules must be different (or the app is broken in production):
   * `users/{uid}` read is owner-only, but Home, Categories and the vault read other members' user docs.
   * `isFamilyMember` checks `familyId in ...members` instead of `request.auth.uid in ...members`: it is always false, or a bug.
   * `families/{id}` update is Admin-only, but an invited user claims their invite by updating `members`/`invites` at first sign-in.
   * Pull the deployed rules into the repo (`firebase.json` + `firestore.rules` + `storage.rules`) and add rules tests with `@firebase/rules-unit-testing` against the emulator. Don't trust either version until then.
4. **Invite claiming is client-side.** Anyone who signs in with an invited email joins the family; the first matching family wins if two families invite the same address. Do it in a Cloud Function (or a rule that pins the update to `members + [auth.uid]` and `invites - [auth.token.email]` with `email_verified`).
5. **Every member sees the invite form**, but only Admins can update the family under the rules reference. Hide it for Members, or let Members invite on purpose and say so in the rules.
6. Storage rules aren't in the repo at all; check that `documents/{uid}/**` is readable only by that user's family.

## 3. Correctness and UX debt

* No 404 route: an unknown URL renders an empty page. Add a catch-all route.
* A Firestore listener that errors (e.g. permission denied) stays in error until the account changes. Add retry-on-focus or exponential backoff in `docStore`.
* The user doc holds every document of every category in arrays. Firestore docs cap at 1 MiB and every change re-sends the whole doc to every family member. Move to `users/{uid}/documents/{docId}` subcollections queried by category; `docStore` needs a query variant for that.
* Search re-renders once per keystroke (9 commits for 8 characters). That's acceptable today; add `useDeferredValue` if lists get large.
* Scanner and compression (≈2,000 lines: camera, canvas, WebGL, workers) have 0% test coverage, before and after. Add pure unit tests for `scanner/lib/geometry.ts` and `detectDocument.ts`, and a Playwright smoke test on a mobile viewport with a fake camera (`--use-fake-device-for-media-stream`).
* `pdf-lib` (180 KB gzip) loads whenever compression runs; consider compressing only images, or doing it server-side.

## 4. Next steps, in order

1. Security items 1–3 (key handling, vault location, rules in repo + rules tests).
2. CI: GitHub Actions running `npm ci && npm run check && npm run build` on every PR.
3. Documents → subcollection migration (with a one-off migration script and dual-read period).
4. Catch-all route, listener retry, scanner tests.
5. Optional: Playwright E2E against the Firebase emulator suite (Auth + Firestore + Storage) for the sign-in → upload → share flow.
