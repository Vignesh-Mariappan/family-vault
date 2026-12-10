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

## Scripts

| Script | |
| --- | --- |
| `npm run dev` | Dev server |
| `npm run build` | Type-check and production build |
| `npm run check` | Type-check, lint and run all tests |
| `npm run test:coverage` | Tests with a coverage summary |

## Docs

* [CLAUDE.md](./CLAUDE.md): architecture, data-layer rules, conventions, testing
* [PLAN.md](./PLAN.md): what changed, known issues, roadmap
* [docs/firestore-data-model.txt](./docs/firestore-data-model.txt): Firestore and Storage layout
