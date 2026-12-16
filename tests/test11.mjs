// Checks for per-task reminders: the form field and its notes, stored
// values, cards, preview line, the default setting, the reminder engine's
// timing for every option (on a fake clock), old tasks, editing, backup,
// restore and export, quick add, the tour and Help, and looks.
// Run: node test11.mjs [all|form,store,engine,hints,files,quick,looks,shots]
import { chromium } from './lib.mjs';
import { OUT } from './lib.mjs';
import { calm } from './lib.mjs';
import fs from 'fs';

const BASE = process.env.BASE || 'http://localhost:8765/TaskManager-app/';
const AI_URL = 'https://task-manager-ai.ahmedalsoufi14.workers.dev';
const SHOTS = OUT + '/screenshots-reminders';
fs.mkdirSync(SHOTS, { recursive: true });
const PARTS = (process.argv[2] || 'all').split(',');
const run = s => PARTS.includes('all') || PARTS.includes(s);
const results = [];
// Prints each result as it happens, so a crash never hides the ones before it
const printResult = line => { results.push(line); console.log(line); };
process.on('exit', code => { if (code) console.log(`CRASH  exit code ${code} after ${results.length} results`); });
const check = (name, ok, extra = '') => printResult(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra !== '' ? '  -> ' + extra : ''}`);
const errors = [];
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const wait = ms => new Promise(r => setTimeout(r, ms));

const pad = n => String(n).padStart(2, '0');
const local = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const inMin = (m, from = Date.now()) => local(new Date(from + m * 60000));

// permission: granted, default, denied or null (no Notification at all).
// Notifications shown are kept in window.__shown with the time they came.
async function setup({ lang = 'en', theme = 'light', seed = [], notifications = true, permission = 'granted', clock = null,
  viewport = { width: 1280, height: 900 }, mobile = false, ai = null, extra = {} } = {}) {
  const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, locale: 'en-GB', timezoneId: TZ, acceptDownloads: true });
  await context.addInitScript(([lang, theme, seed, notifications, ai, extra]) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.clear();
    localStorage.setItem('tasks', JSON.stringify(seed));
    localStorage.setItem('lang', lang);
    localStorage.setItem('theme', theme);
    localStorage.setItem('tour', 'done');
    if (notifications) localStorage.setItem('notifications', 'true');
    if (ai) localStorage.setItem('ai', ai);
    Object.entries(extra).forEach(([k, v]) => localStorage.setItem(k, v));
  }, [lang, theme, seed, notifications, ai, extra]);
  await context.addInitScript((permission) => {
    window.__shown = [];
    if (permission === null) { delete window.Notification; return; }
    class FakeNotification {
      constructor(title, options = {}) { window.__shown.push({ title, body: options.body, at: Date.now(), tag: options.tag, lang: options.lang }); }
      static requestPermission() { window.__asked = (window.__asked || 0) + 1; FakeNotification.permission = window.__grant || FakeNotification.permission; return Promise.resolve(FakeNotification.permission); }
    }
    FakeNotification.permission = permission;
    window.Notification = FakeNotification;
  }, permission);
  const page = await context.newPage();
  if (clock) await page.clock.install({ time: clock });
  page.on('console', m => { if (m.type() === 'error' && !(m.location().url || '').startsWith(AI_URL)) errors.push(m.text()); });
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(BASE);
  await page.waitForSelector(seed.length ? '.task-row' : '#empty-state');
  if (ai === 'on') await page.waitForFunction(() => typeof aiModalOpened === 'function');
  return { context, page };
}

const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('tasks')));
const optionTexts = (page, sel) => page.$$eval(`${sel} option`, os => os.map(o => o.textContent));
const shown = page => page.evaluate(() => window.__shown);
const toastText = page => page.evaluate(() => document.getElementById('toast').classList.contains('active') ? document.getElementById('toast-message').textContent : '');
const visible = (page, sel) => page.$eval(sel, el => el.checkVisibility()).catch(() => false);
const settle = page => page.evaluate(() => Promise.all(document.getAnimations()
  .filter(a => a.effect && a.effect.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))));
const openAdd = async page => { await page.click('#btn-add'); await page.waitForSelector('#modal-overlay.active'); };
// Tapping a card opens it in the edit form
const openEdit = async (page, id) => {
  await page.click(`.task-row[data-id="${id}"] .task-name`); await page.waitForSelector('#modal-overlay.active'); };
const fillTask = async (page, name, minutesAhead) => {
  await page.fill('#input-name', name);
  await page.evaluate((datetime) => setDeadline(datetime), inMin(minutesAhead));
};
const save = async page => { await page.click('#btn-save'); await wait(250); };
const card = (page, id) => page.$eval(`.task-row[data-id="${id}"]`, el => el.querySelector('.task-reminder')?.textContent.replace(/\s+/g, ' ').trim() ?? null);

// ── Form field, options and plurals ──
if (run('form')) {
  const { context, page } = await setup();
  await openAdd(page);
  const order = await page.evaluate(() => {
    const groups = [...document.querySelectorAll('.modal-body > *')].map(el => el.id || el.className);
    return { deadline: groups.indexOf('form-group deadline'), reminder: groups.indexOf('reminder-group') };
  });
  check('form: the Reminder field sits right under the deadline', order.reminder === order.deadline + 1, JSON.stringify(order));
  check('form: English options', (await optionTexts(page, '#input-reminder')).join('|')
    === 'No reminder|At the deadline|5 minutes before|15 minutes before|30 minutes before|1 hour before|1 day before|Custom…', (await optionTexts(page, '#input-reminder')).join('|'));
  check('form: a new task starts with 15 minutes when no default is set', await page.inputValue('#input-reminder') === '15');
  check('form: the custom row is hidden until Custom is picked', !(await visible(page, '#reminder-custom')));
  await page.selectOption('#input-reminder', 'custom');
  check('form: Custom shows the number and unit, and focuses the number', await visible(page, '#reminder-custom') && await page.evaluate(() => document.activeElement.id) === 'input-reminder-amount');
  const units = async v => { await page.fill('#input-reminder-amount', v); return (await optionTexts(page, '#input-reminder-unit')).join('|'); };
  // The whole reminder spelled out under the number and unit
  const phrase = async (v, unit) => { await page.fill('#input-reminder-amount', v); await page.selectOption('#input-reminder-unit', unit); return page.textContent('#reminder-phrase'); };
  check('form: English unit names', await units('1') === 'minutes|hours|days');
  const en = [await phrase('1', '60'), await phrase('2', '60'), await phrase('90', '1'), await phrase('3', '1440')];
  check('form: the English phrase has the right plural', en.join('|') === '1 hour before|2 hours before|90 minutes before|3 days before', en.join('|'));
  await page.selectOption('#input-reminder', '30');
  await page.evaluate(() => setLanguage('ar'));
  check('form: Arabic options with correct plurals', (await optionTexts(page, '#input-reminder')).join('|')
    === 'بلا تذكير|عند الموعد|قبل 5 دقائق|قبل 15 دقيقة|قبل 30 دقيقة|قبل ساعة|قبل يوم|مخصص…', (await optionTexts(page, '#input-reminder')).join('|'));
  check('form: the chosen option stays through a language switch', await page.inputValue('#input-reminder') === '30');
  await page.selectOption('#input-reminder', 'custom');
  check('form: Arabic unit names', await units('3') === 'دقائق|ساعات|أيام');
  const ar = [];
  for (const unit of ['1', '60', '1440']) for (const n of ['1', '2', '3', '11']) ar.push(await phrase(n, unit));
  check('form: the Arabic phrase uses the plural helper', ar.join('|') === ['قبل دقيقة', 'قبل دقيقتين', 'قبل 3 دقائق', 'قبل 11 دقيقة',
    'قبل ساعة', 'قبل ساعتين', 'قبل 3 ساعات', 'قبل 11 ساعة', 'قبل يوم', 'قبل يومين', 'قبل 3 أيام', 'قبل 11 يومًا'].join('|'), ar.join('|'));
  const row = await page.evaluate(() => {
    const r = el => document.querySelector(el).getBoundingClientRect().left;
    return { amount: r('#input-reminder-amount'), unit: r('#input-reminder-unit') };
  });
  check('form: in Arabic the number comes first from the right', row.amount > row.unit, JSON.stringify(row));
  await page.fill('#input-reminder-amount', '');
  check('form: no phrase while the number is empty', await page.textContent('#reminder-phrase') === '');
  await page.evaluate(() => setLanguage('en'));
  await page.keyboard.press('Escape');

  // Preview line
  await openAdd(page);
  await fillTask(page, 'Preview', 180);
  await page.selectOption('#input-reminder', '30');
  const due = new Date(Date.now() + 180 * 60000);
  const at = new Date(due.getTime() - 30 * 60000);
  const summary = await page.textContent('#deadline-summary');
  const clock = await page.evaluate(([h, m]) => formatClock(h, m), [at.getHours(), at.getMinutes()]);
  check('form: the preview line says when the reminder comes', summary.endsWith(` · Reminder ${clock}`) || at.toDateString() !== due.toDateString(), summary);
  await page.selectOption('#input-reminder', '1440');
  const dayBefore = await page.textContent('#deadline-summary');
  check('form: a reminder on another day shows its date too', /· Reminder \d{1,2} \w{3} \d{4}, /.test(dayBefore), dayBefore);
  await page.selectOption('#input-reminder', 'none');
  check('form: no reminder, nothing about it in the preview', !(await page.textContent('#deadline-summary')).includes('Reminder'));
  await page.keyboard.press('Escape');

  // Default reminder in the menu
  await page.click('#btn-menu');
  check('form: the menu has Default reminder with the same choices', (await optionTexts(page, '#pref-reminder')).join('|')
    === 'No reminder|At the deadline|5 minutes before|15 minutes before|30 minutes before|1 hour before|1 day before' && await page.inputValue('#pref-reminder') === '15');
  await page.selectOption('#pref-reminder', '60');
  await page.click('#btn-close-aside');
  await openAdd(page);
  check('form: new tasks start with the default reminder', await page.inputValue('#input-reminder') === '60' && await page.evaluate(() => localStorage.getItem('defaultReminder')) === '60');
  await page.keyboard.press('Escape');
  await page.reload();
  await page.click('#btn-menu');
  check('form: the default is remembered', await page.inputValue('#pref-reminder') === '60');
  await page.selectOption('#pref-reminder', 'none');
  await page.click('#btn-close-aside');
  await openAdd(page);
  check('form: a default of No reminder starts new tasks with none', await page.inputValue('#input-reminder') === 'none');
  await page.keyboard.press('Escape');
  await context.close();
}

// ── Stored values, cards, old tasks and editing ──
if (run('store')) {
  const old = { id: 'old1', name: 'Old task', datetime: inMin(600), label: 'work', priority: 'medium', completed: false };
  const { context, page } = await setup({ seed: [old] });
  check('store: an old task without the field shows 15 min on its card', await card(page, 'old1') === 'Reminder: 15 min before', await card(page, 'old1'));
  const cases = [['none', null, null], ['0', 0, 'At deadline'], ['5', 5, '5 min before'], ['15', 15, '15 min before'], ['30', 30, '30 min before'],
    ['60', 60, '1 h before'], ['1440', 1440, '1 day before'], [['90', '1'], 90, '90 min before'], [['2', '60'], 120, '2 h before'], [['٣', '1440'], 4320, '3 days before']];
  for (const [choice, minutes, text] of cases) {
    await openAdd(page);
    await fillTask(page, `R ${minutes}`, 6000);
    if (Array.isArray(choice)) {
      await page.selectOption('#input-reminder', 'custom');
      await page.fill('#input-reminder-amount', choice[0]);
      await page.selectOption('#input-reminder-unit', choice[1]);
    } else await page.selectOption('#input-reminder', choice);
    await save(page);
    const task = (await stored(page)).find(x => x.name === `R ${minutes}`);
    const c = await card(page, task.id);
    check(`store: ${JSON.stringify(choice)} is stored as ${minutes} and the card says "${text}"`, task.reminder === minutes
      && Object.keys(task).join() === 'id,name,datetime,label,priority,completed,reminder' && (text === null ? c === null : c === `Reminder: ${text}`), `${task.reminder} ${c}`);
  }
  for (const bad of ['0', '', 'abc', '31']) {
    await openAdd(page);
    await fillTask(page, 'Bad', 600);
    await page.selectOption('#input-reminder', 'custom');
    await page.fill('#input-reminder-amount', bad);
    await page.selectOption('#input-reminder-unit', '1440');
    const before = (await stored(page)).length;
    await page.click('#btn-save');
    await calm(page, 200);
    check(`store: a custom "${bad}" days is refused with a note`, (await stored(page)).length === before && await visible(page, '#reminder-error')
      && await page.$eval('#input-reminder-amount', el => el.getAttribute('aria-invalid') === 'true'));
    await page.keyboard.press('Escape');
  }
  check('store: the old task is untouched in storage', JSON.stringify((await stored(page)).find(x => x.id === 'old1')) === JSON.stringify(old));
  await openEdit(page, 'old1');
  check('store: editing an old task shows 15 minutes', await page.inputValue('#input-reminder') === '15');
  await page.keyboard.press('Escape');
  const r120 = (await stored(page)).find(x => x.reminder === 120);
  await openEdit(page, r120.id);
  check('store: editing a custom reminder shows it as custom', await page.inputValue('#input-reminder') === 'custom'
    && await page.inputValue('#input-reminder-amount') === '2' && await page.inputValue('#input-reminder-unit') === '60');
  await page.selectOption('#input-reminder', '30');
  await save(page);
  const edited = (await stored(page)).find(x => x.id === r120.id);
  check('store: editing changes only the reminder', edited.reminder === 30 && edited.name === r120.name && edited.datetime === r120.datetime && edited.label === r120.label);
  await page.evaluate(() => setLanguage('ar'));
  const ar = await page.$$eval('.task-reminder', els => els.map(el => el.textContent.replace(/\s+/g, ' ').trim()));
  check('store: Arabic cards with correct plurals', ['التذكير: قبل 15 دقيقة', 'التذكير: قبل ساعة', 'التذكير: قبل يوم', 'التذكير: عند الموعد', 'التذكير: قبل 3 أيام', 'التذكير: قبل 5 دقائق'].every(x => ar.includes(x)), ar.join(' | '));
  await openAdd(page);
  await fillTask(page, 'Two hours', 6000);
  await page.selectOption('#input-reminder', 'custom');
  await page.fill('#input-reminder-amount', '2');
  await page.selectOption('#input-reminder-unit', '60');
  await save(page);
  const two = (await stored(page)).find(x => x.name === 'Two hours');
  check('store: a custom 2 hours reads «قبل ساعتين» on its card', await card(page, two.id) === 'التذكير: قبل ساعتين', await card(page, two.id));
  check('store: the card bell is a Lucide icon in the main tint', await page.$eval('.task-reminder svg', el => el.classList.contains('lucide-bell') && getComputedStyle(el).color === 'rgb(46, 31, 107)'));
  await context.close();
}

// ── Engine: each option on a fake clock ──
if (run('engine')) {
  const T0 = new Date('2030-03-10T08:00:00');
  const at = (minutes) => local(new Date(T0.getTime() + minutes * 60000));
  const seed = [
    { id: 'e0', name: 'At deadline', datetime: at(180), label: 'work', priority: 'low', completed: false, reminder: 0 },
    { id: 'e5', name: 'Five', datetime: at(180), label: 'work', priority: 'low', completed: false, reminder: 5 },
    { id: 'e15', name: 'Fifteen', datetime: at(180), label: 'work', priority: 'low', completed: false, reminder: 15 },
    { id: 'e30', name: 'Thirty', datetime: at(180), label: 'work', priority: 'low', completed: false, reminder: 30 },
    { id: 'e60', name: 'Hour', datetime: at(180), label: 'work', priority: 'low', completed: false, reminder: 60 },
    { id: 'e90', name: 'Custom 90', datetime: at(180), label: 'work', priority: 'low', completed: false, reminder: 90 },
    { id: 'e1440', name: 'Day', datetime: at(1600), label: 'work', priority: 'low', completed: false, reminder: 1440 },
    { id: 'eold', name: 'Old', datetime: at(180), label: 'work', priority: 'low', completed: false },
    { id: 'enone', name: 'None', datetime: at(180), label: 'work', priority: 'low', completed: false, reminder: null },
    { id: 'edone', name: 'Done', datetime: at(180), label: 'work', priority: 'low', completed: true, reminder: 30 },
    { id: 'eover', name: 'Overdue', datetime: at(-60), label: 'work', priority: 'low', completed: false, reminder: 30 },
    { id: 'ebad', name: 'Bad value', datetime: at(180), label: 'work', priority: 'low', completed: false, reminder: 'soon' },
  ];
  const { context, page } = await setup({ seed, clock: T0 });
  for (let h = 0; h < 28; h++) await page.clock.runFor(3600 * 1000);
  const list = await shown(page);
  const by = Object.fromEntries(list.map(n => [n.title, n]));
  const due = id => new Date(seed.find(s => s.id === id).datetime).getTime();
  const expect = [['Five', 'e5', 5, 'Due in 5 minutes'], ['Fifteen', 'e15', 15, 'Due in 15 minutes'], ['Thirty', 'e30', 30, 'Due in 30 minutes'],
    ['Hour', 'e60', 60, 'Due in 1 hour'], ['Custom 90', 'e90', 90, 'Due in 90 minutes'], ['Day', 'e1440', 1440, 'Due in 1 day'], ['Old', 'eold', 15, 'Due in 15 minutes'],
    ['Bad value', 'ebad', 15, 'Due in 15 minutes']];
  for (const [title, id, minutes, body] of expect) {
    const n = by[title];
    const off = n ? n.at - (due(id) - minutes * 60000) : null;
    check(`engine: ${title} (${minutes} min) fires on time and says "${body}"`, n && off >= 0 && off <= 1000 && n.body.startsWith(body + ' · '), n ? `${off} ms, ${n.body}` : 'not shown');
  }
  const d0 = by['At deadline'];
  check('engine: At the deadline fires at the deadline itself and says "Due now"', d0 && d0.at >= due('e0') && d0.at - due('e0') <= 1000 && d0.body.startsWith('Due now · '), d0 && `${d0.at - due('e0')} ms after, ${d0.body}`);
  check('engine: no reminder, completed and overdue tasks never notify', !by.None && !by.Done && !by.Overdue);
  check('engine: each reminder comes once', list.length === new Set(list.map(n => n.title)).size && list.length === 9, list.length);
  check('engine: the notification is tagged with the task id', by.Thirty.tag === 'e30');
  await context.close();

  // At the deadline: opened within the grace after it still notifies, later does not
  // Deadlines are whole minutes: the app opens 20 s after 08:00
  const T3 = new Date('2030-03-10T08:00:20');
  const grace = await setup({ clock: T3, seed: [
    { id: 'g1', name: 'Just passed', datetime: '2030-03-10T08:00', label: 'work', priority: 'low', completed: false, reminder: 0 },
    { id: 'g2', name: 'Long passed', datetime: '2030-03-10T07:58', label: 'work', priority: 'low', completed: false, reminder: 0 },
    { id: 'g3', name: 'Thirty passed', datetime: '2030-03-10T08:00', label: 'work', priority: 'low', completed: false, reminder: 30 },
  ] });
  await grace.page.clock.runFor(1000);
  const g = (await shown(grace.page)).map(x => x.title);
  check('engine: the grace after the deadline is only for At the deadline, and only a short one', g.join() === 'Just passed', g.join());
  await grace.context.close();

  // Arabic text, catch-up on opening, and a changed reminder notifying again
  const T1 = new Date('2030-03-10T08:00:00');
  const at1 = m => local(new Date(T1.getTime() + m * 60000));
  const ar = await setup({ lang: 'ar', clock: T1, seed: [
    { id: 'a30', name: 'ثلاثون', datetime: at1(60), label: 'work', priority: 'low', completed: false, reminder: 30 },
    { id: 'a120', name: 'ساعتان', datetime: at1(180), label: 'work', priority: 'low', completed: false, reminder: 120 },
    { id: 'late', name: 'متأخر التذكير', datetime: at1(10), label: 'work', priority: 'low', completed: false, reminder: 30 },
  ] });
  await ar.page.clock.runFor(1000);
  let n = await shown(ar.page);
  check('engine: a reminder that came due while the app was closed shows on opening', n.length === 1 && n[0].title === 'متأخر التذكير' && n[0].body.startsWith('موعدها بعد 10 دقائق · '), JSON.stringify(n));
  await ar.page.clock.runFor(3 * 3600 * 1000);
  n = await shown(ar.page);
  const t = Object.fromEntries(n.map(x => [x.title, x.body]));
  check('engine: Arabic text with plurals ("بعد 30 دقيقة", "بعد ساعتين")', t['ثلاثون']?.startsWith('موعدها بعد 30 دقيقة · ') && t['ساعتان']?.startsWith('موعدها بعد ساعتين · ') && n.every(x => x.lang === 'ar'), JSON.stringify(t));
  await ar.context.close();

  const T2 = new Date('2030-03-10T08:00:00');
  const ed = await setup({ clock: T2, seed: [{ id: 'x', name: 'Change me', datetime: local(new Date(T2.getTime() + 60 * 60000)), label: 'work', priority: 'low', completed: false, reminder: 30 }] });
  await ed.page.clock.runFor(31 * 60000);
  check('engine: the 30 min reminder came', (await shown(ed.page)).length === 1 && await ed.page.evaluate(() => JSON.parse(localStorage.getItem('notifiedIds')).includes('x')));
  await ed.page.reload();
  await ed.page.waitForSelector('.task-row');
  await ed.page.clock.runFor(60000);
  check('engine: a reload does not repeat it', (await shown(ed.page)).length === 0);
  await openEdit(ed.page, 'x');
  await ed.page.selectOption('#input-reminder', '5');
  await save(ed.page);
  check('engine: changing the reminder clears the "already notified" record', !(await ed.page.evaluate(() => JSON.parse(localStorage.getItem('notifiedIds')).includes('x'))));
  await ed.page.clock.runFor(25 * 60000);
  const again = await shown(ed.page);
  check('engine: the new reminder comes at its own time', again.length === 1 && again[0].body.startsWith('Due in 5 minutes'), JSON.stringify(again));
  await openEdit(ed.page, 'x');
  await ed.page.evaluate((d) => setDeadline(d), local(new Date(T2.getTime() + 180 * 60000)));
  await save(ed.page);
  check('engine: changing the deadline clears it too', !(await ed.page.evaluate(() => JSON.parse(localStorage.getItem('notifiedIds')).includes('x'))));
  await ed.context.close();
}

// ── Hints in the form ──
if (run('hints')) {
  const { context, page } = await setup();
  await openAdd(page);
  await fillTask(page, 'Soon', 120);
  await page.selectOption('#input-reminder', '1440');
  check('hints: a reminder time already gone shows a note', await visible(page, '#reminder-passed') && await page.textContent('#reminder-passed') === 'This reminder time has already passed, so it will come as soon as you save.');
  await page.selectOption('#input-reminder', '30');
  check('hints: the note goes when the time is ahead again', !(await visible(page, '#reminder-passed')));
  await page.selectOption('#input-reminder', '1440');
  await save(page);
  const id = (await stored(page)).find(x => x.name === 'Soon').id;
  check('hints: saving it says so in a toast', await toastText(page) === 'Saved. Its reminder time had already passed, so it comes right away.');
  const now = await shown(page);
  check('hints: and the reminder comes right away', now.length === 1 && now[0].title === 'Soon' && now[0].body.startsWith('Due in 2 hours · ') && await page.evaluate((id) => JSON.parse(localStorage.getItem('notifiedIds')).includes(id), id), JSON.stringify(now));
  await openAdd(page);
  await fillTask(page, 'Past task', -60);
  await page.selectOption('#input-reminder', '30');
  check('hints: for a deadline already gone only the deadline note shows', !(await visible(page, '#reminder-passed')) && await visible(page, '#deadline-warning'));
  await page.keyboard.press('Escape');
  check('hints: notifications on, no off note', !(await visible(page, '#reminder-off')));
  await context.close();

  const off = await setup({ notifications: false, permission: 'default' });
  await off.page.evaluate(() => { window.__grant = 'granted'; });
  await openAdd(off.page);
  check('hints: notifications off shows a note with Turn on', await visible(off.page, '#reminder-off') && await off.page.textContent('#reminder-off-text') === 'Notifications are off, so this reminder won’t show.'
    && await off.page.textContent('#btn-reminder-on') === 'Turn on');
  await off.page.selectOption('#input-reminder', 'none');
  check('hints: no reminder, no off note', !(await visible(off.page, '#reminder-off')));
  await off.page.selectOption('#input-reminder', '15');
  await off.page.click('#btn-reminder-on');
  await calm(off.page, 200);
  check('hints: Turn on asks the browser and turns notifications on', await off.page.evaluate(() => window.__asked === 1 && localStorage.getItem('notifications') === 'true')
    && !(await visible(off.page, '#reminder-off')) && await off.page.isChecked('#pref-notifications'));
  check('hints: focus stays in the form', await off.page.evaluate(() => document.activeElement.id) === 'input-reminder');
  await off.page.evaluate(() => setLanguage('ar'));
  await off.page.keyboard.press('Escape');
  await off.context.close();

  const blocked = await setup({ lang: 'ar', notifications: false, permission: 'denied' });
  await openAdd(blocked.page);
  check('hints: blocked notifications say so (Arabic) with How to allow', await blocked.page.textContent('#reminder-off-text') === 'الإشعارات محظورة لهذا الموقع، لذا لن يظهر هذا التذكير.'
    && await blocked.page.textContent('#btn-reminder-on') === 'طريقة السماح');
  await blocked.page.click('#btn-reminder-on');
  await calm(blocked.page, 200);
  check('hints: How to allow explains where, without asking again', (await toastText(blocked.page)).startsWith('لإدارة الإشعارات') && await blocked.page.evaluate(() => !window.__asked));
  await blocked.context.close();

  const none = await setup({ permission: null });
  await openAdd(none.page);
  check('hints: a browser without notifications says so, with no button', await none.page.textContent('#reminder-off-text') === 'This browser can’t show notifications, so this reminder won’t show.'
    && !(await visible(none.page, '#btn-reminder-on')));
  await none.context.close();
}

// ── Backup, restore and export ──
if (run('files')) {
  const seed = [
    { id: 'f1', name: 'Thirty', datetime: inMin(600), label: 'work', priority: 'low', completed: false, reminder: 30 },
    { id: 'f2', name: 'None', datetime: inMin(600), label: 'work', priority: 'low', completed: false, reminder: null },
    { id: 'f3', name: 'Old', datetime: inMin(600), label: 'work', priority: 'low', completed: false },
  ];
  const { context, page } = await setup({ seed });
  await page.click('#btn-menu');
  const [backup] = await Promise.all([page.waitForEvent('download'), page.click('#btn-backup')]);
  const data = JSON.parse(fs.readFileSync(await backup.path(), 'utf8'));
  check('files: the backup keeps each reminder (and leaves old tasks without one)', data[0].reminder === 30 && data[1].reminder === null && !('reminder' in data[2]), JSON.stringify(data.map(x => x.reminder)));
  const restoreFile = OUT + '/restore-reminders.json';
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(restoreFile, JSON.stringify([{ ...seed[0], id: 'g1', reminder: 1440 }, { ...seed[1], id: 'g2' }, { ...seed[2], id: 'g3' }]));
  await page.setInputFiles('#restore-file-input', restoreFile);
  await calm(page, 400);
  const after = await stored(page);
  check('files: restore keeps the reminders as they were', after[0].reminder === 1440 && after[1].reminder === null && !('reminder' in after[2]));
  check('files: restored cards show them', await card(page, 'g1') === 'Reminder: 1 day before' && await card(page, 'g2') === null && await card(page, 'g3') === 'Reminder: 15 min before');
  await page.click('#btn-menu');
  const [report] = await Promise.all([page.waitForEvent('download'), page.click('#btn-export')]);
  const text = fs.readFileSync(await report.path(), 'utf8');
  check('files: the report lists each reminder', text.includes('    Reminder: 1 day before') && text.includes('    Reminder: No reminder') && text.includes('    Reminder: 15 minutes before'));
  await page.evaluate(() => setLanguage('ar'));
  const [reportAr] = await Promise.all([page.waitForEvent('download'), page.click('#btn-export')]);
  const textAr = fs.readFileSync(await reportAr.path(), 'utf8');
  check('files: the Arabic report too', textAr.includes('التذكير:  قبل يوم') && textAr.includes('التذكير:  بلا تذكير') && textAr.includes('التذكير:  قبل 15 دقيقة'));
  await context.close();
}

// ── Quick add fills the reminder (mocked Worker) ──
if (run('quick')) {
  const { context, page } = await setup({ ai: 'on' });
  let answer = { name: 'Gym', date: inMin(1440).slice(0, 10), time: '19:00', label: 'health', priority: null, reminder: 30 };
  await context.route(AI_URL + '/**', route => route.request().method() === 'OPTIONS'
    ? route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type' } })
    : route.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' }, body: JSON.stringify(answer) }));
  // More options: the answer fills the form (Enter adds the task at once)
  const quick = async text => {
    await page.fill('#ai-quick-input', text);
    await page.click('#btn-quick-more');
    await page.waitForSelector('#modal-overlay.active');
  };
  await quick('gym tomorrow 7pm remind me 30 minutes before');
  check('quick: a reminder in the words fills the field', await page.inputValue('#input-reminder') === '30');
  await page.keyboard.press('Escape');
  answer = { ...answer, reminder: 90 };
  await quick('gym remind me 90 minutes before');
  check('quick: an uncommon one becomes a custom reminder', await page.inputValue('#input-reminder') === 'custom' && await page.inputValue('#input-reminder-amount') === '90');
  await page.keyboard.press('Escape');
  answer = { ...answer, reminder: null };
  await quick('gym no reminder');
  check('quick: "no reminder" sets none', await page.inputValue('#input-reminder') === 'none');
  await page.keyboard.press('Escape');
  answer = { name: 'Gym', date: null, time: '19:00', label: 'health', priority: null };
  await quick('gym 7pm');
  check('quick: an answer without a reminder (the old shape) keeps the default', await page.inputValue('#input-reminder') === '15');
  await page.keyboard.press('Escape');
  answer = { ...answer, reminder: 99999 };
  await quick('gym 7pm');
  check('quick: an out-of-range reminder is ignored', await page.inputValue('#input-reminder') === '15');
  await page.keyboard.press('Escape');
  // Enter keeps the answer's reminder on the task it adds
  answer = { name: 'Gym', date: inMin(1440).slice(0, 10), time: '19:00', label: 'health', priority: null, reminder: 30 };
  await page.fill('#ai-quick-input', 'gym tomorrow 7pm remind me 30 minutes before');
  await page.press('#ai-quick-input', 'Enter');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('tasks')).some(t => t.name === 'Gym'));
  const added = await page.evaluate(() => JSON.parse(localStorage.getItem('tasks')).find(t => t.name === 'Gym'));
  check('quick: Enter adds the task with the reminder from the words', added.reminder === 30 && added.datetime.endsWith('T19:00'), JSON.stringify(added));
  await context.close();
}

// ── Looks: contrast, tap targets, phones ──
const CONTRAST = (selectors) => {
  const parse = c => { const n = c.match(/[\d.]+/g).map(Number); return c.startsWith('color(') ? [n[0] * 255, n[1] * 255, n[2] * 255, n[3] ?? 1] : [n[0], n[1], n[2], n[3] ?? 1]; };
  const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const over = (top, base) => [0, 1, 2].map(i => top[i] * top[3] + base[i] * (1 - top[3]));
  const behind = el => {
    const layers = [];
    for (let e = el; e; e = e.parentElement) {
      const bg = parse(getComputedStyle(e).backgroundColor);
      if (bg[3] > 0) { layers.push(bg); if (bg[3] >= 1) break; }
    }
    if (!layers.length || layers[layers.length - 1][3] < 1) return null;
    let base = layers.pop();
    while (layers.length) base = [...over(layers.pop(), base), 1];
    return base;
  };
  const fails = [];
  let checked = 0;
  document.querySelectorAll(selectors).forEach(root => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const el = walker.currentNode.parentElement;
      const text = walker.currentNode.textContent.trim();
      if (!text || !el.checkVisibility() || el.closest('.sr-only, option')) continue;
      const cs = getComputedStyle(el);
      const bg = behind(el);
      if (!bg) continue;
      const color = parse(cs.color);
      const k = ratio(color[3] < 1 ? over(color, bg) : color, bg);
      checked++;
      if (k < 4.5) fails.push(`${el.className || el.tagName} "${text.slice(0, 20)}" ${k.toFixed(2)}`);
    }
  });
  return { fails, checked };
};

if (run('looks')) {
  for (const theme of ['light', 'dark']) {
    for (const lang of ['en', 'ar']) {
      const tag = `${theme}/${lang}`;
      const seed = [
        { id: 'l1', name: 'Done one', datetime: inMin(600), label: 'work', priority: 'low', completed: true, reminder: 30 },
        { id: 'l2', name: 'Open one', datetime: inMin(600), label: 'work', priority: 'low', completed: false, reminder: 60 },
      ];
      const { context, page } = await setup({ theme, lang, seed, notifications: false, permission: 'default', viewport: { width: 375, height: 740 }, mobile: true });
      const cards = await page.evaluate(CONTRAST, '.task-reminder');
      await openAdd(page);
      await fillTask(page, 'Look', 60);
      await page.selectOption('#input-reminder', '1440');
      await page.selectOption('#input-reminder', 'custom');
      await page.fill('#input-reminder-amount', '0');
      await page.click('#btn-save');
      await page.fill('#input-reminder-amount', '2');
      await page.selectOption('#input-reminder-unit', '1440');
      await settle(page);
      const form = await page.evaluate(CONTRAST, '#reminder-group');
      const fails = [...cards.fails, ...form.fails];
      check(`looks ${tag}: reminder text meets AA (cards, notes, button)`, fails.length === 0 && cards.checked > 0 && form.checked >= 3, fails.join('; ') || `${cards.checked}+${form.checked} texts`);
      const small = await page.evaluate(() => ['#input-reminder', '#input-reminder-amount', '#input-reminder-unit', '#btn-reminder-on']
        .map(sel => document.querySelector(sel)).filter(el => el.getClientRects().length)
        .map(el => ({ id: el.id, h: Math.round(el.getBoundingClientRect().height), w: Math.round(el.getBoundingClientRect().width) })).filter(x => x.h < 44 || x.w < 44));
      check(`looks ${tag}: reminder controls are at least 44 px`, small.length === 0, JSON.stringify(small));
      const overflow = await page.$eval('.modal', el => el.scrollWidth - el.clientWidth);
      check(`looks ${tag}: the form fits the phone width`, overflow <= 0, overflow);
      await context.close();
    }
  }
}

// ── Screenshots (saved, a few looked at) ──
if (run('shots')) {
  for (const [lang, theme] of [['en', 'light'], ['ar', 'dark']]) {
    const seed = [{ id: 's1', name: lang === 'ar' ? 'تسليم التقرير' : 'Submit report', datetime: inMin(600), label: 'university', priority: 'high', completed: false, reminder: 30 },
      { id: 's2', name: lang === 'ar' ? 'النادي' : 'Gym', datetime: inMin(1500), label: 'health', priority: 'low', completed: false, reminder: 1440 }];
    const { context, page } = await setup({ lang, theme, seed, notifications: false, permission: 'default', viewport: { width: 390, height: 844 }, mobile: true });
    await settle(page);
    await page.screenshot({ path: `${SHOTS}/phone-${lang}-${theme}-cards.png` });
    await openAdd(page);
    await fillTask(page, lang === 'ar' ? 'مهمة' : 'Task', 300);
    await page.selectOption('#input-reminder', 'custom');
    await page.fill('#input-reminder-amount', '2');
    await page.selectOption('#input-reminder-unit', '60');
    await page.$eval('#reminder-group', el => el.scrollIntoView({ block: 'center' }));
    await settle(page);
    await page.screenshot({ path: `${SHOTS}/phone-${lang}-${theme}-form.png` });
    await context.close();
  }
  check('shots: saved', true, SHOTS);
}

check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
await browser.close();
const failed = results.filter(r => r.startsWith('FAIL')).length;
console.log(`\n${failed} failed of ${results.length}`);
process.exit(failed ? 1 : 0);
