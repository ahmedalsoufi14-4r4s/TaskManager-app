import { chromium } from './lib.mjs';
import { REPO } from './lib.mjs';
import fs from 'fs';

const BASE = process.env.BASE || 'http://localhost:8766/TaskManager-app/';
// Expected theme-color in light and dark
const META = (process.env.THEME_META || '#2e1f6b,#3a2a85').split(',');
const results = [];
// Prints each result as it happens, so a crash never hides the ones before it
const printResult = line => { results.push(line); console.log(line); };
process.on('exit', code => { if (code) console.log(`CRASH  exit code ${code} after ${results.length} results`); });
const check = (name, ok, extra = '') => printResult(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra !== '' ? '  -> ' + extra : ''}`);
const SHELL = ['', 'index.html', 'style.css', 'i18n.js', 'app.js', 'manifest.webmanifest', 'lib/lucide-1.51.0.min.js',
  'fonts/inter-latin.woff2', 'fonts/cairo-arabic.woff2', 'icons/icon-192.png', 'icons/icon-512.png'];
// The server on this port serves this file as sw.js while it exists
const OVERRIDE = `sw-override-${new URL(BASE).port}.js`;
try { fs.unlinkSync(OVERRIDE); } catch {}
const SW_SRC = fs.readFileSync(REPO + 'sw.js', 'utf8');
const VER = Number(SW_SRC.match(/task-manager-v([0-9]+)/)[1]);
const CUR = 'task-manager-v' + VER, NEXT = 'task-manager-v' + (VER + 1);

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1000, height: 800 } });
await context.addInitScript(() => { try { if (localStorage.getItem('tour') === null) localStorage.setItem('tour', 'done'); } catch {} });
const fillDeadline = async v => { const [y, mo, d] = v.slice(0, 10).split('-'); const [h, mi] = v.slice(11, 16).split(':').map(Number); await page.fill('#input-date', `${d}/${mo}/${y}`); await page.fill('#input-time', `${h % 12 || 12}:${String(mi).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`); };
const page = await context.newPage();
let errors = [];
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`); });
page.on('pageerror', e => errors.push(e.message));

await page.goto(BASE);
await page.evaluate(() => localStorage.setItem('tasks', JSON.stringify([
  { id: '1', name: 'Offline task', datetime: '2030-01-01T10:00', label: 'work', priority: 'high', completed: false },
])));
const reg = await page.evaluate(async () => {
  const r = await navigator.serviceWorker.ready;
  return { scope: r.scope, script: r.active.scriptURL };
});
check('service worker registered with subpath scope', reg.scope === BASE, reg.scope);
check('service worker script is relative', reg.script === BASE + 'sw.js', reg.script);
await page.reload();
check('page controlled by service worker', await page.evaluate(() => !!navigator.serviceWorker.controller));

const cache = await page.evaluate(async () => {
  const keys = await caches.keys();
  const c = await caches.open(keys[0]);
  return { keys, urls: (await c.keys()).map(r => r.url) };
});
check('versioned cache', JSON.stringify(cache.keys) === JSON.stringify([CUR]), cache.keys.join(','));
const missing = SHELL.filter(p => !cache.urls.includes(BASE + p));
check('app shell cached (with i18n.js and fonts)', missing.length === 0, missing.join(','));
check('lucide loaded from local file', await page.evaluate(() => [...document.scripts].some(s => s.src.endsWith('lib/lucide-1.51.0.min.js')) && ![...document.scripts].some(s => s.src.includes('unpkg'))));
check('no Google Fonts requests', await page.evaluate(() => !performance.getEntriesByType('resource').some(e => /fonts\.(googleapis|gstatic)/.test(e.name))));

const cdp = await context.newCDPSession(page);
const manifest = await cdp.send('Page.getAppManifest');
check('manifest found', manifest.url === BASE + 'manifest.webmanifest', manifest.url);
check('manifest has no errors', manifest.errors.length === 0, JSON.stringify(manifest.errors));
const inst = await cdp.send('Page.getInstallabilityErrors');
check('installable (incognito context reports in-incognito only)', inst.installabilityErrors.every(e => e.errorId === 'in-incognito'), JSON.stringify(inst.installabilityErrors));
const parsed = JSON.parse(manifest.data);
check('manifest paths relative', ['start_url', 'scope', 'id'].every(k => parsed[k] === './') && parsed.icons.every(i => !i.src.startsWith('/')));
check('theme-color meta', (await page.getAttribute('meta[name="theme-color"]', 'content')) !== null);
for (const size of [192, 512]) {
  const ok = await page.evaluate(async s => {
    const img = new Image(); img.src = `icons/icon-${s}.png`; await img.decode();
    return img.naturalWidth === s && img.naturalHeight === s;
  }, size);
  check(`icon ${size} loads at correct size`, ok);
}

await page.click('#btn-menu');
await page.selectOption('#pref-theme', 'light');
const lightMeta = await page.getAttribute('meta[name="theme-color"]', 'content');
await page.selectOption('#pref-theme', 'dark');
const darkMeta = await page.getAttribute('meta[name="theme-color"]', 'content');
check('theme-color follows theme', lightMeta === META[0] && darkMeta === META[1], `${lightMeta} ${darkMeta}`);
await page.selectOption('#pref-theme', 'system');
await page.click('#btn-close-aside');
check('no console errors online', errors.length === 0, errors.join(' | '));

errors = [];
await context.setOffline(true);
await page.reload();
await page.waitForSelector('.task-row');
check('offline: app loads', (await page.title()) === 'Awwal: Tasks & Reminders');
check('offline: tasks render', (await page.textContent('.task-name')) === 'Offline task');
// Search, filter and menu in the header, plus the Add task button
check('offline: icons render', (await page.$$eval('.header svg.lucide', els => els.length)) >= 3 && (await page.$$('#btn-add svg.lucide')).length === 1);
await page.click('#btn-add');
await page.fill('#input-name', 'Added offline');
await fillDeadline('2030-02-01T10:00');
await page.click('#btn-save');
check('offline: can add tasks', (await page.$$eval('.task-name', els => els.map(e => e.textContent))).includes('Added offline'));
const offline2 = await context.newPage();
await offline2.goto(BASE + '?source=pwa');
check('offline: start url with query loads', (await offline2.title()) === 'Awwal: Tasks & Reminders');
await offline2.close();
check('offline: no errors at all', errors.length === 0, errors.join(' | '));
await context.setOffline(false);

fs.writeFileSync(OVERRIDE, SW_SRC.replace(`'${CUR}'`, `'${NEXT}'`));
const keysAfter = await page.evaluate(async (NEXT) => {
  const r = await navigator.serviceWorker.getRegistration();
  await r.update();
  for (let i = 0; i < 50; i++) {
    const keys = await caches.keys();
    if (keys.length === 1 && keys[0] === NEXT) return keys;
    await new Promise(res => setTimeout(res, 100));
  }
  return caches.keys();
}, NEXT);
check('new version replaces old cache', JSON.stringify(keysAfter) === JSON.stringify([NEXT]), keysAfter.join(','));
fs.unlinkSync(OVERRIDE);

console.log(`\n${results.filter(r => r.startsWith('FAIL')).length} failed of ${results.length}`);
await browser.close();
