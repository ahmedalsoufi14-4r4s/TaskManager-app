# Usability review

A heuristic review of the live app as a first-time user, using Nielsen's 10 usability heuristics. One Playwright script ([tests/usability.mjs](../tests/usability.mjs)) did the five first-time tasks from a fresh browser on a phone (375 px wide) and a desktop (1280 px), in English and Arabic, and counted taps, typing and waiting. Screens were then reviewed by hand against the heuristics. Review date: 16 December 2026, app version with cache v36. Updated 29 December 2026 for version 1.0.0.

This is an expert review, not a test with real people. It finds likely problems, not how often they happen. The times are machine times, so they only show where something waits or is slow.

## The five tasks

All four runs (phone and desktop, English and Arabic) took the same number of steps. A tap on a phone is a click on desktop.

| Task | Taps | Fields typed | Notes |
| --- | --- | --- | --- |
| Start: the welcome dialog | 1 | 0 | A dialog covers the app on first load. Skip closes it. The app is ready in about 0.7 to 1.2 s. |
| 1. Add "Study for exam" tomorrow at 8 PM | 4 (Add task, Tomorrow, PM, Save) | 2 (name, time) | The name field is focused at once. The time accepts 8, 8pm, 8 PM, 20:00 and 8.30. The form shows the due time and the reminder before saving. The PM tap is not needed when the period already starts at PM (it follows the time of day). Typing in the quick add bar instead takes 1 field and Enter. |
| 2. Change it to 9 PM | 2 (open the card, Save) | 1 | The form opens with 8:00 PM filled in and PM kept. |
| 3. Mark it complete | 1 | 0 | The card moves to Completed, is struck through, and a message offers Undo. |
| 4. Delete a task and undo | 3 (more menu, Delete, Undo) | 0 | No confirmation question, Undo instead. On a phone in Arabic the Delete row was covered by a message and the tap waited about 5 s (see U2). |
| 5. Switch the language | 1 | 0 | The page flips direction at once. Tasks, dates and times follow the new language. Nothing is lost. |

Other measurements: no console errors, no sideways scrolling at 375 px, and every button, field and switch is at least 44 px in both sizes. The form needs 270 px (desktop, 800 px high) to 500 px (phone) of scrolling before Save is visible (see U1).

## Problems found

Severity: 1 cosmetic, 2 minor, 3 major (fix soon), 4 blocker. There are no severity 4 problems. The two severity 3 problems were fixed first, and all the other 11 open problems (U3 to U13, and the rest of U4) are fixed for version 1.0 (see Fixes for 1.0).

| ID | Heuristic | Where | Sev | Problem | Suggested fix | Status |
| --- | --- | --- | --- | --- | --- | --- |
| U1 | 6 Recognition rather than recall | Add and Edit task form, phone and desktop | 3 | Save and Cancel sit at the end of the form and scroll out of view. A first-time user sees no way to finish until they scroll. Only an unmarked Enter in the name field saves. | Keep Save and Cancel visible at the bottom of the form while it scrolls. | Fixed |
| U2 | 3 User control and freedom | Messages (toasts) on phone | 3 | A message stays 6 s on top of whatever is open: the card menu, the form, the side menu and the example chips. After ticking a task, the Delete row of the next card menu was covered, so the tap waited about 5 s. The tour hint after Skip covers the first example chip and the form. | Close the message when the card menu, the form or the side menu opens. | Fixed |
| U3 | 5 Error prevention | Add and Edit task form | 2 | Escape, the X or a tap outside closes the form and drops what was typed, with no warning. | Ask before closing a form with changes, or keep the draft until Cancel. | Fixed in 1.0 |
| U4 | 6 Recognition rather than recall | Quick add bar on a phone | 2 | The button that opens the full form is an icon only on a phone (the label shows on desktop). | Keep a short label, or show a hint the first time. | Fixed in 1.0: on a phone the icon has a short word under it ("Options"). |
| U5 | 1 Visibility of system status | After saving from the form | 2 | The form shows no "added" message. The only message after the first save is the tour hint, which is about something else. The quick add bar does confirm. | Show "Task added" with Edit and Undo after a form save too. | Fixed in 1.0 |
| U6 | 2 Match with the real world | Date field | 2 | The date is typed as DD/MM/YYYY even for an English (US) browser, where people expect month first. The label says so and the calendar and the Today, Tomorrow and Next week buttons avoid typing. | Follow the browser's date order, or show the date in words as it is typed. | Fixed in 1.0 |
| U7 | 1 Visibility of system status | Messages | 2 | A message disappears after 6 s and does not wait while the pointer is over it or it has focus. Undo is the only way to recover, so a slow reader can miss it. | Pause the timer on hover and focus, and give a longer time when there is an Undo. | Fixed in 1.0 |
| U8 | 6 Recognition rather than recall | Progress card in the header | 2 | The card looks like a status line ("Nothing due today") but a tap opens Statistics. Only a small arrow hints at it. | Add a short label such as "Statistics" or "See your stats". | Fixed in 1.0 |
| U9 | 8 Aesthetic and minimalist design | Welcome dialog | 2 | The first screen asks two questions (sample tasks, turn on AI) with a long privacy sentence before the user has done anything. The sample tasks switch is on by default. | Keep the dialog to one choice. Move AI to the menu, with its explanation. | Fixed in 1.0 |
| U10 | 9 Help users recognize and recover from errors | Time field | 1 | An impossible time such as 25:00 stays in the field, the preview says "Pick a time", and the real message ("Enter a time like 2:30 PM") appears only on Save. | Show the message when the field loses focus. | Fixed in 1.0 |
| U11 | 4 Consistency and standards | Time field | 1 | English fills the field with "8:00 PM" and the AM/PM switch also shows PM. Arabic fills only "8:00". | Show the same text in both languages. | Fixed in 1.0 |
| U12 | 10 Help and documentation | After Skip | 1 | The only pointer to the tour and Help is a 6 s message. Afterwards they are inside the menu under How to use. | Keep a small Help entry in the header or the empty state. | Fixed in 1.0 |
| U13 | 4 Consistency and standards | Empty state on a phone | 1 | The round Add task button sits over the last example chip. The list still scrolls past it. | Add space under the examples. | Fixed in 1.0 |

## What works well

- Fast paths: a task takes 1 typed field and Enter in the quick add bar, or 4 taps and 2 fields in the form.
- Undo is offered after complete and delete, and delete asks no question first (heuristics 3 and 5).
- Forms give a live preview of the due time, the reminder and a warning for a past time before saving (heuristics 1 and 9).
- The language button names the other language in its own script and switching keeps every task (heuristics 2 and 4).
- Targets are at least 44 px, the layout never scrolls sideways, and Arabic is mirrored fully.

## Fixes after the review

- U1: Save and Cancel stay at the bottom of the task form (`#modal-overlay .modal-footer` in style.css). The dialog padding moved to a `--modal-pad` value so the bar can reach the edges.
- U2: `hideToast()` runs when the form, a card menu or the side menu opens (app.js).
- Smoke has a new scenario, `reachable`, that checks both on a phone and a desktop: Save is in view, a message is closed when a card menu or the form opens, and the Delete row can be tapped.

## Fixes for 1.0

All 11 open problems are fixed. Each has a check in `tests/test21.mjs`, and the key ones are in `tests/smoke.mjs`.

| ID | What changed |
| --- | --- |
| U3 | Cancel, the X, a tap outside and Esc ask "Discard what you typed?" (Keep editing or Discard) when the form has changes. A form with no changes closes at once. Saving and deleting close it directly. |
| U4 | The Options button in the quick add bar shows a short word ("Options", "خيارات") under its icon on phones; the full name stays as its label. |
| U5 | Saving a new task from the form shows "Task added" with Undo and Edit, the same message as the quick add bar. |
| U6 | In English the typed date follows the browser's order: month first (MM/DD/YYYY) where the browser writes dates that way, day first otherwise. The label, placeholder, error and Help text name the order. Arabic stays day first. The preview line already shows the date in words. |
| U7 | A message waits while the pointer is over it or a button in it has focus (only a mouse counts, so a tap never leaves it stuck). It lasts 6 s, or 10 s when it has an action. |
| U8 | The progress card has a line "See your stats" (إحصائياتك) with the arrow. |
| U9 | The welcome card asks one question (sample tasks). The AI switch and its privacy sentence live in the menu. |
| U10 | A time that cannot be read (25:00) is flagged when the field is left, with "Enter a time like 2:30 PM". |
| U11 | The time field shows "8:00 PM" in English and "8:00 م" in Arabic. |
| U12 | The empty state has a "How to use Awwal" button that opens Help. |
| U13 | On a phone the empty state ends 96 px above the bottom, so the round Add button never covers its last button. |

## Feedback from three first-time users

Three people tried the app. They found it hard at first and did not know what to do until it was explained in person. After that they could do everything. They liked that their data stays on their own device and is not sent anywhere.

What this tells us:

- The review above looked at how many steps each task takes. This feedback is about the step before: knowing what to do first. The first screen did not say. A welcome card covered it, and behind it the quick add bar, the Add task button and the card controls (tick box, three dots) had no words that said what they do.
- Privacy is a real strength for these users, but the app said it only low in the menu (under Backup) and in the README. Nobody saw it before they had to be told.

### What changed

The aim was to remove the need for an explanation without adding another tour.

| Change | Where | Detail |
| --- | --- | --- |
| Quick add hint | Under the quick add bar | One short tip: type a task and press Enter, add a day or time to set a deadline. It goes away for good when the first task is added, or with its close button. |
| Card hint | Above the list, after the first task | Tick the box when a task is done, tap a task to change it, or use the three dots. A ring marks the first box that can be ticked (no motion, so it never replays when the list redraws). It goes away after the first tick, card tap or menu, or with its close button. |
| Labelled Add button on phones | Bottom corner | While a hint is showing, the round + shows the words "Add task". It goes back to round afterwards. |
| Privacy line on the welcome card | First screen | "Your tasks are stored only on this device. Nothing about them is sent anywhere unless you turn on AI features or sync." with a lock icon. |
| Privacy note in the menu | Top of the menu | Same line under the title "Private by default". |

Rules for the hints:

- They are for a first visit only. Anyone who already has tasks, or has already seen the welcome card, never gets them, so existing users see no change.
- They are plain text with a close button of 44 px, work in English and Arabic, and need no extra tap to go away.
- They are stored as two small settings (`hintAdd` and `hintCard`). Task data is unchanged.
- The privacy line says "nothing about them is sent". Smart search still downloads its model once, which sends no task text, and the download prompt and the README explain that.

Checked by a new smoke scenario, `first-visit`, on a phone in English and Arabic: the privacy line on the welcome card and in the menu, both hints appearing and ending at the right time, the ring, the close button size, the labelled button, and no hints for an existing user.

### Still to watch

- Ask the same three people to try the first screen again without an explanation, and note where they hesitate.
- The tour offer toast after Skip can still sit over the empty-state text for a few seconds (see U2).

## Not covered

- Real users, screen readers and slow networks.
- The tour, Statistics, sync, AI features and the calendar views beyond a first look.
- Android and iOS install.

Run the script again with `node usability.mjs` in `tests/` (add `SHOTS=1` for screenshots in `tests/out/usability/`).
