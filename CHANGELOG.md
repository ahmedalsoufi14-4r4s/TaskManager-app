# Changelog

All notable changes to Awwal (أول بأول). The repository, web address, storage keys and Worker keep the old name, Task Manager, so nobody loses data.

## [Unreleased]

### New
- **Awwal for Windows** (`desktop/`): a real desktop app with Electron for the Microsoft Store, with no browser needed. It stays in the tray, reminds with Windows notifications (Complete, Snooze 10 minutes, click to open the task) while its window is closed, pulls synced changes from the tray, and can start with Windows (off by default).
- In the desktop app the menu, Help and the privacy line say reminders come from the tray, with no browser or push advice; Send a test reminder works there. The website is unchanged.
- The privacy policy has a section on the desktop app.

## [1.0.0] - 2027-01-01

First public release.

### New
- New name: **Awwal** (أول بأول), "Awwal: Tasks & Reminders". Stay on top of it, one task at a time. Your tasks, settings and old backup files work as before.
- Privacy policy page in English and Arabic (`privacy.html`), linked from the menu, About and the README.
- About: version, what's new, privacy policy and a way to report a problem.
- A computer needs the browser running for reminders to arrive with the app closed; the notifications hint, Help and the privacy policy now say so.
- Store-ready install: stable id, categories, shortcuts (New task, Calendar), screenshots for desktop and phone, and separate maskable icons.
- The progress card says "See your stats", so it is clear that it opens Statistics.
- Help in the empty state, and a short "Options" label under the icon in the quick add bar on phones.
- Reminders for tasks added on another device: with sync on, a closed phone gets the reminder for a task added on the laptop. Its service worker fetches the encrypted changes and decrypts them on the device; the server still sees only times. Tasks completed or deleted on another device never notify.
- Send a test reminder under Notifications: a real push in about a minute. Next to it, the permission, whether reminders come with the app closed, and the reason and fix when they don't (Brave setting, iPhone Home Screen, blocked permission).
- The sync dialog explains that each browser is its own device, and that the second one uses "Join with a code".

### Changed
- Closing the task form with unsaved changes asks first (Keep editing or Discard).
- Saving a new task from the form says "Task added" with Undo and Edit, like the quick add bar.
- Messages wait while the pointer is over them or a button in them has focus, and last longer when they have Undo.
- Sync is faster: every 15 seconds while the app is in use, every 60 seconds after 5 quiet minutes, at once when the app is shown again or focused, and not at all while it is hidden.
- Dates are always DD/MM/YYYY in the form and "17 Oct 2026, 3:00 PM" everywhere else, the same in every browser.
- An impossible time such as 25:00 is flagged as soon as you leave the field; the time field shows AM/PM or ص/م the same in both languages.
- The welcome card asks one question (sample tasks). AI features are turned on in the menu, with their explanation.
- Export report and backup files are named `awwal-report.txt` and `awwal-backup.json`.

### Security
- Content Security Policy: scripts, styles, fonts, images and workers only from the site itself; the only other address the page may call is the Worker. No inline script.
- A daily cap for each IP address on the Claude and voice routes, with a friendly message, so one person cannot use up the shared allowance.
- A page framed by another site hides itself.

### Fixed
- A change made just before the app is hidden or closed is no longer left behind: it is sent at once.
- The service worker deletes only its own old caches, never those of other sites on the same github.io address.
- The round Add task button no longer covers the last button of the empty state on a phone.
- Two devices that both turned sync on no longer look linked when they are not: a different code (typed or scanned) now asks "Switch to the new one?", and switching keeps and merges both task lists.
- The Synced screen and the code step show the last 4 characters of the code, say both devices must match, and say no other device is linked until it joins. The QR step says to scan from inside the app.
- After a test reminder the app says to check Do Not Disturb and priority notifications (also in Help).
- A synced task missing a field (such as its label) no longer stops the list from drawing, and a problem on the device is no longer shown as a server error.
