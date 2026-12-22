# Quench — Hydration, made gentle

A personal hydration tracker built with React, TypeScript and Vite. The existing Quench interface and inline visual design are retained in `index.template.html`.

## Requirements

- Node.js 20.19+ or 22.12+
- npm 10+

## Install and run

```bash
npm ci
npm run dev
```

## Validate and build

```bash
npm run check
npm run test:e2e
npm run test:e2e:production
npm run test:quality
npm run test:quality:production
npm audit
```

`npm run build` performs a production Vite build and publishes the generated `index.html`, hashed assets, service worker, manifest and icon to the repository root. GitHub Pages currently serves the `main` branch root. `index.template.html` is the editable HTML/CSS source; the generated root `index.html` is the deployed build output.

## Google sign-in configuration

1. Create or select a Google Cloud project.
2. Configure the OAuth consent screen.
3. Create an OAuth 2.0 **Web application** client ID.
4. Add the deployed origin `https://senaganlex.github.io` and any local development origin used for testing to Authorized JavaScript origins.
5. Copy `.env.example` to `.env.local` and set `VITE_GOOGLE_CLIENT_ID` to the client ID. The client ID is public configuration; do not put a client secret in this frontend project.
6. Rebuild and deploy.

Google sign-in verifies the returned ID-token signature and claims in the browser before displaying the account. This is not a server-side application session and does not synchronize hydration data. A backend would be required for server-trusted sessions or cross-device account data.

## Reminder and offline behavior

Hydration reminders are scheduled while Quench is open. The service worker displays notifications requested by the running app and caches the app shell and successfully fetched same-origin assets for offline reload. It cannot schedule recurring notifications while the app is closed without a push or scheduling backend.

## Project layout

- `App.tsx` — application UI and behavior
- `main.tsx` — React application entry point
- `index.template.html` — editable HTML shell and original inline styles
- `index.html` — generated GitHub Pages entry point
- `public/` — service worker, manifest and icon source assets
- `scripts/build-and-publish.mjs` — reproducible GitHub Pages root build
- `tests/` — build and browser acceptance tests
