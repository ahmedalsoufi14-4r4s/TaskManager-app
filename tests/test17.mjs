// Checks for sync between devices: two browser contexts (two "devices")
// syncing through the real Worker run locally (wrangler dev) with its own
// local D1, started by this suite on ports 8791 and 8792 (the second one
// with tiny limits, for the limits part). The page's calls to the live
// Worker are sent to the local one.
//   basics    turn on, code and QR, join a device that has tasks (merged)
//   changes   add, edit, delete, checklist, repeat, reminder, completedAt
//   offline   edits on both devices while one is offline, queue, online event
//   deleted   a deleted task doesn't come back, undo across sync, cleanup
//   repeat    the same repeating task completed on both devices: one next
//   wrong     a wrong code, a typo, a short code; turn off keeps the tasks
//   private   the server holds no readable task text, requests carry no code
//   limits    origin, method, type, sizes, fields, storage cap, rate limit
//   ui        status, Retry, Arabic, dark, phone, link from the QR, tour, Help
// Run: node test17.mjs [all|basics,changes,...]
import { chromium, calm } from './lib.mjs';
import { OUT, REPO } from './lib.mjs';
import { spawn, execFileSync } from 'child_process';
import fs from 'fs';
import net from 'net';

const BASE = process.env.BASE || 'http://localhost:8765/TaskManager-app/';
const ORIGIN = new URL(BASE).origin;
const LIVE = 'https://task-manager-ai.ahmedalsoufi14.workers.dev';
const WORKER_DIR = REPO + 'worker';
const WRANGLER = `${WORKER_DIR}/node_modules/wrangler/bin/wrangler.js`;
const SHOTS = OUT + '/screenshots-sync';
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

// ── Local Workers ──

const up = port => new Promise(resolve => {
  const socket = net.connect(port, '127.0.0.1');
  socket.on('connect', () => { socket.destroy(); resolve(true); });
  socket.on('error', () => resolve(false));
});
function stop(child) {
  if (child.exitCode !== null) return;
  try { execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
}
async function startWorker(port, vars) {
  const dir = `${OUT}/sync-d1-${port}`;
  fs.rmSync(dir, { recursive: true, force: true });
  execFileSync(process.execPath, [WRANGLER, 'd1', 'migrations', 'apply', 'task-manager-sync', '--local', '--persist-to', dir],
    { cwd: WORKER_DIR, stdio: 'ignore', env: { ...process.env, CI: '1' } });
  const args = [WRANGLER, 'dev', '--port', String(port), '--inspector-port', String(port + 1000), '--persist-to', dir,
    '--var', `ALLOWED_ORIGIN:${ORIGIN}`, ...Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`])];
  const log = fs.openSync(`${OUT}/wrangler-${port}.log`, 'w');
  const child = spawn(process.execPath, args, { cwd: WORKER_DIR, stdio: ['ignore', log, log], env: { ...process.env, CI: '1' } });
  children.push(child);
  for (let i = 0; i < 600 && !(await up(port)); i++) await new Promise(r => setTimeout(r, 100));
  return { url: `http://127.0.0.1:${port}`, dir };
}
fs.mkdirSync(OUT, { recursive: true });
const needLimits = run('limits');
const [MAIN, SMALL] = await Promise.all([
  startWorker(8791, { SYNC_PER_MINUTE: 10000 }),
  needLimits ? startWorker(8792, { SYNC_PER_MINUTE: 12, SYNC_SPACE_ITEMS: 4, SYNC_SPACE_BYTES: 4000, SYNC_ITEM_BYTES: 1500 }) : null,
]);

// Rows in the local D1 of a Worker
function d1(worker, sql) {
  const out = execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', 'task-manager-sync', '--local', '--persist-to', worker.dir, '--json', '--command', sql],
    { cwd: WORKER_DIR, encoding: 'utf8', env: { ...process.env, CI: '1' } });
  return JSON.parse(out.slice(out.indexOf('[')))[0].results;
}

// ── Devices ──

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const PHONE = { viewport: { width: 390, height: 844 }, mobile: true };
const in2Days = () => {
  const d = new Date(Date.now() + 2 * 86400000);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T10:00`;
};
const task = (id, name, more = {}) => ({ id, name, datetime: in2Days(), label: 'work', priority: 'medium', completed: false, reminder: 15, ...more });

// A device: its own context and storage, calls to the live Worker go to
// the local one. sent keeps every request body to /sync.
async function device({ seed = [], lang = 'en', theme = 'light', viewport = { width: 1280, height: 900 }, mobile = false, worker = MAIN, store = {}, url = BASE } = {}) {
  const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, locale: 'en-GB', timezoneId: 'Asia/Riyadh' });
  await context.addInitScript(([seed, lang, theme, store]) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.clear();
    localStorage.setItem('tasks', JSON.stringify(seed));
    localStorage.setItem('lang', lang);
    localStorage.setItem('theme', theme);
    localStorage.setItem('tour', 'done');
    localStorage.setItem('backupCheck', String(Date.now()));
    Object.entries(store).forEach(([k, v]) => localStorage.setItem(k, v));
  }, [seed, lang, theme, store]);
  const sent = [];
  const state = { down: false };
  await context.route(LIVE + '/sync/**', async route => {
    const request = route.request();
    sent.push({ url: request.url(), body: request.postData() || '' });
    if (state.down) return route.fulfill({ status: 502, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': ORIGIN }, body: '{"error":"upstream"}' });
    try {
      const response = await route.fetch({ url: request.url().replace(LIVE, worker.url) });
      await route.fulfill({ response });
    } catch {
      await route.abort();
    }
  });
  const page = await context.newPage();
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|ERR_INTERNET_DISCONNECTED|net::ERR/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(url);
  await page.waitForSelector('#btn-add svg');
  return { context, page, sent, state };
}

const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('tasks')));
const names = async page => (await stored(page)).map(t => t.name).sort();
const byId = async (page, id) => (await stored(page)).find(t => t.id === id);
const syncIdle = page => page.waitForFunction(() => typeof syncRunning !== 'undefined' && !syncRunning && syncState !== 'syncing', null, { timeout: 15000 });
// Syncs now and waits until it is done
async function syncNow(page) {
  await page.evaluate(() => runSync());
  await syncIdle(page);
}
const waitFor = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: 15000, polling: 250 }).then(() => true, () => false);
// A change made in the app, as its own code does it
const change = (page, id, fields) => page.evaluate(([id, fields]) => {
  tasks = tasks.map(t => t.id === id ? { ...t, ...fields } : t);
  saveTasks();
  applyFilterAndSearch();
}, [id, fields]);
const add = (page, item) => page.evaluate(item => {
  tasks.push(item);
  saveTasks();
  applyFilterAndSearch();
}, item);

async function openSync(page) {
  if (await page.$('.sync-overlay.active')) return;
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
// Turns sync on with the menu and returns the code shown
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
  await page.waitForFunction(() => !document.querySelector('.sync-dialog').getAttribute('aria-busy') || document.querySelector('.sync-dialog').getAttribute('aria-busy') === 'false', null, { timeout: 15000 });
  await syncIdle(page).catch(() => {});
}
// Two devices on one code, A first
async function pair(seedA = [], seedB = [], options = {}) {
  const a = await device({ seed: seedA, ...options });
  const b = await device({ seed: seedB, ...options });
  const code = await turnOn(a.page);
  await closeAll(a.page);
  await join(b.page, code);
  await closeAll(b.page);
  await syncNow(a.page);
  return { a, b, code };
}
const close = (...devices) => Promise.all(devices.map(d => d.context.close()));

// ── An independent QR reader: format bits, unmask, error correction ──

const QR_M = [null, [10, [1, 16]], [16, [1, 28]], [26, [1, 44]], [18, [2, 32]], [24, [2, 43]], [16, [4, 27]], [18, [4, 31]],
  [22, [2, 38], [2, 39]], [22, [3, 36], [2, 37]], [26, [4, 43], [1, 44]]];
const QR_POS = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
function gfMul(a, b) { let r = 0; while (b) { if (b & 1) r ^= a; a = (a << 1) ^ (a & 0x80 ? 0x11d : 0); a &= 0xff; b >>= 1; } return r; }
function readQr(svg) {
  const view = Number(svg.match(/viewBox="0 0 (\d+)/)[1]);
  const size = view - 8;
  const dark = Array.from({ length: size }, () => Array(size).fill(false));
  for (const m of svg.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) dark[Number(m[2]) - 4][Number(m[1]) - 4] = true;
  const version = (size - 17) / 4;
  // Format: 15 bits around the top left finder
  const fmtCells = [[0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [7, 8], [8, 8], [8, 7], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0]];
  let fmt = 0;
  fmtCells.forEach(([y, x], i) => { if (dark[y][x]) fmt |= 1 << i; });
  fmt ^= 0x5412;
  const level = fmt >> 13, mask = (fmt >> 10) & 7;
  let rem = fmt >> 10;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ (rem & 0x200 ? 0x537 : 0);
  if ((((fmt >> 10) << 10) | rem) !== fmt || level !== 0) return { error: 'format' };
  // Which modules hold data
  const used = Array.from({ length: size }, () => Array(size).fill(false));
  const mark = (y0, x0, h, w) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (y >= 0 && x >= 0 && y < size && x < size) used[y][x] = true; };
  mark(0, 0, 9, 9); mark(0, size - 8, 9, 8); mark(size - 8, 0, 8, 9);
  mark(6, 0, 1, size); mark(0, 6, size, 1);
  const pos = QR_POS[version];
  for (const y of pos) for (const x of pos) if (!used[y][x]) mark(y - 2, x - 2, 5, 5);
  if (version >= 7) { mark(0, size - 11, 6, 3); mark(size - 11, 0, 3, 6); }
  const masks = [(y, x) => (y + x) % 2 === 0, y => y % 2 === 0, (y, x) => x % 3 === 0, (y, x) => (y + x) % 3 === 0,
    (y, x) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0, (y, x) => (y * x) % 2 + (y * x) % 3 === 0,
    (y, x) => ((y * x) % 2 + (y * x) % 3) % 2 === 0, (y, x) => ((y + x) % 2 + (y * x) % 3) % 2 === 0];
  const bits = [];
  let up = true;
  for (let x = size - 1; x > 0; x -= 2) {
    if (x === 6) x = 5;
    for (let k = 0; k < size; k++) {
      const y = up ? size - 1 - k : k;
      for (const xx of [x, x - 1]) if (!used[y][xx]) bits.push(dark[y][xx] !== masks[mask](y, xx) ? 1 : 0);
    }
    up = !up;
  }
  const words = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) words.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  const [ec, ...groups] = QR_M[version];
  const blocks = [];
  groups.forEach(([n, k]) => { for (let i = 0; i < n; i++) blocks.push({ k, data: [], ecw: [] }); });
  let at = 0;
  const longest = Math.max(...blocks.map(b => b.k));
  for (let i = 0; i < longest; i++) blocks.forEach(b => { if (i < b.k) b.data.push(words[at++]); });
  for (let i = 0; i < ec; i++) blocks.forEach(b => b.ecw.push(words[at++]));
  // Every syndrome of every block must be zero
  for (const b of blocks) {
    const all = [...b.data, ...b.ecw];
    let x = 1;
    for (let i = 0; i < ec; i++) {
      let s = 0;
      for (const c of all) s = gfMul(s, x) ^ c;
      if (s) return { error: 'ecc' };
      x = gfMul(x, 2);
    }
  }
  const data = blocks.flatMap(b => b.data);
  const stream = data.map(w => w.toString(2).padStart(8, '0')).join('');
  if (stream.slice(0, 4) !== '0100') return { error: 'mode' };
  const countBits = version < 10 ? 8 : 16;
  const count = parseInt(stream.slice(4, 4 + countBits), 2);
  const bytes = [];
  for (let i = 0; i < count; i++) bytes.push(parseInt(stream.slice(4 + countBits + i * 8, 12 + countBits + i * 8), 2));
  return { text: Buffer.from(bytes).toString('utf8'), version };
}

// ── basics ──
if (run('basics')) {
  const a = await device({ seed: [task('a1', 'Alpha report'), task('a2', 'Alpha call', { checklist: [{ text: 'agenda', done: false }] })] });
  const b = await device({ seed: [task('b1', 'Bravo groceries')] });

  await change(a.page, 'a1', { priority: 'high' });
  check('basics: without sync, a change adds no field (the stored format stays)', !('updatedAt' in (await byId(a.page, 'a1'))) && !(await a.page.evaluate(() => localStorage.getItem('syncDeleted'))));
  await openSync(a.page);
  check('basics: the menu row says sync is off', /Off/.test(await a.page.textContent('#sync-hint')));
  check('basics: the off view warns that a lost code cannot be recovered', /can’t be recovered/.test(await a.page.textContent('[data-view="off"]')));
  await a.page.click('[data-view="off"] [data-action="on"]');
  await a.page.waitForSelector('[data-view="code"]:not([hidden]) .sync-code');
  const code = await a.page.textContent('[data-view="code"] .sync-code');
  check('basics: the code is 7 groups of 4 easy characters (at least 128 bits)', /^([0-9A-HJKMNP-TV-Z]{4}-){6}[0-9A-HJKMNP-TV-Z]{4}$/.test(code), code);
  const warn = await a.page.textContent('[data-view="code"] .sync-warn');
  check('basics: the code view warns about anyone with the code and losing it', /Anyone with it can see your tasks/.test(warn) && /can’t be recovered/.test(warn));
  const svg = await a.page.$eval('.sync-qr', el => el.innerHTML);
  const qr = readQr(svg);
  check('basics: the QR code reads back as a link to the app with the code', qr.text === `${BASE}#sync=${code}`, JSON.stringify(qr));
  check('basics: Copy code and Done are offered', !!(await a.page.$('[data-view="code"] [data-action="copy"]')) && !!(await a.page.$('[data-view="code"] [data-action="done"]')));
  await syncIdle(a.page);
  await a.page.click('[data-view="code"] [data-action="done"]');
  await calm(a.page);
  check('basics: the on view shows Synced and the last sync time', /Synced/.test(await a.page.textContent('[data-view="on"] .sync-state-title'))
    && /Last synced just now/.test(await a.page.textContent('[data-view="on"] .sync-state-time')));
  await closeAll(a.page);
  check('basics: the menu row shows Synced with the time', /Synced just now/.test(await a.page.textContent('#sync-hint')));
  check('basics: old tasks got a change time on the first sync', (await stored(a.page)).every(t => Number.isFinite(t.updatedAt)));
  const before = (await byId(a.page, 'a1')).updatedAt;
  await a.page.waitForTimeout(20);
  await change(a.page, 'a1', { priority: 'low' });
  check('basics: with sync on, every change sets a new change time', (await byId(a.page, 'a1')).updatedAt > before);

  await join(b.page, code.toLowerCase().replace(/-/g, ' '));
  check('basics: joining with the code typed in lower case and spaces works', await b.page.$eval('[data-view="on"]', el => !el.hidden));
  check('basics: the joining device keeps its own task and gets the others', JSON.stringify(await names(b.page)) === JSON.stringify(['Alpha call', 'Alpha report', 'Bravo groceries']), JSON.stringify(await names(b.page)));
  check('basics: the joined tasks show as cards', await waitFor(b.page, () => document.querySelectorAll('.task-row').length === 3));
  await syncNow(a.page);
  check('basics: the first device gets the joining device\'s task (merged, not replaced)', JSON.stringify(await names(a.page)) === JSON.stringify(['Alpha call', 'Alpha report', 'Bravo groceries']));
  check('basics: the checklist came along', JSON.stringify((await byId(b.page, 'a2')).checklist) === JSON.stringify([{ text: 'agenda', done: false }]));
  await closeAll(b.page);
  await close(a, b);
}

// ── changes ──
if (run('changes')) {
  const { a, b } = await pair([task('c1', 'Change me'), task('c2', 'Delete me'), task('c3', 'With items', { checklist: [{ text: 'one', done: false }, { text: 'two', done: false }] })]);
  await add(a.page, task('c4', 'Added on A'));
  check('changes: a change syncs by itself after a short wait', await waitFor(b.page, () => {
    if (!syncRunning) runSync();
    return JSON.parse(localStorage.getItem('tasks')).some(t => t.name === 'Added on A');
  }));
  await change(b.page, 'c1', { name: 'Changed on B', priority: 'high', reminder: 60 });
  await syncNow(b.page);
  await syncNow(a.page);
  const c1 = await byId(a.page, 'c1');
  check('changes: an edit on B shows on A (name, priority, reminder)', c1.name === 'Changed on B' && c1.priority === 'high' && c1.reminder === 60, JSON.stringify(c1));
  check('changes: the card on A shows the new name', await waitFor(a.page, () => document.querySelector('.task-row[data-id="c1"] .task-name')?.textContent === 'Changed on B'));

  await a.page.click('.task-row[data-id="c2"] .task-more');
  await a.page.click('#task-menu [data-action="delete"]');
  await syncNow(a.page);
  await syncNow(b.page);
  check('changes: a task deleted on A is gone on B', !(await byId(b.page, 'c2')));

  await change(b.page, 'c3', { checklist: [{ text: 'two', done: true }, { text: 'one', done: false }, { text: 'three', done: false }] });
  await syncNow(b.page);
  await syncNow(a.page);
  check('changes: checklist ticks, order and new items sync', JSON.stringify((await byId(a.page, 'c3')).checklist) === JSON.stringify([{ text: 'two', done: true }, { text: 'one', done: false }, { text: 'three', done: false }]));

  const repeat = { type: 'custom', every: 2, unit: 'week', days: [1, 3], until: '2099-12-31' };
  await change(a.page, 'c1', { repeat });
  await syncNow(a.page);
  await syncNow(b.page);
  check('changes: a repeat set on A syncs to B', JSON.stringify((await byId(b.page, 'c1')).repeat) === JSON.stringify(repeat));

  await b.page.click('.task-row[data-id="c4"] .task-checkbox');
  await syncNow(b.page);
  await syncNow(a.page);
  const c4 = await byId(a.page, 'c4');
  check('changes: completing on B syncs with its completion time', c4.completed === true && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(c4.completedAt || ''), JSON.stringify(c4));
  const same = list => JSON.stringify(list.sort((x, y) => x.id < y.id ? -1 : 1).map(t => Object.fromEntries(Object.entries(t).sort())));
  const [copyA, copyB] = [same(await stored(a.page)), same(await stored(b.page))];
  check('changes: the change time comes along and both copies match', copyA === copyB, `${copyA}
${copyB}`);

  const local = await b.page.evaluate(() => ({ notified: localStorage.getItem('notifiedIds'), since: localStorage.getItem('statsSince'), theme: localStorage.getItem('theme') }));
  await a.page.evaluate(() => { localStorage.setItem('theme', 'dark'); localStorage.setItem('statsSince', '2020-01-01'); localStorage.setItem('notifiedIds', '["x"]'); });
  await change(a.page, 'c1', { name: 'One more' });
  await syncNow(a.page);
  await syncNow(b.page);
  const after = await b.page.evaluate(() => ({ notified: localStorage.getItem('notifiedIds'), since: localStorage.getItem('statsSince'), theme: localStorage.getItem('theme') }));
  check('changes: settings, notified record and statsSince stay on each device', JSON.stringify(local) === JSON.stringify(after), JSON.stringify(after));
  await close(a, b);
}

// ── offline ──
if (run('offline')) {
  const { a, b } = await pair([task('o1', 'Shared'), task('o2', 'Other')]);
  await a.context.setOffline(true);
  check('offline: the status says Offline', await waitFor(a.page, () => syncState === 'offline' && /Offline/.test(document.getElementById('sync-hint').textContent)));
  await change(a.page, 'o1', { name: 'Edited offline on A' });
  await add(a.page, task('o3', 'Added offline on A'));
  await a.page.waitForTimeout(50);
  await change(b.page, 'o1', { priority: 'low', name: 'Edited later on B' });
  await change(b.page, 'o2', { name: 'Other edited on B' });
  await add(b.page, task('o4', 'Added on B'));
  await syncNow(b.page);
  check('offline: changes made offline wait on the device', !(await b.page.evaluate(() => localStorage.getItem('tasks').includes('Added offline on A'))));
  await a.context.setOffline(false);
  check('offline: coming back online syncs by itself', await waitFor(a.page, () => localStorage.getItem('tasks').includes('Added on B') && syncState === 'synced'));
  await syncNow(b.page);
  const [na, nb] = [await names(a.page), await names(b.page)];
  check('offline: both devices end with the same tasks', JSON.stringify(na) === JSON.stringify(nb), `${na} | ${nb}`);
  check('offline: the newest edit of the same task wins on both', (await byId(a.page, 'o1')).name === 'Edited later on B' && (await byId(b.page, 'o1')).name === 'Edited later on B');
  check('offline: edits to different tasks are all kept', na.includes('Other edited on B') && na.includes('Added offline on A') && na.includes('Added on B'));
  await close(a, b);
}

// ── deleted ──
if (run('deleted')) {
  const { a, b } = await pair([task('d1', 'Delete on A'), task('d2', 'Undo me')]);
  await b.context.setOffline(true);
  await a.page.click('.task-row[data-id="d1"] .task-more');
  await a.page.click('#task-menu [data-action="delete"]');
  await syncNow(a.page);
  await b.context.setOffline(false);
  await waitFor(b.page, () => syncState === 'synced');
  await syncNow(b.page);
  await syncNow(a.page);
  check('deleted: a task deleted while the other device was offline does not come back', !(await byId(a.page, 'd1')) && !(await byId(b.page, 'd1')));
  check('deleted: the deletion is kept as a record', await a.page.evaluate(() => 'd1' in JSON.parse(localStorage.getItem('syncDeleted'))));

  await a.page.click('.task-row[data-id="d2"] .task-more');
  await a.page.click('#task-menu [data-action="delete"]');
  await syncNow(a.page);
  await syncNow(b.page);
  const goneOnB = !(await byId(b.page, 'd2'));
  await a.page.click('#toast-action');
  await syncNow(a.page);
  await syncNow(b.page);
  check('deleted: Undo after the deletion synced brings it back on both', goneOnB && !!(await byId(b.page, 'd2')) && !!(await byId(a.page, 'd2')));

  // Records older than 30 days are forgotten on the device and on the server
  await a.page.evaluate(() => {
    const deleted = JSON.parse(localStorage.getItem('syncDeleted'));
    deleted.d1 = Date.now() - 31 * 86400000;
    localStorage.setItem('syncDeleted', JSON.stringify(deleted));
  });
  await add(a.page, task('d3', 'Nudge'));
  await syncNow(a.page);
  check('deleted: the device forgets records older than 30 days', await a.page.evaluate(() => !('d1' in JSON.parse(localStorage.getItem('syncDeleted')))));
  const space = await a.page.evaluate(() => syncKeysCache.id);
  const goneBefore = d1(MAIN, `SELECT COUNT(*) AS n FROM items WHERE gone = 1 AND space = '${space}'`)[0].n;
  d1(MAIN, `UPDATE items SET changed = changed - ${31 * 86400000} WHERE gone = 1 AND space = '${space}'; UPDATE spaces SET cleaned = 0 WHERE id = '${space}'`);
  await add(a.page, task('d4', 'Nudge again'));
  await syncNow(a.page);
  const goneAfter = d1(MAIN, `SELECT COUNT(*) AS n FROM items WHERE gone = 1 AND space = '${space}'`)[0].n;
  check('deleted: the server removes deletion records after 30 days', goneBefore > 0 && goneAfter === 0, `${goneBefore} -> ${goneAfter}`);
  await close(a, b);
}

// ── repeat ──
if (run('repeat')) {
  const r = task('r1', 'Water plants', { repeat: { type: 'daily' }, checklist: [{ text: 'balcony', done: true }] });
  const { a, b } = await pair([r]);
  check('repeat: both devices have the repeating task', !!(await byId(b.page, 'r1')));
  await a.context.setOffline(true);
  await b.context.setOffline(true);
  await a.page.click('.task-row[data-id="r1"] .task-checkbox');
  await b.page.click('.task-row[data-id="r1"] .task-checkbox');
  await calm(a.page);
  const nextA = (await stored(a.page)).filter(t => t.name === 'Water plants' && !t.completed);
  const nextB = (await stored(b.page)).filter(t => t.name === 'Water plants' && !t.completed);
  check('repeat: each device made a next one with the same id', nextA.length === 1 && nextB.length === 1 && nextA[0].id === nextB[0].id, `${nextA.map(t => t.id)} ${nextB.map(t => t.id)}`);
  await a.context.setOffline(false);
  await b.context.setOffline(false);
  await waitFor(a.page, () => syncState === 'synced');
  await waitFor(b.page, () => syncState === 'synced');
  await syncNow(a.page);
  await syncNow(b.page);
  await syncNow(a.page);
  for (const [n, d] of [['A', a], ['B', b]]) {
    const list = (await stored(d.page)).filter(t => t.name === 'Water plants');
    check(`repeat: device ${n} has one completed and one next, not two`, list.length === 2 && list.filter(t => t.completed).length === 1 && list.filter(t => !t.completed).length === 1, JSON.stringify(list.map(t => [t.id, t.completed])));
  }
  const next = (await stored(a.page)).find(t => t.name === 'Water plants' && !t.completed);
  check('repeat: the next one keeps the repeat and unticked items', next.repeat?.type === 'daily' && next.checklist?.[0]?.done === false);
  await close(a, b);
}

// ── wrong ──
if (run('wrong')) {
  const a = await device({ seed: [task('w1', 'Keep me')] });
  const errorText = () => a.page.textContent('#sync-join-error');
  // A code with the right form and check characters that no device made
  await openSync(a.page);
  const code = await a.page.evaluate(() => syncGroups(syncNewCode()));
  await join(a.page, code);
  check('wrong: an unknown code says no synced tasks were found', /No synced tasks were found/.test(await errorText()));
  check('wrong: sync stays off and the tasks stay', (await a.page.evaluate(() => localStorage.getItem('syncCode'))) === null && (await names(a.page)).join() === 'Keep me');
  const typo = code.slice(0, 5) + (code[5] === 'A' ? 'B' : 'A') + code.slice(6);
  await a.page.fill('#sync-code-input', typo);
  await a.page.click('[data-view="join"] [data-action="join-go"]');
  check('wrong: a typo is caught on the device', /typo/.test(await errorText()));
  await a.page.fill('#sync-code-input', 'ABCD-EFGH');
  await a.page.click('[data-view="join"] [data-action="join-go"]');
  check('wrong: a short code explains the form', /28 letters and numbers/.test(await errorText()));
  check('wrong: the field is marked invalid', (await a.page.getAttribute('#sync-code-input', 'aria-invalid')) === 'true');
  await a.page.fill('#sync-code-input', '');
  await a.page.click('[data-view="join"] [data-action="join-go"]');
  check('wrong: an empty field asks for the code', /Type the sync code first/.test(await errorText()));
  await closeAll(a.page);

  // Turning off keeps the tasks and stops syncing here only
  const { a: p, b: q } = await pair([task('t1', 'Stays')]);
  await openSync(p.page);
  await p.page.click('[data-view="on"] [data-action="off"]');
  check('wrong: turning off asks first and says the tasks stay', /tasks stay here/.test(await p.page.textContent('[data-view="confirm-off"]')));
  await p.page.click('[data-view="confirm-off"] [data-action="off-go"]');
  await calm(p.page);
  const offState = await p.page.evaluate(() => ({ code: localStorage.getItem('syncCode'), tasks: JSON.parse(localStorage.getItem('tasks')).length }));
  check('wrong: after turning off, the code is gone and the tasks stay', offState.code === null && offState.tasks === 1);
  await closeAll(p.page);
  await add(p.page, task('t2', 'Only here'));
  await p.page.waitForTimeout(2000);
  await syncNow(q.page);
  check('wrong: a device that turned off no longer sends changes', !(await byId(q.page, 't2')));
  check('wrong: the other device still syncs', (await q.page.evaluate(() => syncState)) === 'synced');
  await close(a, p, q);
}

// ── private ──
if (run('private')) {
  const SECRET = 'Zebra secret dentist appointment';
  const { a, b, code } = await pair([task('p1', SECRET, { checklist: [{ text: 'Quokka item', done: false }] })]);
  await change(b.page, 'p1', { name: SECRET + ' moved' });
  await syncNow(b.page);
  const rows = d1(MAIN, 'SELECT k, d, gone FROM items');
  const decoded = rows.map(r => Buffer.from(r.d, 'base64').toString('latin1')).join('\n');
  check('private: the server has rows for the tasks', rows.length >= 1);
  check('private: the stored data has no readable task text', !rows.some(r => /Zebra|Quokka|dentist/i.test(r.d)) && !/Zebra|Quokka|dentist/i.test(decoded));
  check('private: the task id is not stored either', !rows.some(r => r.k.includes('p1')));
  const bodies = [...a.sent, ...b.sent].map(s => s.body).join('\n');
  const plain = code.replace(/-/g, '');
  check('private: no request carries a task name or the sync code', bodies.length > 0 && !/Zebra|Quokka/.test(bodies) && !bodies.includes(plain) && !bodies.includes(code));
  const ids = new Set([...a.sent, ...b.sent].map(s => JSON.parse(s.body).id));
  check('private: requests carry one 64-hex id derived from the code', ids.size === 1 && /^[0-9a-f]{64}$/.test([...ids][0]));
  const spaceIds = d1(MAIN, 'SELECT id FROM spaces').map(r => r.id);
  check('private: the server stores no code, only the derived id', spaceIds.includes([...ids][0]) && !spaceIds.some(id => id.includes(plain.toLowerCase())));
  await close(a, b);
}

// ── limits ──
if (run('limits')) {
  const call = async (path, body, { origin = ORIGIN, method = 'POST', type = 'application/json', raw = null } = {}) => {
    const headers = {};
    if (origin) headers.Origin = origin;
    if (type) headers['Content-Type'] = type;
    const res = await fetch(SMALL.url + path, { method, headers, body: method === 'POST' ? raw ?? JSON.stringify(body) : undefined });
    let data = null;
    try { data = await res.json(); } catch {}
    return { status: res.status, data, cors: res.headers.get('access-control-allow-origin') };
  };
  const id = 'a'.repeat(64);
  const k = n => n.toString(16).padStart(32, '0');
  let r = await call('/sync/pull', { id, since: 0 }, { origin: 'https://evil.example' });
  check('limits: another origin is refused', r.status === 403 && !r.cors);
  r = await call('/sync/pull', { id, since: 0 }, { origin: null });
  check('limits: no origin is refused', r.status === 403);
  r = await call('/sync/pull', null, { method: 'GET' });
  check('limits: GET is refused', r.status === 405);
  r = await call('/sync/pull', null, { type: 'text/plain', raw: '{}' });
  check('limits: other content types are refused', r.status === 415);
  r = await call('/sync/push', null, { raw: JSON.stringify({ id, items: [{ k: k(1), d: 'A'.repeat(600 * 1024) }] }) });
  check('limits: a body over 512 KB is refused', r.status === 413);
  r = await call('/sync/pull', { id: 'not-hex', since: 0 });
  check('limits: a bad id is refused', r.status === 400);
  r = await call('/sync/pull', { id, since: -1 });
  check('limits: a bad since is refused', r.status === 400);
  r = await call('/sync/push', { id, items: [{ k: 'xyz', d: 'AAAA' }] });
  check('limits: a bad item key is refused', r.status === 400);
  r = await call('/sync/push', { id, items: [{ k: k(1), d: 'not base64!' }] });
  check('limits: data that is not base64 is refused', r.status === 400);
  r = await call('/sync/pull', { id, since: 0 });
  check('limits: an unknown space is a 404', r.status === 404 && r.data?.error === 'unknown');
  r = await call('/sync/push', { id, create: true, items: [] });
  check('limits: a space is made with create', r.status === 200 && r.data.rev === 1);
  r = await call('/sync/push', { id, items: [{ k: k(1), d: 'A'.repeat(1504) }] });
  check('limits: one item over the item size is refused', r.status === 413 && r.data?.error === 'too_large');
  r = await call('/sync/push', { id, items: [1, 2, 3].map(n => ({ k: k(n), d: 'A'.repeat(1200) })) });
  check('limits: items within the caps are kept', r.status === 200);
  r = await call('/sync/push', { id, items: [{ k: k(4), d: 'A'.repeat(1200) }] });
  check('limits: going over the storage cap per sync id is refused', r.status === 413 && r.data?.error === 'space_full');
  r = await call('/sync/push', { id, items: [{ k: k(2), d: 'A'.repeat(400) }] });
  check('limits: replacing an item counts its new size, not both', r.status === 200);
  r = await call('/sync/push', { id, items: [4, 5].map(n => ({ k: k(n), d: 'AAAA' })) });
  check('limits: going over the item count is refused', r.status === 413 && r.data?.error === 'space_full');
  const space = d1(SMALL, `SELECT bytes, items FROM spaces WHERE id = '${id}'`)[0];
  check('limits: the stored size is exact', space.bytes === 1200 + 400 + 1200 && space.items === 3, JSON.stringify(space));
  // In the app: a full space shows the error and Retry in the menu
  const full = await device({ seed: [task('f1', 'Full 1'), task('f2', 'Full 2'), task('f3', 'Full 3'), task('f4', 'Full 4'), task('f5', 'Full 5')], worker: { ...SMALL } });
  await full.page.click('#btn-menu');
  await full.page.click('#btn-sync');
  await full.page.waitForSelector('.sync-overlay.active');
  await full.page.click('[data-view="off"] [data-action="on"]');
  await full.page.waitForFunction(() => syncState === 'error' || syncState === 'synced', null, { timeout: 15000 }).catch(() => {});
  const shown = await full.page.evaluate(() => ({ state: syncState, problem: syncProblem, hint: document.getElementById('sync-hint').textContent, retry: !document.getElementById('btn-sync-retry').hidden }));
  check('limits: in the app, a full space shows why and Retry', shown.state === 'error' && /storage limit/.test(shown.hint) && shown.retry, JSON.stringify(shown));
  await close(full);
  let limited = null;
  for (let i = 0; i < 15 && !limited; i++) {
    r = await call('/sync/pull', { id, since: 0 });
    if (r.status === 429) limited = r;
  }
  check('limits: too many requests per minute get 429 with Retry-After', !!limited && limited.data?.error === 'rate_limited' && limited.data.retryAfter > 0);

}

// ── ui ──
if (run('ui')) {
  // Status: Error with Retry, then Synced again
  const { a, b, code } = await pair([task('u1', 'Status task')]);
  a.state.down = true;
  await add(a.page, task('u2', 'While down'));
  await syncNow(a.page);
  await a.page.click('#btn-menu');
  await calm(a.page);
  check('ui: a failed sync shows Couldn’t reach and a Retry button in the menu', /Couldn’t reach the sync server/.test(await a.page.textContent('#sync-hint')) && await a.page.isVisible('#btn-sync-retry'));
  a.state.down = false;
  await a.page.click('#btn-sync-retry');
  await syncIdle(a.page);
  check('ui: Retry syncs and shows Synced again', /Synced/.test(await a.page.textContent('#sync-hint')) && !(await a.page.isVisible('#btn-sync-retry')));
  check('ui: the storage note says an encrypted copy is kept', /encrypted copy/.test(await a.page.textContent('#storage-note')));
  await a.page.click('#btn-sync');
  await a.page.waitForSelector('[data-view="on"]:not([hidden])');
  await a.page.click('[data-view="on"] [data-action="show"]');
  await a.page.waitForSelector('[data-view="code"]:not([hidden])');
  check('ui: Show code shows the same code again', (await a.page.textContent('[data-view="code"] .sync-code')) === code);
  await a.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ORIGIN });
  await a.page.click('[data-view="code"] [data-action="copy"]');
  check('ui: Copy code puts it on the clipboard', (await a.page.evaluate(() => navigator.clipboard.readText())) === code);
  await a.page.keyboard.press('Escape');
  await calm(a.page);
  check('ui: Esc closes the dialog and leaves the menu open', !(await a.page.$('.sync-overlay.active')) && !!(await a.page.$('.aside-overlay.active')));
  await close(a, b);

  // The link in the QR code opens Join with the code filled in
  const c = await device({ url: `${BASE}#sync=${code}` });
  await c.page.waitForSelector('[data-view="join"]:not([hidden])');
  check('ui: the QR link opens Join with the code filled in', (await c.page.inputValue('#sync-code-input')) === code);
  check('ui: the link leaves the address bar at once', !(await c.page.evaluate(() => location.hash)));
  await c.page.click('[data-view="join"] [data-action="join-go"]');
  check('ui: joining from the link works', await waitFor(c.page, () => JSON.parse(localStorage.getItem('tasks')).some(t => t.name === 'Status task')));
  await close(c);

  // Tour and Help
  const tourSrc = fs.readFileSync(REPO + 'tour.js', 'utf8');
  check('ui: the tour has a sync step on the menu row', /id: 'sync'.*btn-sync/.test(tourSrc));
  const g = await device({ seed: [task('g1', 'Guide')] });
  await g.page.click('#btn-menu');
  await g.page.click('#btn-help');
  await g.page.waitForSelector('.help-topic-title');
  const help = await g.page.evaluate(() => document.body.textContent);
  check('ui: Help has the sync topic with the privacy sentence', /Sync between devices/.test(help) && /server only stores data it can’t read/.test(help));
  await close(g);

  // Looks: phone in English light, Arabic dark, and the menu row
  for (const [lang, theme] of [['en', 'light'], ['ar', 'dark'], ['ar', 'light'], ['en', 'dark']]) {
    const d = await device({ seed: [task('l1', 'Phone task')], lang, theme, ...PHONE });
    await openSync(d.page);
    await d.page.screenshot({ path: `${SHOTS}/${lang}-${theme}-off.png` });
    await d.page.click('[data-view="off"] [data-action="on"]');
    await d.page.waitForSelector('[data-view="code"]:not([hidden]) .sync-code');
    await syncIdle(d.page);
    await calm(d.page);
    const layout = await d.page.evaluate(() => {
      const dialog = document.querySelector('.sync-dialog');
      const box = dialog.getBoundingClientRect();
      const buttons = [...dialog.querySelectorAll('.sync-view:not([hidden]) button, .sync-close')].map(el => el.getBoundingClientRect());
      const code = document.querySelector('.sync-code').getBoundingClientRect();
      const qr = document.querySelector('.sync-qr').getBoundingClientRect();
      return {
        fits: document.documentElement.scrollWidth <= innerWidth && box.right <= innerWidth + 0.5 && box.left >= -0.5,
        taps: buttons.every(r => r.height >= 44 && r.width >= 44),
        code: code.right <= box.right && code.left >= box.left,
        qr: qr.width >= 150,
        dir: getComputedStyle(dialog).direction,
        codeDir: getComputedStyle(document.querySelector('.sync-code')).direction,
      };
    });
    check(`ui: ${lang} ${theme} phone: fits, 44 px taps, the code and QR fit`, layout.fits && layout.taps && layout.code && layout.qr, JSON.stringify(layout));
    check(`ui: ${lang} ${theme} phone: the dialog reads ${lang === 'ar' ? 'right to left' : 'left to right'}, the code left to right`, layout.dir === (lang === 'ar' ? 'rtl' : 'ltr') && layout.codeDir === 'ltr');
    const contrast = await d.page.evaluate(() => {
      const rgb = s => { const v = s.match(/[\d.]+/g).slice(0, 3).map(Number); return s.startsWith('color(') ? v.map(x => x * 255) : v; };
      const lum = c => { const [r, g, b] = c.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
      const bgOf = el => { for (; el; el = el.parentElement) { const c = getComputedStyle(el).backgroundColor; if (!/rgba\(.*, 0\)|transparent/.test(c)) return rgb(c); } return [255, 255, 255]; };
      const els = [...document.querySelectorAll('.sync-dialog .sync-view:not([hidden]) :is(p, span, button, li)')].filter(el => el.childNodes.length && [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()));
      const worst = els.map(el => ({ t: `${el.parentElement.className} > ${el.className || el.tagName}: ${el.textContent.trim().slice(0, 20)}`, c: getComputedStyle(el).color, b: String(bgOf(el)), r: ratio(rgb(getComputedStyle(el).color), bgOf(el)) })).sort((x, y) => x.r - y.r)[0];
      const qr = ratio(rgb(getComputedStyle(document.querySelector('.qr-fg')).fill), rgb(getComputedStyle(document.querySelector('.qr-bg')).fill));
      return { worst, qr };
    });
    check(`ui: ${lang} ${theme}: text in the dialog meets AA and the QR has strong contrast`, contrast.worst.r >= 4.5 && contrast.qr >= 7, JSON.stringify(contrast));
    await d.page.screenshot({ path: `${SHOTS}/${lang}-${theme}-code.png` });
    await d.page.click('[data-view="code"] [data-action="done"]');
    await calm(d.page);
    await d.page.screenshot({ path: `${SHOTS}/${lang}-${theme}-on.png` });
    await d.page.keyboard.press('Escape');
    await calm(d.page);
    await d.page.screenshot({ path: `${SHOTS}/${lang}-${theme}-menu.png` });
    await close(d);
  }
  const desk = await device({ seed: [task('k1', 'Desk task')] });
  await turnOn(desk.page);
  await desk.page.screenshot({ path: `${SHOTS}/desktop-en-light-code.png` });
  await close(desk);
}

check('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
children.forEach(stop);
const failed = results.filter(r => r.startsWith('FAIL')).length;
console.log(`\n${failed} failed of ${results.length}`);
process.exit(failed ? 1 : 0);
