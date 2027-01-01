// The Windows desktop app (desktop/), run for real with Electron against
// the local copy of the web app. Each part starts the app with its own
// data folder. Main-process state is read through global.__awwal (only
// in a test run of the unpackaged app).
//   security   the bridge only on the app's pages, no Node in the page,
//              navigation kept to the app's address, other links to the
//              browser, permissions only for ours
//   offline    first start with no connection: the EN/AR page and Retry;
//              after one start it works offline (service worker)
//   reminders  Windows notifications with Complete, Snooze and click, once
//              each, on time from the tray, caught up after sleep; the
//              status texts and Send a test reminder
//   tray       the menu, close to tray (notice once), New task, Start with
//              Windows, the language, single instance, window size, Quit,
//              started at sign-in in the tray
//   features   voice input, camera, clipboard, backup and restore, smart
//              search (stand-in model), AI quick add (mocked Worker)
//   sync       the real Worker run locally and a phone (Chrome): in the
//              tray the app pulls changes, reminds for a task added on the
//              phone and not for one completed there
// Run: node desktop.mjs [all|security,offline,reminders,tray,features,sync]
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
import { _electron } from 'playwright-core';
import { chromium, calm, mockSmartModel, OUT, REPO } from './lib.mjs';
import { spawn, execFileSync } from 'child_process';
import fs from 'fs';
import net from 'net';

const BASE = process.env.BASE || 'http://localhost:8765/TaskManager-app/';
const DESKTOP = REPO + 'desktop';
const ELECTRON = `${DESKTOP}/node_modules/electron/dist/electron.exe`;
const LIVE = 'https://task-manager-ai.ahmedalsoufi14.workers.dev';
const SHOTS = OUT + '/screenshots-desktop';
fs.mkdirSync(SHOTS, { recursive: true });
const PARTS = (process.argv[2] || 'all').split(',');
const run = s => PARTS.includes('all') || PARTS.includes(s);
const results = [];
const check = (name, ok, extra = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && extra !== '' ? '  -> ' + String(extra).slice(0, 400) : ''}`;
  results.push(line);
  console.log(line);
};
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, timeout = 15000) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await Promise.resolve().then(fn).catch(() => null);
    if (value || Date.now() > end) return value;
    await wait(150);
  }
}
const pad = n => String(n).padStart(2, '0');
const local = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const task = (id, name, datetime, more = {}) => ({ id, name, datetime, label: 'work', priority: 'medium', completed: false, reminder: 15, ...more });
const errors = [];
const apps = new Set();
// Whatever happens, no test copy of the app is left in the tray
process.on('exit', () => apps.forEach(a => { try { execFileSync('taskkill', ['/pid', String(a.process().pid), '/T', '/F'], { stdio: 'ignore' }); } catch {} }));

// Starts the app with its own data folder (kept when `data` is given)
async function launch({ data = null, url = BASE, args = [], env = {}, seed = null, store = {}, lang = 'en', wait: waitPage = true } = {}) {
  const dir = data || fs.mkdtempSync(`${OUT}/desktop-data-`);
  const downloads = `${dir}-downloads`;
  fs.mkdirSync(downloads, { recursive: true });
  const app = await _electron.launch({
    executablePath: ELECTRON,
    args: [DESKTOP, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', ...args],
    env: { ...process.env, AWWAL_TEST: '1', AWWAL_URL: url, AWWAL_USER_DATA: dir, AWWAL_DOWNLOADS: downloads, AWWAL_TRAY_PULL_MS: '4000', ...env },
  });
  apps.add(app);
  app.process().on('exit', () => apps.delete(app));
  const page = await app.firstWindow();
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|Not allowed to load local resource: file:\/\/\/C:\/Windows\/win\.ini/.test(m.text())) errors.push(m.text()); });
  if (seed) {
    await page.waitForSelector('#btn-add svg');
    await page.evaluate(([seed, store, lang]) => {
      localStorage.clear();
      localStorage.setItem('tasks', JSON.stringify(seed));
      localStorage.setItem('lang', lang);
      localStorage.setItem('tour', 'done');
      localStorage.setItem('backupCheck', String(Date.now()));
      Object.entries(store).forEach(([k, v]) => localStorage.setItem(k, v));
    }, [seed, store, lang]);
    await page.reload();
  }
  if (waitPage) {
    await page.waitForSelector('#btn-add svg');
    await until(() => main(app, () => global.__awwal.pageReady));
  }
  return { app, page, dir, downloads };
}
// fn(electron, arg) runs in the app's main process
const main = (app, fn, arg) => app.evaluate(fn, arg);
const log = app => main(app, () => global.__awwal.notify.log.map(({ id, title, body, actions, at }) => ({ id, title, body, actions: (actions || []).map(a => a.text), at })));
const shownFor = async (app, id) => (await log(app)).filter(n => n.id === id);
const visible = app => main(app, () => global.__awwal.win.isVisible());
const hide = app => main(app, () => global.__awwal.win.close());
const menuItem = (app, id) => main(app, (electron, id) => {
  const item = global.__awwal.trayMenu.getMenuItemById(id);
  return { label: item.label, checked: item.checked };
}, id);
const clickItem = (app, id) => main(app, (electron, id) => { global.__awwal.trayMenu.getMenuItemById(id).click(); }, id);
const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('tasks')));
async function close(app) {
  if (!apps.has(app)) return;
  await main(app, () => global.__awwal.trayMenu.getMenuItemById('quit').click()).catch(() => {});
  await until(async () => !apps.has(app), 10000);
  if (apps.has(app)) app.process().kill();
}
// ── Security ──
if (run('security')) {
  const { app, page } = await launch({ seed: [task('s1', 'Safe', local(new Date(Date.now() + 86400000)))] });
  await app.evaluate(({ shell }) => {
    global.__opened = [];
    shell.openExternal = url => { global.__opened.push(url); return Promise.resolve(); };
  });
  const sandbox = await page.evaluate(() => ({
    bridge: typeof window.awwalDesktop === 'object' && Object.keys(window.awwalDesktop).sort().join(),
    node: typeof require === 'undefined' && typeof process === 'undefined' && typeof module === 'undefined',
    frozen: Object.isFrozen(window.awwalDesktop),
  }));
  check('security: the page has the small bridge and nothing of Node', sandbox.bridge === 'closeReminder,hello,notify,onCommand,onReminder,onWake,openNotificationSettings,testReminder,wakeAt' && sandbox.node, JSON.stringify(sandbox));
  const prefs = await main(app, () => {
    const p = global.__awwal.win.webContents.getLastWebPreferences();
    return { sandbox: p.sandbox, isolation: p.contextIsolation, node: p.nodeIntegration, webview: p.webviewTag };
  });
  check('security: sandbox and context isolation on, Node integration and webviews off', prefs.sandbox && prefs.isolation && !prefs.node && !prefs.webview, JSON.stringify(prefs));
  await page.evaluate(() => { location.href = 'https://example.com/'; });
  await wait(800);
  check('security: navigating away is blocked and opens in the browser instead', page.url().startsWith(BASE) && (await app.evaluate(() => global.__opened)).includes('https://example.com/'), page.url());
  await page.evaluate(() => window.open('https://github.com/', '_blank'));
  check('security: new windows never open in the app; web links go to the browser', await until(async () => (await app.evaluate(() => global.__opened)).includes('https://github.com/'))
    && (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)) === 1);
  await page.evaluate(() => window.open('file:///C:/Windows/win.ini'));
  await wait(300);
  check('security: other kinds of links are not opened at all', !(await app.evaluate(() => global.__opened)).some(u => u.startsWith('file:')));
  await page.evaluate(() => { location.href = 'privacy.html'; });
  check('security: the app’s own pages still open in the window', await until(async () => page.url().endsWith('/privacy.html') && await page.evaluate(() => !!document.getElementById('desktop'))));
  await page.goBack();
  await page.waitForSelector('#btn-add svg');
  const perms = await page.evaluate(async () => {
    const state = name => navigator.permissions.query({ name }).then(s => s.state, () => 'error');
    return { notifications: await state('notifications'), geolocation: await state('geolocation'), midi: await state('midi') };
  });
  check('security: notifications allowed; other permissions refused', perms.notifications === 'granted' && perms.geolocation === 'denied' && perms.midi === 'denied', JSON.stringify(perms));
  const geo = await page.evaluate(() => new Promise(resolve => navigator.geolocation.getCurrentPosition(() => resolve('allowed'), e => resolve(`refused ${e.code}`))));
  check('security: a location request is refused', geo.startsWith('refused'), geo);
  // A message that claims to come from another page is ignored
  const sender = await main(app, ({ ipcMain }) => {
    const before = global.__awwal.notify.wakeTarget();
    const contents = global.__awwal.win.webContents;
    ipcMain.emit('awwal:wake-at', { sender: contents, senderFrame: { url: 'https://evil.example/' } }, 12345);
    ipcMain.emit('awwal:wake-at', { sender: { id: -1 }, senderFrame: contents.mainFrame }, 12345);
    return global.__awwal.notify.wakeTarget() === before;
  });
  check('security: the app ignores bridge messages from any other page or frame', sender);
  await close(app);
}

// ── Offline ──
if (run('offline')) {
  const data = fs.mkdtempSync(`${OUT}/desktop-data-`);
  fs.writeFileSync(`${data}/settings.json`, JSON.stringify({ lang: 'ar' }));
  const { app, page } = await launch({ data, url: 'http://localhost:9/TaskManager-app/', wait: false });
  await until(() => page.url().includes('offline.html'), 20000);
  await page.waitForSelector('#retry');
  const text = await page.evaluate(() => ({ dir: document.documentElement.dir, title: document.getElementById('title').textContent, retry: document.getElementById('retry').textContent, bridge: typeof window.awwalDesktop }));
  check('offline: the first start without a connection shows a friendly page (Arabic here) with Retry', text.dir === 'rtl' && text.title === 'لا يوجد اتصال بعد' && text.retry === 'إعادة المحاولة' && text.bridge === 'undefined', JSON.stringify(text));
  await page.click('#lang');
  check('offline: it switches to English', await page.evaluate(() => document.documentElement.dir === 'ltr' && document.getElementById('title').textContent === 'No connection yet'));
  await page.screenshot({ path: `${SHOTS}/offline-en.png` });
  await page.click('#retry');
  await wait(1500);
  check('offline: Retry tries the app again and comes back to the page while still offline', page.url().includes('offline.html') && await page.isVisible('#retry'));
  await close(app);

  const online = await launch({ seed: [task('o1', 'Works offline', local(new Date(Date.now() + 86400000)))] });
  await online.page.evaluate(() => navigator.serviceWorker.ready);
  await online.page.reload();
  await online.page.waitForSelector('.task-row');
  await until(() => online.page.evaluate(() => !!navigator.serviceWorker.controller));
  await main(online.app, ({ session }) => session.defaultSession.enableNetworkEmulation({ offline: true }));
  await online.page.reload();
  await online.page.waitForSelector('.task-row', { timeout: 10000 }).catch(() => {});
  check('offline: after one start the app opens offline, tasks and all', online.page.url().startsWith(BASE) && (await online.page.$$eval('.task-row .task-name', els => els.map(e => e.textContent))).join() === 'Works offline');
  await main(online.app, ({ session }) => session.defaultSession.disableNetworkEmulation());
  await close(online.app);
}

// ── Reminders ──
if (run('reminders')) {
  const soon = new Date(Date.now() + 10 * 60000);
  const seed = [
    task('r1', 'Call the bank', local(soon)),
    task('r2', 'Water plants', local(soon)),
    task('r3', 'Pay rent', local(soon)),
    task('done', 'Already done', local(soon), { completed: true }),
    task('later', 'Much later', local(new Date(Date.now() + 5 * 3600000)), { reminder: 30 }),
  ];
  const { app, page } = await launch({ seed, store: { notifications: 'true' } });
  check('reminders: due reminders show as Windows notifications with Complete and Snooze', await until(async () => (await shownFor(app, 'r1')).length === 1 && (await shownFor(app, 'r3')).length === 1)
    && (await shownFor(app, 'r1'))[0].actions.join() === 'Complete,Snooze 10 minutes' && /^Due in/.test((await shownFor(app, 'r1'))[0].body), JSON.stringify(await log(app)));
  check('reminders: completed tasks and later ones don’t notify', !(await shownFor(app, 'done')).length && !(await shownFor(app, 'later')).length);
  const laterAt = new Date(seed[4].datetime).getTime() - 30 * 60000;
  check('reminders: the app is told when the next one comes', await until(async () => await main(app, () => global.__awwal.notify.wakeTarget()) === laterAt));
  await main(app, ({ powerMonitor }) => powerMonitor.emit('resume'));
  await page.reload();
  await page.waitForSelector('.task-row');
  await wait(2000);
  check('reminders: each comes once (after a wake-up and a reload too)', (await shownFor(app, 'r1')).length === 1 && (await shownFor(app, 'r2')).length === 1);

  await main(app, () => global.__awwal.notify.shown.get('r1').emit('action', {}, { actionIndex: 0 }));
  check('reminders: Complete on the notification completes the task', await until(async () => (await stored(page)).find(t => t.id === 'r1').completed));
  const before = Date.now();
  await main(app, () => global.__awwal.notify.shown.get('r2').emit('action', {}, { actionIndex: 1 }));
  const snoozed = await until(() => page.evaluate(() => snoozedAt.r2));
  check('reminders: Snooze brings it back in 10 minutes', snoozed - before >= 10 * 60000 - 1000 && snoozed - before <= 10 * 60000 + 3000
    && await until(async () => await main(app, () => global.__awwal.notify.wakeTarget()) === snoozed), String(snoozed - before));
  await hide(app);
  await main(app, () => global.__awwal.notify.shown.get('r3').emit('click'));
  check('reminders: a click shows the window and opens the task', await until(async () => await visible(app) && await page.evaluate(() => document.getElementById('modal-overlay').classList.contains('active') && document.getElementById('input-name').value === 'Pay rent')));
  await page.keyboard.press('Escape');

  // The status and Send a test reminder
  await page.click('#btn-menu');
  await page.waitForSelector('#pref-notifications', { state: 'attached' });
  const status = await page.evaluate(() => ({ bg: document.getElementById('push-background').textContent, label: document.querySelector('[data-i18n="push.background"]').textContent, reason: document.getElementById('push-reason').textContent, hint: document.getElementById('notif-hint').textContent }));
  check('reminders: the menu says they come from the tray, with no browser or push advice', status.bg === 'On' && status.label === 'Reminders from the tray' && /tray/.test(status.reason) && /Quit/.test(status.reason) && !/browser|push/i.test(status.hint + status.reason), JSON.stringify(status));
  await page.click('#btn-test-reminder');
  check('reminders: Send a test reminder is set in the app and says to close the window', await until(() => page.evaluate(() => /Close the window now/.test(document.getElementById('push-test-note').textContent))));
  await main(app, () => global.__awwal.notify.scheduleTest({ at: Date.now() + 200, title: 'Test reminder', body: 'Reminders from the tray work on this computer.' }));
  check('reminders: the test reminder arrives from the app', await until(async () => (await shownFor(app, 'awwal-test')).length >= 1));
  await page.screenshot({ path: `${SHOTS}/menu-en.png` });
  await page.keyboard.press('Escape');

  // In the tray: on time, and caught up after sleep
  await hide(app);
  const due = Math.ceil((Date.now() + 25000) / 60000) * 60000;
  await page.evaluate(item => { tasks.push(item); saveTasks(); checkNotifications(); }, task('tray', 'From the tray', local(new Date(due)), { reminder: 0 }));
  check('reminders: in the tray the app wakes the page for the next one', await until(async () => await main(app, () => global.__awwal.notify.wakeTarget()) === due));
  await until(async () => (await shownFor(app, 'tray')).length > 0, 100000);
  const onTime = (await shownFor(app, 'tray'))[0];
  check('reminders: from the tray it comes on time (within 3 s)', !!onTime && onTime.at - due >= 0 && onTime.at - due < 3000, onTime ? String(onTime.at - due) : 'none');
  await page.evaluate(item => { tasks.push(item); saveTasks(); }, task('slept', 'Due while asleep', local(new Date(Date.now() + 10 * 60000))));
  await main(app, ({ powerMonitor }) => powerMonitor.emit('resume'));
  check('reminders: after sleep, what came due meanwhile shows at once', await until(async () => (await shownFor(app, 'slept')).length === 1, 3000));
  check('no page errors', errors.length === 0, errors.join(' | '));
  await close(app);
}

// ── Tray ──
if (run('tray')) {
  const { app, page, dir } = await launch({ seed: [] });
  const labels = await Promise.all(['open', 'new', 'startup', 'quit'].map(id => menuItem(app, id)));
  check('tray: Open, New task, Start with Windows (off) and Quit', labels.map(l => l.label).join('|') === 'Open Awwal|New task|Start with Windows|Quit (stops reminders)' && labels[2].checked === false, JSON.stringify(labels));
  check('tray: the tray icon is there', await main(app, () => !global.__awwal.tray.isDestroyed()));
  await hide(app);
  check('tray: closing the window hides it; the app keeps running', !(await visible(app)) && apps.has(app));
  check('tray: the first time, a notice says it stays in the tray and Quit stops reminders', await until(async () => {
    const notes = await shownFor(app, 'awwal-tray');
    return notes.length === 1 && /tray/.test(notes[0].body) && /Quit/.test(notes[0].body);
  }));
  await clickItem(app, 'open');
  check('tray: Open shows the window', await until(() => visible(app)));
  await hide(app);
  check('tray: the notice comes only once', (await shownFor(app, 'awwal-tray')).length === 1);
  await clickItem(app, 'new');
  check('tray: New task shows the window with the new task form', await until(async () => await visible(app) && await page.evaluate(() => document.getElementById('modal-overlay').classList.contains('active'))));
  await page.keyboard.press('Escape');

  await clickItem(app, 'startup');
  const runKey = () => { try { return execFileSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'AwwalDesktopTest'], { encoding: 'utf8' }); } catch { return ''; } };
  check('tray: Start with Windows turns on (starting in the tray)', await until(async () => (await menuItem(app, 'startup')).checked && /--startup/.test(runKey())), runKey());
  await clickItem(app, 'startup');
  check('tray: and off again', await until(async () => !(await menuItem(app, 'startup')).checked && !runKey()));

  await page.evaluate(() => setLanguage('ar'));
  check('tray: the menu follows the app’s language', await until(async () => (await menuItem(app, 'quit')).label === 'إنهاء (يوقف التذكيرات)' && (await menuItem(app, 'new')).label === 'مهمة جديدة'));
  await page.evaluate(() => setLanguage('en'));

  // One app only: a second start shows the first
  await hide(app);
  const second = spawn(ELECTRON, [DESKTOP], { env: { ...process.env, AWWAL_TEST: '1', AWWAL_URL: BASE, AWWAL_USER_DATA: dir }, stdio: 'ignore' });
  const exited = await new Promise(resolve => { second.on('exit', () => resolve(true)); setTimeout(() => resolve(false), 15000); });
  check('tray: a second start quits and shows the running app', exited && await until(() => visible(app)));

  // The window's size is kept
  // (Windows may maximize every new window on a small screen, so the check
  // is on the size it restores to)
  await main(app, () => { const w = global.__awwal.win; w.unmaximize(); w.setBounds({ x: 120, y: 90, width: 1010, height: 700 }); });
  const saved = () => { try { return JSON.parse(fs.readFileSync(`${dir}/settings.json`, 'utf8')).window || {}; } catch { return {}; } };
  await until(() => saved().width === 1010, 5000);
  await clickItem(app, 'quit');
  check('tray: Quit ends the app', await until(async () => !apps.has(app), 10000));
  const again = await launch({ data: dir });
  const bounds = await main(again.app, () => global.__awwal.win.getNormalBounds());
  check('tray: the next start has the same window size', Math.abs(bounds.width - 1010) <= 4 && Math.abs(bounds.height - 700) <= 4, JSON.stringify([bounds, saved()]));
  await hide(again.app);
  await wait(800);
  check('tray: the notice isn’t shown again on a later start', (await shownFor(again.app, 'awwal-tray')).length === 0);
  await close(again.app);

  // Started at sign-in: in the tray, and reminders still come
  const soon = new Date(Date.now() + 10 * 60000);
  const first = await launch({ seed: [task('b1', 'At sign-in', local(soon))] });
  await close(first.app);
  const login = await launch({ data: first.dir, args: ['--startup'], wait: false });
  await until(() => main(login.app, () => global.__awwal.pageReady), 20000);
  await login.page.evaluate(() => { localStorage.setItem('notifications', 'true'); });
  await login.page.reload();
  check('tray: started with Windows, it stays in the tray and reminders come', !(await visible(login.app)) && await until(async () => (await shownFor(login.app, 'b1')).length === 1, 15000));
  await close(login.app);
}

// ── Features ──
if (run('features')) {
  // Calls the test doesn't answer go nowhere, never to the live Worker
  const { app, page, downloads } = await launch({ seed: [task('f1', 'Swimming lessons', local(new Date(Date.now() + 2 * 86400000))), task('f2', 'Buy bread', local(new Date(Date.now() + 86400000)))], store: { ai: 'on' },
    args: [`--host-resolver-rules=MAP ${new URL(LIVE).hostname} 127.0.0.1:9`] });
  await page.waitForFunction(() => typeof aiModalOpened === 'function');
  const voice = await page.evaluate(async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(e => e.name);
    const ok = typeof stream === 'object';
    if (ok) stream.getTracks().forEach(t => t.stop());
    return { ok, recorder: useRecorder, mic: document.documentElement.classList.contains('speech') && document.getElementById('btn-ai-mic').checkVisibility() };
  });
  check('features: voice input records (the microphone is allowed) and uses the server, not the browser’s speech service', voice.ok && voice.recorder === true && voice.mic, JSON.stringify(voice));
  const camera = await page.evaluate(async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true }).catch(e => e.name);
    const ok = typeof stream === 'object';
    if (ok) stream.getTracks().forEach(t => t.stop());
    return { ok, scanner: 'BarcodeDetector' in window };
  });
  check('features: the camera is allowed (sync QR)', camera.ok, JSON.stringify(camera));
  console.log(`INFO  QR scanning in the desktop app: ${camera.scanner ? 'BarcodeDetector available' : 'no BarcodeDetector on Windows (as in Chrome and Edge there): the Scan button is hidden, typing the code works'}`);
  const saved = await main(app, ({ clipboard }) => clipboard.readText());
  await main(app, () => global.__awwal.win.focus());
  const copied = await page.evaluate(() => navigator.clipboard.writeText('AWWAL-CLIPBOARD-TEST').then(() => true, e => e.name));
  check('features: the clipboard can be written (copy the sync code)', copied === true && await main(app, ({ clipboard }) => clipboard.readText()) === 'AWWAL-CLIPBOARD-TEST', String(copied));
  await main(app, ({ clipboard }, text) => clipboard.writeText(text), saved);

  // Backup and restore
  await page.click('#btn-menu');
  await page.click('#btn-backup');
  const file = await until(async () => fs.readdirSync(downloads).find(f => f.endsWith('.json')), 10000);
  const backup = file ? JSON.parse(fs.readFileSync(`${downloads}/${file}`, 'utf8')) : [];
  check('features: a backup saves a file with every task', backup.length === 2 && backup.some(t => t.name === 'Buy bread'), file);
  const restore = `${downloads}/restore.json`;
  fs.writeFileSync(restore, JSON.stringify([{ id: 'x', name: 'From a backup', datetime: '2030-02-01T10:00', label: 'work', priority: 'low' }]));
  await page.setInputFiles('#restore-file-input', restore);
  check('features: restoring a backup works', await until(async () => (await stored(page)).map(t => t.name).join() === 'From a backup'));
  fs.writeFileSync(restore, JSON.stringify(backup));
  await page.setInputFiles('#restore-file-input', restore);
  await until(async () => (await stored(page)).length === 2);
  await page.keyboard.press('Escape');

  // AI quick add, the Worker mocked
  const ctx = app.context();
  const calls = [];
  await ctx.route(LIVE + '/**', async r => {
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'POST' };
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers });
    calls.push(new URL(r.request().url()).pathname);
    await r.fulfill({ status: 200, headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Gym', date: '2030-01-21', time: '19:00', label: 'health', priority: null }) });
  });
  await page.fill('#ai-quick-input', 'gym 21 jan 2030 7pm');
  await page.press('#ai-quick-input', 'Enter');
  check('features: AI quick add reaches the Worker and adds the task', await until(async () => (await stored(page)).some(t => t.name === 'Gym' && t.datetime === '2030-01-21T19:00')) && calls.includes('/parse'), JSON.stringify(calls));

  // Smart search with the stand-in model
  await mockSmartModel(ctx, { extra: [{ query: 'pool', texts: ['swimming lessons'] }] });
  await page.reload();
  await page.waitForSelector('.task-row');
  await page.click('#btn-search');
  await page.waitForFunction(() => window.renderSmart);
  await page.click('#btn-smart');
  await calm(page, 400);
  if (await page.evaluate(() => document.getElementById('smart-overlay').classList.contains('active'))) await page.click('#btn-smart-yes');
  const ready = await until(() => page.evaluate(() => smartState === 'ready'), 30000);
  await page.fill('#search-input', 'pool');
  const found = await until(async () => (await page.$$eval('#task-list .task-name', els => els.map(e => e.textContent))).includes('Swimming lessons'), 10000);
  check('features: smart search downloads, caches and finds by meaning', ready && found);
  check('no page errors', errors.length === 0, errors.join(' | '));
  await close(app);
}

// ── Sync in the tray ──
if (run('sync')) {
  const WORKER_DIR = REPO + 'worker';
  const WRANGLER = `${WORKER_DIR}/node_modules/wrangler/bin/wrangler.js`;
  const port = 8799;
  const up = p => new Promise(resolve => {
    const socket = net.connect(p, '127.0.0.1');
    socket.on('connect', () => { socket.destroy(); resolve(true); });
    socket.on('error', () => resolve(false));
  });
  const d1dir = `${OUT}/desktop-d1-${port}`;
  fs.rmSync(d1dir, { recursive: true, force: true });
  execFileSync(process.execPath, [WRANGLER, 'd1', 'migrations', 'apply', 'task-manager-sync', '--local', '--persist-to', d1dir], { cwd: WORKER_DIR, stdio: 'ignore', env: { ...process.env, CI: '1' } });
  const vars = { ALLOWED_ORIGIN: new URL(BASE).origin, SYNC_PER_MINUTE: 10000, PUSH_PER_MINUTE: 10000 };
  const wlog = fs.openSync(`${OUT}/wrangler-desktop.log`, 'w');
  const worker = spawn(process.execPath, [WRANGLER, 'dev', '--port', String(port), '--inspector-port', String(port + 1000), '--persist-to', d1dir, '--local-protocol', 'https',
    ...Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`])], { cwd: WORKER_DIR, stdio: ['ignore', wlog, wlog], env: { ...process.env, CI: '1' } });
  process.on('exit', () => { try { execFileSync('taskkill', ['/pid', String(worker.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {} });
  for (let i = 0; i < 600 && !(await up(port)); i++) await wait(100);
  const hostRule = `--host-resolver-rules=MAP ${new URL(LIVE).hostname} 127.0.0.1:${port}`;

  // The phone
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [hostRule, '--ignore-certificate-errors'] });
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true });
  await phoneCtx.addInitScript(() => {
    if (localStorage.getItem('__seeded')) return;
    localStorage.clear();
    localStorage.setItem('__seeded', '1');
    localStorage.setItem('tour', 'done');
    localStorage.setItem('backupCheck', String(Date.now()));
  });
  const phone = await phoneCtx.newPage();
  await phone.goto(BASE);
  await phone.waitForSelector('#btn-add svg');
  const syncIdle = page => page.waitForFunction(() => typeof syncRunning !== 'undefined' && !syncRunning && syncState !== 'syncing', null, { timeout: 15000 });
  await phone.click('#btn-menu');
  await phone.click('#btn-sync');
  await phone.waitForSelector('.sync-overlay.active .sync-view:not([hidden])');
  await phone.click('[data-view="off"] [data-action="on"]');
  await phone.waitForSelector('[data-view="code"]:not([hidden]) .sync-code');
  await syncIdle(phone);
  const code = await phone.evaluate(() => localStorage.getItem('syncCode'));
  const add = (page, item) => page.evaluate(item => { tasks.push(item); saveTasks(); applyFilterAndSearch(); }, item);

  // The desktop app joins the same sync, with notifications on
  const { app, page } = await launch({ seed: [], store: { notifications: 'true', syncCode: code }, args: [hostRule, '--ignore-certificate-errors'] });
  const pulls = [];
  const bodies = [];
  app.context().on('request', r => {
    if (!r.url().startsWith(LIVE + '/sync/pull')) return;
    pulls.push(Date.now());
    bodies.push(r.postData() || '');
  });
  await until(() => page.evaluate(() => typeof syncState !== 'undefined' && syncState === 'synced'), 20000);
  await hide(app);
  // A hidden window's page is "hidden" in the app, but stays "visible" while
  // Playwright drives it: set it as Windows does, so only the tray's pace
  // (not the page's own 15 s one) can make it pull
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await phone.evaluate(() => runSync());
  const hiddenAt = Date.now();
  check('sync: in the tray it keeps pulling (here every 4 s; 5 minutes in use)', await until(async () => pulls.filter(t => t > hiddenAt).length >= 2, 12000), `${pulls.length} pulls, ${pulls.filter(t => t > hiddenAt).length} hidden`);

  // A task added on the phone reminds on the computer, in the tray
  const soon = new Date(Date.now() + 10 * 60000);
  await add(phone, task('p1', 'Added on the phone', local(soon)));
  await phone.evaluate(() => runSync());
  check('sync: a task added on the phone reminds on the computer while it is in the tray', await until(async () => (await shownFor(app, 'p1')).length === 1, 25000), JSON.stringify(await log(app)));

  // One completed on the phone before its reminder never shows here
  const due = Math.ceil((Date.now() + 40000) / 60000) * 60000;
  await add(phone, task('p2', 'Done on the phone', local(new Date(due)), { reminder: 0 }));
  await phone.evaluate(() => runSync());
  await until(async () => (await stored(page)).some(t => t.id === 'p2'), 20000);
  await phone.evaluate(() => completeTasks(['p2']));
  await phone.evaluate(() => runSync());
  check('sync: the computer learns in the tray that it was completed there', await until(async () => (await stored(page)).find(t => t.id === 'p2')?.completed, 20000));
  await until(async () => Date.now() > due + 5000, 90000);
  check('sync: and its reminder never shows', (await shownFor(app, 'p2')).length === 0);
  check('sync: each pull carries only the space ID and a counter (no task text)', bodies.length > 0 && bodies.every(b => Object.keys(JSON.parse(b)).sort().join() === 'id,since'), bodies[0]);
  check('no page errors', errors.length === 0, errors.join(' | '));
  await close(app);
  await browser.close();
  try { execFileSync('taskkill', ['/pid', String(worker.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
}

const failed = results.filter(r => r.startsWith('FAIL')).length;
console.log(`\n${failed} failed of ${results.length}`);
process.exit(failed ? 1 : 0);
