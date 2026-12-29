# Changelog

All notable changes to Awwal (أول بأول). The repository, web address, storage keys and Worker keep the old name, Task Manager, so nobody loses data.

## [1.0.0] - 2026-12-29

First public release.

### New
- New name: **Awwal** (أول بأول), "Awwal: Tasks & Reminders". Stay on top of it, one task at a time. Your tasks, settings and old backup files work as before.
- Privacy policy page in English and Arabic (`privacy.html`), linked from the menu, About and the README.
- About: version, what's new, privacy policy and a way to report a problem.
- A computer needs the browser running for reminders to arrive with the app closed; the notifications hint, Help and the privacy policy now say so.
- Store-ready install: stable id, categories, shortcuts (New task, Calendar), screenshots for desktop and phone, and separate maskable icons.
- The progress card says "See your stats", so it is clear that it opens Statistics.
- Help in the empty state, and a short "Options" label under the icon in the quick add bar on phones.

### Changed
- Closing the task form with unsaved changes asks first (Keep editing or Discard).
- Saving a new task from the form says "Task added" with Undo and Edit, like the quick add bar.
- Messages wait while the pointer is over them or a button in them has focus, and last longer when they have Undo.
- Typed dates follow the browser's date order in English (MM/DD/YYYY where the browser uses it); Arabic stays day first.
- An impossible time such as 25:00 is flagged as soon as you leave the field; the time field shows AM/PM or ص/م the same in both languages.
- The welcome card asks one question (sample tasks). AI features are turned on in the menu, with their explanation.
- Export report and backup files are named `awwal-report.txt` and `awwal-backup.json`.

### Security
- Content Security Policy: scripts, styles, fonts, images and workers only from the site itself; the only other address the page may call is the Worker. No inline script.
- A daily cap for each IP address on the Claude and voice routes, with a friendly message, so one person cannot use up the shared allowance.
- A page framed by another site hides itself.

### Fixed
- The round Add task button no longer covers the last button of the empty state on a phone.
