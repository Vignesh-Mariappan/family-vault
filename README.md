# FamilyVault

A family document and password vault: sign in with Google, invite family members, store documents by category (including your own categories), scan paper documents with your phone camera, and keep an encrypted password list.

Built with React 19, TypeScript, Vite 7, Tailwind CSS v4, shadcn/ui and Firebase (Auth, Firestore, Cloud Storage).

## Getting started

```bash
npm ci
cp .env.example .env.local   # then fill in your Firebase project values
npm run dev
```

Required variables: `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`, `VITE_ENCRYPTION_KEY`.

> **Security:** each member's passwords are encrypted in the browser with a key only their vault passphrase (or recovery key) opens; see *Password vault* below. `VITE_ENCRYPTION_KEY` is now only used to read old passwords once, while moving them into vaults; it ends up in the public bundle, so nothing new is encrypted with it. See [PLAN.md](./PLAN.md#2-security-fix-before-trusting-this-with-real-data).

### Try it without Firebase

```bash
npm run demo        # http://localhost:5173, a fictional family, nothing leaves your machine
```

Demo mode swaps Firebase for the in-memory fake the tests use (`vite.demo.config.ts`, `demo/`). Add `?login` to the URL to see the sign-in screen, or `?welcome` to replay the welcome an invited member sees (as Kabir, who has just joined).

## Security rules

`firestore.rules` and `storage.rules` are the project's security rules. **Firebase does not read them from the repo**: after any change, publish them.

1. Firebase console → **Firestore Database → Rules**: paste `firestore.rules`, **Publish**.
2. Firebase console → **Storage → Rules**: paste `storage.rules`, **Publish**. The Storage rules read Firestore (to check family membership); the first time, the console asks to grant that permission: accept it.

(Or, with the Firebase CLI logged in: `npx firebase deploy --only firestore:rules,storage --project <your-project-id>`.)

`npm run test:rules` runs them against the real Firebase emulators (needs Java 11+).

## Invitation emails

When an Admin invites someone (Profile → Invite family), the address is saved to the family's invites and an HTML invitation is emailed to it from **familyvaultapp@gmail.com** by the Vercel Function `api/send-invite.ts`. The invitee joins the family automatically the first time they sign in with Google using that address. The email's link (`/login?invite=<address>`) makes Google's account picker suggest that address, and a sign-in from the link with **any other account is refused** (signed out, nothing created) with a message naming both addresses, so a stray account can't end up as the Admin of a new, empty vault. If the email fails, the invite still stands; the Admin sees a warning and can use **Resend Invite** in *Vault Invites*.

One-time setup:

1. On the `familyvaultapp@gmail.com` Google account, turn on **2-Step Verification**, then create an **App password** (Google Account → Security → App passwords). Gmail does not allow SMTP with the normal password.
2. In Vercel → Project → Settings → Environment Variables, add (Production, and Preview if you test there):
   * `GMAIL_USER` = `familyvaultapp@gmail.com`
   * `GMAIL_APP_PASSWORD` = the 16-character app password
   * `APP_URL` = the address the email links to, e.g. `https://family-vault-nine.vercel.app` (optional: defaults to the Vercel production domain)
3. Redeploy.

The function only sends when the request carries a valid Firebase ID token of an **Admin**, and only to an address already in **that Admin's family** invites (it reads Firestore with the caller's own token, so your security rules apply). It cannot be used to email arbitrary addresses. A personal Gmail account can send roughly 500 emails a day.

`npm run dev` has no `/api`, so inviting there saves the invite and shows the "email couldn't be sent" warning; `npm run demo` pretends the email was sent. Use `vercel dev` to run the function locally.

## Password vault

Each member's passwords live in `vaults/{uid}`, which only they can read (`firestore.rules`). Everything in an entry (site, username, password, notes) is encrypted in the browser with WebCrypto before it's saved:

* **Set up:** choose a vault passphrase (separate from Google sign-in, at least 12 characters), then save the **recovery key** shown once (copy or print it) and tick *I have saved this*. Nothing is stored until then.
* **Unlock** with the passphrase. Forgot it? *Use your recovery key*, then choose a new passphrase. **If you forget the passphrase and lose the recovery key, the passwords can't be recovered**, by anyone: the only way on is *Lost both? → Erase vault*.
* **Change passphrase** (needs the current one) re-wraps the key; the passwords themselves don't change, and the recovery key keeps working.
* It **locks** on *Lock now*, after 15 minutes without input, after 5 minutes in the background, on sign-out, and on reload (the key is only ever in memory).
* **Upgrading:** passwords saved by older versions (in `users/{uid}`, under the old public key) move into the vault the first time you unlock it, and are deleted from the old place in the same step. You then see a one-time notice: the old key was public, so change the passwords that matter.

**The Household no longer keeps passwords.** Its old shared list was on the public key, and a shared list would need a key the whole family shares, which a personal passphrase can't give. While the old list exists, your unlocked vault shows it: **Copy** the logins you use (or *Copy all*). An Admin then chooses **Remove from Household**: whatever isn't in their vault yet moves in, and the list is deleted for everyone. Nobody can add to it any more.

## Household

Besides each member's own vault, every family has a **Household**: documents and categories that belong to the family rather than to one person (the house deed, utility bills). It's the first card under *Your family* on Home. **Anyone in the family can add, change and delete** anything in it. A member's own vault stays theirs: the rest of the family can see their documents, but not change them, and can't see their passwords at all.

You can add to it from the Household page, or straight from the scanner (**Save to: Household**). A document already in your own vault can be **moved** there: open it and choose *Move to Household*, then pick the Household category. Its files are copied inside Cloud Storage by `api/household.ts` (Admin SDK, the same `FIREBASE_SERVICE_ACCOUNT` as membership changes) and removed from your vault once the copy is saved; if anything fails, nothing changes. Moving is one-way: there is no "move back" yet.

It lives at `households/{familyId}` in Firestore and `household/{familyId}/` in Storage, and is created by the first thing added to it. It stays with the family: someone who is removed or leaves loses it (and its old file links stop working), and it's deleted with the vault when the last person deletes it.

## Family name, welcome and storage

* **Family name.** Shown on Home and Profile. By default it's "<Admin>'s Family", using the founding Admin's nickname, else their Google name (another Admin's if the founder has gone). An Admin can rename it on Profile; saving it empty goes back to the default. Members see it but can't change it (`firestore.rules`).
* **Welcome.** Someone who joins by invitation sees a one-time, full-screen welcome into the family's vault the first time the app opens after they join (on the device they joined from). Reduced motion shows the final frame without the animation.
* **Family storage** on Profile adds up every member's vault and the Household: bytes, documents, files, and each vault's share (members' passwords are private, so they're not counted). Firebase has no per-folder usage API for apps (Cloud Monitoring only reports the whole bucket, about a day late), so the totals come from the file sizes saved in the vault records, which the app already has live: no extra reads, no Storage listing. Files left over by a failed delete aren't counted.

## Members: remove, make Admin, leave, delete a vault

All in Profile:

* **Remove** (Admin, *Vault Members*): the Member moves to a vault of their own (they become its Admin) and **keeps everything they stored**. The family can no longer see it, and they can no longer see the family. They're emailed (if invitation emails are set up). To come back they need a new invitation. Admins can't be removed, and can't remove themselves.
* **Make Admin** (Admin, *Vault Members*): the Member becomes an Admin. Admins can't remove each other, so only they can undo it, by leaving.
* **Leave family** (anyone): the same move to a vault of your own, keeping what you stored. The only Admin must make someone else an Admin first, so a family always has one.
* **Delete vault** (only when you're alone in it): deletes every file, document and password, the Household, the family and your sign-in account, after you type `DELETE`. Pending invitations are cancelled first. Signing in again with Google starts a new, empty vault. There is no undo and no export yet, so download what you want to keep first.

These run in the Vercel Function `api/membership.ts` with the Firebase Admin SDK, because the security rules don't let any browser change family membership. One-time setup:

1. Firebase console → ⚙ Project settings → **Service accounts** → **Generate new private key** (downloads a JSON file).
2. Vercel → Project → Settings → Environment Variables: `FIREBASE_SERVICE_ACCOUNT` = the whole JSON, Production and Preview, **Sensitive**. Redeploy.
3. Delete the downloaded file. It is a master key to the project: never commit or share it. If it leaks, delete it in Google Cloud Console → IAM → Service Accounts → Keys.

**Files are read only through the security rules.** A Firebase *download URL* (`…?alt=media&token=…`) opens a file for anyone who has it, with no sign-in and no rules. So the app never makes, saves or shows one: each record keeps the file's Storage **path**, and files are read with the Storage SDK, signed in, which checks `storage.rules` on every read. Removing a member cuts off their access at once.

**Old file links are switched off.** Firebase still keeps a token on every file (it makes one on upload, and again when an allowed user reads a file that has none), and anyone allowed to read a file could still make a link to it with their browser's developer tools. So when someone is removed or leaves, the server gives every file of everyone who was in that family, and of the Household, a new token that nobody is given (every file in those folders, not only those in records). Any link made before stops working; the app doesn't notice, because it never uses links. (This needs `VITE_FIREBASE_STORAGE_BUCKET`, which the app already has, to be available to functions; Vercel shares project variables with functions by default.) With a lot of files it may not finish within the function's time limit (60 s): then the Admin sees a warning, and Profile shows **Old file links are still on** with a **Finish switching off** button that continues where it stopped.

**Check old links are revoked (once, on production).** The Firebase emulator can't show this (it keeps old tokens), so check it on the real project:
1. Firebase console → Storage → open a file in a test member's folder (`documents/<their uid>/…`) → in the panel, click the file's name (or **Access token** → copy link). Copy the address it opens.
2. As the Admin, remove that test member.
3. Paste the copied address into a private window. ✅ It now shows an error instead of the file.
4. As the Admin, open the same file in the app. ✅ It still opens.

## Securing file links: one-time migration

Records saved before this version hold download URLs, and links to every file may already be out there (old records, chats, browser history). After deploying this version:

1. **Check a preview first.** Files are now read only with the Storage SDK, which needs the bucket's CORS setting (before, it was just a fallback, so a missing setting went unnoticed). Open a document in a Vercel **preview** deployment. If it says "Check your connection", apply the repo's `cors.json` once (Google Cloud Shell has `gsutil`): `gsutil cors set cors.json gs://<VITE_FIREBASE_STORAGE_BUCKET>`, wait a minute, and try again. Only then promote to production.
2. **Deploy**, then ask everyone to open the app and tap **Reload** (the installed app shows it when an update is waiting), or close and reopen it.
3. **Get a service-account key**: Firebase console → ⚙ Project settings → Service accounts → Generate new private key. Keep it out of the repository.
4. **Copy one old link to test with**: as in step 1 of "Check old links are revoked" above.
5. **Switch off every existing link** (safe to run at once: older app versions fall back to the SDK when a link fails):
   ```sh
   node scripts/migrate-storage-paths.ts --key ~/Downloads/key.json --bucket <VITE_FIREBASE_STORAGE_BUCKET> --step tokens          # dry run
   node scripts/migrate-storage-paths.ts --key ~/Downloads/key.json --bucket <VITE_FIREBASE_STORAGE_BUCKET> --step tokens --apply
   ```
   ✅ The link from step 4 now shows an error. ✅ The file still opens in the app.
6. **Take the URLs out of the records** once everyone runs the new version (older versions can't open a record without one):
   ```sh
   node scripts/migrate-storage-paths.ts --key ~/Downloads/key.json --bucket <VITE_FIREBASE_STORAGE_BUCKET> --step records          # dry run
   node scripts/migrate-storage-paths.ts --key ~/Downloads/key.json --bucket <VITE_FIREBASE_STORAGE_BUCKET> --step records --apply
   ```
   It reports any URL that isn't one of your bucket's download URLs and leaves it alone.
7. **Delete the key file**, and the key itself in Google Cloud Console → IAM → Service Accounts → Keys (the deployed functions use their own).

Both steps are idempotent: run them again if one fails, or if someone uploaded with an old version in between. Needs Node 22.18 or later (it runs the TypeScript file directly).

**What this does not do:** your Firebase project's owners (you) can still open every file in the console, and Google holds the encryption keys at rest. Only end-to-end encryption changes that (PLAN.md).

## Install on your phone (PWA)

FamilyVault is an installable web app. It needs to be served over HTTPS (any Vercel deployment is).

* **iPhone / iPad (Safari):** open the site, tap **Share** (on newer iOS it sits under the **•••** button), then **Add to Home Screen** → **Add**. Other iOS browsers: open the page in Safari first.
* **Android (Chrome, Edge, Samsung Internet):** open the site, then **Profile → Get the app → Install app**. If that button isn't shown yet, use the browser menu **⋮ → Install app** (or **Add to Home screen**).
* **Desktop Chrome / Edge:** click the install icon at the right of the address bar.

The installed app opens full screen with its own icon. When a new version is deployed it shows a "Reload" toast instead of switching under you. The service worker caches only the app's own code, never your documents or passwords.

> **One-time setting so the installed app can sign in.** A home-screen app can't receive the result of Google's sign-in popup, so it signs in with a redirect through `/__/auth/handler` on your own domain (proxied to Firebase by `api/firebase-auth.ts`; nothing to configure in Vercel). Google must allow that address once:
> 1. Google Cloud Console → APIs & Services → Credentials → the OAuth client named **"Web client (auto created by Google Service)"**.
> 2. Under **Authorized redirect URIs** add `https://<your-domain>/__/auth/handler` (e.g. `https://family-vault-nine.vercel.app/__/auth/handler`) and save. It can take a few minutes to apply.
> 3. Firebase Console → Authentication → Settings → **Authorized domains** must list `<your-domain>` (it already does if sign-in works in the browser).
>
> Without step 2 the installed app shows Google's `redirect_uri_mismatch` error. Sign-in in normal browser tabs is unaffected either way.

## Scripts

| Script | |
| --- | --- |
| `npm run dev` | Dev server |
| `npm run demo` | Dev server with a fake, seeded Firebase (no setup needed) |
| `npm run build` | Type-check and production build |
| `npm run check` | Type-check, lint and run all tests |
| `npm run test:coverage` | Tests with a coverage summary |

## Docs

* [CLAUDE.md](./CLAUDE.md): architecture, data-layer rules, conventions, testing
* [PLAN.md](./PLAN.md): what changed, known issues, roadmap
* [CLAUDE.md § Design system](./CLAUDE.md#design-system-signal): tokens, hues, typography and UI rules
* [docs/firestore-data-model.txt](./docs/firestore-data-model.txt): Firestore and Storage layout
