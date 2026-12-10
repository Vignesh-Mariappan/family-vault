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

> **Security:** `VITE_ENCRYPTION_KEY` ends up in the public bundle, so the password vault is not truly encrypted yet. See [PLAN.md](./PLAN.md#2-security-fix-before-trusting-this-with-real-data).

### Try it without Firebase

```bash
npm run demo        # http://localhost:5173, a fictional family, nothing leaves your machine
```

Demo mode swaps Firebase for the in-memory fake the tests use (`vite.demo.config.ts`, `demo/`). Add `?login` to the URL to see the sign-in screen.

## Install on your phone (PWA)

FamilyVault is an installable web app. It needs to be served over HTTPS (any Vercel deployment is).

* **iPhone / iPad (Safari):** open the site, tap **Share** (on newer iOS it sits under the **•••** button), then **Add to Home Screen** → **Add**. Other iOS browsers: open the page in Safari first.
* **Android (Chrome, Edge, Samsung Internet):** open the site, then **Profile → Get the app → Install app**. If that button isn't shown yet, use the browser menu **⋮ → Install app** (or **Add to Home screen**).
* **Desktop Chrome / Edge:** click the install icon at the right of the address bar.

The installed app opens full screen with its own icon. When a new version is deployed it shows a "Reload" toast instead of switching under you. The service worker caches only the app's own code, never your documents or passwords.

> **One-time Firebase setting for sign-in inside the installed iPhone app.** iOS home-screen apps sign in with a redirect instead of a popup. Safari blocks the cross-site storage a redirect needs unless the auth handler is served from your own domain. Do this once:
> 1. Set `VITE_FIREBASE_AUTH_DOMAIN` to your app's domain (e.g. `familyvault.example.com`), not `*.firebaseapp.com`.
> 2. Add this rewrite to the top of `vercel.json`'s `rewrites`, with your project id: `{ "source": "/__/auth/:path*", "destination": "https://<project-id>.firebaseapp.com/__/auth/:path*" }`.
> 3. In Google Cloud Console → Credentials → your OAuth client, add `https://<your-domain>/__/auth/handler` to the authorised redirect URIs.
>
> Without it, sign-in still works in browsers and in installed Android apps, but an installed iPhone app may come back from Google signed out. A Home Screen app does not share Safari's login, so signing in in Safari first does not help.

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
