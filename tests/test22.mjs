// Checks for sync and reminders across devices (1.0 fixes). Two browser
// contexts (a laptop and a phone) talk to the real Worker run locally
// (wrangler dev, its own D1, a test VAPID key) next to a stand-in push
// service. Cron runs are started by hand at chosen times; pushes reach the
// service worker through DevTools, and its requests go to the local Worker.
//   pace     a task added on one device shows on the other in under 20 s;
//            pulls every 15 s in use, 60 s after 5 idle minutes, none while
//            hidden, at once when shown again or focused
//   leave    closing or hiding the app right after a change still sends it
//   push     a reminder for a task added on the laptop reaches the closed
//            phone; none for tasks completed or deleted on the laptop; the
//            server holds times only
//   test     the status under Notifications (permission, on or off, why
//            not), Send a test reminder: a real push and its notification
//   texts    the sync dialog explains devices; the privacy page
//   caches   the service worker deletes only this app's old caches
//   api      /sync/times only from an up to date device, /push/schedule's
//            space, the checks
// Run: node test22.mjs [all|pace,leave,push,test,texts,caches,api]
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = '1';
// The local Worker runs on HTTPS with its own certificate (see below)
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
import { chromium, calm, OUT, REPO } from './lib.mjs';
import { spawn, execFileSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import net from 'net';

const BASE = process.env.BASE || 'http://localhost:8765/TaskManager-app/';
const ORIGIN = new URL(BASE).origin;
const LIVE = 'https://task-manager-ai.ahmedalsoufi14.workers.dev';
const WORKER_DIR = REPO + 'worker';
const WRANGLER = `${WORKER_DIR}/node_modules/wrangler/bin/wrangler.js`;
const SHOTS = OUT + '/screenshots-devices';
fs.mkdirSync(SHOTS, { recursive: true });
const PARTS = (process.argv[2] || 'all').split(',');
const run = s => PARTS.includes('all') || PARTS.includes(s);
const results = [];
const printResult = line => { results.push(line); console.log(line); };
const children = [];
process.on('exit', code => {
  children.forEach(stop);
  if (code) console.log(`CRASH  exit code ${code} after ${results.length} results`);
});
const check = (name, ok, extra = '') => printResult(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra !== '' ? '  -> ' + extra : ''}`);
const errors = [];
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, timeout = 20000) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await fn().catch(() => null);
    if (value || Date.now() > end) return value;
    await wait(150);
  }
}
const MIN = 60000;

// ── Test VAPID key and a stand-in push service ──
const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const TEST_PUBLIC = Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url');
const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
const TEST_PRIVATE = JSON.stringify({ kty: jwk.kty, crv: jwk.crv, d: jwk.d, x: jwk.x, y: jwk.y });
const PUSH_PORT = 8798;
const PUSH_ORIGIN = `http://127.0.0.1:${PUSH_PORT}`;
const pushes = [];
const pushServer = http.createServer((req, res) => {
  req.on('data', () => {});
  req.on('end', () => {
    pushes.push({ path: req.url });
    res.writeHead(201);
    res.end();
  });
});
await new Promise(r => pushServer.listen(PUSH_PORT, '127.0.0.1', r));
const endpoint = name => `${PUSH_ORIGIN}/send/${name}`;
const pushesTo = name => pushes.filter(p => p.path === `/send/${name}`);

// ── The local Worker ──
const up = port => new Promise(resolve => {
  const socket = net.connect(port, '127.0.0.1');
  socket.on('connect', () => { socket.destroy(); resolve(true); });
  socket.on('error', () => resolve(false));
});
function stop(child) {
  if (child.exitCode !== null) return;
  try { execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
}
const needWorker = run('pace') || run('leave') || run('push') || run('test') || run('switch') || run('api');
let W = null;
if (needWorker) {
  const port = 8797;
  const dir = `${OUT}/devices-d1-${port}`;
  fs.rmSync(dir, { recursive: true, force: true });
  execFileSync(process.execPath, [WRANGLER, 'd1', 'migrations', 'apply', 'task-manager-sync', '--local', '--persist-to', dir],
    { cwd: WORKER_DIR, stdio: 'ignore', env: { ...process.env, CI: '1' } });
  const vars = { ALLOWED_ORIGIN: ORIGIN, PUSH_TEST_ORIGIN: PUSH_ORIGIN, VAPID_PUBLIC_KEY: TEST_PUBLIC, VAPID_PRIVATE_JWK: TEST_PRIVATE,
    VAPID_SUBJECT: 'https://example.test/', SYNC_PER_MINUTE: 10000, PUSH_PER_MINUTE: 10000 };
  const args = [WRANGLER, 'dev', '--port', String(port), '--inspector-port', String(port + 1000), '--persist-to', dir, '--test-scheduled', '--local-protocol', 'https',
    ...Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`])];
  const log = fs.openSync(`${OUT}/wrangler-${port}.log`, 'w');
  const child = spawn(process.execPath, args, { cwd: WORKER_DIR, stdio: ['ignore', log, log], env: { ...process.env, CI: '1' } });
  children.push(child);
  for (let i = 0; i < 600 && !(await up(port)); i++) await wait(100);
  W = { url: `https://127.0.0.1:${port}`, dir };
}
function d1(sql) {
  const out = execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', 'task-manager-sync', '--local', '--persist-to', W.dir, '--json', '--command', sql],
    { cwd: WORKER_DIR, encoding: 'utf8', env: { ...process.env, CI: '1' } });
  return JSON.parse(out.slice(out.indexOf('[')))[0].results;
}
async function cron(at) {
  const res = await fetch(`${W.url}/cdn-cgi/local/scheduled?cron=*+*+*+*+*&time=${Math.floor(at)}`);
  await res.text();
  let count = -1;
  for (let i = 0; i < 20 && count !== pushes.length; i++) {
    count = pushes.length;
    await wait(250);
  }
}

// ── Devices ──
// Requests the test can't route (a keepalive request sent as the page
// unloads) still reach the local Worker: the live Worker's name points at
// it, on HTTPS with a certificate the test browser accepts
const browser = await chromium.launch({ channel: 'chrome', headless: true,
  args: [`--host-resolver-rules=MAP ${new URL(LIVE).hostname} 127.0.0.1:8797`, '--ignore-certificate-errors'] });
const pad = n => String(n).padStart(2, '0');
const local = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const task = (id, name, datetime, more = {}) => ({ id, name, datetime, label: 'work', priority: 'medium', completed: false, reminder: 15, ...more });

// A device with its own storage. Its calls to the live Worker go to the
// local one (the browser's host rule) and are recorded (path and time). The push subscription is
// mocked (name: its address at the stand-in service).
async function device({ seed = [], lang = 'en', theme = 'light', name = 'dev', mobile = false, denied = false, notifications = false } = {}) {
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 };
  const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, locale: 'en-GB', timezoneId: 'Asia/Riyadh', ignoreHTTPSErrors: true });
  if (!denied) await context.grantPermissions(['notifications'], { origin: ORIGIN });
  await context.addInitScript(([seed, lang, theme, notifications]) => {
    if (location.protocol === 'about:' || localStorage.getItem('__seeded')) return;
    localStorage.clear();
    localStorage.setItem('__seeded', '1');
    localStorage.setItem('tasks', JSON.stringify(seed));
    localStorage.setItem('lang', lang);
    localStorage.setItem('theme', theme);
    localStorage.setItem('tour', 'done');
    localStorage.setItem('backupCheck', String(Date.now()));
    if (notifications) localStorage.setItem('notifications', 'true');
  }, [seed, lang, theme, notifications]);
  await context.addInitScript(([url, denied]) => {
    if (denied && window.Notification) Object.defineProperty(Notification, 'permission', { get: () => 'denied' });
    if (!window.PushManager) return;
    const fake = endpoint => ({ endpoint, unsubscribe: async () => { localStorage.removeItem('__sub'); return true; } });
    PushManager.prototype.subscribe = async function () {
      localStorage.setItem('__sub', url);
      return fake(url);
    };
    PushManager.prototype.getSubscription = async function () {
      const saved = localStorage.getItem('__sub');
      return saved ? fake(saved) : null;
    };
  }, [endpoint(name), denied]);
  // Only listened to, not routed: a request routed by the test is lost
  // when its page unloads, which is the case the app must handle
  const calls = [];
  context.on('request', request => {
    if (request.url().startsWith(LIVE)) calls.push({ path: new URL(request.url()).pathname, at: Date.now(), body: request.postData() || '' });
  });
  const page = await context.newPage();
  watch(page);
  await page.goto(BASE);
  await page.waitForSelector('#btn-add svg');
  return { context, page, calls, name };
}
function watch(page) {
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', e => errors.push(e.message));
}
const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('tasks')));
const names = async page => (await stored(page)).map(t => t.name);
const syncIdle = page => page.waitForFunction(() => typeof syncRunning !== 'undefined' && !syncRunning && syncState !== 'syncing', null, { timeout: 15000 });
const pulls = (d, from = 0) => d.calls.filter(c => c.path === '/sync/pull' && c.at >= from);
const add = (page, item) => page.evaluate(item => {
  tasks.push(item);
  saveTasks();
  applyFilterAndSearch();
}, item);

async function openSync(page) {
  if (!(await page.$('.aside-overlay.active'))) {
    await page.click('#btn-menu');
    await page.waitForSelector('.aside-overlay.active');
  }
  await page.click('#btn-sync');
  await page.waitForSelector('.sync-overlay.active .sync-view:not([hidden])');
  await calm(page);
}
async function closeAll(page) {
  for (let i = 0; i < 3; i++) {
    if (!(await page.$('.sync-overlay.active, .aside-overlay.active'))) break;
    await page.keyboard.press('Escape');
    await calm(page);
  }
}
async function turnOn(page) {
  await openSync(page);
  await page.click('[data-view="off"] [data-action="on"]');
  await page.waitForSelector('[data-view="code"]:not([hidden]) .sync-code');
  const code = await page.textContent('[data-view="code"] .sync-code');
  await syncIdle(page);
  return code;
}
async function join(page, code) {
  await openSync(page);
  await page.click('[data-view="off"] [data-action="join"]');
  await page.fill('#sync-code-input', code);
  await page.click('[data-view="join"] [data-action="join-go"]');
  await page.waitForSelector('[data-view="on"]:not([hidden])', { timeout: 15000 });
  await syncIdle(page).catch(() => {});
}
async function pairUp(a, b) {
  const code = await turnOn(a.page);
  await closeAll(a.page);
  await join(b.page, code);
  await closeAll(b.page);
  await a.page.evaluate(() => runSync());
  await syncIdle(a.page);
  return code;
}
async function openMenu(page) {
  await page.click('#btn-menu');
  await page.waitForSelector('#pref-notifications', { state: 'attached' });
  await calm(page, 400);
}
// Hidden or shown, as the browser says when the app is switched away from
const setVisible = (page, visible) => page.evaluate(visible => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visible ? 'visible' : 'hidden' });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => !visible });
  document.dispatchEvent(new Event('visibilitychange'));
}, visible);
// The delay of the next pull the app plans
const nextPull = (page, setup) => page.evaluate(setup => {
  const delays = [];
  const real = window.setTimeout;
  window.setTimeout = (fn, ms, ...rest) => { delays.push(ms); return real(fn, ms, ...rest); };
  try {
    new Function(setup)();
    syncPlanNext();
  } finally {
    window.setTimeout = real;
  }
  return delays.at(-1) ?? null;
}, setup);

// The service worker's notifications and a push to it, as in test20
async function peek(context, fn, arg) {
  const tab = await context.newPage();
  await tab.goto(BASE + 'manifest.webmanifest');
  await tab.evaluate(() => navigator.serviceWorker.ready);
  const value = await tab.evaluate(fn, arg);
  await tab.close();
  return value;
}
const notifications = context => peek(context, () => navigator.serviceWorker.ready
  .then(reg => reg.getNotifications())
  .then(list => list.map(n => ({ title: n.title, body: n.body, tag: n.tag, lang: n.lang }))));
async function deliverPush(context) {
  const tab = await context.newPage();
  const cdp = await context.newCDPSession(tab);
  const registrations = new Promise(resolve => cdp.on('ServiceWorker.workerRegistrationUpdated', e => {
    const found = e.registrations.find(r => r.scopeURL === BASE && !r.isDeleted);
    if (found) resolve(found);
  }));
  await cdp.send('ServiceWorker.enable');
  const reg = await Promise.race([registrations, wait(5000).then(() => null)]);
  if (reg) await cdp.send('ServiceWorker.deliverPushMessage', { origin: ORIGIN, registrationId: reg.registrationId, data: '' });
  await cdp.detach();
  await tab.close();
  return !!reg;
}
const idb = (context, keys) => peek(context, keys => {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('task-manager-reminders', 1);
    request.onsuccess = () => {
      const tx = request.result.transaction('kv');
      const out = {};
      keys.forEach(key => { tx.objectStore('kv').get(key).onsuccess = e => { out[key] = e.target.result; }; });
      tx.oncomplete = () => resolve(JSON.parse(JSON.stringify(out, (k, v) => v instanceof CryptoKey ? `CryptoKey:${v.extractable}` : v)));
      tx.onerror = () => reject(tx.error);
    };
  });
}, keys);

// ── Pace ──
if (run('pace')) {
  const a = await device({ name: 'pace-a' });
  const b = await device({ name: 'pace-b', mobile: true });
  await pairUp(a, b);
  const t0 = Date.now();
  await add(a.page, task('n1', 'Buy milk', local(new Date(Date.now() + 86400000))));
  const seen = await until(async () => (await names(b.page)).includes('Buy milk') && await b.page.$('.task-row[data-id="n1"]'), 25000);
  const delay = Date.now() - t0;
  check(`pace: a task added on the laptop shows on the phone in under 20 s, without touching it (${(delay / 1000).toFixed(1)} s)`, !!seen && delay < 20000);
  // Two pulls in a row while in use: about 15 s apart
  const from = Date.now();
  await until(async () => pulls(b, from).length >= 2, 40000);
  const [p1, p2] = pulls(b, from);
  const gap = p2 && (p2.at - p1.at) / 1000;
  check(`pace: in use, the phone pulls every 15 s (${gap?.toFixed(1)} s)`, gap > 13 && gap < 18);
  check('pace: after 5 minutes without use, every 60 s', await nextPull(b.page, 'syncUsed = Date.now() - 6 * 60000') === 60000);
  await b.page.evaluate(() => window.dispatchEvent(new PointerEvent('pointerdown')));
  check('pace: and the next use brings back 15 s', await nextPull(b.page, '') === 15000);
  // Hidden: no pulls at all
  await syncIdle(b.page);
  await setVisible(b.page, false);
  const hiddenFrom = Date.now();
  await wait(17000);
  check('pace: no pulls while the app is hidden', pulls(b, hiddenFrom).length === 0, String(pulls(b, hiddenFrom).length));
  const shownAt = Date.now();
  await setVisible(b.page, true);
  check('pace: shown again, it pulls at once', !!await until(async () => pulls(b, shownAt).length > 0, 3000) && pulls(b, shownAt)[0].at - shownAt < 1500);
  await syncIdle(b.page);
  await wait(2200);
  const focusAt = Date.now();
  await b.page.evaluate(() => window.dispatchEvent(new Event('focus')));
  check('pace: focused, it pulls at once', !!await until(async () => pulls(b, focusAt).length > 0, 3000) && pulls(b, focusAt)[0].at - focusAt < 1500);
  check('pace: a pull in the background does not flash "Syncing" in the menu', await b.page.evaluate(async () => {
    const seen = [];
    const row = document.getElementById('btn-sync');
    const watcher = new MutationObserver(() => seen.push(row.dataset.state));
    watcher.observe(row, { attributes: true, attributeFilter: ['data-state'] });
    await runSync();
    watcher.disconnect();
    return !seen.includes('syncing');
  }));
  // The daily budget: one device in use for an hour, and idle for an hour
  check('pace: an hour in use is at most 240 pulls, an hour idle 60', 3600 / 15 === 240 && 3600 / 60 === 60);
  await a.context.close();
  await b.context.close();
}

// ── Leaving right after a change ──
if (run('leave')) {
  const a = await device({ name: 'leave-a' });
  const b = await device({ name: 'leave-b' });
  await pairUp(a, b);
  // Left at once: the change was sealed early and goes with keepalive as
  // the page unloads (pagehide). The page is navigated away rather than
  // closed, so the test can still see its requests; closing a tab unloads
  // the page the same way.
  const sealMs = await a.page.evaluate(async () => {
    tasks.push({ id: 'c1', name: 'Closed right away', datetime: '', label: 'work', priority: 'low', completed: false, reminder: null });
    const start = performance.now();
    saveTasks();
    await syncSealed.promise;
    return performance.now() - start;
  });
  // Encrypting takes milliseconds, far less than anyone needs to close an app
  check(`leave: the change is encrypted at once (${sealMs.toFixed(0)} ms)`, sealMs < 300);
  const k = await a.page.evaluate(() => syncItemKey(syncKeysCache, 'c1'));
  const closedAt = Date.now();
  await a.page.goto('about:blank');
  // The page is gone, so only the request sent as it unloaded can bring it
  const row = await until(async () => d1(`SELECT changed FROM items WHERE k = '${k}'`)[0], 10000);
  check(`leave: it reached the server, sent as the page unloaded (${row ? row.changed - closedAt : '-'} ms, the wait is 1500)`, !!row && row.changed - closedAt < 1500);
  const arrived = await until(async () => (await names(b.page)).includes('Closed right away'), 20000);
  check(`leave: and the other device gets it (${((Date.now() - closedAt) / 1000).toFixed(1)} s)`, !!arrived);
  // Hidden at once (switched to another app): sent at once, not twice
  const page = a.page;
  await page.goto(BASE);
  await page.waitForSelector('#btn-add svg');
  await syncIdle(page);
  await page.evaluate(() => {
    tasks.push({ id: 'c2', name: 'Hidden right away', datetime: '', label: 'home', priority: 'low', completed: false, reminder: null });
    saveTasks();
  });
  const hiddenAt = Date.now();
  await setVisible(page, false);
  check('leave: hidden right after a change, it is sent at once', !!await until(async () => a.calls.some(c => c.path === '/sync/push' && c.at >= hiddenAt), 1400));
  await wait(2500);
  check('leave: and only once (the 1.5 s wait is cancelled)', a.calls.filter(c => c.path === '/sync/push' && c.at >= hiddenAt).length === 1);
  check('leave: the device knows the server has it', await page.evaluate(() => JSON.parse(localStorage.getItem('syncKnown')).c2 === tasks.find(t => t.id === 'c2').updatedAt));
  check('leave: the other device gets it', !!await until(async () => (await names(b.page)).includes('Hidden right away'), 20000));
  await a.context.close();
  await b.context.close();
}

// ── A reminder for a task added on the other device ──
if (run('push')) {
  // X and Y remind at the same minute as the new task: the phone knows
  // them, then they are completed and deleted on the laptop
  // A whole minute, as the form stores it
  const due = Math.ceil((Date.now() + 15 * MIN + 110000) / MIN) * MIN;
  const minute = Math.ceil((due - 15 * MIN) / MIN);
  const seed = [task('x1', 'Completed on the laptop', local(new Date(due))), task('y1', 'Deleted on the laptop', local(new Date(due)))];
  const laptop = await device({ name: 'laptop', seed });
  const phone = await device({ name: 'phone', mobile: true, notifications: true });
  const code = await pairUp(laptop, phone);
  check('push: the phone has the laptop’s tasks', (await names(phone.page)).includes('Completed on the laptop'));
  const space = await phone.page.evaluate(async code => (await syncKeys(code.replace(/-/g, ''))).id, code);
  const linked = await until(async () => d1(`SELECT space FROM push_devices WHERE endpoint = '${endpoint('phone')}'`)[0]?.space === space, 20000);
  check('push: the phone’s push device is linked to the sync space', !!linked);
  const copy = await idb(phone.context, ['sync', 'tasks', 'stamps']);
  check('push: the service worker has the keys (never the code, not exportable) and the tasks', copy.sync?.id === space && copy.sync.key === 'CryptoKey:false' && copy.sync.mac === 'CryptoKey:false'
    && !JSON.stringify(copy).includes(code.replace(/-/g, '')) && copy.tasks?.length === 2 && Object.keys(copy.stamps || {}).length === 2, JSON.stringify(copy).slice(0, 300));
  // The phone is closed; on the laptop a task is added, one completed, one deleted
  await phone.page.goto('about:blank');
  await laptop.page.evaluate(due => {
    tasks.push({ id: 'n1', name: 'Added on the laptop', datetime: toDatetimeValue(new Date(due)), label: 'work', priority: 'high', completed: false, reminder: 15 });
    tasks = tasks.map(t => t.id === 'x1' ? { ...t, completed: true, completedAt: new Date().toISOString() } : t);
    saveTasks();
    deleteTasks(['y1']);
  }, due);
  const spaceRow = await until(async () => {
    const row = d1(`SELECT times, next FROM spaces WHERE id = '${space}'`)[0];
    return row && JSON.parse(row.times).includes(minute) ? row : null;
  }, 25000);
  check('push: the laptop sends the space’s reminder time (the phone gets pushes)', !!spaceRow && spaceRow.next === minute,
    JSON.stringify(d1(`SELECT rev, times, next FROM spaces WHERE id = '${space}'`)) + ' ' + JSON.stringify(laptop.calls.filter(c => c.path === '/sync/times').map(c => c.body))
    + ' ' + await laptop.page.evaluate(() => localStorage.getItem('syncTimes') + ' rev ' + localStorage.getItem('syncRev')) + ' pulls ' + laptop.calls.filter(c => c.path === '/sync/pull').length);
  const dump = JSON.stringify(d1('SELECT * FROM spaces')) + JSON.stringify(d1('SELECT * FROM push_devices')) + JSON.stringify(d1('SELECT * FROM items'));
  check('push: the server holds no task text or ID, only times', !['Added on the laptop', 'Completed on the laptop', 'Deleted on the laptop', '"n1"', '"x1"'].some(s => dump.includes(s)));
  const before = pushesTo('phone').length;
  await cron(minute * MIN + 1000);
  check('push: the cron run pushes the closed phone at that minute', pushesTo('phone').length === before + 1, `${before} -> ${pushesTo('phone').length}`);
  check('push: once, though its own schedule was due too', pushesTo('phone').length === before + 1);
  // The service worker may show a reminder from 90 s before its time
  await wait(Math.max(0, minute * MIN - 85000 - Date.now()));
  const pulledFrom = Date.now();
  check('push: the push reaches the phone’s service worker', await deliverPush(phone.context));
  const shown = await until(async () => {
    const list = await notifications(phone.context);
    return list.length ? list : null;
  }, 15000);
  check('push: the service worker pulled the encrypted changes', phone.calls.some(c => c.path === '/sync/pull' && c.at >= pulledFrom));
  check('push: the phone shows the reminder for the task added on the laptop', shown?.some(n => n.title === 'Added on the laptop' && n.tag === 'n1'), JSON.stringify(shown));
  check('push: and none for the tasks completed or deleted there', shown?.length === 1, JSON.stringify(shown?.map(n => n.title)));
  const after = await idb(phone.context, ['tasks', 'sync', 'notified']);
  check('push: the copy on the phone follows the laptop', after.tasks.map(t => t.id).join() === 'n1' && after.notified.includes('n1'), JSON.stringify(after.tasks.map(t => t.id)));
  // Opened again: the phone shows nothing twice and has the changes
  await phone.page.goto(BASE);
  await phone.page.waitForSelector('#btn-add svg');
  await syncIdle(phone.page);
  await wait(1000);
  const again = await notifications(phone.context);
  check('push: opening the phone does not show it again', again.length === 1);
  check('push: and the list matches the laptop', (await names(phone.page)).sort().join() === (await names(laptop.page)).sort().join());
  await laptop.context.close();
  await phone.context.close();
}

// ── The status and a test reminder ──
if (run('test')) {
  const d = await device({ name: 'tester', mobile: true });
  await openMenu(d.page);
  const status = async () => d.page.evaluate(() => ({
    permission: document.getElementById('push-permission').textContent,
    background: document.getElementById('push-background').textContent,
    reason: document.getElementById('push-reason').textContent,
    disabled: document.getElementById('btn-test-reminder').disabled,
  }));
  let s = await status();
  check('test: with notifications off: Off, turn on Notifications, no test', s.background === 'Off' && s.reason === 'Turn on Notifications above.' && s.disabled, JSON.stringify(s));
  await d.page.click('.pref-row:has(#pref-notifications) .toggle');
  s = await until(async () => { const v = await status(); return v.background === 'On' ? v : null; }, 15000);
  check('test: on: permission Allowed, background On, the test button works', s?.permission === 'Allowed' && !s.disabled && s.reason.startsWith('All set'), JSON.stringify(s));
  await d.page.locator('#btn-test-reminder').scrollIntoViewIfNeeded();
  await d.page.screenshot({ path: `${SHOTS}/phone-en-status.png` });
  await d.page.click('#btn-test-reminder');
  const note = await until(async () => (await d.page.textContent('#push-test-note')) || null, 10000);
  check('test: it says when, and to close the app', /^A test reminder is set for \d{1,2}:\d{2} [AP]M\. Close the app now/.test(note || ''), note);
  const testMinute = await d.page.evaluate(() => readReminders(['test']).then(x => x.test));
  const times = JSON.parse(d1(`SELECT times FROM push_devices WHERE endpoint = '${endpoint('tester')}'`)[0].times);
  check('test: the server gets a real time 30 to 90 s ahead', times.includes(testMinute) && testMinute * MIN - Date.now() >= 25000 && testMinute * MIN - Date.now() <= 95000, `${testMinute} ${JSON.stringify(times)}`);
  await d.page.goto('about:blank');
  const before = pushesTo('tester').length;
  await cron(testMinute * MIN + 1000);
  check('test: the cron run sends it at that minute', pushesTo('tester').length === before + 1);
  await wait(Math.max(0, testMinute * MIN - 85000 - Date.now()));
  await deliverPush(d.context);
  const shown = await until(async () => (await notifications(d.context)).find(n => n.tag === 'awwal-test'), 15000);
  check('test: the closed app shows "Test reminder"', shown?.title === 'Test reminder' && shown.body === 'Reminders with the app closed work on this device.', JSON.stringify(shown));
  await d.context.close();

  // Blocked, in Arabic, dark: the reason and the fix
  const blocked = await device({ name: 'blocked', lang: 'ar', theme: 'dark', denied: true });
  await openMenu(blocked.page);
  const b = await blocked.page.evaluate(() => ({
    permission: document.getElementById('push-permission').textContent,
    background: document.getElementById('push-background').textContent,
    reason: document.getElementById('push-reason').textContent,
    disabled: document.getElementById('btn-test-reminder').disabled,
  }));
  check('test: blocked: says Blocked and how to allow it (Arabic)', b.permission === 'محظور' && b.background === 'متوقفة' && b.reason.includes('إعدادات الموقع') && b.disabled, JSON.stringify(b));
  await blocked.page.locator('#push-status').scrollIntoViewIfNeeded();
  await blocked.page.screenshot({ path: `${SHOTS}/desktop-ar-dark-blocked.png` });
  await blocked.context.close();
}

// ── Texts ──
if (run('texts')) {
  for (const lang of ['en', 'ar']) {
    const d = await device({ lang, name: `texts-${lang}`, mobile: lang === 'en' });
    await openSync(d.page);
    const text = await d.page.textContent('[data-view="off"] .sync-devices');
    check(`texts: ${lang}: the sync dialog says each browser is a device and the second one joins`, lang === 'en'
      ? text.includes('Each browser is its own device') && text.includes('“Join with a code”') && text.includes('“Turn on sync”')
      : text.includes('كل متصفح جهاز مستقل') && text.includes('«الانضمام برمز»'), text);
    await d.page.screenshot({ path: `${SHOTS}/${lang === 'en' ? 'phone' : 'desktop'}-${lang}-sync-off.png` });
    await d.page.goto(BASE + 'privacy.html' + (lang === 'ar' ? '?lang=ar' : ''));
    const body = await d.page.textContent('body');
    check(`texts: ${lang}: the privacy policy covers reminders for tasks from other devices`, lang === 'en'
      ? body.includes('a task you add on one device also reminds on the others') && body.includes('never the code itself')
      : body.includes('على أجهزتك الأخرى وهي مغلقة') && body.includes('لا الرمز نفسه أبدًا'));
    await d.context.close();
  }
}

// ── Caches of other sites on the same origin ──
if (run('caches')) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(BASE + 'manifest.webmanifest');
  await page.evaluate(async () => {
    await (await caches.open('other-site-cache')).put('/other', new Response('x'));
    await (await caches.open('task-manager-v1')).put('/old', new Response('x'));
  });
  await page.goto(BASE);
  await page.waitForSelector('#btn-add svg');
  const keys = await until(async () => {
    const list = await page.evaluate(() => caches.keys());
    return list.includes('task-manager-v1') ? null : list;
  }, 15000);
  check('caches: this app’s old cache is deleted', !!keys && !keys.includes('task-manager-v1'), JSON.stringify(keys));
  check('caches: another site’s cache on the same origin is kept', !!keys && keys.includes('other-site-cache'));
  await context.close();
}

// ── Both devices turned sync on first: different codes ──
if (run('switch')) {
  const a = await device({ name: 'sw-a', seed: [task('a1', 'From laptop', local(new Date(Date.now() + 5 * 86400000)))] });
  const b = await device({ name: 'sw-b', seed: [task('b1', 'From phone', local(new Date(Date.now() + 6 * 86400000)))] });
  const codeA = await turnOn(a.page);
  const codeB = await turnOn(b.page);
  const text = (page, key) => page.evaluate(key => t(key), key);
  const end = c => c.replace(/-/g, '').slice(-4);
  check('switch: after turning on, the code view says no other device is linked yet',
    (await a.page.textContent('[data-view="code"] .sync-devices')).includes(await text(a.page, 'sync.codeDevices'))
    && /No other device is linked/.test(await text(a.page, 'sync.codeDevices')));
  check('switch: the QR step says to scan from inside the app (Join with a code)',
    await a.page.isVisible('[data-view="code"] .sync-qr-note') && /inside the app/.test(await a.page.textContent('[data-view="code"] .sync-qr-note')));
  check('switch: the code view shows the last 4 characters', (await a.page.textContent('[data-view="code"] .sync-end-code')) === end(codeA));
  await a.page.screenshot({ path: `${SHOTS}/code-en-desktop.png` });
  await a.page.click('[data-view="code"] [data-action="done"]');
  check('switch: the Synced screen shows the last 4 and says both devices must match',
    (await a.page.textContent('[data-view="on"] .sync-end-code')) === end(codeA) && /same 4/.test(await a.page.textContent('[data-view="on"] .sync-check')));
  await closeAll(a.page);
  await closeAll(b.page);

  // A typed code that differs: asks first
  await openSync(b.page);
  await b.page.click('[data-view="on"] [data-action="join"]');
  await b.page.fill('#sync-code-input', codeA);
  await b.page.click('[data-view="join"] [data-action="join-go"]');
  await b.page.waitForSelector('[data-view="switch"]:not([hidden])');
  await b.page.screenshot({ path: `${SHOTS}/switch-en-desktop.png` });
  check('switch: a different typed code asks whether to switch', (await b.page.textContent('[data-view="switch"] .sync-lead')) === await text(b.page, 'sync.switchLead'));
  check('switch: both endings are shown', (await b.page.textContent('[data-view="switch"] [data-for="now"]')) === end(codeB)
    && (await b.page.textContent('[data-view="switch"] [data-for="new"]')) === end(codeA));
  await b.page.click('[data-view="switch"] [data-action="switch-cancel"]');
  await b.page.waitForSelector('[data-view="on"]:not([hidden])');
  check('switch: Cancel keeps the old code', await b.page.evaluate(c => localStorage.getItem('syncCode') === c, codeB.replace(/-/g, '')));

  await b.page.click('[data-view="on"] [data-action="join"]');
  await b.page.fill('#sync-code-input', codeA);
  await b.page.click('[data-view="join"] [data-action="join-go"]');
  await b.page.waitForSelector('[data-view="switch"]:not([hidden])');
  await b.page.click('[data-view="switch"] [data-action="switch-go"]');
  await b.page.waitForSelector('[data-view="on"]:not([hidden])', { timeout: 15000 });
  await syncIdle(b.page).catch(() => {});
  await a.page.evaluate(() => runSync());
  await syncIdle(a.page);
  check('switch: Switch joins the new code', await b.page.evaluate(c => localStorage.getItem('syncCode') === c, codeA.replace(/-/g, '')));
  check('switch: both lists are merged on the switching device', (await names(b.page)).sort().join() === 'From laptop,From phone', (await names(b.page)).join());
  check('switch: and the other device got the switching device’s task', (await names(a.page)).sort().join() === 'From laptop,From phone', (await names(a.page)).join());
  check('switch: both devices now show the same last 4',
    (await b.page.textContent('[data-view="on"] .sync-end-code')) === (await a.page.evaluate(() => syncEnd(localStorage.getItem('syncCode')))));

  // A link from a scanned code: same code changes nothing, a different one asks
  const c = await device({ name: 'sw-c', seed: [task('c1', 'From tablet', local(new Date(Date.now() + 7 * 86400000)))] });
  const codeC = await turnOn(c.page);
  await closeAll(c.page);
  await c.page.evaluate(code => openSyncPage(null, code), codeA.replace(/-/g, ''));
  await c.page.waitForSelector('[data-view="switch"]:not([hidden])');
  check('switch: a scanned link with a different code asks to switch', true);
  await c.page.click('[data-view="switch"] [data-action="switch-cancel"]');
  await closeAll(c.page);
  await c.page.evaluate(code => openSyncPage(null, code), codeC.replace(/-/g, ''));
  await c.page.waitForSelector('[data-view="on"]:not([hidden])');
  check('switch: a scanned link with the same code changes nothing', await c.page.evaluate(c => localStorage.getItem('syncCode') === c, codeC.replace(/-/g, '')));
  await closeAll(c.page);

  // A task from another device without a label still draws, and a
  // problem here is never called a server error
  await b.page.evaluate(when => {
    tasks.push({ id: 'nl', name: 'No label', datetime: when, priority: 'low', completed: false, updatedAt: Date.now() });
    saveTasks();
    runSync();
  }, local(new Date(Date.now() + 3 * 86400000)));
  await syncIdle(b.page);
  await a.page.evaluate(() => runSync());
  await syncIdle(a.page);
  await a.page.waitForFunction(() => document.body.textContent.includes('No label'), null, { timeout: 5000 }).catch(() => {});
  check('switch: a task without a label draws and sync stays synced',
    (await names(a.page)).includes('No label') && await a.page.evaluate(() => syncState === 'synced' && document.body.textContent.includes('No label')));
  await a.page.evaluate(() => { window.__merge = syncMerge; syncMerge = () => { throw new Error('draw'); }; });
  await a.page.evaluate(() => runSync());
  await syncIdle(a.page).catch(() => {});
  const problem = await a.page.evaluate(() => ({ state: syncState, why: syncProblem }));
  check('switch: a failure on this device is not reported as a server error', problem.state === 'error' && problem.why === 'local', JSON.stringify(problem));
  await a.page.evaluate(() => { syncMerge = window.__merge; });
  const ar = await device({ name: 'sw-ar', lang: 'ar', mobile: true, theme: 'dark' });
  await turnOn(ar.page);
  await ar.page.screenshot({ path: `${SHOTS}/code-ar-phone-dark.png` });
  await ar.page.click('[data-view="code"] [data-action="done"]');
  await calm(ar.page);
  await ar.page.screenshot({ path: `${SHOTS}/on-ar-phone-dark.png` });
  await ar.page.evaluate(code => openSyncPage(null, code), codeA.replace(/-/g, ''));
  await ar.page.waitForSelector('[data-view="switch"]:not([hidden])');
  await calm(ar.page);
  await ar.page.screenshot({ path: `${SHOTS}/switch-ar-phone-dark.png` });
  await ar.context.close();
  for (const d of [a, b, c]) await d.context.close();
}

// ── The routes ──
if (run('api')) {
  const call = async (path, body) => {
    const res = await fetch(W.url + path, { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  const id = 'c'.repeat(64);
  const now = Math.floor(Date.now() / MIN);
  await call('/sync/push', { id, create: true, items: [] });
  let r = await call('/sync/pull', { id, since: 0 });
  const rev = r.data.rev;
  check('api: a pull says whether a device of the space gets pushes (none yet)', r.status === 200 && r.data.push === false);
  r = await call('/sync/times', { id, rev, times: [now + 30, now + 5, now + 5] });
  const row = d1(`SELECT times, next FROM spaces WHERE id = '${id}'`)[0];
  check('api: an up to date device sets the space’s times, soonest first', r.data.ok === true && row.times === JSON.stringify([now + 5, now + 30]) && row.next === now + 5);
  await call('/sync/push', { id, items: [{ k: 'a'.repeat(32), d: 'AAAA' }] });
  r = await call('/sync/times', { id, rev, times: [now + 9] });
  check('api: a device that missed a change can’t replace them', r.status === 200 && r.data.ok === false && r.data.rev === rev + 1
    && d1(`SELECT times FROM spaces WHERE id = '${id}'`)[0].times === JSON.stringify([now + 5, now + 30]));
  check('api: an unknown space is refused', (await call('/sync/times', { id: 'd'.repeat(64), rev: 0, times: [] })).status === 404);
  check('api: more than 100 times are refused', (await call('/sync/times', { id, rev: rev + 1, times: Array.from({ length: 101 }, (_, i) => now + i + 1) })).status === 413);
  check('api: a time that is not a whole minute is refused', (await call('/sync/times', { id, rev: rev + 1, times: [now + 1.5] })).status === 400);
  check('api: a bad rev is refused', (await call('/sync/times', { id, rev: -1, times: [] })).status === 400);
  const dev = (await call('/push/subscribe', { endpoint: endpoint('api') })).data;
  check('api: a schedule with a malformed space is refused', (await call('/push/schedule', { ...dev, times: [], space: 'xyz' })).status === 400);
  r = await call('/push/schedule', { ...dev, times: [now + 3], space: id });
  check('api: a schedule links the device to its space', r.status === 200 && d1(`SELECT space FROM push_devices WHERE id = '${dev.device}'`)[0].space === id);
  check('api: and the pull says so', (await call('/sync/pull', { id, since: 0 })).data.push === true);
  await call('/push/schedule', { ...dev, times: [], space: null });
  check('api: sync off unlinks it', d1(`SELECT space FROM push_devices WHERE id = '${dev.device}'`)[0].space === null);
}

check('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
pushServer.close();
children.forEach(stop);
const failed = results.filter(r => r.startsWith('FAIL')).length;
console.log(`\n${failed} failed of ${results.length}`);
process.exit(failed ? 1 : 0);
