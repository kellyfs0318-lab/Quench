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

## Native Android Google sign-in

The Android APK uses the Android Credential Manager Google ID flow. It does not open Google Identity Services inside the Android WebView. The existing web/PWA deployment continues to use Google Identity Services. Both paths return a Google ID token that is checked by the same issuer, audience, expiry, nonce, and RSA signature validation before the account is stored locally.

Register an **Android** OAuth 2.0 client in the same Google Cloud project as the existing Web client, using package `com.senaganlex.quench` and the signing-certificate SHA-1. For the current locally generated debug APK, the SHA-1 is `AB:52:06:E4:48:B7:27:87:39:34:E0:A9:5C:19:15:26:2B:50:02:70`. A separately signed release APK needs its own release certificate SHA-1 registered as another Android OAuth client. Keep the existing Web application client ID as the Credential Manager `serverClientId`.

Google Cloud Console → APIs & Services → Credentials → Create Credentials → OAuth client ID → Android. Enter the package and SHA-1 above. The Android client is a separate OAuth credential; do not replace or delete the existing Web client.

## Android background hydration reminders

Android reminders are scheduled with a self-rescheduling chain of native WorkManager one-time jobs, not a JavaScript timer. After each due check, the worker queues the next interval. The operating system can run the worker after the WebView is backgrounded or the activity process is recreated, and WorkManager persists its work across device restarts. Reminder preferences (enabled state, 60/90/120-minute interval, local active hours, and last foreground reminder time) are synchronized to native storage. Disabling reminders cancels the unique scheduled work chain.

On Android 13 and newer, Quench requests the `POST_NOTIFICATIONS` runtime permission when reminders are enabled. Notification delivery uses the `Hydration reminders` notification channel. Users can review or re-enable the channel under Android Settings → Apps → Quench → Notifications.

WorkManager is battery-aware and provides best-effort execution rather than exact-to-the-minute alarms. Android Doze, Battery Saver, OEM background restrictions, and force-stopping the app can defer or stop scheduled work. For prompt delivery, allow Quench notifications and permit background activity in the device's battery/app settings. A force-stopped app must be opened again before Android resumes its scheduled work.

## Google sign-in configuration

1. Use the existing Google Cloud OAuth 2.0 **Web application** client: `914665042649-ri99af1gonhs0frhr987umko2pfj761l.apps.googleusercontent.com`.
2. In Google Cloud Console → APIs & Services → Credentials, keep these exact **Authorized JavaScript origins** on that client:
   - `https://kellyfs0318-lab.github.io` (current deployment)
   - `https://senaganlex.github.io` (previous deployment)
   - `http://localhost:5173` (local Vite development, if used)
3. No redirect URI is required for the current Google Identity Services button/callback integration.
4. The known public client ID is the built-in fallback for static GitHub Pages and Android APK builds. You may override it with `VITE_GOOGLE_CLIENT_ID` in `.env.local` for a different OAuth client. Never put a client secret in this frontend project.

Google sign-in uses Google Identity Services and validates the returned ID-token signature and claims in the browser before displaying the account. This is a client-side profile convenience, not a server-side application session; it does not synchronize hydration data or authorize access to protected backend resources. A backend would be required for server-trusted sessions or cross-device account data.

## Reminder and offline behavior

On Android, native WorkManager schedules recurring hydration reminders independently of the WebView lifecycle. On the web/PWA, the service worker displays notifications requested by the running page and caches the app shell and successfully fetched same-origin assets for offline reload; browser background delivery remains subject to browser and operating-system lifecycle policies.

## Project layout

- `App.tsx` — application UI and behavior
- `main.tsx` — React application entry point
- `index.template.html` — editable HTML shell and original inline styles
- `index.html` — generated GitHub Pages entry point
- `public/` — service worker, manifest and icon source assets
- `scripts/build-and-publish.mjs` — reproducible GitHub Pages root build
- `tests/` — build and browser acceptance tests
