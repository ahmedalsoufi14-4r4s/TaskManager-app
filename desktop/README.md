# Awwal for Windows

A real Windows desktop app for Awwal, built with Electron. It needs no browser and no PWABuilder. Its window shows the web app from https://ahmedalsoufi14-4r4s.github.io/TaskManager-app/, so web updates arrive without a new package. The web app's service worker keeps it working offline after the first start; the very first start without a connection shows a page with Retry (`src/offline.html`).

## What it adds to the web app

- **Tray.** Closing the window hides it to the tray (a notice says so the first time). The tray menu has Open, New task, Start with Windows and Quit. Quit is the only thing that stops reminders.
- **Reminders as Windows notifications.** Web Push does not exist in Electron, so it is not used here. The page keeps running, hidden, while the app is in the tray, and decides what is due exactly as in a browser (`checkNotifications` in app.js, with the same "shown once" lists). The bridge shows each one as a Windows notification with Complete and Snooze 10 minutes; a click opens the task. Hidden pages' timers can run late, so the page tells the app when its next reminder comes and the app wakes it then (`src/notify.js`), and again after sleep or unlocking. The notifications' activator id is fixed (`TOAST_ACTIVATOR` in `src/main.js`, the same in the Store manifest), so buttons and clicks still reach the app from Action Center after a restart.
- **Sync in the tray.** With sync on, the hidden page pulls other devices' changes every 5 minutes, and once more just before a reminder shows (if the last pull is over 30 s old), so a task added on the phone reminds here and one completed there does not.
- **Start with Windows**, off by default. Installer build: a Run entry. Store package: a startup task in the manifest (`build/appxmanifest.xml`, id `AwwalStartup`, starts with `--startup`), turned on and off through Windows' StartupTask API (`src/startup.js`). Started that way, the app opens in the tray.
- **One app at a time**; a second start shows the first. The window's size and place are kept (`settings.json` in the app's data folder).

The web app finds the desktop app by `window.awwalDesktop` (the preload bridge). There it shows the desktop texts (`desktop.*` keys in i18n.js: tray status, no browser or push advice), sends reminders and Send a test reminder through the bridge, records voice for the Worker (Electron has no speech service), and keeps no sync keys for a service worker. Without the bridge nothing changes.

## Security

- `sandbox`, `contextIsolation` on, `nodeIntegration` and webviews off, Electron fuses set (no `ELECTRON_RUN_AS_NODE`, no inspector arguments, ASAR only with integrity check).
- The preload exposes only the calls in `src/preload.js`, and only on the app's own pages. Each message is checked in `main.js` (`fromApp`: the window's main frame, on the app's address).
- Navigation stays on `https://ahmedalsoufi14-4r4s.github.io/TaskManager-app/`. New windows never open; http, https and mailto links go to the default browser, anything else is dropped.
- Permissions: notifications, microphone and camera (voice input, sync QR) and the clipboard, for the app's pages only. Everything else is refused.

## Worker limits

Each tray pull is one `/sync/pull`. At 5 minutes that is at most 288 a day per computer left on all day, plus one per reminder. The Worker allows 60 sync requests a minute per IP address and 50,000 a day for everyone (`SYNC_DAILY_CAP`, sized for Cloudflare's free plan: 100,000 Worker requests and 100,000 Durable Object requests a day). So about 150 computers left on all day with sync on would use most of today's shared allowance on pulls alone. If the Store app grows, raise `SYNC_DAILY_CAP` with a paid plan, or lengthen the tray pace (`TRAY_PULL` in `src/main.js`). Nothing is sent while sync is off or the computer is offline.

## Build

```
cd desktop
npm install
npm run dist        # installer and Store package in dist/
npm run verify      # checks the Store package's identity, publisher, version and logos
```

- `dist/Awwal-Setup-1.0.0.exe`: a normal installer for testing (unsigned, so SmartScreen warns).
- `dist/Awwal-1.0.0-store.appx`: the Store package (identity `AhmedAlsoufi.Awwal`, publisher `CN=7C1363A4-16A0-4DB7-96D2-08A60127CDDF`, version 1.0.0.0, x64). It is unsigned; the Store signs it.

Icons and every Store logo size are made from the web app's icon: `node tools/render-desktop-icons.mjs` in `tests/`.

The version comes from `package.json`: raise it for each new package. Web changes never need one.

## Tests

From `tests/`: `node desktop.mjs` (or `node run.mjs desktop`) starts the real app against the local copy of the web app, with its own data folder: security, offline, reminders, tray, features and sync in the tray (with the Worker run locally). In a test run the unpackaged app reads `AWWAL_TEST`, `AWWAL_URL`, `AWWAL_USER_DATA`, `AWWAL_DOWNLOADS` and `AWWAL_TRAY_PULL_MS`; a packaged app ignores them.
