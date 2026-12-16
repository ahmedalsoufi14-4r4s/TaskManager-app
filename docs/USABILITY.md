# Usability review

A heuristic review of the live app as a first-time user, using Nielsen's 10 usability heuristics. One Playwright script ([tests/usability.mjs](../tests/usability.mjs)) did the five first-time tasks from a fresh browser on a phone (375 px wide) and a desktop (1280 px), in English and Arabic, and counted taps, typing and waiting. Screens were then reviewed by hand against the heuristics. Review date: 16 December 2026, app version with cache v36.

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

Severity: 1 cosmetic, 2 minor, 3 major (fix soon), 4 blocker. There are no severity 4 problems. The two severity 3 problems are fixed in this change.

| ID | Heuristic | Where | Sev | Problem | Suggested fix | Status |
| --- | --- | --- | --- | --- | --- | --- |
| U1 | 6 Recognition rather than recall | Add and Edit task form, phone and desktop | 3 | Save and Cancel sit at the end of the form and scroll out of view. A first-time user sees no way to finish until they scroll. Only an unmarked Enter in the name field saves. | Keep Save and Cancel visible at the bottom of the form while it scrolls. | Fixed |
| U2 | 3 User control and freedom | Messages (toasts) on phone | 3 | A message stays 6 s on top of whatever is open: the card menu, the form, the side menu and the example chips. After ticking a task, the Delete row of the next card menu was covered, so the tap waited about 5 s. The tour hint after Skip covers the first example chip and the form. | Close the message when the card menu, the form or the side menu opens. | Fixed |
| U3 | 5 Error prevention | Add and Edit task form | 2 | Escape, the X or a tap outside closes the form and drops what was typed, with no warning. | Ask before closing a form with changes, or keep the draft until Cancel. | Open |
| U4 | 6 Recognition rather than recall | Quick add bar on a phone | 2 | The button that opens the full form is an icon only on a phone (the label shows on desktop). | Keep a short label, or show a hint the first time. | Open |
| U5 | 1 Visibility of system status | After saving from the form | 2 | The form shows no "added" message. The only message after the first save is the tour hint, which is about something else. The quick add bar does confirm. | Show "Task added" with Edit and Undo after a form save too. | Open |
| U6 | 2 Match with the real world | Date field | 2 | The date is typed as DD/MM/YYYY even for an English (US) browser, where people expect month first. The label says so and the calendar and the Today, Tomorrow and Next week buttons avoid typing. | Follow the browser's date order, or show the date in words as it is typed. | Open |
| U7 | 1 Visibility of system status | Messages | 2 | A message disappears after 6 s and does not wait while the pointer is over it or it has focus. Undo is the only way to recover, so a slow reader can miss it. | Pause the timer on hover and focus, and give a longer time when there is an Undo. | Open |
| U8 | 6 Recognition rather than recall | Progress card in the header | 2 | The card looks like a status line ("Nothing due today") but a tap opens Statistics. Only a small arrow hints at it. | Add a short label such as "Statistics" or "See your stats". | Open |
| U9 | 8 Aesthetic and minimalist design | Welcome dialog | 2 | The first screen asks two questions (sample tasks, turn on AI) with a long privacy sentence before the user has done anything. The sample tasks switch is on by default. | Keep the dialog to one choice. Move AI to the menu, with its explanation. | Open |
| U10 | 9 Help users recognize and recover from errors | Time field | 1 | An impossible time such as 25:00 stays in the field, the preview says "Pick a time", and the real message ("Enter a time like 2:30 PM") appears only on Save. | Show the message when the field loses focus. | Open |
| U11 | 4 Consistency and standards | Time field | 1 | English fills the field with "8:00 PM" and the AM/PM switch also shows PM. Arabic fills only "8:00". | Show the same text in both languages. | Open |
| U12 | 10 Help and documentation | After Skip | 1 | The only pointer to the tour and Help is a 6 s message. Afterwards they are inside the menu under How to use. | Keep a small Help entry in the header or the empty state. | Open |
| U13 | 4 Consistency and standards | Empty state on a phone | 1 | The round Add task button sits over the last example chip. The list still scrolls past it. | Add space under the examples. | Open |

## What works well

- Fast paths: a task takes 1 typed field and Enter in the quick add bar, or 4 taps and 2 fields in the form.
- Undo is offered after complete and delete, and delete asks no question first (heuristics 3 and 5).
- Forms give a live preview of the due time, the reminder and a warning for a past time before saving (heuristics 1 and 9).
- The language button names the other language in its own script and switching keeps every task (heuristics 2 and 4).
- Targets are at least 44 px, the layout never scrolls sideways, and Arabic is mirrored fully.

## Fixes in this change

- U1: Save and Cancel stay at the bottom of the task form (`#modal-overlay .modal-footer` in style.css). The dialog padding moved to a `--modal-pad` value so the bar can reach the edges.
- U2: `hideToast()` runs when the form, a card menu or the side menu opens (app.js).
- Smoke has a new scenario, `reachable`, that checks both on a phone and a desktop: Save is in view, a message is closed when a card menu or the form opens, and the Delete row can be tapped.

## Not covered

- Real users, screen readers and slow networks.
- The tour, Statistics, sync, AI features and the calendar views beyond a first look.
- Android and iOS install.

Run the script again with `node usability.mjs` in `tests/` (add `SHOTS=1` for screenshots in `tests/out/usability/`).
