// Reminders in the desktop app. Web Push does not exist in Electron, so
// the page (kept running, hidden, while the app is in the tray) decides
// what is due, as it does in a browser, and this shows it as a Windows
// notification with Complete and Snooze. Timers in a hidden page can run
// late, so the page also tells this process when its next reminder comes,
// and this wakes it at that moment (and after sleep, and every few minutes
// in the tray to pull changes from other devices when sync is on).
const { Notification, nativeImage } = require('electron');
const path = require('path');

let icon = null;
const appIcon = () => icon || (icon = nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'icon-256.png')));
// Kept so clicks and buttons still reach the app; the oldest go first
const MAX_KEPT = 200;
// The same reminder again this soon is a repeat, not a new one
const REPEAT_WINDOW = 60 * 1000;

let send = () => {};
let reveal = () => {};
const shown = new Map();
const recent = new Map();
const log = [];

// send(channel, data) reaches the page, reveal() shows the window
function setup(options) {
  send = options.send;
  reveal = options.reveal;
  // A notification still in Action Center after the app restarted has no
  // object here any more: Windows starts or calls the app, which shows itself
  Notification.handleActivation?.(() => setTimeout(() => {
    if (Date.now() - handledAt > 1000) reveal();
  }, 100));
}
let handledAt = 0;

const clean = (value, max) => String(value ?? '').slice(0, max);

// A reminder: { id, title, body, complete, snooze } (button texts in the
// app's language). One per task: a new one replaces the one before.
function showReminder(data) {
  const id = clean(data.id, 100);
  const title = clean(data.title, 200);
  const body = clean(data.body, 400);
  if (!id || !title) return false;
  const key = `${title}\n${body}`;
  const last = recent.get(id);
  if (last && last.key === key && Date.now() - last.at < REPEAT_WINDOW) return false;
  recent.set(id, { key, at: Date.now() });
  const actions = [clean(data.complete, 40), clean(data.snooze, 40)].filter(Boolean).map(text => ({ type: 'button', text }));
  present(id, { title, body, actions }, {
    click: () => {
      reveal();
      send('awwal:reminder', { type: 'open', id });
    },
    action: index => send('awwal:reminder', { type: index === 0 ? 'complete' : 'snooze', id }),
  });
  return true;
}

// A plain notice (the test reminder, the tray notice): a click shows the app
function showNotice(id, title, body) {
  present(id, { title: clean(title, 200), body: clean(body, 400) }, { click: reveal });
}

function present(id, options, on) {
  shown.get(id)?.close();
  shown.delete(id);
  // id is the toast's tag (64 characters at most on Windows)
  const note = new Notification({ ...options, id: `awwal-${id}`.slice(0, 64), icon: appIcon(), silent: false, timeoutType: 'default' });
  note.on('click', () => { handledAt = Date.now(); on.click(); });
  // details.actionIndex; older Electron passed the index itself
  note.on('action', (event, details) => { handledAt = Date.now(); on.action?.(typeof details === 'object' ? details.actionIndex : details); });
  note.on('failed', (event, error) => log.push({ id, failed: String(error) }));
  note.show();
  shown.set(id, note);
  log.push({ id, ...options, at: Date.now() });
  if (log.length > 500) log.splice(0, log.length - 500);
  while (shown.size > MAX_KEPT) shown.delete(shown.keys().next().value);
}

function closeReminder(id) {
  shown.get(id)?.close();
  shown.delete(id);
  recent.delete(id);
}

// ── Waking the page ──
// At most a minute between checks, so a changed clock or sleep never
// makes a reminder late by more than that
let wakeTimer = null;
let wakeTarget = 0;

function wakeAt(ms) {
  wakeTarget = Number.isFinite(ms) && ms > 0 ? ms : 0;
  armWake();
}

function armWake() {
  clearTimeout(wakeTimer);
  if (!wakeTarget) return;
  const left = wakeTarget - Date.now();
  if (left <= 0) {
    wakeTarget = 0;
    send('awwal:wake', 'reminder');
    return;
  }
  wakeTimer = setTimeout(armWake, Math.min(left + 50, 60000));
}

// ── Send a test reminder ──
// Comes at the minute the page chose (time to close the window), from here
let testTimer = null;

function scheduleTest(data) {
  clearTimeout(testTimer);
  const at = Number(data.at);
  if (!Number.isFinite(at) || at - Date.now() > 10 * 60000) return false;
  testTimer = setTimeout(() => showNotice('awwal-test', data.title, data.body), Math.max(0, at - Date.now()));
  return true;
}

module.exports = { setup, showReminder, showNotice, closeReminder, wakeAt, armWake, scheduleTest, log, shown, wakeTarget: () => wakeTarget };
