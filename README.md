# Awwal (أول بأول)

*Stay on top of it, one task at a time.* — *خلّص مهامك أول بأول*

Awwal is a fast, private task manager that works offline, installs like an app, and speaks English and Arabic. It is built with plain HTML, CSS and JavaScript, with no framework and no build step. Your tasks stay on your device unless you choose to turn on sync or the AI features.

**Live app: https://ahmedalsoufi14-4r4s.github.io/TaskManager-app/**

**Windows app:** [`desktop/`](desktop/) is a real desktop app (Electron) for the Microsoft Store. It shows the live app in its own window, stays in the tray and reminds with Windows notifications while its window is closed.

<p align="center">
  <img src="docs/images/desktop-light.png" alt="Awwal on a desktop in light theme, with overdue, today and upcoming tasks" width="820">
</p>

## Screenshots

| Dark theme | Arabic (right to left) |
| --- | --- |
| <img src="docs/images/desktop-dark.png" alt="Dark theme on a desktop"> | <img src="docs/images/desktop-arabic.png" alt="The Arabic interface on a desktop, laid out right to left"> |

| Phone | Week view |
| --- | --- |
| <img src="docs/images/phone-light.png" alt="The app on a phone" width="300"> | <img src="docs/images/calendar-week.png" alt="The week view of the calendar"> |

## Features

### Tasks

- Add, edit, delete and complete tasks, with Undo after deleting.
- Name, optional date and time, label and priority (High, Medium, Low) for each task. Tasks with no date go in a No date group and never become overdue.
- Quick add: type "Gym tomorrow 7pm" or «النادي بكرة 7 مساء» and press Enter. More options opens the full form.
- Fast deadline entry: a date field with a calendar, 12-hour time with AM/PM, and Today, Tomorrow, Next week and No date buttons, with a preview and a warning for past times.
- Checklists inside a task (up to 50 items): add, tick, edit in place and reorder by dragging or with the arrow keys. A card shows progress like 2/5 and opens to tick items without opening the task.
- Repeating tasks: daily, weekdays, weekly, monthly, yearly, or every N days or weeks on chosen weekdays, ending never, on a date or after N times. Editing asks whether the change is for this task only or for this and future ones.
- Reminders: none, at the deadline, 5 minutes to 1 day before, or a custom time, with a default for new tasks and browser notifications if allowed. They arrive even when the app is closed (Web Push), and a reminder opens its task or offers Complete and Snooze 10 minutes. On iPhone and iPad this needs the app on the Home Screen; in Brave, "Use Google services for push messaging" must be on. Where push isn't available, reminders arrive while the app is open and the menu says why.
- Overdue tasks are kept apart from completed ones. Times show as "in 2 h" or "overdue by 1 day" and refresh every 30 seconds.

### Finding and organizing

- Groups: Overdue, Today, Upcoming, Completed and No date. Sort by deadline or priority.
- Filter by status, label (custom labels included) and priority. All filters combine.
- Real-time search that also looks inside checklist items.
- Optional smart search by meaning in English and Arabic, which runs on the device.
- List, Week and Month views. Tasks sit at their time, with up to 3 a day in Month. Drag a task to another day or time, or use Alt and the arrow keys, with Undo. Repeating tasks show on their later dates without being stored.
- A Statistics page: tasks completed this week and last week, charts of 7 days and 8 weeks, on-time rate, streaks, and results by label and priority.
- A daily progress line ("4 of 9 done today") with a progress bar.

### Sync and backup

- Sync between devices with end-to-end encryption and no accounts. A random sync code made on the device, shown as text and a QR code, links devices. Each task syncs on its own and the newest change wins.
- Backup and restore as JSON, a readable .txt report, and a gentle weekly backup reminder that can be turned off.
- Everything is also stored locally in the browser, so it keeps working offline.

### Optional AI

Off until turned on in the menu or the welcome card. Uses Claude through a small Cloudflare Worker.

- Quick add that reads plain English or Arabic (Saudi dialect included), typed or spoken.
- Label and priority suggestions while typing a task name, used only with one tap.
- Plan my day: an order for today's and overdue tasks with a short reason for each.

### Design and access

- English and Arabic with a one-click switch: full right-to-left layout, Arabic dates and plurals, and a local Arabic font that works offline.
- Light, dark or system theme in purple and yellow, with a softly moving background that stops with reduced motion.
- Installable as an app (PWA) and works offline.
- Keyboard shortcuts (N for a new task, Enter to save, Esc to close, Alt and arrows in the calendar).
- A welcome tour that points out every feature on the real page, plus How to use and Help and tips in the menu.
- Tips everywhere: hover or focus a control (or long-press it on a phone) for its name, one plain sentence and its shortcut. A ? Help mode lets you tap anything to learn what it does, and Show tips in the menu turns hover and long-press tips off.
- Tap targets of at least 44 px, visible focus states, and text that meets WCAG AA contrast in both themes.
- Link preview (Open Graph and Twitter tags) for sharing on WhatsApp and elsewhere.

## Tech stack

| Area | What is used |
| --- | --- |
| App | HTML, CSS and JavaScript with no framework and no build step |
| Icons and fonts | Lucide icons, Inter and Cairo fonts, all self-hosted |
| Storage | `localStorage` for tasks and settings, IndexedDB for smart search vectors |
| Offline | A service worker and a web app manifest |
| Smart search | Transformers.js with `multilingual-e5-small`, in a Web Worker |
| Backend (optional) | A Cloudflare Worker with a Durable Object for limits, D1 for sync data and Workers AI for speech to text |
| AI | Claude Haiku through the Worker, with structured JSON output |
| Encryption | Web Crypto: HKDF-SHA-256, AES-GCM and HMAC-SHA-256 |
| Tests | Playwright with Chrome |
| Hosting | GitHub Pages |

How the parts fit together is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), including the data model, the Worker endpoints, sync and encryption.

## Run it locally

There is nothing to install or build. Serve the folder with any static file server and open it in a browser:

```sh
# from the repository root
npx serve .
# or
python -m http.server 8000
```

Then open the address it prints, such as `http://localhost:3000/` or `http://localhost:8000/`. The service worker and the install prompt work on `localhost`.

The AI features and sync talk to a Worker that only answers requests from the live site, so they do not work from `localhost`. Everything else does. To run your own Worker:

```sh
cd worker
npm install
npx wrangler secret put ANTHROPIC_API_KEY
npx wrangler d1 migrations apply task-manager-sync --remote
npx wrangler deploy
```

Then set your Worker's address in `ai.js` and `sync.js`, and your site's origin as `ALLOWED_ORIGIN` in `worker/wrangler.toml`. You will also need to create your own D1 database and put its ID in `wrangler.toml`.

When you change a cached file, raise the version in `CACHE_NAME` in `sw.js`, and add any new file to `APP_SHELL`.

## Tests

The tests are Playwright scripts in [tests/](tests/). They serve the app under `/TaskManager-app/` like GitHub Pages and run in the Chrome you have installed. A GitHub Actions workflow runs the smoke tests on every push. To run them yourself:

```sh
cd tests
npm ci
node run.mjs smoke            # quick check of the main paths, under a minute
node run.mjs test15 smoke     # one suite plus the quick check
node run.mjs full             # every suite, more than 2,000 checks
node run.mjs real-model       # the real 138 MB smart search model, on its own
```

The runner runs suites side by side and prints only a summary and the failures. See [tests/README.md](tests/README.md) for every suite, the settings and how the tests are written. Tests check behaviour, run dates on a fake clock, and use a small stand-in for the smart search model. The approach is described in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#testing).

## Privacy

The full policy, in English and Arabic, is [privacy.html](privacy.html) (live: https://ahmedalsoufi14-4r4s.github.io/TaskManager-app/privacy.html). It is also linked from the app's menu and About. Questions or problems: [GitHub Issues](https://github.com/ahmedalsoufi14-4r4s/TaskManager-app/issues).

There are no accounts, no analytics, no ads and no tracking. Fonts and icons are served from the app itself.

**Always on the device.** Your tasks, checklists, settings and backups are stored in your browser (`localStorage`). Nothing is sent anywhere unless you turn on one of the features below. Clearing the site data removes them.

**Notifications (optional, off by default).** With notifications on, reminders also arrive while the app is closed (on a computer the browser must be running; the app itself can be closed). The server (Cloudflare D1) stores only a random device ID, a hash of a secret device token, your browser's push address and the times your reminders are due. Never task names or any task text. Each minute it sends an empty push (no payload) to a device with a reminder due; the app's service worker then reads the due reminders on the device and shows them. Sent times are deleted, a push address the browser drops is deleted, a device unused for 60 days is deleted, and turning notifications off deletes this device's data at once. The browser's push service (Google, Mozilla, Microsoft or Apple) sees that a push arrived, but not what it is about.

**Smart search (optional).** It runs entirely on the device. Turning it on downloads the model once (about 138 MB) from the Hugging Face CDN and a small runtime file from jsDelivr, which can see your IP address as for any download. Task text never leaves the browser.

**AI features (optional, off by default).** When used, the app sends only what each feature needs to the Cloudflare Worker, which passes it to the Claude API:

| Feature | What is sent |
| --- | --- |
| Quick add | The sentence you typed or said (up to 300 characters), today's date and time, your time zone and the language |
| Suggestions | The name of the task you are typing, and the language |
| Plan my day | The name, deadline, label and priority of up to 25 of today's and overdue tasks, plus the date, time zone and language |
| Voice | In browsers with built-in speech recognition, the browser's own service handles your voice. In others, the short recording (up to 35 seconds) is sent to the Worker and turned into text by Whisper on Cloudflare Workers AI |

The Worker keeps no task text. Its logs hold the route name, token counts and error types. Cloudflare sees your IP address to apply the rate limits. Each IP address also has a daily share of Claude and voice requests (so one person cannot use up the allowance for everyone); the count is kept for that day only and deleted after it.

**Sync (optional, off by default).** Each task is encrypted on your device with a key made from your sync code. The sync code itself never leaves the device. Cloudflare D1 stores only a space ID derived from the code, a derived key for each task and the encrypted data. The server and Cloudflare cannot read your tasks. They can see that a space exists, how many items and how much data it holds, and when it was used, plus your IP address for rate limits. Deleted tasks are kept as encrypted records for 30 days. If you lose the sync code on every device, the data cannot be recovered.

## Project layout

```
index.html, app.js, style.css, i18n.js    the app
boot.js                                    theme before the first paint (no inline script, for the CSP)
privacy.html, legal.css, legal.js          the privacy policy page
tips.js                                    tooltips and Help mode
calendar.*, stats.*, sync.*, ai.*          features loaded when first used
semantic.js, semantic-worker.js            smart search
tour.*                                     welcome tour and help
reminders.js                               reminder rules and text, shared with sw.js
sw.js, manifest.webmanifest                offline, install, reminders while closed
worker/                                    the Cloudflare Worker
desktop/                                   the Windows app (Electron): tray, notifications, Store package
docs/                                      architecture notes and images
CHANGELOG.md                               what changed in each version
```

