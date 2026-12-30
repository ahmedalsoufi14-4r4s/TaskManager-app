// ─── REMINDERS ───────────────────────────────────────
// Shared by the page (app.js) and the service worker (sw.js, which loads
// i18n.js and this file): when a reminder is due, its notification, and a
// copy of what reminders need in IndexedDB, since a service worker can't
// read localStorage. With notifications on, reminders also come while the
// app is closed (Web Push): the server gets only a random device ID, the
// browser's push address and the times reminders are due. A push carries
// nothing; the service worker finds the due reminders here on the device.
// With sync on, the device also gets pushes at its sync space's reminder
// times, so a task added on another device still reminds: the service
// worker pulls the encrypted changes, decrypts them here and shows what is
// due. A task completed or deleted on another device never notifies.

const PUSH_URL = 'https://task-manager-ai.ahmedalsoufi14.workers.dev';
// The Worker has the same key (VAPID_PUBLIC_KEY in worker/wrangler.toml)
const VAPID_PUBLIC_KEY = 'BD3C4Ox05M8GfgvS6_QI5X8x7CNVO0dsfPZ897Kypl3GgzCtRv1sr3AmFPUtrqee01-MldsDW3i9PpqrhFrWvFU';
// "At the deadline" may still come this long after it
const AT_DEADLINE_GRACE = 60 * 1000;
const SNOOZE_MINUTES = 10;
// The server keeps at most this many times per device: the soonest
const PUSH_MAX_TIMES = 100;

// ── Text ──
// Dates and times are built from the names in i18n.js, so they look the
// same whatever the browser's region: "17 Oct 2026, 3:00 PM" or
// "17 أكتوبر 2026، 3:00 م"

const pad = n => String(n).padStart(2, '0');

// 12-hour clock: 0:05 is "12:05 AM", 12:00 is "12:00 PM"
function formatClock(hours, minutes) {
  return t('time.clock', {
    hours: hours % 12 || 12,
    minutes: formatDigits(pad(minutes)),
    period: t(hours < 12 ? 'time.am' : 'time.pm'),
  });
}

function formatDate(datetime) {
  if (!datetime) return '';
  const d = new Date(datetime);
  if (Number.isNaN(d.getTime())) return '';
  const names = dateNames();
  return t('date.short', {
    day: names.padDay ? formatDigits(pad(d.getDate())) : d.getDate(),
    month: names.monthsShort[d.getMonth()], year: d.getFullYear(),
    time: formatClock(d.getHours(), d.getMinutes()),
  });
}

// Minutes as a count of the largest unit that fits exactly
function reminderParts(minutes) {
  if (minutes % 1440 === 0) return { unit: 'day', count: minutes / 1440 };
  if (minutes % 60 === 0) return { unit: 'hour', count: minutes / 60 };
  return { unit: 'minute', count: minutes };
}

// "30 minutes", "1 hour", "1 day"; uneven times over 90 minutes round to hours
function leadText(minutes) {
  let { unit, count } = reminderParts(minutes);
  if (unit === 'minute' && minutes > 90) {
    unit = 'hour';
    count = Math.round(minutes / 60);
  }
  return t(`unitLong.${unit}`, { count });
}

// ── When ──
// A reminder task is { id, name, datetime, reminder } with its reminder in
// minutes (never null here). It may show from its time until the deadline,
// or a minute after it for "at the deadline". A snoozed one comes back at
// its snooze time, and may still come a few minutes after the deadline.
function reminderWindow(task, snoozedAt) {
  const due = new Date(task.datetime).getTime();
  if (Number.isNaN(due) || task.reminder === null) return null;
  const until = task.reminder === 0 ? due + AT_DEADLINE_GRACE : due;
  if (snoozedAt) return { from: snoozedAt, until: Math.max(until, snoozedAt + 5 * 60000) };
  return { from: due - task.reminder * 60000, until };
}

// The notification: the task's name, when it is due, and Complete and
// Snooze where the browser shows actions. The tag is the task's ID, so a
// second one for the same task replaces the first.
function reminderNotice(task, now) {
  const due = new Date(task.datetime).getTime();
  const minutes = Math.round((due - now) / 60000);
  const date = formatDate(task.datetime);
  let body;
  if (due - now < -AT_DEADLINE_GRACE) body = t('notify.overdue', { date });
  else if (minutes < 1) body = t('notify.dueNow', { date });
  else body = t('notify.due', { amount: leadText(minutes), date });
  return {
    title: task.name,
    options: {
      body,
      lang: currentLang,
      dir: currentLang === 'ar' ? 'rtl' : 'ltr',
      tag: task.id,
      icon: 'icons/icon-192.png',
      data: { id: task.id },
      actions: [
        { action: 'complete', title: t('notify.complete') },
        { action: 'snooze', title: t('notify.snooze', { amount: t('unitLong.minute', { count: SNOOZE_MINUTES }) }) },
      ],
    },
  };
}

// What a reminder needs from a synced task (as reminderItem in app.js), or
// null: open, with a deadline and a reminder; one with no valid reminder
// setting reminds 15 minutes before
function syncedReminder(task) {
  if (!task || task.completed || task.sample || Number.isNaN(new Date(task.datetime).getTime())) return null;
  const set = task.reminder;
  const reminder = set === null || (Number.isInteger(set) && set >= 0 && set <= 30 * 1440) ? set : 15;
  if (reminder === null) return null;
  return { id: task.id, name: task.name, datetime: task.datetime, reminder };
}

// The minutes (since 1970, rounded up) the server should push at: every
// reminder still to come that hasn't been shown, soonest first, and a test
// reminder if one was asked for
function reminderTimes(data, now) {
  const notified = new Set(data.notified || []);
  const snoozed = data.snoozed || {};
  const times = new Set();
  if (data.test && data.test * 60000 > now - 60000) times.add(data.test);
  (data.tasks || []).forEach(task => {
    if (notified.has(task.id)) return;
    const span = reminderWindow(task, snoozed[task.id]);
    if (span && span.from > now) times.add(Math.ceil(span.from / 60000));
  });
  return [...times].sort((a, b) => a - b).slice(0, PUSH_MAX_TIMES);
}

// ── Stored on the device (IndexedDB) ──
// One store of named values:
//   tasks     the reminder tasks above, open ones with a reminder only
//   lang      the app's language, for the text
//   notified  IDs of tasks whose reminder was shown, by the page or the
//             service worker (the page keeps the same list in localStorage)
//   snoozed   task ID -> when its snoozed reminder comes back (ms)
//   pending   IDs completed from a notification while the app was closed
//   push      { device, token, endpoint } while background reminders are on
//   sent      the times last sent to the server
//   leave     a device to remove from the server, if that failed earlier
//   test      the minute a test reminder is due (Send a test reminder)
// While sync is on:
//   sync      { id, key, mac, rev }: the space ID and the keys (kept as
//             keys the browser won't export, never the sync code) and the
//             server's counter the tasks above are up to date with
//   stamps    task ID -> the change time of the version the copy has, for
//             every task and deletion, so an older change never wins

let reminderDb = null;

function openReminderDb() {
  if (!reminderDb) {
    reminderDb = new Promise((resolve, reject) => {
      const request = indexedDB.open('task-manager-reminders', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('kv');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    reminderDb.catch(() => { reminderDb = null; });
  }
  return reminderDb;
}

// Reads the named values and, with edit, changes them in the same
// transaction, so the page and the service worker never overwrite each
// other. edit gets an object of the values, changes it in place (undefined
// removes one) and returns what this resolves with.
async function editReminders(keys, edit = null) {
  const db = await openReminderDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', edit ? 'readwrite' : 'readonly');
    const store = tx.objectStore('kv');
    const data = {};
    let left = keys.length;
    let result = data;
    keys.forEach(key => {
      const request = store.get(key);
      request.onsuccess = () => {
        data[key] = request.result;
        if (--left || !edit) return;
        result = edit(data);
        keys.forEach(name => {
          if (data[name] === undefined) store.delete(name);
          else store.put(data[name], name);
        });
      };
    });
    tx.oncomplete = () => resolve(result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

const readReminders = keys => editReminders(keys);

// ── Server ──

function pushCall(path, body) {
  return fetch(PUSH_URL + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

// Sends the reminder times when they changed since the last time. A device
// the server no longer knows is forgotten; the page subscribes again.
// With sync on, the space ID goes too: the device then also gets pushes at
// the space's reminder times.
async function sendReminderTimes(force = false) {
  const data = await readReminders(['push', 'tasks', 'notified', 'snoozed', 'sent', 'sync', 'test']);
  if (!data.push) return;
  const times = reminderTimes(data, Date.now());
  const space = data.sync ? data.sync.id : null;
  const key = JSON.stringify([times, space]);
  if (!force && key === data.sent) return;
  const response = await pushCall('/push/schedule', { device: data.push.device, token: data.push.token, times, space });
  if (response.ok) {
    await editReminders(['sent'], d => { d.sent = key; });
  } else if (response.status === 404) {
    await editReminders(['push', 'sent'], d => { d.push = d.sent = undefined; });
  }
}

// ── Synced changes ──
// Shared with sync.js: the server sees a key made from each task's ID,
// never the ID, and the encrypted task (see sync.js)

const syncText = new TextEncoder();
const syncHex = bytes => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');

// keys: { id, key, mac, items }, items a Map kept between calls, or none
async function syncItemKey(keys, id) {
  const known = keys.items && keys.items.get(id);
  if (known) return known;
  const k = syncHex((await crypto.subtle.sign('HMAC', keys.mac, syncText.encode(id))).slice(0, 16));
  if (keys.items) keys.items.set(id, k);
  return k;
}

// The entry from the server's item: { id, at, task } or { id, at, gone },
// or null if it can't be read
async function syncUnseal(keys, item) {
  try {
    const bytes = Uint8Array.from(atob(item.d), c => c.charCodeAt(0));
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: syncText.encode(keys.id + item.k) },
      keys.key, bytes.slice(12));
    const entry = JSON.parse(new TextDecoder().decode(plain));
    if (typeof entry.id !== 'string' || !Number.isFinite(entry.at)) return null;
    if (await syncItemKey(keys, entry.id) !== item.k) return null;
    return entry;
  } catch {
    return null;
  }
}

// Subscribes this browser to push and registers it with the server.
// Returns 'on', or why it couldn't: 'brave' (Brave with Google's push
// service off), 'unsupported' (no push service) or 'failed' (the server
// couldn't be reached). reg: the service worker registration.
async function subscribePush(reg) {
  const data = await readReminders(['push']);
  let sub = await reg.pushManager.getSubscription();
  if (sub && data.push && data.push.endpoint === sub.endpoint) {
    await sendReminderTimes();
    return 'on';
  }
  try {
    if (!sub) {
      const key = Uint8Array.from(atob(VAPID_PUBLIC_KEY.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    }
  } catch {
    return self.navigator.brave ? 'brave' : 'unsupported';
  }
  let answer;
  try {
    const response = await pushCall('/push/subscribe', { endpoint: sub.endpoint });
    if (!response.ok) return 'failed';
    answer = await response.json();
  } catch {
    return 'failed';
  }
  // A device registered before under another address goes
  if (data.push) pushCall('/push/unsubscribe', { device: data.push.device, token: data.push.token }).catch(() => {});
  await editReminders(['push', 'sent'], d => {
    d.push = { device: answer.device, token: answer.token, endpoint: sub.endpoint };
    d.sent = undefined;
  });
  await sendReminderTimes();
  return 'on';
}

// Removes this device from the server and ends the subscription. If the
// server can't be reached it is tried again next time (leave).
async function unsubscribePush(reg) {
  const data = await readReminders(['push', 'leave']);
  const device = data.push || data.leave;
  // Never subscribed from here: only the copy on the device goes
  if (!device) return editReminders(['tasks', 'sent'], d => { d.tasks = d.sent = undefined; });
  let gone = true;
  if (device) {
    try {
      const response = await pushCall('/push/unsubscribe', { device: device.device, token: device.token });
      gone = response.ok || response.status === 404;
    } catch {
      gone = false;
    }
  }
  const sub = reg && await reg.pushManager.getSubscription().catch(() => null);
  if (sub) await sub.unsubscribe().catch(() => {});
  await editReminders(['push', 'sent', 'tasks', 'leave'], d => {
    d.leave = gone ? undefined : { device: device.device, token: device.token };
    d.push = d.sent = d.tasks = undefined;
  });
}
