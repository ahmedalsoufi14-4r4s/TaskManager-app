# Architecture

How Awwal (أول بأول) is built. The repository, the web address and the stored data keep the old name, Task Manager, so nobody loses anything. The app is plain HTML, CSS and JavaScript with no build step and no framework. A small Cloudflare Worker sits beside it for the optional AI features and for sync.

Contents: [Overview](#overview), [Files](#files), [Data model](#data-model), [Worker](#cloudflare-worker), [Sync and encryption](#sync-and-encryption), [Offline and PWA](#offline-and-pwa), [Smart search](#smart-search), [Testing](#testing).

## Overview

Everything the app needs to work runs in the browser. The tasks live in `localStorage`. The Worker is only used when someone turns on the AI features or sync.

```mermaid
flowchart LR
  subgraph Device["Browser on the device"]
    UI["index.html + app.js + style.css"]
    LS[("localStorage<br/>tasks and settings")]
    IDB[("IndexedDB<br/>smart search vectors")]
    SW["Service worker<br/>sw.js"]
    SS["semantic-worker.js<br/>on-device model"]
    UI <--> LS
    UI <--> SW
    UI <--> SS
    SS <--> IDB
  end

  subgraph CF["Cloudflare"]
    W["Worker<br/>task-manager-ai"]
    G["Durable Object<br/>request limits"]
    D1[("D1<br/>encrypted sync data")]
    WAI["Workers AI<br/>Whisper"]
    W --> G
    W --> D1
    W --> WAI
  end

  GH["GitHub Pages<br/>static files"] --> SW
  HF["Hugging Face and jsDelivr<br/>model files, first use only"] -.-> SS
  UI -- "/parse /suggest /plan /transcribe" --> W
  UI -- "/sync/pull /sync/push" --> W
  W --> API["Claude API<br/>Haiku"]
```

Three ideas shape the design:

- **Local first.** The task list is always read from and written to `localStorage`. Features that need a server (AI, sync, reminders while the app is closed) are off until the person turns them on, and the app works the same without them.
- **Load on demand.** The main page needs `app.js`, `style.css` and `i18n.js`. The Statistics page, calendar views, sync, AI, the tour and smart search are separate files that load the first time they are needed.
- **Stored data never changes format.** New features add optional fields. Older tasks and old backups keep working as they are.

## Files

Everything is in the repository root, so the site works from any sub-path such as `/TaskManager-app/` on GitHub Pages.

| File | What it does |
| --- | --- |
| `index.html` | The page: header, quick add bar, list, add and edit dialog, side menu. Loads `app.js` and `i18n.js` and registers the service worker. |
| `app.js` | The core. Loads and saves tasks, renders the list and cards, the add and edit form, quick add parsing, search, filters, sort, repeat rules, checklists, reminders and notifications, themes, backup and restore, keyboard shortcuts, language switching. About 3,700 lines in labelled sections (DATA, RENDER, MODAL, QUICK ADD, SEARCH, FILTER, VIEW, LANGUAGE, GUIDE, INIT). |
| `boot.js` | Runs before the first paint: the theme, the AI and mic switches, and hiding the page when another site frames it. A plain file so the Content Security Policy needs no inline script. |
| `privacy.html`, `legal.css`, `legal.js` | The privacy policy page, English and Arabic with a language button. It follows the app's saved language. |
| `CHANGELOG.md` | What changed in each version. The version number is `APP_VERSION` in `app.js` and is shown in About. |
| `style.css` | All colours (as tokens for light and dark), layout, components, motion and the live background. |
| `i18n.js` | English and Arabic strings and the `t()` helper, plurals, Arabic digits and date names. Also loaded by the service worker. |
| `reminders.js` | Shared by the page and the service worker: when a reminder is due, its notification text and actions, date formatting, the copy of reminder data in IndexedDB, and the `/push` calls. |
| `calendar.js`, `calendar.css` | Week and Month views, drag and drop, keyboard moves. Loaded when Week or Month is first opened. |
| `stats.js`, `stats.css` | The Statistics page with inline SVG charts. Loaded when it is first opened. |
| `sync.js`, `sync.css`, `qr.js` | Sync between devices: sync code, key derivation, encryption, merging, the sync dialog and the QR code made on the device. Loaded when sync is on or the menu row is opened. |
| `ai.js`, `ai.css` | Optional AI features: quick add by Claude, label and priority suggestions, Plan my day, voice input. Loaded when AI is turned on. |
| `semantic.js`, `semantic-worker.js` | Optional smart search. The page file handles the prompt, scoring and storage. The worker file runs the model off the main thread. |
| `tips.js` | One tooltip for the whole app: a rule table (selector to tip id), hover, keyboard focus, long press on phones and Help mode. The texts are `tip.*` in `i18n.js`. |
| `tour.js`, `tour.css` | The welcome tour and the Help and tips dialog. |
| `sw.js` | The service worker: precaches the app shell and serves it offline. Shows reminders when a push arrives, and handles a click, Complete and Snooze on a notification. |
| `manifest.webmanifest`, `icons/` | PWA manifest and icons, plus the link preview image. |
| `fonts/` | Inter (Latin) and Cairo (Arabic), self-hosted. |
| `lib/` | Lucide icons and the Transformers.js runtime, both local copies. |
| `worker/` | The Cloudflare Worker (see below), with its own `package.json` and `wrangler.toml`. |

Inside the Worker:

| File | What it does |
| --- | --- |
| `worker/src/index.js` | Entry point. Checks origin, content type and size, applies rate limits, calls Claude, turns failures into short error codes. |
| `worker/src/routes.js` | The three Claude routes: instructions, JSON schemas, request checks and answer cleaning. |
| `worker/src/transcribe.js` | Voice recordings to text with Whisper on Workers AI. |
| `worker/src/sync.js` | Request checks and the D1 queries for sync. |
| `worker/src/push.js` | Request checks and D1 queries for push schedules, and the cron run that sends the pushes (VAPID). |
| `worker/src/guard.js` | A Durable Object that counts requests for the rate limits and daily caps. |
| `worker/migrations/0001_sync.sql` | The D1 tables for sync. |
| `worker/migrations/0002_push.sql` | The D1 table for push schedules. |

## Data model

### Where things are stored

| Store | Key or name | Holds |
| --- | --- | --- |
| `localStorage` | `tasks` | One JSON array with every task. This is the data that must never change format. |
| `localStorage` | `theme`, `lang`, `sort`, `view`, `defaultReminder`, `notifications`, `push`, `ai`, `smartSearch`, `tour`, `backupReminder`, `backupCheck`, `statsSince`, `notifiedIds`, `aiSuggest` | Settings and small caches. They stay on each device. `push` is whether reminders come while the app is closed, or why not. |
| `localStorage` | `syncCode`, `syncRev`, `syncKnown`, `syncDeleted`, `syncLast`, `syncOffset` | Sync state, only present when sync is on. |
| IndexedDB | `task-manager-smart-search` | Vectors for each task (`tasks`) and for everyday background tasks (`background`). |
| IndexedDB | `task-manager-reminders` | What the service worker needs for reminders: open tasks with a reminder (ID, name, deadline, minutes), the language, reminders already shown, snoozes, tasks completed from a notification, and this device's push ID and token. Only while notifications are on. |
| Cache Storage | `task-manager-vNN`, `task-manager-smart-search`, `transformers-cache` | The app shell, the smart search runtime and the model files. |
| D1 (server) | `spaces`, `items` | Encrypted copies for sync only. |
| D1 (server) | `push_devices` | Per device: a random ID, a hash of its token, the push address and the reminder times. No task text. |

### A task

Tasks are objects in the `tasks` array. Only `id`, `name` and `completed` are always present.

| Field | Type | Notes |
| --- | --- | --- |
| `id` | string | A random UUID. |
| `name` | string | The task name. |
| `datetime` | string, optional | Local time as `YYYY-MM-DDTHH:MM`. A task with no `datetime` goes in the No date group and never becomes overdue. |
| `label` | string | A built-in key (`university`, `work`, `personal`, `health`, `other`) or any custom text. |
| `priority` | `high`, `medium` or `low` | Shown as 1 to 3 bars. |
| `completed` | boolean | Overdue is not stored. It is worked out from `datetime` and `completed`. |
| `completedAt` | string, optional | Local time as `YYYY-MM-DDTHH:MM:SS`. Only on completed tasks. Used by Statistics. |
| `reminder` | number or `null`, optional | Minutes before the deadline (`0` is at the deadline), or `null` for none. A task without the field uses the old default of 15. |
| `repeat` | object, optional | The repeat rule, below. Never without a `datetime`. |
| `checklist` | array, optional | Up to 50 items of `{ text, done }`, each text up to 200 characters. |
| `updatedAt` | number, optional | When the task last changed, in milliseconds. Only added while sync is on. |

Sample tasks shown during the tour carry a `sample` flag and are never saved.

### The repeat rule

| Field | Meaning |
| --- | --- |
| `type` | `daily`, `weekdays`, `weekly`, `monthly`, `yearly` or `custom`. |
| `days` | Weekdays 0 to 6, for `weekdays` and for custom weeks. |
| `every`, `unit` | For `custom`: every N `day` or `week`. |
| `day` | The day of the month for `monthly` and `yearly` (31 falls on the last day of shorter months). |
| `until` or `times` | The end: a `YYYY-MM-DD` date, or how many are left, this one included. |
| `keep` | The name, deadline, label, priority and reminder the next tasks go back to after "This task only". |

Repeating tasks are not stored ahead of time. Ticking one keeps it in history and creates the next one. The calendar draws later dates from the rule without storing anything.

### Entity relationship diagram

This is the logical model. In storage, labels, priorities, checklist items and repeat rules are not separate tables. Labels, priority and repeat are fields on the task, and checklist items are an array inside it. They are drawn as entities to show how the data relates. The sync records are real: `SYNC_ITEM` and `SYNC_SPACE` are the D1 tables, and `SYNC_KNOWN` and `SYNC_DELETED` are the bookkeeping the device keeps in `localStorage`.

```mermaid
erDiagram
  TASK {
    string id PK "random UUID"
    string name
    string datetime "optional, YYYY-MM-DDTHH:MM"
    string label FK "built-in key or custom text"
    string priority FK "high, medium or low"
    boolean completed
    string completedAt "optional, set when completed"
    int reminder "optional, minutes before, or null"
    int updatedAt "optional, ms, only with sync"
  }
  LABEL {
    string name PK
    boolean builtIn "5 built in, the rest custom"
  }
  PRIORITY {
    string name PK "high, medium, low"
    int rank "0, 1, 2 for sorting"
  }
  CHECKLIST_ITEM {
    string text "up to 200 characters"
    boolean done
    int position "order in the array, up to 50"
  }
  REPEAT_RULE {
    string type "daily, weekdays, weekly, monthly, yearly, custom"
    int days "weekdays 0 to 6"
    int every "custom only"
    string unit "day or week, custom only"
    int day "day of month"
    string until "optional end date"
    int times "optional, how many are left"
    object keep "values the next tasks return to"
  }
  SYNC_KNOWN {
    string taskId PK "on the device"
    int at "change time the server has"
  }
  SYNC_DELETED {
    string taskId PK "on the device, kept 30 days"
    int at "when it was deleted"
  }
  SYNC_SPACE {
    string id PK "derived from the sync code"
    int rev "goes up on every push"
    int bytes
    int items
    int created
    int seen
  }
  SYNC_ITEM {
    string space PK, FK "the SYNC_SPACE id"
    string k PK "key derived from the task id"
    int rev
    boolean gone "a deletion"
    int changed
    string d "encrypted task"
  }

  LABEL ||--o{ TASK : "labels"
  PRIORITY ||--o{ TASK : "ranks"
  TASK ||--o{ CHECKLIST_ITEM : "has up to 50"
  TASK |o--o| REPEAT_RULE : "may repeat by"
  TASK ||--o| SYNC_KNOWN : "tracked by"
  TASK ||--o| SYNC_DELETED : "leaves when deleted"
  SYNC_SPACE ||--o{ SYNC_ITEM : "holds"
  TASK ||--o| SYNC_ITEM : "one encrypted row per task or deletion"
```

## Cloudflare Worker

`worker/` is one Worker, `task-manager-ai`. It answers only requests whose `Origin` is the GitHub Pages site (`ALLOWED_ORIGIN`). It is a proxy with fixed jobs. It never forwards free-form requests to Claude.

Every request goes through the same checks, in this order: origin, method (POST, plus OPTIONS for CORS), content type, body size, request shape, then the rate limits. Rejected requests are not counted against the limits.

| Endpoint | Does | Request limits | Answer |
| --- | --- | --- | --- |
| `POST /parse` | Reads a quick add sentence into task fields (a name of 1 to 4 words, date and time, label, priority, reminder, repeat). | Body up to 2 KB, text up to 300 characters, plus the date, time zone and language. | Task fields as JSON. |
| `POST /suggest` | Suggests a label and priority for a task name. | Body up to 1 KB, name up to 120 characters. | `label` and `priority`. |
| `POST /plan` | Orders today's and overdue tasks with a short reason each. | Body up to 12 KB, up to 25 tasks, name up to 120 characters, label up to 40. | An ordered list of task numbers with reasons. |
| `POST /transcribe` | Turns a short recording into text with Whisper (`whisper-large-v3-turbo`) on Workers AI. | Body up to 640 KB, up to 35 seconds. Text is cut to 300 characters. | `text`, or `too_long`. |
| `POST /sync/pull` | Returns the encrypted items that changed after a revision. | Body up to 512 KB. | `rev`, `now`, `push` (a device of the space gets pushes) and a list of `{ k, d, gone }`. |
| `POST /sync/push` | Stores encrypted items. | Body up to 512 KB, up to 500 items, each item up to 24,000 characters, a space up to 3,000,000 bytes and 5,000 items. | `rev`, `prev` and `now`. |
| `POST /sync/times` | Replaces the times the space's reminders are due, only from a device whose `rev` is the space's. | Up to 100 times, as for `/push/schedule`. | `ok` (false when the device missed a change) and `rev`. |
| `POST /push/subscribe` | Registers a browser's push address (only Google, Mozilla, Microsoft and Apple push services). | Body up to 4 KB, address up to 1,024 characters, 5,000 devices in all. | A random `device` ID and a secret `token`. |
| `POST /push/schedule` | Replaces a device's reminder times, and its sync space ID while sync is on (`space`, or null). | Body up to 4 KB, the device's token, up to 100 times, each a whole minute from a day ago to 400 days ahead. | `ok` and `count`. |
| `POST /push/unsubscribe` | Deletes a device and its times. | The device's token. | `ok`. |

The three Claude routes use Claude Haiku with structured JSON output (a JSON schema per route). The instructions live on the server. Every answer is checked and cleaned before it is passed on, so a bad answer becomes a short error code and not broken data.

### Rate limits

Counted by one Durable Object (`Guard`). The numbers are in `worker/wrangler.toml` and can be changed there.

| Limit | Value |
| --- | --- |
| Claude routes, per IP | 20 requests a minute, and `DAILY_PER_IP` (40) a day |
| Claude routes, everyone together | 300 requests a day (UTC) |
| `/transcribe`, everyone together | 300 recordings a day, counted apart so voice never uses up Claude's |
| `/transcribe`, per IP | `TRANSCRIBE_PER_IP` (20) recordings a day |
| Sync, per IP | 60 requests a minute |
| Sync, everyone together | 20,000 requests a day, and 20,000 task rows written a day |
| Push, per IP | 30 requests a minute |
| Push, everyone together | 20,000 requests a day |

Each IP's daily share is kept in the Guard under `ip:<counter>:<day>:<ip>`, so one person cannot use up the daily cap for everyone. Only requests that pass every check create a key, so there are never more keys than the daily cap, and the first request of a new day deletes the old ones. Past its share an IP gets `ip_daily_limit` (429), which the app words as "you have used your share" (everyone's cap stays `daily_limit`).

An IPv4 address is counted as it is. An IPv6 address is counted by its first 64 bits, which one person usually holds whole. Going over a limit returns `429` with `retryAfter`.

### Errors

Errors are short codes with an HTTP status, such as `origin` (403), `content_type` (415), `too_large` (413), `bad_request` (400), `rate_limited`, `ip_daily_limit` and `daily_limit` (429), `not_configured` (503), `bad_answer`, `upstream` (502) and `timeout` (504). `/sync` adds `unknown` (404) and `space_full` (413). `/push` adds `bad_endpoint` (400), `too_many` (413), `unknown` (404) and `full` (503). The app turns them into a plain message and the feature fails quietly, so the rest of the app is unaffected.

### Secrets and logs

The Claude key is the `ANTHROPIC_API_KEY` secret, set in the Cloudflare dashboard and never stored in the repository. The VAPID private key for push is the `VAPID_PRIVATE_JWK` secret, made once and piped straight into `wrangler secret put` (never printed or saved); its public key is `VAPID_PUBLIC_KEY` in `wrangler.toml` and in `reminders.js`. The log holds the route, token counts and error types, never task text. The cron logs counts only.

## Reminders while the app is closed

With notifications on, reminders also come while the app is closed, through Web Push. The server learns when reminders are due, never what they are about.

1. **Turning on.** Turning notifications on asks for permission, subscribes the browser to push with the VAPID public key, and sends the push address to `/push/subscribe`. The answer is a random device ID and a secret token; the server keeps only a SHA-256 hash of the token, so nobody else can change or delete this device's schedule.
2. **The copy on the device.** A service worker can't read `localStorage`, so the page keeps a copy in IndexedDB (`task-manager-reminders`): open tasks with a reminder (ID, name, deadline, minutes) and the language. It is rewritten a second after every save (edits, completing, deleting, sync, restore) and on a language change.
3. **The schedule.** From that copy the page works out every reminder still to come that hasn't been shown, as whole minutes rounded up, the soonest 100, and sends them to `/push/schedule` when they changed. The service worker does the same after a snooze or Complete.
4. **The cron run.** Every minute the Worker picks up to 40 devices with a time due, soonest first, and sends each an empty push (no payload, `TTL` one hour, `Urgency: high`, `Topic: reminders`). The rest are carried to the next minute. A VAPID token is signed once per push service and reused for 12 hours. Sent times are removed. A `404` or `410` deletes the device. A busy push service (`429`, `5xx` or no answer) is tried again each minute for an hour, then the time is dropped. Devices whose schedule nobody updated for 60 days are deleted once an hour. A run takes about 1 ms of CPU, well inside the free plan's 10 ms.
5. **The push.** The service worker wakes up, takes the due reminders from the copy, marks them shown in the same IndexedDB transaction, and shows them with the same text as the page (`i18n.js` and `reminders.js` are loaded in the service worker) in the app's language.
6. **Never twice.** The page and the service worker share one "already notified" list in IndexedDB (the page also keeps it in `notifiedIds`) and use the task's ID as the notification tag, so a second one for the same task replaces the first.
7. **Actions.** A click opens the app on the task (a message to an open app, or `#task=ID` for a new window). Complete is applied when the app next opens, as of when it was pressed, and its reminder leaves the schedule at once. Snooze brings it back in 10 minutes, also from the server.
8. **Turning off** deletes the device on the server (tried again on the next start if the server can't be reached), ends the push subscription and removes the copy on the device.
9. **Tasks from other devices.** With sync on, the device's schedule carries its sync space ID, and the service worker's copy also holds the space's keys (as non-exportable `CryptoKey`s, never the code), the server counter the copy is up to date with, and each task's change time. Every device of the space sends the space's reminder times to `/sync/times` while a pull says some device gets pushes; the server takes them only from a device that has every change. The cron run pushes every device of a space at those times (once per device, even when its own schedule is due too). On the push, the service worker pulls the changes since its counter, decrypts them, keeps only newer versions of each task, then shows what is due. A task completed or deleted on another device leaves the copy, so it never notifies; a new deadline or reminder may remind again.
10. **Send a test reminder** (menu) adds a time 30 to 90 seconds ahead to the device's schedule; the service worker shows "Test reminder" when its push comes. Beside it the menu shows the permission, whether reminders come with the app closed, and why not with the fix.

Where push isn't available the app keeps reminding while it is open and the menu says why: iPhone and iPad need the app added to the Home Screen, Brave needs "Use Google services for push messaging", some browsers have no push, and a server that can't be reached is tried again on the next start.

### In the Windows desktop app

The desktop app (`desktop/`, Electron) has no Web Push, so none of the server steps above run there. The page stays loaded, hidden, while the app is in the tray, and `checkNotifications` decides what is due with the same rules and the same "shown once" lists. It hands each reminder to the app through the preload bridge (`window.awwalDesktop`), which shows a Windows notification with Complete and Snooze; their clicks come back to the page as if pressed on a browser notification. A hidden page's timers can run late, so the page tells the app when its next reminder comes (`wakeAt`) and the app wakes it then, after sleep or unlocking, and every 5 minutes in the tray, when a page with sync on pulls the other devices' changes. Just before showing a reminder from the tray it pulls once more if the last pull is over 30 seconds old, so a task completed elsewhere doesn't remind. Send a test reminder is timed by the app itself. See `desktop/README.md`.

## Sync and encryption

Sync works between devices with no accounts. The server only ever sees encrypted data.

### The sync code

Turning on sync makes a random code on the device: 26 characters from an alphabet of 32 (130 bits) plus 2 check characters. It is shown in groups of four and as a QR code drawn on the device. The code never leaves the device. A second device joins by typing or scanning it.

### Keys

From the code, the device derives three values with HKDF-SHA-256 (salt `task-manager-sync-v1`), each with its own `info` label:

| `info` | Result | Used for |
| --- | --- | --- |
| `space id` | 256 bits, as 64 hex characters | The ID the server knows the space by. |
| `task key` | AES-GCM 256-bit key | Encrypting each task. |
| `item key` | HMAC-SHA-256 key | Making each task's server key. |

A task's server key `k` is the first 16 bytes of an HMAC of its task ID, as 32 hex characters, so the server never sees real task IDs. Each task is encrypted on its own with a fresh 12-byte random IV. The space ID and `k` are bound in as additional authenticated data, so an encrypted item cannot be moved to another slot without failing to decrypt. The server stores `{ k, d, gone }` where `d` is the IV and ciphertext in base64.

### What a sync does

```mermaid
sequenceDiagram
  participant A as Device A
  participant W as Worker
  participant D as D1
  participant B as Device B

  Note over A: Turn on sync: make a sync code,<br/>derive space id, key and item key
  A->>W: /sync/push { id, create, items }
  W->>D: create space, write encrypted items
  W-->>A: rev, prev, now

  Note over B: Join: type or scan the code,<br/>derive the same keys
  B->>W: /sync/pull { id, since: 0 }
  W->>D: read items after rev 0
  W-->>B: rev, now, items
  Note over B: Decrypt, merge with its own tasks,<br/>newest change wins per task
  B->>W: /sync/push { id, items }
  W->>D: write the tasks that changed
  W-->>B: rev, prev, now

  Note over A: Later: on open, when shown or focused, after a change,<br/>when back online, every 15 s in use (60 s idle), none while hidden
  A->>W: /sync/pull { id, since: rev }
  W-->>A: only items changed after rev
  Note over A: Decrypt and merge
  A->>W: /sync/push { id, items }
```

The steps of one sync on a device:

1. Tasks from before sync get an `updatedAt` on their first sync.
2. Pull everything the server has after the last revision seen (`syncRev`).
3. Decrypt each item and merge: for each task the newest change time wins. A deletion beats an older edit, and an edit newer than a deletion brings the task back. If two changes have the same time, a deletion wins.
4. Push the tasks that changed since the server last had them (`syncKnown` holds the change time the server has for each task) and the deletions.
5. Keep the new revision. If another device pushed in between, the next pull picks it up.

### Rules worth knowing

- **Deletions** are kept for 30 days (on the device in `syncDeleted`, and on the server as rows with `gone = 1`), so a deleted task does not come back from a device that was offline. After 30 days the server removes them.
- **Repeating tasks.** Two devices that complete the same repeating task make the same next task ID, so it is not duplicated.
- **Clock differences.** Every reply carries the server's `now`. A device whose clock is more than 30 seconds off keeps the difference in `syncOffset` and stamps changes with the corrected time.
- **Offline.** Tasks work as usual. Changes are noticed by comparing each task with `syncKnown`, so they are sent the next time sync runs after the device is back online. Sync also runs when the tab becomes visible after 30 seconds.
- **What stays on the device:** settings, reminders already shown, smart search vectors, AI suggestions and `statsSince`.
- **Storage cap.** A space holds at most 3,000,000 bytes and 5,000 items. A space not opened for a year is removed.
- **Lost code.** The code is the only key. If every device is lost there is no way to recover the data, because the server cannot decrypt it.

## Offline and PWA

The app is installable (`manifest.webmanifest`, `display: standalone`, relative `start_url` and `scope`) and works with no network.

- **Manifest.** `id` is `./` and must stay so: it resolves to the site's origin and is the identity of every existing install, so changing it would make browsers treat the app as a new one. It also has `categories`, two shortcuts (`?shortcut=new` opens the form, `?shortcut=calendar` the month view, handled by `openShortcut()` in `app.js`), screenshots for desktop and phone (`screenshots/`, made by `tests/store-shots.mjs`) and separate maskable icons (`icon-maskable-*.png`: the picture sits inside the central 80% circle).
- **Content Security Policy.** A `<meta>` tag in `index.html` and `privacy.html` (GitHub Pages cannot send headers): `default-src 'none'`, scripts, styles, fonts, images and workers only from the site, `connect-src` only the site and the Worker, no inline script and no `eval`. Style *attributes* stay allowed (`style-src-attr`) because the calendar and charts position things with them. The smart search worker is not covered by the page's policy (a worker takes its own, from its response), so it can fetch the model. A violation shows as a console error, which every suite fails on. Framing cannot be forbidden without headers, so `boot.js` hides the page when it is framed.

- **Reminders.** The service worker also shows reminders when a push arrives (see Reminders while the app is closed).
- **Precache.** On install the service worker (`sw.js`) caches the whole app shell listed in `APP_SHELL`: the page, scripts, styles, icons, fonts and the local Lucide copy. Files that load on demand, like `calendar.js` and `sync.js`, are in the list too, so they work offline.
- **Network first.** For the app's own files, the service worker asks the network first and falls back to the cache. A new deployment shows up straight away, and the cache keeps the app working offline. A navigation with no network and no match gets the cached page.
- **Other sites.** Requests to other origins are left to the browser. The Worker calls are never cached.
- **Versioning.** The cache name carries a version (`CACHE_NAME`). It is raised on every change to a cached file, and installing a new version deletes the old cache.
- **Runtime cache.** The smart search runtime (`lib/transformers-*.js` and the ONNX loader) is fetched only when smart search is first turned on and then served from its own cache. App updates keep it, because the file names carry the version. The model files are cached by Transformers.js in `transformers-cache`, which is kept too.
- **New files.** A new file that the app needs offline has to be added to `APP_SHELL`.

## Smart search

Optional search by meaning, in English and Arabic, entirely on the device.

- **Model.** `Xenova/multilingual-e5-small` at a pinned revision, quantized to 8 bits. The first download, runtime included, is about 138 MB. Nothing is downloaded until the person turns it on and agrees, and nothing loads until the search bar is opened.
- **Where it runs.** In `semantic-worker.js`, a Web Worker, so typing never waits for it. One job at a time, queries first, and a newer query replaces one still waiting.
- **Vectors.** Each task becomes a 384-number vector, kept in IndexedDB and only reused for this exact model and revision. `smartTasksChanged()` keeps them in step when tasks change.
- **Scoring.** A search is compared with a set of everyday background tasks to see how close it is to "any task". A task counts as a match by how many standard deviations it scores above that. Strong matches always show. Up to 3 weaker ones show when they are about as close as the best one. Searches under 2 characters use normal search.
- **Privacy.** Task text only goes into the model in the worker. The model files come from the Hugging Face CDN and the ONNX binary from jsDelivr, once. No task data is sent.

## Testing

The test suites are Playwright scripts (`playwright-core` with Chrome) in [tests/](../tests/). They serve the app under `/TaskManager-app/` like GitHub Pages does.

- **Runner.** `node run.mjs <suites>` runs suites side by side and prints only a summary and the failures. Examples: `node run.mjs test15 smoke` for a change plus the quick check, `node run.mjs full` for everything.
- **Smoke.** `smoke` is a quick check of the main paths, under a minute. It runs after every change, and a GitHub Actions workflow (`.github/workflows/smoke.yml`) runs it on every push.
- **Suites by feature.** About twenty suites (`test2` to `test18`, and others) each cover one area: add and edit, repeat rules, checklists, sync, statistics, the calendar, the tour, the look of the app and more. A full run is over 2,000 checks.
- **Behaviour, not numbers.** Tests check what the app does, not exact counts, pixel positions, cache versions or fixed waits. A helper waits until the page has stopped moving before checking.
- **Fake clock.** Tests that depend on dates run on Playwright's fake clock, so they give the same result on any day.
- **Stand-in model.** Smart search runs a small stand-in worker in normal runs. The real 138 MB download is its own run (`node run.mjs real-model`), used only when the model, its worker or its caching changed.
- **Push.** `test20` runs the Worker and D1 locally next to a stand-in push service that records every push, starts cron runs at chosen times, mocks the browser's push subscription, and delivers pushes to the service worker through DevTools. It also measures the cron run's CPU time.
- **Worker checks.** The Worker has unit-style checks for its request validation, plus evals against the real Claude API, run only for the phrases a change affects.
- **Looks.** Checks cover colour tokens, contrast (WCAG AA), tap target sizes, focus states, motion with reduced motion on, and layout in English and Arabic on phone and desktop widths.
- **Performance.** Lighthouse runs only when a change could affect load speed.
- **Screenshots.** The README images are made by a Playwright script (`tests/docs-shots.mjs`) with sample tasks on a fixed clock.
