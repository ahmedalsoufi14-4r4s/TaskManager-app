# Task Manager

A responsive task manager with add/edit/delete, labels, priorities, filtering, search, and local backup/restore — built with vanilla HTML, CSS, and JavaScript.

## Features

- Add, edit, and delete tasks
- Undo after deleting tasks
- Quick add bar at the top of the list: type "Gym tomorrow 7pm" (or «النادي بكرة 7 مساء») and press Enter to add it at once, with Undo and Edit; More options opens the full form
- Name, optional date/time, label, and priority per task; tasks with no date go in a No date group and never become overdue
- Mark tasks complete
- Overdue state for missed deadlines, kept separate from completed tasks
- Filter by All / Active / Overdue / Completed
- Real-time search
- Optional smart search by meaning in English and Arabic that runs on the device (Transformers.js), with no task data leaving the browser
- A reminder per task (none, at the deadline, 5 min to 1 day before, or a custom time), a default reminder for new tasks, and a bell on each card
- Repeating tasks: daily, weekdays (Sunday to Thursday in Arabic, Monday to Friday in English), weekly, monthly, yearly, or every N days or weeks on chosen weekdays, ending never, on a date or after N times. Ticking one keeps it in history and adds the next with the same reminder (Undo removes it); an overdue one starts again after today. Monthly on the 31st falls on the last day of shorter months. Editing asks: this task only, or this and future. Quick add and AI features understand "every day", "every Monday", «كل يوم», «كل أسبوع»
- Sync between devices, end-to-end encrypted, with no accounts: Turn on sync makes a random sync code (130 bits, shown in groups of four and as a QR code made on the device); another device joins by typing or scanning it, and its own tasks are merged in. The code never leaves the device: an ID for the server and an AES-GCM key are derived from it with HKDF, and every task is encrypted before it is sent. Each task syncs on its own and the newest change wins; deletions are kept 30 days so deleted tasks don't come back, and two devices completing the same repeating task make the same next one. Syncs on open, after changes, when back online and every few minutes; works offline and catches up later. Settings, reminders already shown, smart-search vectors and AI suggestions stay on each device
- Checklist: items inside a task, added with Enter, ticked, edited in place, deleted and reordered by dragging the handle or with the arrow keys (up to 50, stored as one optional `checklist` field, so older tasks and backups work as before). A card shows the progress (2/5 with a small bar); tapping it opens the items so they can be ticked without opening the task. Ticking the last one offers to complete the task, never does it for you. Search matches items, and backup, restore and the export report include them
- Dark / light / system theme in purple and yellow, with a softly moving background
- Export a readable .txt report
- Backup and restore tasks as JSON, with a gentle weekly backup reminder that can be turned off
- Data persists locally via localStorage
- Tasks grouped into Overdue / Today / Upcoming / Completed / No date, sorted by deadline or priority
- List, Week and Month views (remembered; the calendar code loads only when opened): tasks placed by time, no date tasks at the top of the week, today in yellow, up to 3 tasks a day in Month with "+N more", and a day's list on tap. Drag a task to another day or time (press and hold on touch) or press Alt and an arrow key, with Undo. Repeating tasks show on their later days without storing them. Filters and search apply. On phones Week shows one day with a strip of the week, swipes and arrows
- Empty state with three example tasks to add in one tap
- Link preview (Open Graph and Twitter tags with a 1200x630 image) for sharing on WhatsApp and elsewhere
- Relative due times like "in 2 h" or "overdue by 1 day", refreshed every 30 seconds
- Daily progress line ("4 of 9 done today") with a progress bar
- Filter by label (custom labels included) and priority, combined with status and search
- Installable as an app (PWA) and works offline
- Keyboard shortcuts: N for a new task, Enter to save, Esc to close
- Quick deadline entry: DD/MM/YYYY date with a calendar, 12-hour time with AM/PM, Today / Tomorrow / Next week / No date and time buttons, with a preview and a warning for past times
- English and Arabic with a one-click switch: full right-to-left layout, Arabic dates and plurals, and a local Arabic font that works offline
- Built-in guide: a welcome tour that points out every feature on the real page (with optional sample tasks), plus How to use and Help and tips in the menu
- Optional AI features (off until turned on in the menu or the welcome card), using Claude through a small Cloudflare Worker:
  - Quick add read in plain English or Arabic (Saudi dialect included), typed or spoken, that adds the task at once (More options fills the add form for review instead). Speech uses the browser's own recognition where it works; in Brave and browsers without it, the recording is turned into text by Whisper on Workers AI
  - Label and priority suggestions while typing a new task's name, used only with one tap
  - Plan my day: an order for today's and overdue tasks with a short reason for each

## AI Worker

`worker/` holds the Cloudflare Worker behind the AI features. It has three fixed Claude endpoints (`/parse`, `/suggest`, `/plan`) with their instructions on the server, plus `/transcribe`, which turns a short voice recording (at most 640 KB and 35 s) into text with Whisper on Workers AI (the `AI` binding) and has its own daily cap. The Worker answers only the GitHub Pages origin, limits input sizes, and has a per-IP rate limit and a daily cap (see `wrangler.toml`). It uses Claude Haiku with structured JSON output and checks every answer. The API key is the `ANTHROPIC_API_KEY` secret, set in the Cloudflare dashboard and never stored in the repo. It also keeps the encrypted copies for sync (`/sync/pull`, `/sync/push`) in Cloudflare D1 (`task-manager-sync`, schema in `worker/migrations`): only a derived ID, keys derived from task IDs and encrypted data, with the same origin check and size limits, its own rate limits and a storage cap per sync ID. Deploy with `npm install` and `npx wrangler deploy` in `worker/`.

## Tech stack

HTML, CSS, JavaScript (no frameworks), Lucide icons, Inter and Cairo fonts (self-hosted)

## Live demo

https://ahmedalsoufi14-4r4s.github.io/TaskManager-app/
