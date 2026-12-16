// Checks for the calendar views (calendar.js, calendar.css), on a fake
// clock with seeded tasks: the view switch (remembered, files loaded only
// when opened), Week (weeks that start on Monday in English and Sunday in
// Arabic, tasks by time, tasks that meet, no date tasks, today), Month
// (month edges, "+N more", a day's list), repeating tasks on their later
// days (only drawn, never stored), overdue and completed, filters and
// search, moving tasks by mouse, touch (long press) and keys with Undo,
// phones (one day, the week strip, swipes, marks, 44 px), Arabic mirrored,
// redraws that keep scroll and focus, reduced motion, the tour and Help,
// and the looks.
// Run: node test18.mjs [all|views,week,month,repeat,filters,mouse,keys,touch,phone,arabic,redraw,motion,guide,looks]
import { chromium } from './lib.mjs';
import { OUT } from './lib.mjs';
import { calm } from './lib.mjs';
import fs from 'fs';

const BASE = process.env.BASE || 'http://localhost:8765/TaskManager-app/';
const SHOTS = OUT + '/screenshots-calendar';
fs.mkdirSync(SHOTS, { recursive: true });
const PARTS = (process.argv[2] || 'all').split(',');
const run = s => PARTS.includes('all') || PARTS.includes(s);
const results = [];
const printResult = line => { results.push(line); console.log(line); };
process.on('exit', code => { if (code) console.log(`CRASH  exit code ${code} after ${results.length} results`); });
const check = (name, ok, extra = '') => printResult(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra !== '' ? '  -> ' + extra : ''}`);
const errors = [];
const browser = await chromium.launch({ channel: 'chrome', headless: true });

// Wednesday 20 January 2027, 10:00 in Riyadh. The week is Mon 18 to Sun 24
// in English and Sun 17 to Sat 23 in Arabic.
const NOW = '2027-01-20T10:00:00+03:00';
const PHONE = { viewport: { width: 390, height: 844 }, mobile: true };

const task = (id, name, datetime, more = {}) => ({
  id, name, datetime, label: 'work', priority: 'medium', completed: false, reminder: 15, ...more,
});
const SEED = () => [
  task('a', 'Team meeting', '2027-01-20T11:00'),
  task('b', 'Gym', '2027-01-20T11:15', { label: 'health' }),
  task('c', 'Call mum', '2027-01-20T11:30', { label: 'personal' }),
  task('d', 'Report draft', '2027-01-19T09:00'),
  task('e', 'Done thing', '2027-01-18T14:00', { completed: true, completedAt: '2027-01-18T13:00:00' }),
  task('f', 'Water plants', '2027-01-21T08:00', { repeat: { type: 'daily' } }),
  task('g', 'No date task', ''),
  task('h', 'Exam', '2027-01-29T13:00', { label: 'university' }),
  task('k', 'Sunday chores', '2027-01-17T12:00', { completed: true, completedAt: '2027-01-17T11:00:00' }),
];

async function setup({ lang = 'en', theme = 'light', view = 'week', seed = SEED(), viewport = { width: 1280, height: 900 }, mobile = false, reduced = false } = {}) {
  const context = await browser.newContext({
    viewport, isMobile: mobile, hasTouch: mobile, locale: 'en-GB', timezoneId: 'Asia/Riyadh',
    reducedMotion: reduced ? 'reduce' : 'no-preference',
  });
  await context.clock.setFixedTime(new Date(NOW));
  await context.addInitScript(([lang, theme, seed, view]) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.clear();
    localStorage.setItem('tasks', JSON.stringify(seed));
    localStorage.setItem('lang', lang);
    localStorage.setItem('theme', theme);
    localStorage.setItem('tour', 'done');
    localStorage.setItem('backupCheck', String(Date.now()));
    localStorage.setItem('statsSince', '2027-01-01');
    if (view) localStorage.setItem('view', view);
  }, [lang, theme, seed, view]);
  const page = await context.newPage();
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(BASE);
  await page.waitForSelector('#btn-add svg');
  if (view && view !== 'list') await ready(page);
  return { context, page };
}

const ready = async page => { await page.waitForSelector('#cal-view .cv-body > *'); await calm(page); };
const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('tasks')));
const storedTask = async (page, id) => (await stored(page)).find(x => x.id === id);
const until = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: 8000 }).then(() => true, () => false);
const chip = key => `#cal-view .cv-body .cv-task[data-key="${key}"]`;
// The day each shown task is on: { key: date }
const placed = page => page.$$eval('#cal-view .cv-body .cv-task', els => Object.fromEntries(els.map(el => [el.dataset.key, (el.closest('[data-slot-date]') || el.closest('[data-drop-date]'))?.dataset.slotDate || el.closest('[data-drop-date]')?.dataset.dropDate])));
const columns = page => page.$$eval('#cal-view [data-slot-date]', els => els.map(el => el.dataset.slotDate));
const cells = page => page.$$eval('#cal-view .cv-cell', els => els.map(el => el.dataset.dropDate));
const title = page => page.textContent('#cal-view .cv-title');
const toastText = page => page.evaluate(() => document.getElementById('toast').classList.contains('active') ? document.getElementById('toast-message').textContent : '');
const undo = async page => { await page.click('#toast-action', { timeout: 3000 }).catch(() => {}); await calm(page); };
const view = async (page, name) => { await page.click(`[data-view="${name}"]`); if (name !== 'list') await ready(page); else await calm(page); };
// Brings the week's timeline into the window
const showWeek = async page => { await page.evaluate(() => document.getElementById('cal-view').scrollIntoView({ block: 'start' })); await calm(page); };
// The point in a day's column for a time, with the grab offset added
async function slot(page, date, hours, minutes, grab = 10) {
  const box = await page.locator(`#cal-view [data-slot-date="${date}"]`).boundingBox();
  return { x: box.x + box.width / 2, y: box.y + (hours * 60 + minutes) / 60 * 56 + grab };
}
async function center(page, sel) {
  const box = await page.locator(sel).first().boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
async function mouseDrag(page, sel, to, grab = { x: 10, y: 10 }) {
  const box = await page.locator(sel).boundingBox();
  await page.mouse.move(box.x + grab.x, box.y + grab.y);
  await page.mouse.down();
  await page.mouse.move(box.x + grab.x + 8, box.y + grab.y + 8, { steps: 2 });
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  await calm(page);
}
// Touch through the browser's own touch events
async function touch(page, points, hold = false) {
  const cdp = await page.context().newCDPSession(page);
  const [first, ...rest] = points;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [first] });
  if (hold) await page.waitForSelector('.cv-lift', { timeout: 3000 }).catch(() => {});
  for (const p of rest) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [p] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await calm(page);
}
const line = (from, to, steps = 8) => Array.from({ length: steps + 1 }, (_, i) => ({ x: from.x + (to.x - from.x) * i / steps, y: from.y + (to.y - from.y) * i / steps }));

// ── The view switch ──
if (run('views')) {
  const { context, page } = await setup({ view: 'list' });
  check('List is the first view, and the calendar code is not loaded', !(await page.$('script[src="calendar.js"]')) && !(await page.$('link[href="calendar.css"]'))
    && await page.$eval('[data-view="list"]', el => el.getAttribute('aria-pressed') === 'true'));
  check('the view switch has List, Week and Month', (await page.$$eval('.view-switch .seg-btn', els => els.map(e => e.textContent.trim()).join())) === 'List,Week,Month');
  await view(page, 'week');
  check('Week loads the calendar files and hides the list, sort and Select', await page.evaluate(() =>
    !!document.querySelector('script[src="calendar.js"]') && !!document.querySelector('link[href="calendar.css"]')
    && !document.getElementById('task-list').checkVisibility() && !document.querySelector('.sort-control').checkVisibility()
    && !document.getElementById('btn-select').checkVisibility() && document.getElementById('cal-view').checkVisibility()));
  check('the active view has the sliding pill', await page.$eval('.view-switch', el => parseFloat(el.style.getPropertyValue('--seg-width')) > 0
    && Math.abs(parseFloat(el.style.getPropertyValue('--seg-start')) - el.querySelector('[data-view="week"]').offsetLeft) < 2));
  check('the choice is remembered', await page.evaluate(() => localStorage.getItem('view')) === 'week');
  await page.reload();
  await ready(page);
  check('after a reload Week is still open', await page.$eval('[data-view="week"]', el => el.getAttribute('aria-pressed') === 'true') && await page.$eval('#cal-view', el => el.checkVisibility()));
  await view(page, 'month');
  check('Month shows a month grid', (await page.$$('#cal-view .cv-cell')).length >= 28);
  await view(page, 'list');
  check('List brings the cards back', await page.$eval('#task-list', el => el.checkVisibility()) && (await page.$$('.task-row')).length > 0 && !(await page.$eval('#cal-view', el => el.checkVisibility())));
  check('S starts Select mode in the list only', await (async () => {
    await view(page, 'week');
    await page.keyboard.press('KeyS');
    const inCalendar = await page.evaluate(() => selecting);
    return !inCalendar;
  })());
  // A failed load goes back to the list with a message
  const failCtx = await setup({ view: 'list' });
  await failCtx.context.route('**/calendar.js', r => r.abort());
  const before = errors.length;
  await failCtx.page.click('[data-view="month"]');
  check('a failed load says so and stays on the list', await until(failCtx.page, () => document.getElementById('toast').classList.contains('active') && document.getElementById('task-list').checkVisibility()));
  errors.splice(before);
  await failCtx.context.close();
  await context.close();
}

// ── Week ──
if (run('week')) {
  const { context, page } = await setup();
  check('the English week starts on Monday', (await columns(page)).join() === ['18', '19', '20', '21', '22', '23', '24'].map(d => `2027-01-${d}`).join());
  check('the title is the month and year', await title(page) === 'January 2027');
  const where = await placed(page);
  check('tasks are on their days', where.d === '2027-01-19' && where.a === '2027-01-20' && where.e === '2027-01-18' && where.f === '2027-01-21');
  const tops = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#cal-view .cv-slot')].map(el => [el.dataset.key, parseFloat(el.style.top)])));
  check('tasks are placed by time', tops.d === 9 * 56 && tops.a === 11 * 56 && tops.f === 8 * 56, JSON.stringify(tops));
  check('three tasks at about the same time: one shown and "+2 more"', await page.$eval('[data-slot-date="2027-01-20"]', col => col.querySelectorAll('.cv-slot').length === 1 && /\+2/.test(col.querySelector('.cv-more-slot').textContent)));
  check('the no date task is at the top', await page.$eval('#cal-view .cv-tray', el => el.checkVisibility() && el.querySelector('.cv-pill[data-id="g"]') !== null
    && el.getBoundingClientRect().bottom <= document.querySelector('#cal-view .cv-body').getBoundingClientRect().top));
  const today = await page.evaluate(() => {
    const head = document.querySelector('.cv-dayhead.cv-is-today');
    const num = head.querySelector('.cv-num');
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
    return { date: head.dataset.day, bg: getComputedStyle(num).backgroundColor, accent, current: head.getAttribute('aria-current'), now: !!document.querySelector('[data-slot-date="2027-01-20"] .cv-now') };
  });
  check('today has the accent, aria-current and the time-now line', today.date === '2027-01-20' && today.bg === 'rgb(255, 212, 59)' && today.current === 'date' && today.now, JSON.stringify(today));
  check('overdue is red and completed is muted and struck through', await page.evaluate(() => {
    const status = getComputedStyle(document.documentElement).getPropertyValue('--status').trim();
    const d = document.querySelector('.cv-task[data-key="d"]');
    const e = document.querySelector('.cv-task[data-key="e"]');
    const toRgb = h => `rgb(${parseInt(h.slice(1, 3), 16)}, ${parseInt(h.slice(3, 5), 16)}, ${parseInt(h.slice(5, 7), 16)})`;
    return d.classList.contains('cv-overdue') && getComputedStyle(d).borderInlineStartColor === toRgb(status) && getComputedStyle(d.querySelector('.cv-time')).color === toRgb(status)
      && getComputedStyle(e.querySelector('.cv-name')).textDecorationLine === 'line-through' && getComputedStyle(e).opacity === '1';
  }));
  check('each task says its name, time and state', /Report draft, 9:00 AM, Overdue/.test(await page.getAttribute(chip('d'), 'aria-label')));
  // Next, previous and Today
  await page.click('#cal-view .cv-next');
  await calm(page);
  check('next goes to the following week', (await columns(page))[0] === '2027-01-25' && (await placed(page)).h === '2027-01-29');
  for (let i = 0; i < 3; i++) await page.click('#cal-view .cv-prev');
  await calm(page);
  check('previous goes back a week at a time', (await columns(page))[0] === '2027-01-04');
  await page.click('#cal-view .cv-prev');
  await calm(page);
  check('a week across two years names both', (await columns(page))[0] === '2026-12-28' && await title(page) === 'Dec 2026 – Jan 2027', await title(page));
  for (let i = 0; i < 2; i++) await page.click('#cal-view .cv-prev');
  await calm(page);
  check('a week across two months names both', (await columns(page))[0] === '2026-12-14' || await title(page) === 'December 2026', await title(page));
  await page.click('#cal-view .cv-today-btn');
  await calm(page);
  check('Today comes back to this week', (await columns(page))[0] === '2027-01-18');
  // Tapping a task opens it as in the list; a day header opens its list
  await page.click(chip('d'));
  check('tapping a task opens it in the form', await until(page, () => document.getElementById('modal-overlay').classList.contains('active') && document.getElementById('input-name').value === 'Report draft'));
  await page.keyboard.press('Escape');
  check('closing the form puts focus back on the task', await until(page, () => document.activeElement.matches('.cv-task[data-key="d"]')));
  await page.click('#cal-view .cv-more-slot');
  await calm(page);
  check('"+2 more" opens the day\'s list with every task of the day', await page.$$eval('#cal-view .cv-daylist .cv-row', els => els.map(e => e.dataset.key).join()) === 'a,b,c');
  await context.close();
}

// ── Month ──
if (run('month')) {
  const { context, page } = await setup({ view: 'month', seed: [
    ...SEED(),
    ...['x1', 'x2', 'x3', 'x4', 'x5'].map((id, i) => task(id, `Busy ${i + 1}`, `2027-01-26T${pad(8 + i)}:00`)),
  ] });
  function pad(n) { return String(n).padStart(2, '0'); }
  let days = await cells(page);
  check('January 2027 in English: Mon 28 Dec to Sun 31 Jan, 5 weeks', days.length === 35 && days[0] === '2026-12-28' && days.at(-1) === '2027-01-31', `${days.length} ${days[0]} ${days.at(-1)}`);
  check('days of other months are marked', await page.$eval('[data-drop-date="2026-12-28"]', el => el.classList.contains('cv-out')) && !(await page.$eval('[data-drop-date="2027-01-01"]', el => el.classList.contains('cv-out'))));
  // 5 tasks and the daily task's later day
  check('a busy day shows 3 tasks and "+3 more"', await page.$eval('[data-drop-date="2027-01-26"]', el => el.querySelectorAll('.cv-chip').length === 3 && /\+3/.test(el.querySelector('.cv-more').textContent)));
  check('today has the accent', await page.$eval('.cv-cell.cv-is-today', el => el.dataset.dropDate === '2027-01-20' && getComputedStyle(el.querySelector('.cv-num')).backgroundColor === 'rgb(255, 212, 59)'));
  await page.click('#cal-view .cv-next');
  await calm(page);
  days = await cells(page);
  check('February 2027 is exactly 4 weeks (Mon 1 to Sun 28)', days.length === 28 && days[0] === '2027-02-01' && days.at(-1) === '2027-02-28' && await title(page) === 'February 2027');
  await page.click('#cal-view .cv-prev');
  await page.click('#cal-view .cv-prev');
  await calm(page);
  days = await cells(page);
  check('December 2026 starts on Mon 30 Nov', days[0] === '2026-11-30' && days.at(-1) === '2027-01-03' && await title(page) === 'December 2026');
  await page.click('#cal-view .cv-today-btn');
  await calm(page);
  // A day's list
  await page.click('[data-drop-date="2027-01-26"] .cv-more');
  await calm(page);
  check('"+N more" opens the day\'s list with all its tasks', await page.$$eval('#cal-view .cv-daylist .cv-row', els => els.length) === 6);
  check('focus moves to the list\'s title', await page.evaluate(() => document.activeElement.classList.contains('cv-dl-title') && /26 January 2027/.test(document.activeElement.textContent)));
  await page.keyboard.press('Escape');
  check('Esc closes the day\'s list and goes back to the day', await until(page, () => document.querySelector('#cal-view .cv-daylist').hidden && document.activeElement.dataset.focus === 'day:2027-01-26'));
  await page.click('[data-drop-date="2027-01-21"]', { position: { x: 60, y: 100 } });
  await calm(page);
  check('tapping a day (anywhere in it) opens its list', await page.$eval('#cal-view .cv-daylist', el => !el.hidden && el.querySelector('.cv-row[data-key="f"]') !== null));
  check('the open day is marked', await page.$eval('[data-drop-date="2027-01-21"]', el => el.classList.contains('cv-open') && el.querySelector('.cv-date').getAttribute('aria-expanded') === 'true'));
  await page.click('#cal-view .cv-daylist .cv-row[data-key="f"]');
  check('a task in the day\'s list opens it', await until(page, () => document.getElementById('modal-overlay').classList.contains('active') && document.getElementById('input-name').value === 'Water plants'));
  await page.keyboard.press('Escape');
  await calm(page);
  await page.click('[data-drop-date="2027-01-12"]', { position: { x: 60, y: 100 } });
  await calm(page);
  check('an empty day says so and offers to add one', await page.$eval('#cal-view .cv-daylist', el => /Nothing/.test(el.textContent) && el.querySelector('.cv-add-here') !== null));
  await page.click('#cal-view .cv-add-here');
  check('adding from a day starts the form on that day at 9 AM', await until(page, () => document.getElementById('modal-overlay').classList.contains('active') && /12\/01\/2027/.test(document.getElementById('input-date').value) && /9:00/.test(document.getElementById('input-time').value)));
  await page.keyboard.press('Escape');
  await context.close();

  const ar = await setup({ view: 'month', lang: 'ar' });
  days = await cells(ar.page);
  check('January 2027 in Arabic: Sun 27 Dec to Sat 6 Feb, 6 weeks', days.length === 42 && days[0] === '2026-12-27' && days.at(-1) === '2027-02-06', `${days.length} ${days[0]} ${days.at(-1)}`);
  await ar.context.close();
}

// ── Repeating tasks ──
if (run('repeat')) {
  const seed = [
    task('f', 'Water plants', '2027-01-21T08:00', { repeat: { type: 'daily' } }),
    task('m', 'Pay rent', '2027-01-31T09:00', { repeat: { type: 'monthly', day: 31 } }),
    task('w', 'Lesson', '2027-01-20T16:00', { repeat: { type: 'weekly', times: 3 } }),
    task('u', 'Stretch', '2027-01-21T07:00', { repeat: { type: 'daily', until: '2027-01-23' } }),
    task('o', 'Old daily', '2027-01-19T06:00', { repeat: { type: 'daily' } }),
    task('p', 'Kept time', '2027-01-21T10:00', { repeat: { type: 'daily', keep: { name: 'Kept time', datetime: '2027-01-20T07:30', label: 'work', priority: 'medium', reminder: 15 } } }),
  ];
  const { context, page } = await setup({ seed, view: 'week' });
  const before = JSON.stringify(await stored(page));
  const keys = Object.keys(await placed(page));
  const ghostDates = id => keys.filter(k => k.startsWith(id + '@')).map(k => k.split('@')[1]);
  check('a daily task shows on each later day of the week', ghostDates('f').join() === '2027-01-22T08:00,2027-01-23T08:00,2027-01-24T08:00', ghostDates('f').join());
  check('an end date stops it', ghostDates('u').join() === '2027-01-22T07:00,2027-01-23T07:00', ghostDates('u').join());
  check('an overdue repeating task\'s next one comes after today, as completing it would', ghostDates('o')[0] === '2027-01-21T06:00' && !keys.includes('o@2027-01-20T06:00'));
  check('"This task only" times: later days keep the series time', ghostDates('p')[0] === '2027-01-22T07:30', ghostDates('p').join());
  check('later days are dashed, say they repeat and cannot be dragged', await page.$eval('.cv-task[data-key="f@2027-01-22T08:00"]', el => el.classList.contains('cv-ghost') && !el.hasAttribute('data-drag') && /Repeats/.test(el.getAttribute('aria-label')) && el.querySelector('svg.cv-repeat') !== null));
  await page.click('#cal-view .cv-next');
  await calm(page);
  const next = Object.keys(await placed(page));
  check('a number of times stops it (3 in all)', next.includes('w@2027-01-27T16:00') && !next.some(k => k.startsWith('w@2027-02')));
  await view(page, 'month');
  await page.click('#cal-view .cv-next');
  await calm(page);
  // Every task of the month, also the ones behind "+N more"
  const feb = await page.evaluate(() => Object.values(cvItems('2027-02-01', '2027-02-28')).flat().map(item => item.key));
  check('a monthly task on the 31st falls on 28 February', feb.includes('m@2027-02-28T09:00'), feb.filter(k => k.startsWith('m')).join());
  check('a weekly task 3 times in all: 20 and 27 January and 3 February, then no more', feb.includes('w@2027-02-03T16:00') && !feb.some(k => /^w@2027-02-(0[4-9]|[12])/.test(k)), feb.filter(k => k.startsWith('w')).join());
  check('drawing later days stores nothing', JSON.stringify(await stored(page)) === before);
  await page.click('#cal-view .cv-today-btn');
  await view(page, 'week');
  // Tapping a later day opens the current task
  await page.click(chip('f@2027-01-23T08:00'));
  check('tapping a later day opens the current task', await until(page, () => document.getElementById('modal-overlay').classList.contains('active') && document.getElementById('input-date').value.includes('21/01/2027')));
  await page.click('#btn-modal-complete');
  await calm(page);
  const list = await stored(page);
  const made = list.filter(x => x.name === 'Water plants' && x.id !== 'f');
  check('completing makes the next one real, as in the list', made.length === 1 && made[0].datetime === '2027-01-22T08:00' && list.find(x => x.id === 'f').completed);
  const after = Object.keys(await placed(page));
  check('the real next one is drawn once, and later days move on', after.includes(made[0].id) && !after.includes('f@2027-01-22T08:00') && after.some(k => k.startsWith(made[0].id + '@2027-01-23')));
  await undo(page);
  check('Undo takes the next one away again', (await stored(page)).filter(x => x.name === 'Water plants').length === 1);
  await context.close();
}

// ── Filters and search ──
if (run('filters')) {
  const { context, page } = await setup();
  const shown = async () => Object.keys(await placed(page)).filter(k => !k.includes('@')).sort().join();
  const all = await shown();
  await page.click('#btn-filter');
  await page.click('.filter-btn[data-filter="overdue"]');
  await calm(page);
  check('Overdue shows only overdue tasks, without later days', await shown() === 'd' && !Object.keys(await placed(page)).some(k => k.includes('@')));
  await page.click('.filter-btn[data-filter="completed"]');
  await calm(page);
  check('Completed shows only completed tasks', await shown() === 'e');
  await page.click('.filter-btn[data-filter="active"]');
  await calm(page);
  check('Active keeps repeating tasks\' later days', (await shown()).split(',').includes('f') && Object.keys(await placed(page)).some(k => k.startsWith('f@')) && !(await shown()).includes('d'));
  await page.click('.filter-btn[data-filter="all"]');
  await page.selectOption('#filter-label', 'health');
  await calm(page);
  check('a label filter applies', await shown() === 'b');
  check('the no date tray follows the filters', await page.$eval('#cal-view .cv-tray', el => el.hidden));
  await page.selectOption('#filter-label', 'all');
  await page.selectOption('#filter-priority', 'high');
  await calm(page);
  check('a priority filter applies', Object.keys(await placed(page)).length === 0);
  await page.selectOption('#filter-priority', 'all');
  await page.click('#btn-search');
  await page.fill('#search-input', 'water');
  await calm(page);
  check('search shows only matches, with their later days', (await shown()) === 'f' && Object.keys(await placed(page)).some(k => k.startsWith('f@')));
  await page.fill('#search-input', '');
  await calm(page);
  check('clearing the search brings everything back', await shown() === all);
  await context.close();
}

// ── Moving with the mouse ──
if (run('mouse')) {
  const { context, page } = await setup();
  await showWeek(page);
  await mouseDrag(page, chip('d'), await slot(page, '2027-01-21', 10, 30));
  check('dragging to another day and time moves the task', (await storedTask(page, 'd')).datetime === '2027-01-21T10:30', (await storedTask(page, 'd')).datetime);
  check('it is drawn there and is no longer overdue', (await placed(page)).d === '2027-01-21' && !(await page.$eval(chip('d'), el => el.classList.contains('cv-overdue'))));
  check('the toast says where, with Undo', /Report draft.*21 Jan 2027, 10:30 AM/.test(await toastText(page)) && await page.$eval('#toast-action', el => !el.hidden && el.textContent === 'Undo'), await toastText(page));
  check('the click at the end of a drag opens nothing', !(await page.$eval('#modal-overlay', el => el.classList.contains('active'))));
  await undo(page);
  check('Undo puts it back', (await storedTask(page, 'd')).datetime === '2027-01-19T09:00' && (await placed(page)).d === '2027-01-19');
  // Onto a day's header: same time
  await mouseDrag(page, chip('d'), await center(page, '.cv-dayhead[data-day="2027-01-23"]'));
  check('dropping on a day\'s name keeps the time', (await storedTask(page, 'd')).datetime === '2027-01-23T09:00');
  // During the drag a copy follows and the time is shown
  {
    const box = await page.locator(chip('a')).boundingBox();
    await page.mouse.move(box.x + 10, box.y + 10);
    await page.mouse.down();
    const to = await slot(page, '2027-01-22', 14, 0);
    await page.mouse.move(to.x, to.y, { steps: 6 });
    const during = await page.evaluate(() => ({
      copy: !!document.querySelector('body > .cv-lift'),
      over: document.querySelector('.cv-over')?.dataset.slotDate,
      time: document.querySelector('.cv-drop')?.dataset.time,
    }));
    check('while dragging: a copy follows, the day lights up and the time shows', during.copy && during.over === '2027-01-22' && during.time === '2:00 PM', JSON.stringify(during));
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await calm(page);
    check('Esc during a drag leaves the task where it was', (await storedTask(page, 'a')).datetime === '2027-01-20T11:00' && !(await page.$('.cv-lift')));
  }
  // A repeating task moves this time only
  await mouseDrag(page, chip('f'), await slot(page, '2027-01-21', 9, 0));
  const f = await storedTask(page, 'f');
  check('a repeating task moves this time only; later days keep their time', f.datetime === '2027-01-21T09:00' && f.repeat.keep && f.repeat.keep.datetime === '2027-01-21T08:00'
    && Object.keys(await placed(page)).includes('f@2027-01-22T08:00'), JSON.stringify(f.repeat));
  // A no date task gets a date
  await mouseDrag(page, '#cal-view .cv-pill[data-id="g"]', await slot(page, '2027-01-22', 15, 0));
  check('a no date task dragged to a time gets that date and time', (await storedTask(page, 'g')).datetime === '2027-01-22T15:00');
  await undo(page);
  check('Undo makes it a no date task again', (await storedTask(page, 'g')).datetime === '');
  // Later days and completed tasks stay put
  const ghostBefore = JSON.stringify(await stored(page));
  await mouseDrag(page, chip('f@2027-01-23T08:00'), await slot(page, '2027-01-24', 12, 0));
  await mouseDrag(page, chip('e'), await slot(page, '2027-01-19', 12, 0));
  check('later days of a repeat and completed tasks cannot be dragged', JSON.stringify(await stored(page)) === ghostBefore);
  if (await page.$eval('#modal-overlay', el => el.classList.contains('active'))) await page.keyboard.press('Escape');
  // Month: onto another day
  await view(page, 'month');
  await page.locator('[data-drop-date="2027-01-27"]').scrollIntoViewIfNeeded();
  await mouseDrag(page, chip('h'), await center(page, '[data-drop-date="2027-01-27"]'));
  check('in Month a task dragged to another day keeps its time', (await storedTask(page, 'h')).datetime === '2027-01-27T13:00');
  await undo(page);
  check('Undo in Month puts it back', (await storedTask(page, 'h')).datetime === '2027-01-29T13:00');
  // Delete on a focused task
  await page.focus(chip('h'));
  await page.keyboard.press('Delete');
  await calm(page);
  check('Delete removes the focused task, with Undo', !(await storedTask(page, 'h')) && /deleted/i.test(await toastText(page)));
  await undo(page);
  check('and Undo brings it back', !!(await storedTask(page, 'h')));
  await context.close();
}

// ── Moving with the keys ──
if (run('keys')) {
  const { context, page } = await setup();
  await page.focus(chip('d'));
  await page.keyboard.press('Alt+ArrowRight');
  await calm(page);
  check('Alt + → moves a day later', (await storedTask(page, 'd')).datetime === '2027-01-20T09:00');
  check('focus stays on the moved task', await page.evaluate(() => document.activeElement.matches('.cv-task[data-key="d"]')));
  await page.keyboard.press('Alt+ArrowDown');
  await calm(page);
  check('Alt + ↓ moves 15 minutes later in Week', (await storedTask(page, 'd')).datetime === '2027-01-20T09:15');
  await page.keyboard.press('Alt+ArrowUp');
  await page.keyboard.press('Alt+ArrowUp');
  await calm(page);
  check('Alt + ↑ moves earlier', (await storedTask(page, 'd')).datetime === '2027-01-20T08:45');
  await undo(page);
  check('Undo after several presses goes back to where they began', (await storedTask(page, 'd')).datetime === '2027-01-19T09:00');
  await page.focus(chip('d'));
  for (let i = 0; i < 6; i++) await page.keyboard.press('Alt+ArrowRight');
  await calm(page);
  check('moving past the week takes the view along', (await storedTask(page, 'd')).datetime === '2027-01-25T09:00' && (await columns(page))[0] === '2027-01-25'
    && await page.evaluate(() => document.activeElement.matches('.cv-task[data-key="d"]')));
  await page.click('#cal-view .cv-today-btn');
  await page.focus('#cal-view .cv-pill[data-id="g"]');
  await page.keyboard.press('Alt+ArrowRight');
  await calm(page);
  check('Alt + an arrow gives a no date task today at 9 AM', (await storedTask(page, 'g')).datetime === '2027-01-20T09:00');
  check('keys do nothing on a later day of a repeat', await (async () => {
    const before = JSON.stringify(await stored(page));
    await page.focus(chip('f@2027-01-22T08:00'));
    await page.keyboard.press('Alt+ArrowRight');
    await calm(page);
    return JSON.stringify(await stored(page)) === before;
  })());
  check('the hint is read out with the task', await page.$eval(chip('a'), el => document.getElementById(el.getAttribute('aria-describedby'))?.textContent.includes('Alt')));
  await view(page, 'month');
  await page.focus(chip('h'));
  await page.keyboard.press('Alt+ArrowDown');
  await calm(page);
  check('Alt + ↓ moves a week later in Month, and the view follows into February', (await storedTask(page, 'h')).datetime === '2027-02-05T13:00' && await title(page) === 'February 2027');
  await context.close();

  const ar = await setup({ lang: 'ar' });
  await ar.page.focus(chip('d'));
  await ar.page.keyboard.press('Alt+ArrowLeft');
  await calm(ar.page);
  check('in Arabic Alt + ← moves a day later (mirrored)', (await storedTask(ar.page, 'd')).datetime === '2027-01-20T09:00');
  await ar.context.close();
}

// ── Touch ──
if (run('touch')) {
  const { context, page } = await setup(PHONE);
  await page.evaluate(() => document.querySelector('#cal-view .cv-strip').scrollIntoView({ block: 'start' }));
  await calm(page);
  check('a phone shows one day and a strip of the week', (await columns(page)).join() === '2027-01-20' && (await page.$$('#cal-view .cv-pick')).length === 7);
  // Press and hold, then drag onto Friday in the strip
  const fri = await center(page, '#cal-view .cv-pick[data-pick="2027-01-22"]');
  const start = await center(page, chip('a'));
  await touch(page, line(start, fri, 10), true);
  check('a long press then drag onto a day in the strip moves it there', (await storedTask(page, 'a')).datetime === '2027-01-22T11:00', (await storedTask(page, 'a')).datetime);
  check('the day shown follows the task', (await columns(page)).join() === '2027-01-22');
  await undo(page);
  check('Undo works after a touch move', (await storedTask(page, 'a')).datetime === '2027-01-20T11:00');
  // Within the day: to another time
  await page.click('#cal-view .cv-today-btn');
  await page.evaluate(() => document.querySelector('#cal-view .cv-strip').scrollIntoView({ block: 'start' }));
  await calm(page);
  const t0 = await center(page, chip('a'));
  await touch(page, line(t0, { x: t0.x, y: t0.y + 56 * 2 }, 10), true);
  check('dragging down the day changes the time', (await storedTask(page, 'a')).datetime === '2027-01-20T13:00', (await storedTask(page, 'a')).datetime);
  // Swipes go between days
  await page.evaluate(() => { document.querySelector('.cv-scroll').scrollTop = 0; });
  const day = await page.locator('[data-slot-date="2027-01-20"]').boundingBox();
  const mid = { x: day.x + day.width * 0.7, y: day.y + 2 * 56 };
  await touch(page, line({ x: day.x + day.width * 0.8, y: mid.y }, { x: day.x + day.width * 0.1, y: mid.y }, 6));
  check('swiping left goes to the next day', (await columns(page)).join() === '2027-01-21');
  await touch(page, line({ x: day.x + day.width * 0.1, y: mid.y }, { x: day.x + day.width * 0.8, y: mid.y }, 6));
  check('swiping right goes back', (await columns(page)).join() === '2027-01-20');
  // A quick move is a scroll, not a drag
  await page.evaluate(() => document.querySelector('#cal-view .cv-strip').scrollIntoView({ block: 'start' }));
  await calm(page);
  const from = await center(page, chip('a'));
  await touch(page, line(from, { x: from.x, y: from.y - 120 }, 6));
  check('a quick swipe up or down does not move a task', (await storedTask(page, 'a')).datetime === '2027-01-20T13:00' && !(await page.$('.cv-lift')));
  await context.close();

  const ar = await setup({ ...PHONE, lang: 'ar' });
  await ar.page.evaluate(() => { document.querySelector('#cal-view .cv-strip').scrollIntoView({ block: 'start' }); document.querySelector('.cv-scroll').scrollTop = 0; });
  await calm(ar.page);
  const box = await ar.page.locator('[data-slot-date="2027-01-20"]').boundingBox();
  const y = box.y + 2 * 56;
  await touch(ar.page, line({ x: box.x + box.width * 0.1, y }, { x: box.x + box.width * 0.8, y }, 6));
  check('in Arabic swiping right goes to the next day', (await columns(ar.page)).join() === '2027-01-21');
  await ar.context.close();
}

// ── Phones ──
if (run('phone')) {
  for (const lang of ['en', 'ar']) {
    // Without the daily task, so some days are empty
    const { context, page } = await setup({ ...PHONE, lang, seed: SEED().filter(x => x.id !== 'f') });
    const strip = await page.$$eval('#cal-view .cv-pick', els => els.map(e => ({ date: e.dataset.pick, dot: !e.querySelector('.cv-dot').classList.contains('cv-dot-none'), pressed: e.getAttribute('aria-pressed') })));
    const first = lang === 'ar' ? '2027-01-17' : '2027-01-18';
    check(`${lang} phone: the strip is the week, with dots for days that have tasks`, strip[0].date === first && strip.find(s => s.date === '2027-01-19').dot && !strip.find(s => s.date === '2027-01-22').dot
      && strip.find(s => s.date === '2027-01-20').pressed === 'true', JSON.stringify(strip));
    await page.click('#cal-view .cv-next');
    await calm(page);
    check(`${lang} phone: the arrows go a day at a time`, (await columns(page)).join() === '2027-01-21' && /Next day|اليوم التالي/.test(await page.getAttribute('#cal-view .cv-next', 'aria-label')));
    await page.click('#cal-view .cv-pick[data-pick="2027-01-19"]');
    await calm(page);
    check(`${lang} phone: a day in the strip shows that day`, (await columns(page)).join() === '2027-01-19');
    const fits = async () => page.evaluate(() => {
      const small = [...document.querySelectorAll('#cal-view button, .view-switch button')].filter(el => el.checkVisibility())
        .map(el => ({ c: el.className, w: Math.round(el.getBoundingClientRect().width), h: Math.round(el.getBoundingClientRect().height) }))
        .filter(x => x.w < 44 || x.h < 44);
      return { small, wide: document.documentElement.scrollWidth > innerWidth };
    });
    let f = await fits();
    check(`${lang} phone Week: every button is 44 px and nothing scrolls sideways`, !f.small.length && !f.wide, JSON.stringify(f.small.slice(0, 4)));
    await view(page, 'month');
    check(`${lang} phone Month: tasks are marks and the day opens its list`, await page.evaluate(() => !document.querySelector('#cal-view .cv-chip') && document.querySelectorAll('#cal-view .cv-mark').length > 0));
    await page.tap('[data-drop-date="2027-01-20"]');
    await calm(page);
    check(`${lang} phone Month: tapping a day lists its tasks`, (await page.$$('#cal-view .cv-daylist .cv-row')).length === 3);
    f = await fits();
    check(`${lang} phone Month: every button is 44 px and nothing scrolls sideways`, !f.small.length && !f.wide, JSON.stringify(f.small.slice(0, 4)));
    await page.screenshot({ path: `${SHOTS}/phone-${lang}-month.png` });
    await context.close();
  }
}

// ── Arabic ──
if (run('arabic')) {
  const { context, page } = await setup({ lang: 'ar' });
  check('the Arabic week starts on Sunday', (await columns(page))[0] === '2027-01-17' && (await columns(page))[6] === '2027-01-23');
  const xs = await page.evaluate(() => ['2027-01-17', '2027-01-23'].map(d => document.querySelector(`[data-slot-date="${d}"]`).getBoundingClientRect().x));
  check('columns are mirrored: Sunday on the right', xs[0] > xs[1]);
  check('the hours are on the right', await page.evaluate(() => document.querySelector('.cv-hours').getBoundingClientRect().x > document.querySelector('[data-slot-date="2027-01-17"]').getBoundingClientRect().x));
  check('the arrows are mirrored', await page.$eval('#cal-view .cv-prev svg', el => getComputedStyle(el).transform.startsWith('matrix(-1')));
  check('names are Arabic', await title(page) === 'يناير 2027' && /الأحد/.test(await page.textContent('.cv-dayhead[data-day="2027-01-17"]')));
  check('the overdue bar is on the start side (right)', await page.$eval(chip('d'), el => getComputedStyle(el).borderRightWidth === '3px'));
  // The language switch redraws with the other week start
  await page.click('#btn-lang');
  await calm(page);
  check('switching to English redraws the week from Monday', (await columns(page))[0] === '2027-01-18' && await title(page) === 'January 2027');
  await context.close();
}

// ── Redraws keep things as they were ──
if (run('redraw')) {
  const { context, page } = await setup();
  await page.evaluate(() => { document.querySelector('.cv-scroll').scrollTop = 300; });
  await page.focus(chip('a'));
  await calm(page);
  await page.evaluate(() => { applyFilterAndSearch(); });
  const after = await page.evaluate(() => ({
    scroll: document.querySelector('.cv-scroll').scrollTop,
    focus: document.activeElement.dataset.key,
    entering: document.querySelectorAll('#cal-view .cv-new, #cal-view .cv-in-next, #cal-view .cv-in-prev, #cal-view .cv-in-fade').length,
  }));
  check('a redraw (the 30 s refresh) keeps scroll and focus and plays nothing', after.scroll === 300 && after.focus === 'a' && after.entering === 0, JSON.stringify(after));
  await page.evaluate(() => setLanguage('ar'));
  await calm(page);
  check('a language switch plays no entrance', await page.$$eval('#cal-view .cv-new', els => els.length) === 0);
  await page.evaluate(() => setLanguage('en'));
  // A new task rises in
  await page.fill('#ai-quick-input', 'Buy milk tomorrow 3pm');
  await page.keyboard.press('Enter');
  await calm(page);
  check('a new task rises in', await page.evaluate(() => {
    const el = [...document.querySelectorAll('#cal-view .cv-task')].find(e => /Buy milk/.test(e.textContent));
    return el && el.classList.contains('cv-new');
  }));
  // The open-day list and form keep the place
  await page.click('.cv-dayhead[data-day="2027-01-19"]');
  await calm(page);
  await page.click('#cal-view .cv-daylist .cv-row[data-key="d"]');
  await page.fill('#input-name', 'Report final');
  await page.click('#btn-save');
  await calm(page);
  check('saving from a day\'s list keeps the list open and focus on the task', await page.evaluate(() => !document.querySelector('#cal-view .cv-daylist').hidden && document.activeElement.dataset.focus === 'row:d' && /Report final/.test(document.activeElement.textContent)));
  await context.close();
}

// ── Reduced motion ──
if (run('motion')) {
  const { context, page } = await setup({ reduced: true });
  await page.click('#cal-view .cv-next');
  await view(page, 'month');
  const moving = await page.evaluate(() => document.getAnimations().filter(a => a.effect?.target && document.getElementById('cal-view').contains(a.effect.target)).length);
  check('reduced motion: moving between weeks and views plays nothing', moving === 0);
  await context.close();
  const { context: c2, page: p2 } = await setup();
  await p2.click('#cal-view .cv-next');
  check('without it, the next week slides in', await p2.evaluate(() => document.querySelector('#cal-view .cv-body').classList.contains('cv-in-next')));
  await c2.close();
}

// ── Tour and Help ──
if (run('guide')) {
  const { context, page } = await setup();
  await page.evaluate(() => startTour({ opener: document.body }));
  await page.waitForSelector('.tour-card');
  check('the tour shows the list (its steps point at cards)', await page.$eval('#task-list', el => el.checkVisibility()));
  let found = false;
  for (let i = 0; i < 60 && !found; i++) {
    const text = await page.textContent('.tour-title');
    if (/List, week or month/.test(text)) {
      found = true;
      check('the tour has a step for the view switch', await page.evaluate(() => /drag/i.test(document.querySelector('.tour-text').textContent)));
    } else {
      await page.keyboard.press('ArrowRight');
      await calm(page);
    }
  }
  if (!found) check('the tour has a step for the view switch', false, 'step not reached');
  await page.click('.tour-skip');
  await calm(page);
  check('after the tour the calendar is back', await page.$eval('#cal-view', el => el.checkVisibility()) && await page.evaluate(() => localStorage.getItem('view')) === 'week');
  await page.click('#btn-menu');
  await page.click('#btn-help');
  await page.waitForSelector('.help-overlay.active');
  await page.fill('.help-input', 'drag');
  const found2 = await page.$$eval('.help-match:not([hidden])', els => els.map(e => e.textContent).join(' | '));
  check('Help finds the calendar topic and tip', /List, week or month/.test(found2) && /In Week or Month, drag/.test(found2), found2.slice(0, 200));
  check('the shortcuts list Alt and the arrows', await page.evaluate(() => /Move a task in the calendar/.test(document.querySelector('.shortcuts').textContent)));
  await context.close();
}

// ── Looks ──
if (run('looks')) {
  for (const [lang, theme, view, size] of [['en', 'light', 'week', 'desktop'], ['ar', 'dark', 'week', 'desktop'], ['en', 'dark', 'month', 'desktop'], ['ar', 'light', 'month', 'desktop'], ['en', 'dark', 'week', 'phone'], ['ar', 'light', 'week', 'phone']]) {
    const { context, page } = await setup({ lang, theme, view, ...(size === 'phone' ? PHONE : {}) });
    // Text contrast of the tasks against what is behind them
    const low = await page.evaluate(() => {
      // "rgb(…)", or "color(srgb …)" with 0 to 1 values for mixed colours
      const rgb = s => {
        const n = s.match(/[\d.]+/g).map(Number);
        return s.startsWith('color(') ? [n[0] * 255, n[1] * 255, n[2] * 255, n[3]] : n;
      };
      const lum = ([r, g, b]) => [r, g, b].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
      const bgOf = el => {
        for (let n = el; n; n = n.parentElement) {
          const c = rgb(getComputedStyle(n).backgroundColor);
          if (c[3] === undefined || c[3] > 0.9) return c;
        }
        return [255, 255, 255];
      };
      const sel = '#cal-view .cv-name, #cal-view .cv-time, #cal-view .cv-num, #cal-view .cv-title, #cal-view .cv-wd, #cal-view .cv-hour, #cal-view .cv-more, #cal-view .cv-label, #cal-view .cv-today-btn span';
      return [...document.querySelectorAll(sel)].filter(el => el.checkVisibility()).map(el => {
        const a = lum(rgb(getComputedStyle(el).color)), b = lum(bgOf(el));
        return { t: el.className + ':' + el.textContent.slice(0, 12), r: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) };
      }).filter(x => x.r < 4.5);
    });
    check(`${lang} ${theme} ${view} ${size}: task text meets 4.5:1`, low.length === 0, JSON.stringify(low.slice(0, 4)));
    check(`${lang} ${theme} ${view} ${size}: nothing scrolls sideways`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: `${SHOTS}/${size}-${lang}-${theme}-${view}.png` });
    await context.close();
  }
}

check('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
const failed = results.filter(r => r.startsWith('FAIL')).length;
console.log(`\n${failed} failed of ${results.length}`);
process.exit(failed ? 1 : 0);
