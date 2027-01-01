// ─── SERVICE WORKER ──────────────────────────────────

// Bump the version whenever a cached file changes. Installing a new
// version deletes the old cache.
const CACHE_NAME = 'task-manager-v47';

// The strings and the reminder code shared with the page: reminders that
// come while the app is closed use the same text and the same rules
importScripts('i18n.js', 'reminders.js');

// Paths are relative to this file, so the app works under /TaskManager-app/
const APP_SHELL = [
  './',
  'index.html',
  'boot.js',
  'privacy.html',
  'legal.css',
  'legal.js',
  'style.css',
  'i18n.js',
  'semantic.js',
  'semantic-worker.js',
  'tour.js',
  'tour.css',
  'ai.js',
  'ai.css',
  'stats.js',
  'stats.css',
  'calendar.js',
  'calendar.css',
  'sync.js',
  'sync.css',
  'qr.js',
  'reminders.js',
  'app.js',
  'tips.js',
  'manifest.webmanifest',
  'lib/lucide-1.51.0.min.js',
  'fonts/inter-latin.woff2',
  'fonts/cairo-arabic.woff2',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-192.png',
  'icons/icon-maskable-512.png',
  'icons/og-image.png',
];

// Smart search runtime: fetched only when smart search is first turned on,
// then served from its own cache, which app updates keep (the file names
// carry the version). The model files are cached by Transformers.js in
// 'transformers-cache', which is kept too.
const RUNTIME_CACHE = 'task-manager-smart-search';
const RUNTIME_FILES = [
  'lib/transformers-4.3.2.min.js',
  'lib/ort-wasm-simd-threaded-1.31.0-dev.20260914.mjs',
];
const KEPT_CACHES = [CACHE_NAME, RUNTIME_CACHE, 'transformers-cache'];
// Other sites can share this origin (github.io), so only this app's own
// caches are ever deleted: the ones named task-manager-...
const isOwnCache = key => key.startsWith('task-manager-');

const isRuntimeFile = url => RUNTIME_FILES.some(file => url.endsWith(`/${file}`));

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

// This app's old caches go, and so do runtime files from older versions;
// caches of other sites on the same origin stay
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all([
        ...keys.filter(key => isOwnCache(key) && !KEPT_CACHES.includes(key)).map(key => caches.delete(key)),
        keys.includes(RUNTIME_CACHE) && caches.open(RUNTIME_CACHE)
          .then(cache => cache.keys().then(requests => Promise.all(requests
            .filter(request => !isRuntimeFile(request.url))
            .map(request => cache.delete(request))))),
      ]))
      .then(() => self.clients.claim())
  );
});

// Network first for the app's own files, so a new deployment shows up
// straight away, with the cache as the offline fallback. Requests to
// other sites are left to the browser.
self.addEventListener('fetch', (e) => {
  const request = e.request;
  if (request.method !== 'GET') return;
  if (new URL(request.url).origin !== self.location.origin) return;

  if (isRuntimeFile(request.url)) {
    e.respondWith(
      caches.open(RUNTIME_CACHE).then(cache => cache.match(request).then(cached => cached
        || fetch(request).then(response => {
          if (response.ok) cache.put(request, response.clone());
          return response;
        })))
    );
    return;
  }

  e.respondWith(
    fetch(request)
      .then(response => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request, { ignoreSearch: true })
        .then(cached => cached
          || (request.mode === 'navigate' ? caches.match('./') : Response.error())))
  );
});

// ── Reminders while the app is closed ──
// A push carries nothing: it only wakes this worker, which shows the
// reminders that are due from the copy the page keeps in IndexedDB
// (reminders.js). The "already notified" list is shared with the page, and
// claimed in one transaction, so a reminder never shows twice. With sync
// on, the changes other devices made are pulled and decrypted first, so a
// task added on another device reminds here, and one completed or deleted
// there never does.

// Pushes are sent at the minute, rounded up, so a little early is fine
const PUSH_EARLY = 90 * 1000;

// The space's changes since the copy was written. Only newer versions of a
// task count (stamps); a new deadline or reminder may remind again.
async function pullSynced() {
  const { sync } = await readReminders(['sync']);
  if (!sync || !sync.key || !sync.mac) return;
  const response = await fetch(PUSH_URL + '/sync/pull', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: sync.id, since: sync.rev || 0 }),
    cache: 'no-store',
    signal: AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined,
  });
  if (!response.ok) return;
  const pulled = await response.json();
  const entries = (await Promise.all((pulled.items || []).map(item => syncUnseal(sync, item)))).filter(Boolean);
  await editReminders(['sync', 'tasks', 'stamps', 'notified', 'snoozed'], d => {
    // Sync was turned off, or the page wrote a newer copy meanwhile
    if (!d.sync || d.sync.id !== sync.id || (d.sync.rev || 0) > (sync.rev || 0)) return;
    const stamps = d.stamps || {};
    const list = new Map((d.tasks || []).map(task => [task.id, task]));
    const notified = new Set(d.notified || []);
    const snoozed = d.snoozed || {};
    entries.forEach(entry => {
      if (entry.at <= (stamps[entry.id] ?? -Infinity)) return;
      stamps[entry.id] = entry.at;
      const before = list.get(entry.id);
      const item = !entry.gone && entry.task && entry.task.id === entry.id ? syncedReminder(entry.task) : null;
      if (!item) {
        list.delete(entry.id);
        return;
      }
      if (!before || before.datetime !== item.datetime || before.reminder !== item.reminder) {
        notified.delete(entry.id);
        delete snoozed[entry.id];
      }
      list.set(entry.id, item);
    });
    d.tasks = [...list.values()];
    d.stamps = stamps;
    d.notified = [...notified];
    d.snoozed = snoozed;
    d.sync = { ...d.sync, rev: pulled.rev };
  });
}

async function showDueReminders(now = Date.now()) {
  const { due, lang, test } = await editReminders(['tasks', 'notified', 'snoozed', 'lang', 'test'], d => {
    // Send a test reminder (the menu): shown once, when it comes
    let test = false;
    if (d.test && d.test * 60000 <= now + PUSH_EARLY) {
      test = d.test * 60000 > now - 10 * 60000;
      d.test = undefined;
    }
    const notified = new Set(d.notified || []);
    const snoozed = d.snoozed || {};
    const list = (d.tasks || []).filter(task => {
      if (notified.has(task.id)) return false;
      const span = reminderWindow(task, snoozed[task.id]);
      return span && span.from <= now + PUSH_EARLY && now < span.until;
    });
    list.forEach(task => {
      notified.add(task.id);
      delete snoozed[task.id];
    });
    d.notified = [...notified];
    d.snoozed = snoozed;
    return { due: list, lang: d.lang, test };
  });
  if (lang && STRINGS[lang]) currentLang = lang;
  if (test) {
    await self.registration.showNotification(t('notify.testTitle'), {
      body: t('notify.testBody'),
      lang: currentLang,
      dir: currentLang === 'ar' ? 'rtl' : 'ltr',
      tag: 'awwal-test',
      icon: 'icons/icon-192.png',
      data: { test: true },
    });
  }
  await Promise.all(due.map(task => {
    const { title, options } = reminderNotice(task, Math.max(now, Date.now()));
    return self.registration.showNotification(title, options);
  }));
  if (due.length) await tellPages();
  await sendReminderTimes().catch(() => {});
  return due.length;
}

function tellPages(message = { type: 'reminders-changed' }) {
  return self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    .then(pages => pages.forEach(page => page.postMessage(message)));
}

// Complete: done when the app next opens (as of now), and its reminder
// leaves the schedule. Snooze: it comes back in 10 minutes. A click on the
// notification itself opens the app on the task.
async function reminderAction(action, id) {
  if (action === 'complete') {
    await editReminders(['pending', 'tasks'], d => {
      d.pending = [...(d.pending || []).filter(item => item.id !== id), { id, at: Date.now() }];
      d.tasks = (d.tasks || []).filter(task => task.id !== id);
    });
  } else if (action === 'snooze') {
    await editReminders(['snoozed', 'notified'], d => {
      d.snoozed = { ...d.snoozed, [id]: Date.now() + SNOOZE_MINUTES * 60000 };
      d.notified = (d.notified || []).filter(item => item !== id);
    });
  }
  if (action === 'complete' || action === 'snooze') {
    await tellPages();
    await sendReminderTimes().catch(() => {});
    return;
  }
  const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  if (pages.length) {
    const page = pages.find(item => item.visibilityState === 'visible') || pages[0];
    await page.focus().catch(() => {});
    page.postMessage({ type: 'reminder-open', id });
  } else {
    // The test reminder has no task: just the app
    await self.clients.openWindow(id ? `./#task=${encodeURIComponent(id)}` : './');
  }
}

self.addEventListener('push', (e) => {
  e.waitUntil(pullSynced().catch(() => {})
    .then(() => showDueReminders())
    .catch(() => {}));
});

self.addEventListener('notificationclick', (e) => {
  const id = e.notification.data?.test ? '' : e.notification.data?.id || e.notification.tag;
  e.notification.close();
  e.waitUntil(reminderAction(e.action, id).catch(() => {}));
});

// The browser renewed the push address: the server gets the new one
self.addEventListener('pushsubscriptionchange', (e) => {
  e.waitUntil(readReminders(['push'])
    .then(data => data.push && subscribePush(self.registration))
    .catch(() => {}));
});
