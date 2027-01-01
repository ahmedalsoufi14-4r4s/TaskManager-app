# Tests

Browser tests for the Task Manager. They are plain Node scripts that drive Chrome with Playwright, so there is no test framework to learn. Each script prints `PASS` or `FAIL` lines and a final count, and `run.mjs` runs several of them side by side and prints only a summary and the failures.

A GitHub Actions workflow runs the smoke tests on every push (see [.github/workflows/smoke.yml](../.github/workflows/smoke.yml)).

## Setup

You need Node 20 or newer and Google Chrome (the tests start the installed Chrome, they do not download a browser).

```sh
cd tests
npm ci
```

Nothing else is needed for most suites. The sync suite (`test17`) starts the real Worker locally with `wrangler dev`, so it also needs the Worker's packages:

```sh
cd worker && npm ci
```

## Running

```sh
node run.mjs smoke              # the key checks, about 170, under a minute
node run.mjs test15 smoke       # one or more suites, with or without .mjs
node run.mjs full               # every suite except the real model
node run.mjs real-model         # the real smart search model, on its own
node run.mjs test9:steps-en     # one part of a long suite
node run.mjs full --jobs 3      # fewer suites at once (default 5)
```

`npm run smoke`, `npm run full` and `npm run real-model` do the same.

The runner starts the static servers it needs on ports 8765 and 8766 (`serve.mjs` serves the repository under `/TaskManager-app/`, like GitHub Pages), runs the suites, prints one line per suite and then the failed checks. The exit code is 1 if anything failed. Full output of each suite is in `logs/<suite>.log`.

A suite can also be run on its own, with the server already running:

```sh
node serve.mjs 8765 &
node test15.mjs                 # long suites take parts, listed in the comment at the top of the file
```

## What is here

| File | What it checks |
| --- | --- |
| `smoke.mjs` | The main paths across the whole app: add, edit, complete, delete and undo, checklist, filters, search, sort, reminders, background reminders (mocked), repeat, quick add, language, theme, offline, calendar |
| `test.mjs`, `test2.mjs`, `test3.mjs`, `test5.mjs`, `test6.mjs` | The core: overdue and completed states, filters, sort, the select bar, form validation, quick dates and times, backup, restore and the report, wrong-language text |
| `test7.mjs` | The look: colour tokens, contrast, state indicators, hover, focus and press, the moving background, entrance animations, sliding indicators, layout shift |
| `test8.mjs` | Smart search and Arabic keyword search, with a stand-in model |
| `test9.mjs` | The welcome tour, Help, sample tasks, keyboard and focus, both languages and themes |
| `test10.mjs` | The AI features with a mocked Worker: quick add, voice, suggestions, Plan my day |
| `test11.mjs` | Reminders and notifications, on a fake clock |
| `test12.mjs`, `test13.mjs` | First-use changes: cards, the card menu, select mode, the quick add bar |
| `test14.mjs` | Repeating tasks, on a fake clock |
| `test15.mjs` | Checklists inside tasks |
| `test16.mjs` | The Statistics page |
| `test17.mjs` | Sync between two browser contexts through the real Worker and a local D1 database |
| `test18.mjs` | The Week and Month calendar views, drag and drop, keyboard moves |
| `test19.mjs` | Tooltips: a tip for every control in both languages, hover, focus, long press, Help mode, the Show tips switch, screen edges, right to left |
| `test20.mjs` | Reminders while the app is closed (Web Push): the `/push` routes and the cron run against a local Worker and D1 with a stand-in push service, the cron's CPU time, and the app with a mocked push subscription (closed app, never twice, Complete, Snooze, turn off, reasons it can't) |
| `test21.mjs` | Release checks for 1.0: the new name (header at 320 px, files, old backups), the Content Security Policy (no violation across the features, framing), the privacy page and About in both languages, the form's discard question and "Task added" message, message timing, DD/MM/YYYY in US and UK browsers alike, manifest, shortcuts and icons, the per-IP daily cap (the Guard run in Node) and its messages, and small layout fixes |
| `test22.mjs` | Sync and reminders across devices, with two browser contexts, the local Worker on HTTPS and a stand-in push service: a change shows on the other device in under 20 s, the pull pace (15 s, 60 s idle, none hidden, at once when shown or focused), changes sent when the app is left within the 1.5 s wait, a reminder for a task added on the laptop reaching the closed phone (none for tasks completed or deleted there), the status under Notifications and Send a test reminder, the sync dialog's device note, the privacy page, and the service worker keeping other sites' caches |
| `test-pwa.mjs` | Offline use, the service worker, updates and the manifest |
| `desktop.mjs` | The Windows app (`desktop/`, needs `npm install` there), run for real with Electron: the bridge and security (sandbox, navigation, permissions, message senders), the offline first start and offline use, reminders as Windows notifications (Complete, Snooze, click, once each, on time from the tray, after sleep), the tray (menu, close to tray, New task, Start with Windows, language, single instance, window size, Quit, start at sign-in), voice, camera, clipboard, backup, smart search and AI in the app, and sync in the tray with the local Worker and a phone. Its own run: `node run.mjs desktop` |
| `worker-unit.mjs`, `transcribe-unit.mjs` | The Worker's own logic with made-up answers, no network |
| `worker-check.mjs` | The Worker's guards (origin, sizes, rate limits) against a running Worker |
| `ai-eval.mjs`, `ai-testset.mjs` | Real calls to the deployed Worker with a test set of phrases, scored per field |
| `smart-smoke.mjs`, `semantic-*.mjs` | A quick look at smart search and its test data |
| `docs-shots.mjs` | Makes the README screenshots in `docs/images/` |
| `store-shots.mjs` | Makes the manifest screenshots in `screenshots/` and the store listing screenshots (1366x768 desktop, phone) in a folder outside the repo (`STORE_DIR`); `node store-shots.mjs desktop` makes the Windows app's listing screenshots |
| `usability.mjs` | A first-time user walk through on the live site (phone and desktop, English and Arabic) for `docs/USABILITY.md`. Counts taps and notes problems, not a pass or fail suite |
| `lh-run.sh` | Lighthouse on the live site |
| `tools/` | Not tests: `icon.svg` and the scripts that draw `icons/icon-*.png`, the link preview image `icons/og-image.png` and the Windows app's icons and Store logos (`render-desktop-icons.mjs`) |
| `lib.mjs`, `run.mjs`, `serve.mjs` | Shared helpers, the runner and the static server |
| `audio/` | Two short recordings used by the voice tests |

`node run.mjs full` runs every numbered suite (`test.mjs` to `test22.mjs`) and `test-pwa.mjs`. The Worker checks, the real model, the real API evals and Lighthouse are run by hand because they need a running Worker, a 138 MB download, the live API or the live site.

## How the tests are written

- **Behaviour, not numbers.** Checks look at what the app does, not exact counts, pixel positions, cache versions or tour step counts. Where a count is needed, the test reads it from the source.
- **No fixed waits.** `calm(page)` in `lib.mjs` waits until the page has stopped moving. Other waits are for a condition.
- **Fake clock.** Tests that depend on dates use Playwright's `page.clock`, so they give the same result on any day.
- **Own state.** Every suite uses its own browser contexts, so suites do not share state and can run side by side. A few suites that measure real animation timing (`test7`) run after the others, with fewer at a time.
- **Stand-in model.** In normal runs, smart search uses a small stand-in worker made by `mockSmartModel()` in `lib.mjs`. Everything else (the prompt, progress, caching, stored vectors, scoring, results) is the real code. `node run.mjs real-model` downloads and runs the real model. Run it only when the model, its worker or its caching changed.
- **Mocked Worker.** Suites that use the AI features answer the Worker's URL from the test, so they never call the real API. Only `ai-eval.mjs` does, and only when you run it.
- **Screenshots are off.** Saving a screenshot slows a run down, so `page.screenshot({ path })` does nothing unless you set `SHOTS=1`. Files go to `out/`.

## Settings

| Variable | Effect |
| --- | --- |
| `BASE` | The address of the app, for example a deployed site. Default `http://localhost:8765/TaskManager-app/` |
| `SHOTS=1` | Save screenshots to `out/` |
| `SMOKE_VERBOSE=1` | Print every smoke check as it runs |
| `SMOKE_PARALLEL` | How many smoke groups run at once (default 5) |
| `WORKER` | The Worker for `worker-check.mjs` and `ai-eval.mjs` (default is the deployed Worker for `ai-eval.mjs`) |
| `ONLY`, `NAMES` | `ai-eval.mjs`: run only the phrases that contain one of these (`a\|b`), or only the name checks |

## What is not committed

`node_modules/`, `logs/` and `out/` (logs, downloads, screenshots, browser profiles and local database files) are ignored. Nothing in this folder holds keys or personal data. The Worker's `ANTHROPIC_API_KEY` secret lives only in Cloudflare.
