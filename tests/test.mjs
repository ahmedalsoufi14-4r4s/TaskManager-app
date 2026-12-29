import { chromium } from './lib.mjs';
import { calm } from './lib.mjs';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const APP = process.env.BASE || 'http://localhost:8765/TaskManager-app/';
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out');
fs.mkdirSync(OUT, { recursive: true });
const results = [];
// Prints each result as it happens, so a crash never hides the ones before it
const printResult = line => { results.push(line); console.log(line); };
process.on('exit', code => { if (code) console.log(`CRASH  exit code ${code} after ${results.length} results`); });
const check = (name, ok, extra = '') => { printResult(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  -> ' + extra : ''}`); };

const pad = n => String(n).padStart(2, '0');
const local = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const inMin = m => local(new Date(Date.now() + m * 60000));

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1000, height: 800 } });
await context.addInitScript(() => { try { if (localStorage.getItem('tour') === null) localStorage.setItem('tour', 'done'); } catch {} });
const fillDeadline = async v => { const [y, mo, d] = v.slice(0, 10).split('-'); const [h, mi] = v.slice(11, 16).split(':').map(Number); await page.fill('#input-date', `${d}/${mo}/${y}`); await page.fill('#input-time', `${h % 12 || 12}:${String(mi).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`); };
const page = await context.newPage();
const errors = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', e => errors.push(e.message));
page.on('dialog', d => { errors.push('unexpected dialog: ' + d.message()); d.dismiss(); });

// Mock Notification so we can count what the app sends
await page.addInitScript(() => {
  window.__notes = [];
  window.Notification = class {
    constructor(title, opts) { window.__notes.push({ title, body: opts && opts.body }); }
    static permission = 'granted';
    static requestPermission() { return Promise.resolve('granted'); }
  };
});

await page.clock.install({ time: new Date() });
await page.goto(APP);
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.waitForSelector('#btn-add svg');

async function addTask(name, datetime, priority = 'low') {
  await page.click('#btn-add');
  await page.fill('#input-name', name);
  await fillDeadline(datetime);
  await page.selectOption('#input-priority', priority);
  await page.click('#btn-save');
}
const names = () => page.$$eval('.task-row .task-name', els => els.map(e => e.textContent));
const toastText = () => page.$eval('#toast', el => el.classList.contains('active') ? el.textContent.replace(/\s+/g, ' ').trim() : '');
const waitFor = async (fn, ms = 3000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await new Promise(r => setTimeout(r, 50)); } return v; };
const rowFor = name => page.locator('.task-row', { hasText: name });

await addTask('Alpha future', inMin(60 * 48), 'high');
await addTask('Bravo overdue', inMin(-60), 'medium');
await addTask('Charlie soon', inMin(10));
await addTask('Delta done', inMin(60 * 24));
await rowFor('Delta done').locator('.task-checkbox').check();

// 1. Overdue state
const bravo = rowFor('Bravo overdue');
check('overdue row has overdue class', await bravo.evaluate(el => el.classList.contains('overdue')));
check('overdue row not completed', !(await bravo.evaluate(el => el.classList.contains('completed'))));
check('overdue badge shown', await bravo.locator('.task-overdue').count() === 1);
check('overdue checkbox disabled', await bravo.locator('.task-checkbox').isDisabled());
check('overdue checkbox unchecked', !(await bravo.locator('.task-checkbox').isChecked()));
const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('tasks')));
check('overdue not stored as completed', stored.find(t => t.name === 'Bravo overdue').completed === false);
check('no overdue flag stored', !('overdue' in stored.find(t => t.name === 'Bravo overdue')));

await page.click('#btn-filter');
const filterNames = {};
for (const f of ['all', 'active', 'overdue', 'completed']) {
  await page.click(`.filter-btn[data-filter="${f}"]`);
  filterNames[f] = await names();
}
check('filter all', filterNames.all.length === 4, filterNames.all.join(', '));
check('filter active', JSON.stringify(filterNames.active) === JSON.stringify(['Charlie soon', 'Alpha future']), filterNames.active.join(', '));
check('filter overdue', JSON.stringify(filterNames.overdue) === JSON.stringify(['Bravo overdue']), filterNames.overdue.join(', '));
check('filter completed', JSON.stringify(filterNames.completed) === JSON.stringify(['Delta done']), filterNames.completed.join(', '));
await page.click('.filter-btn[data-filter="all"]');

// Export report
await page.click('#btn-menu');
const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-export')]);
const report = fs.readFileSync(await download.path(), 'utf8');
check('report header counts', report.includes('Total: 4 | Active: 2 | Overdue: 1 | Completed: 1'), report.split('\n')[2]);
check('report overdue status', /Bravo overdue[\s\S]*?Status:\s+Overdue/.test(report));
check('report completed status', /Delta done[\s\S]*?Status:\s+Completed/.test(report));
check('report active status', /Alpha future[\s\S]*?Status:\s+Active/.test(report));
await page.click('#btn-close-aside');

// 3. Toasts instead of alerts (several tasks are deleted in Select mode)
await page.click('#btn-select');
check('select mode: delete disabled with none selected', await page.isDisabled('#btn-select-delete'));
await rowFor('Alpha future').locator('.task-name').click();
await rowFor('Charlie soon').locator('.task-name').click();
check('select mode: two selected', (await page.textContent('#select-count')) === '2 selected');

// Delete and undo
const before = await names();
await page.click('#btn-select-delete');
check('delete removes tasks', JSON.stringify(await names()) === JSON.stringify(['Bravo overdue', 'Delta done']));
check('delete toast text', (await toastText()) === '2 tasks deleted Undo', await toastText());
// Undo is set apart from the message: a separate pill with its own border and fill
check('toast action set apart from the message', await page.$eval('#toast-action', el => { const c = getComputedStyle(el); return parseFloat(c.borderTopWidth) > 0 && c.backgroundColor !== 'rgba(0, 0, 0, 0)' && c.borderTopLeftRadius !== '0px'; }));
await page.click('#toast-action');
check('undo restores original order', JSON.stringify(await names()) === JSON.stringify(before), (await names()).join(', '));
check('undo persisted', (await page.evaluate(() => JSON.parse(localStorage.getItem('tasks')).length)) === 4);
check('toast hidden after undo', (await toastText()) === '');

// Toast auto hides after ~6s
await page.click('#btn-select');
await rowFor('Delta done').locator('.task-name').click();
await page.click('#btn-select-delete');
await page.mouse.move(1, 1); // a pointer over the toast would hold it
check('single delete toast', (await toastText()) === '1 task deleted Undo', await toastText());
await page.clock.runFor(5000);
check('toast still visible at 5s', (await toastText()) !== '');
await page.clock.runFor(5500);
check('toast hidden after 10s (it has an action)', (await toastText()) === '');
await page.reload();
await page.waitForSelector('.task-row');
check('delete stays after toast expires', !(await names()).includes('Delta done'));

// Restore result toast
await page.click('#btn-menu');
await page.setInputFiles('#restore-file-input', { name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{oops') });
check('restore invalid toast', (await waitFor(toastText)).startsWith('Invalid backup file'), await toastText());
await page.click('#btn-notif-settings');
check('notif settings toast', (await toastText()).startsWith('To manage notifications'), await toastText());

// 2. Notifications
await page.click('.pref-row:has(#pref-notifications) .toggle');
check('notifications toggle saved', (await page.evaluate(() => localStorage.getItem('notifications'))) === 'true');
await page.click('#btn-close-aside');
await page.clock.runFor(30000);
let notes = await page.evaluate(() => window.__notes);
check('one notification after interval', notes.length === 1 && notes[0].title === 'Charlie soon' && /^Due in (9|10) minutes · /.test(notes[0].body), JSON.stringify(notes));
await page.clock.runFor(60000);
notes = await page.evaluate(() => window.__notes);
check('no repeat notification', notes.length === 1, String(notes.length));
check('notified id stored', (await page.evaluate(() => JSON.parse(localStorage.getItem('notifiedIds')).length)) === 1);
await page.reload();
await page.waitForSelector('.task-row');
await page.clock.runFor(30000);
check('no repeat after reload', (await page.evaluate(() => window.__notes.length)) === 0);

await rowFor('Charlie soon').locator('.task-name').click();
await fillDeadline(inMin(12));
await page.click('#btn-save');
// The record is cleared, and with the reminder time already gone it comes again right away
check('deadline edit clears the record and reminds again right away', (await page.evaluate(() => window.__notes.length)) === 1
  && (await page.evaluate(() => JSON.parse(localStorage.getItem('notifiedIds')).length)) === 1);
await page.clock.runFor(30000);
check('notifies again after deadline edit', (await page.evaluate(() => window.__notes.length)) === 1);

// Due in 20 minutes on the page's clock, so its 15-minute reminder is still ahead when completed
await addTask('Echo soon done', await page.evaluate(() => toDatetimeValue(new Date(Date.now() + 20 * 60000))));
await rowFor('Echo soon done').locator('.task-checkbox').check();
await page.clock.runFor(6 * 60000);
check('completed task not notified', (await page.evaluate(() => window.__notes.length)) === 1);
await page.click('#btn-menu');
await page.click('.pref-row:has(#pref-notifications) .toggle');
await page.click('#btn-close-aside');
await addTask('Foxtrot soon', inMin(5));
await page.clock.runFor(30000);
check('toggle off sends nothing', (await page.evaluate(() => window.__notes.length)) === 1);

await rowFor('Bravo overdue').locator('.task-name').click();
await fillDeadline(inMin(120));
await page.click('#btn-save');
const bravo2 = rowFor('Bravo overdue');
check('edited overdue no longer overdue', !(await bravo2.evaluate(el => el.classList.contains('overdue'))));
check('edited overdue checkbox enabled', await bravo2.locator('.task-checkbox').isEnabled());

await addTask('Golf two min', inMin(2));
await page.clock.runFor(3 * 60000);
check('task turns overdue on interval', await rowFor('Golf two min').evaluate(el => el.classList.contains('overdue')));
check('overdue task stays uncompleted', (await page.evaluate(() => JSON.parse(localStorage.getItem('tasks')).find(t => t.name === 'Golf two min').completed)) === false);

// 4. Themes (token names and values come from the THEME_EXPECT block)
const THEME = JSON.parse(process.env.THEME_EXPECT || '{"vars":["--canvas","--surface","--text","--muted","--main","--main-tint","--on-main","--accent","--on-accent","--status"],"dark":"#100d1c #1c1731 #f2effa #b3abcf #3a2a85 #b9a8ff #ffffff #ffd43b #1c1633 #ff8a80","lightPrefix":"#f7f6fb #ffffff #1c1633 #5d5775 #2e1f6b","pageVar":"--canvas"}');
const vars = () => page.evaluate(names => {
  const s = getComputedStyle(document.documentElement);
  return names.map(v => s.getPropertyValue(v).trim()).join(' ');
}, THEME.vars);
await page.click('#btn-menu');
await page.selectOption('#pref-theme', 'dark');
const darkVars = await vars();
check('dark theme values', darkVars === THEME.dark, darkVars);
await page.selectOption('#pref-theme', 'light');
const lightVars = await vars();
check('light theme values', lightVars.startsWith(THEME.lightPrefix), lightVars);
await page.click('#btn-close-aside');
await page.click('#btn-filter');
await page.click('.filter-btn[data-filter="overdue"]');
await page.click('.filter-btn[data-filter="all"]');
await page.click('#btn-add');
await page.click('#btn-cancel');
await page.click('#btn-search');
await page.fill('#search-input', 'zzz');
await page.click('#btn-close-search');

// Contrast of text on cards and on the page in light mode
await calm(page, 500);
const contrast = await page.evaluate(pageVar => {
  const lum = c => {
    const [r, g, b] = c.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number).map(v => {
      v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const row = document.querySelector('.task-row');
  const surface = getComputedStyle(row).backgroundColor;
  const pg = getComputedStyle(document.documentElement).getPropertyValue(pageVar).trim();
  const toRgb = hex => `rgb(${parseInt(hex.slice(1, 3), 16)}, ${parseInt(hex.slice(3, 5), 16)}, ${parseInt(hex.slice(5, 7), 16)})`;
  return {
    name: ratio(getComputedStyle(row.querySelector('.task-name')).color, surface).toFixed(2),
    date: ratio(getComputedStyle(row.querySelector('.task-date')).color, surface).toFixed(2),
    filter: ratio(getComputedStyle(document.querySelector('.filter-btn:not(.active)')).color, toRgb(pg)).toFixed(2),
  };
}, THEME.pageVar);
check('light contrast name >= 4.5', contrast.name >= 4.5, contrast.name);
check('light contrast muted date >= 4.5', contrast.date >= 4.5, contrast.date);
check('light contrast filter text >= 4.5', contrast.filter >= 4.5, contrast.filter);

// System default follows OS changes
const darkFirst = THEME.dark.split(' ')[0], lightFirst = THEME.lightPrefix.split(' ')[0];
await page.click('#btn-menu');
await page.selectOption('#pref-theme', 'system');
await page.emulateMedia({ colorScheme: 'dark' });
check('system follows OS dark', await waitFor(async () => (await vars()).startsWith(darkFirst)), await vars());
await page.emulateMedia({ colorScheme: 'light' });
check('system follows OS light', await waitFor(async () => (await vars()).startsWith(lightFirst)), await vars());
await page.selectOption('#pref-theme', 'dark');
await page.emulateMedia({ colorScheme: 'light' });
await page.emulateMedia({ colorScheme: 'dark' });
await page.emulateMedia({ colorScheme: 'light' });
await new Promise(r => setTimeout(r, 1000));
check('explicit dark ignores OS change', (await vars()).startsWith(darkFirst), await vars());

// Mobile layout with the toast
await page.click('#btn-close-aside');
await page.setViewportSize({ width: 375, height: 740 });
await page.click('#btn-select');
await rowFor('Foxtrot soon').locator('.task-name').click();
await page.click('#btn-select-delete');
const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
check('no horizontal scroll on mobile', !overflow);

check('no console errors', errors.length === 0, errors.join(' | '));
console.log(`\n${results.filter(r => r.startsWith('FAIL')).length} failed of ${results.length}`);
await browser.close();
