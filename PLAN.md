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

1. ~~The vault encryption key ships in the JS bundle.~~ **Done for members' passwords:** envelope encryption with WebCrypto only (`lib/vaultCrypto.ts`). A random AES-GCM 256 data key encrypts each whole entry (site, username, password, notes; fresh 12-byte IV; uid + entry id as AAD). It is stored wrapped twice: by a PBKDF2-SHA256 key from a vault passphrase (600,000 rounds, 16-byte salt per vault, count stored and raised on unlock) and by a 160-bit recovery key shown once. Changing the passphrase re-wraps; entries are never re-encrypted. The unlocked key lives only in memory, non-extractable (`stores/vaultKeyStore.ts`), and locks after 15 min idle, 5 min hidden, on sign-out and on account change. Old `users/{uid}.passwords` move in on the first unlock, in one transaction with deleting them, followed by a one-time "change your important passwords" notice.
   **Still open:**
   * ~~The Household's shared passwords~~ **Dropped:** a per-person passphrase can't give the family a shared key, so the Household no longer keeps passwords. The rules refuse new or changed entries; members copy what they use into their own vault, and an Admin moves the rest into theirs and deletes the list (`SharedPasswords.tsx`). If shared logins come back, they need a real shared key: per-member key pairs (ECDH P-256, the family key wrapped to each member, re-keyed when someone leaves).
   * **Remove legacy support** (`lib/legacyCrypto.ts`, crypto-js, `VITE_ENCRYPTION_KEY`; it's a lazy chunk now, only decrypting, but still public) when the migration window closes. Members who never return keep their old list in `users/{uid}`, and a family whose Admin never removes it keeps `households/{id}.passwords`: a one-off server script should delete both at the end of the window. Then un-skip `src/__tests__/vault.bundle.test.ts`.
   * The recovery key can't be regenerated, and the data key can't be rotated (someone who once had the passphrase *and* a copy of the record keeps the key). Add "new recovery key" and "rotate key (re-encrypt everything)".
2. ~~Passwords live in `users/{uid}.passwords`.~~ **Done:** `vaults/{uid}`, readable and writable only by its owner, with field-level rules (both wrapped keys required, PBKDF2-SHA256 with at least 600,000 rounds, nothing extra) and emulator tests. `users/{uid}` can no longer take a `passwords` field, only lose it. Other members' password pages say "private" and request nothing. Deleting a vault deletes `vaults/{uid}` too.
3. ~~Rules not in the repo.~~ **Done:** `firestore.rules` and `storage.rules` are in the repo, with emulator tests in `rules-tests/` (`npm run test:rules`). The live rules turned out to be fully open (`allow read, write: if true`); publish the repo's rules (README → Security rules).
4. ~~Invite claiming is unchecked.~~ **Done in the rules:** a join must add exactly `auth.uid` and remove exactly the verified `auth.token.email`, only for a user with no profile yet. Still open: if two families invite the same address, the first match wins.
5. ~~Every member sees the invite form.~~ **Done:** Admin only, in the UI and the rules.
6. ~~Storage rules missing.~~ **Done:** `documents/{owner}/**` is readable by the owner's family and writable only by the owner.
   ~~Download URLs with tokens bypass rules.~~ **Done (Phase 1):** records keep each file's Storage `path`; the app never calls `getDownloadURL` and reads only with `getBlob` under the rules; rules allow `get`, not `list`. Remove/leave gives every object in the family's folders a new, unpublished token. Deletes are confined to the vault's own folder. `scripts/migrate-storage-paths.ts` rotates every existing token and moves old records from `url` to `path` (README → "Securing file links").
   **Limits, stated plainly:** Firebase keeps ≥ 1 token per object and mints one on any allowed read, so a current family member can still make a working link with DevTools (it dies at the next remove/leave). Project owners can open every file in the console, and Google holds the at-rest keys.
7. **Next: end-to-end encrypted files (Phase 2).** The only fix for the project owner (and a bucket leak) seeing files: per-user ECDH P-256 key pairs (private key wrapped by the password-vault key, one passphrase for both), a key per vault (the Household's wrapped to each member's public key, rotated on removal), a random key per file, chunked AES-GCM (index + last-chunk flag + file id as AAD), titles and file names encrypted too, key fingerprints pinned and comparable in person. Costs: a lost passphrase and recovery key lose the documents; joining needs an existing member online to grant the key. Decide first whether members keep seeing each other's personal documents.

## 3. Correctness and UX debt

* No 404 route: an unknown URL renders an empty page. Add a catch-all route.
* A Firestore listener that errors (e.g. permission denied) stays in error until the account changes. Add retry-on-focus or exponential backoff in `docStore`.
* The user doc holds every document of every category in arrays. Firestore docs cap at 1 MiB and every change re-sends the whole doc to every family member. Move to `users/{uid}/documents/{docId}` subcollections queried by category; `docStore` needs a query variant for that.
* Search re-renders once per keystroke (9 commits for 8 characters). That's acceptable today; add `useDeferredValue` if lists get large.
* Scanner and compression (≈2,000 lines: camera, canvas, WebGL, workers) have 0% test coverage, before and after. Add pure unit tests for `scanner/lib/geometry.ts` and `detectDocument.ts`, and a Playwright smoke test on a mobile viewport with a fake camera (`--use-fake-device-for-media-stream`).
* `pdf-lib` (180 KB gzip) loads whenever compression runs; consider compressing only images, or doing it server-side.

## 4. Next steps, in order

1. Security: run the file-link migration on production (README); close the migration window and remove legacy crypto (item 1); then E2EE files (item 7).
2. CI: GitHub Actions running `npm ci && npm run check && npm run build` on every PR.
3. Documents → subcollection migration (with a one-off migration script and dual-read period).
4. Catch-all route, listener retry, scanner tests.
5. Optional: Playwright E2E against the Firebase emulator suite (Auth + Firestore + Storage) for the sign-in → upload → share flow.
