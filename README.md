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

## Android APK

Quench can be packaged as a native Android application with Capacitor. The Android build uses a relative asset base so the app runs from its bundled WebView assets; the GitHub Pages build continues using `/Quench/`.

### Requirements

- Node.js 22.12+ and npm 10+
- Java 21 (recommended for the Android Gradle build)
- Android SDK Platform 37 and Android SDK Build-Tools 36.0.0

### Build a debug APK

```bash
npm ci
export ANDROID_HOME="/opt/homebrew/share/android-commandlinetools"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
npm run apk:debug
```

The installable debug APK is generated at `android/app/build/outputs/apk/debug/app-debug.apk`. It can be installed on a connected Android device with `adb install -r android/app/build/outputs/apk/debug/app-debug.apk`.

The APK stores hydration data in the Android app's local WebView storage. It does not synchronize data with the website or other devices. Android background reminders are scheduled separately by native WorkManager; the in-app reminder dialog and selected preview sound remain active while Quench is open.

## Android background hydration reminders

Android reminders are scheduled with a self-rescheduling chain of native WorkManager one-time jobs, not a JavaScript timer. After each due check, the worker queues the next interval. The operating system can run the worker after the WebView is backgrounded or the activity process is recreated, and WorkManager persists its work across device restarts. Reminder preferences (enabled state, 60/90/120-minute interval, local active hours, and last foreground reminder time) are synchronized to native storage. Disabling reminders cancels the unique scheduled work chain.

On Android 13 and newer, Quench requests the `POST_NOTIFICATIONS` runtime permission when reminders are enabled. Notification delivery uses the `Hydration reminders` notification channel. Users can review or re-enable the channel under Android Settings → Apps → Quench → Notifications.

WorkManager is battery-aware and provides best-effort execution rather than exact-to-the-minute alarms. Android Doze, Battery Saver, OEM background restrictions, and force-stopping the app can defer or stop scheduled work. For prompt delivery, allow Quench notifications and permit background activity in the device's battery/app settings. A force-stopped app must be opened again before Android resumes its scheduled work.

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
