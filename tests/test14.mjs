// Checks for repeating tasks, on a fake clock: every repeat option, month
// ends and leap years, end conditions, completing (history kept, next one
// with the same reminder), Undo, overdue repeating tasks, editing "This
// task only" or "This and future", quick add and AI features' repeat words,
// the card's repeat text, backup, restore and export, the tour and Help,
// and the looks on phones in both languages and themes.
// Run: node test14.mjs [all|math,complete,overdue,form,edit,quick,ai,card,data,looks,shots]
import { chromium } from './lib.mjs';
import { OUT } from './lib.mjs';
import { calm } from './lib.mjs';
import fs from 'fs';

const BASE = process.env.BASE || 'http://localhost:8765/TaskManager-app/';
const AI_URL = 'https://task-manager-ai.ahmedalsoufi14.workers.dev';
const SHOTS = OUT + '/screenshots-repeat';
fs.mkdirSync(SHOTS, { recursive: true });
const PARTS = (process.argv[2] || 'all').split(',');
const run = s => PARTS.includes('all') || PARTS.includes(s);
const results = [];
const printResult = line => { results.push(line); console.log(line); };
process.on('exit', code => { if (code) console.log(`CRASH  exit code ${code} after ${results.length} results`); });
const check = (name, ok, extra = '') => printResult(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra !== '' ? '  -> ' + extra : ''}`);
const errors = [];
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const wait = ms => new Promise(r => setTimeout(r, ms));

// Wednesday 20 January 2027, 10:00 in Riyadh (no clock changes there)
const NOW = '2027-01-20T10:00:00+03:00';
const KEYS = ['id', 'name', 'datetime', 'label', 'priority', 'completed', 'reminder'];
const PHONE = { viewport: { width: 390, height: 844 }, mobile: true };

const task = (id, name, datetime, repeat, more = {}) => ({
  id, name, datetime, label: 'work', priority: 'medium', completed: false, reminder: 30, ...(repeat ? { repeat } : {}), ...more,
});
const SEED = () => [
  task('w', 'Team meeting', '2027-01-22T09:00', { type: 'weekly' }),
  task('p', 'Plain task', '2027-01-25T12:00', null),
  task('o', 'Old overdue', '2027-01-10T08:00', null),
];

async function setup({ lang = 'en', theme = 'light', seed = SEED(), now = NOW, tz = 'Asia/Riyadh', ai = false, viewport = { width: 1280, height: 900 }, mobile = false, mock = null, tour = 'done' } = {}) {
  const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, locale: 'en-GB', timezoneId: tz, acceptDownloads: true });
  await context.clock.setFixedTime(new Date(now));
  const calls = [];
  await context.route(AI_URL + '/**', async route => {
    const request = route.request();
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'POST' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const path = new URL(request.url()).pathname.slice(1);
    let body = null;
    try { body = JSON.parse(request.postData()); } catch {}
    calls.push({ path, body });
    const answer = mock && mock[path] ? mock[path](body) : { status: 500, body: { error: 'failed' } };
    await route.fulfill({ status: answer.status || 200, headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(answer.body) }).catch(() => {});
  });
  await context.addInitScript(([lang, theme, seed, ai, tour]) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.clear();
    localStorage.setItem('tasks', JSON.stringify(seed));
    localStorage.setItem('lang', lang);
    localStorage.setItem('theme', theme);
    if (ai) localStorage.setItem('ai', 'on');
    if (tour) localStorage.setItem('tour', tour);
    localStorage.setItem('backupCheck', String(Date.now()));
  }, [lang, theme, seed, ai, tour]);
  const page = await context.newPage();
  page.on('console', m => { if (m.type() === 'error' && !(m.location().url || '').startsWith(AI_URL)) errors.push(m.text()); });
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(BASE);
  await page.waitForSelector('#btn-add svg');
  return { context, page, calls };
}

const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('tasks')));
const row = id => `.task-row[data-id="${id}"]`;
const modalOpen = page => page.$eval('#modal-overlay', el => el.classList.contains('active'));
const toastText = page => page.textContent('#toast-message');
const visible = (page, sel) => page.isVisible(sel);
async function openForm(page) {
  await page.click('#btn-add');
  await page.waitForSelector('#modal-overlay.active');
}
async function setDeadline(page, date, time) {
  await page.fill('#input-date', date);
  await page.fill('#input-time', time);
  await page.locator('#input-time').blur();
}
async function quickType(page, text) {
  await page.fill('#ai-quick-input', text);
  await page.press('#ai-quick-input', 'Enter');
  await calm(page, 400);
}

// ── Next dates: every option, month ends, leap years, ends, overdue ──
if (run('math')) {
  const { context, page } = await setup();
  const next = (datetime, repeat, now = NOW) => page.evaluate(([datetime, repeat, now]) =>
    nextDeadline({ datetime, repeat }, new Date(now)), [datetime, repeat, now]);
  const chain = async (datetime, repeat, n) => {
    const out = [];
    let at = datetime;
    for (let i = 0; i < n; i++) {
      at = await next(at, repeat, '2020-01-01T00:00:00+03:00');
      out.push(at);
    }
    return out.join(' ');
  };
  const early = '2020-01-01T00:00:00+03:00';
  const cases = [
    ['daily', '2027-01-30T09:00', { type: 'daily' }, '2027-01-31T09:00'],
    ['daily over a month end', '2027-01-31T09:00', { type: 'daily' }, '2027-02-01T09:00'],
    ['daily over a year end', '2027-12-31T23:59', { type: 'daily' }, '2028-01-01T23:59'],
    ['weekdays Mon-Fri: Friday to Monday', '2027-01-29T09:00', { type: 'weekdays', days: [1, 2, 3, 4, 5] }, '2027-02-01T09:00'],
    ['weekdays Mon-Fri: Monday to Tuesday', '2027-02-01T09:00', { type: 'weekdays', days: [1, 2, 3, 4, 5] }, '2027-02-02T09:00'],
    ['weekdays Sun-Thu: Thursday to Sunday', '2027-01-28T09:00', { type: 'weekdays', days: [0, 1, 2, 3, 4] }, '2027-01-31T09:00'],
    ['weekdays Mon-Fri from a Saturday: Monday', '2027-01-30T09:00', { type: 'weekdays', days: [1, 2, 3, 4, 5] }, '2027-02-01T09:00'],
    ['weekly', '2027-01-22T09:00', { type: 'weekly' }, '2027-01-29T09:00'],
    ['monthly 15th', '2027-01-15T09:00', { type: 'monthly', day: 15 }, '2027-02-15T09:00'],
    ['monthly 31st to 28 February', '2027-01-31T09:00', { type: 'monthly', day: 31 }, '2027-02-28T09:00'],
    ['monthly 31st back to 31 March', '2027-02-28T09:00', { type: 'monthly', day: 31 }, '2027-03-31T09:00'],
    ['monthly 31st to 30 April', '2027-03-31T09:00', { type: 'monthly', day: 31 }, '2027-04-30T09:00'],
    ['monthly 31st in a leap year: 29 February', '2028-01-31T09:00', { type: 'monthly', day: 31 }, '2028-02-29T09:00'],
    ['monthly 30th to 28 February', '2027-01-30T09:00', { type: 'monthly', day: 30 }, '2027-02-28T09:00'],
    ['monthly December to January', '2027-12-31T09:00', { type: 'monthly', day: 31 }, '2028-01-31T09:00'],
    ['monthly with no day kept uses the date', '2027-01-10T09:00', { type: 'monthly' }, '2027-02-10T09:00'],
    ['yearly', '2027-03-05T09:00', { type: 'yearly', day: 5 }, '2028-03-05T09:00'],
    ['yearly 29 February to 28 February', '2028-02-29T09:00', { type: 'yearly', day: 29 }, '2029-02-28T09:00'],
    ['yearly 28 February (from the 29th) back to 29 February in a leap year', '2031-02-28T09:00', { type: 'yearly', day: 29 }, '2032-02-29T09:00'],
    ['custom every 3 days', '2027-01-30T09:00', { type: 'custom', every: 3, unit: 'day' }, '2027-02-02T09:00'],
    ['custom every 2 weeks, same weekday', '2027-01-22T09:00', { type: 'custom', every: 2, unit: 'week' }, '2027-02-05T09:00'],
    ['custom every week on Mon and Thu: Mon to Thu', '2027-02-01T09:00', { type: 'custom', every: 1, unit: 'week', days: [1, 4] }, '2027-02-04T09:00'],
    ['custom every 2 weeks on Mon and Thu: Thu to Mon two weeks on', '2027-02-04T09:00', { type: 'custom', every: 2, unit: 'week', days: [1, 4] }, '2027-02-15T09:00'],
    ['ends on a date: the last one gives none', '2027-02-01T09:00', { type: 'daily', until: '2027-02-01' }, null],
    ['ends on a date: one before it still repeats', '2027-01-31T09:00', { type: 'daily', until: '2027-02-01' }, '2027-02-01T09:00'],
    ['ends on a date between two: none', '2027-01-25T09:00', { type: 'weekly', until: '2027-01-31' }, null],
    ['ends after times: the last one gives none', '2027-01-22T09:00', { type: 'weekly', times: 1 }, null],
    ['ends after times: more left still repeats', '2027-01-22T09:00', { type: 'weekly', times: 2 }, '2027-01-29T09:00'],
  ];
  for (const [name, datetime, repeat, want] of cases) {
    const got = await next(datetime, repeat, early);
    check(`next: ${name}`, got === want, `${got}`);
  }
  check('chain: monthly 31st over a year', await chain('2027-01-31T09:00', { type: 'monthly', day: 31 }, 12)
    === '2027-02-28T09:00 2027-03-31T09:00 2027-04-30T09:00 2027-05-31T09:00 2027-06-30T09:00 2027-07-31T09:00 2027-08-31T09:00 2027-09-30T09:00 2027-10-31T09:00 2027-11-30T09:00 2027-12-31T09:00 2028-01-31T09:00');
  check('chain: yearly 29 February over leap years', await chain('2028-02-29T09:00', { type: 'yearly', day: 29 }, 4)
    === '2029-02-28T09:00 2030-02-28T09:00 2031-02-28T09:00 2032-02-29T09:00');
  check('chain: weekdays Sun-Thu skip Friday and Saturday', await chain('2027-01-27T09:00', { type: 'weekdays', days: [0, 1, 2, 3, 4] }, 4)
    === '2027-01-28T09:00 2027-01-31T09:00 2027-02-01T09:00 2027-02-02T09:00');
  // Overdue: the next one comes after today (Wed 20 Jan), never a missed one
  check('overdue daily: the next one is tomorrow, not the missed days', await next('2027-01-10T09:00', { type: 'daily' }) === '2027-01-21T09:00');
  check('overdue weekly (Mondays): the next Monday after today', await next('2027-01-04T09:00', { type: 'weekly' }) === '2027-01-25T09:00');
  check('overdue monthly 31st: the next month end after today', await next('2026-11-30T09:00', { type: 'monthly', day: 31 }) === '2027-01-31T09:00');
  check('overdue earlier today: tomorrow', await next('2027-01-20T08:00', { type: 'daily' }) === '2027-01-21T08:00');
  check('overdue past its end date: none', await next('2027-01-10T09:00', { type: 'daily', until: '2027-01-15' }) === null);
  check('not overdue, ticked early: one step on from its own date', await next('2027-01-25T09:00', { type: 'daily' }) === '2027-01-26T09:00');
  // Bad data never repeats, and old tasks have none
  const bad = await page.evaluate(() => [
    { datetime: '2027-01-22T09:00', repeat: { type: 'hourly' } },
    { datetime: '2027-01-22T09:00', repeat: { type: 'custom', every: 0, unit: 'day' } },
    { datetime: '2027-01-22T09:00', repeat: { type: 'weekdays' } },
    { datetime: '2027-01-22T09:00', repeat: { type: 'monthly', day: 40 } },
    { datetime: '2027-01-22T09:00', repeat: { type: 'daily', until: 'soon' } },
    { datetime: '2027-01-22T09:00', repeat: 'daily' },
    { datetime: '', repeat: { type: 'daily' } },
    { datetime: '2027-01-22T09:00' },
  ].map(t => taskRepeat(t)));
  check('unreadable repeats, no date and old tasks: no repeat', bad.every(r => r === null), JSON.stringify(bad));
  // Text, English and Arabic
  const texts = await page.evaluate(() => {
    const list = [{ type: 'daily' }, { type: 'weekdays', days: [1, 2, 3, 4, 5] }, { type: 'weekly' }, { type: 'monthly', day: 3 }, { type: 'yearly', day: 3 },
      { type: 'custom', every: 2, unit: 'day' }, { type: 'custom', every: 3, unit: 'week', days: [3, 1] }, { type: 'custom', every: 1, unit: 'week' }];
    const en = list.map(repeatText);
    setLanguage('ar');
    const ar = list.map(repeatText);
    setLanguage('en');
    return { en, ar };
  });
  check('repeat text in English', texts.en.join('|') === 'Every day|Every weekday|Every week|Every month|Every year|Every 2 days|Every 3 weeks on Mon, Wed|Every week', texts.en.join('|'));
  check('repeat text in Arabic', texts.ar.join('|') === 'كل يوم|أيام العمل|كل أسبوع|كل شهر|كل سنة|كل يومين|كل 3 أسابيع: الاثنين، الأربعاء|كل أسبوع', texts.ar.join('|'));
  await context.close();

  // A clock change: 9:00 stays 9:00 local time across it (London, 28 March 2027)
  const london = await setup({ tz: 'Europe/London', now: '2027-03-20T10:00:00Z' });
  const dst = await london.page.evaluate(() => nextDeadline({ datetime: '2027-03-22T09:00', repeat: { type: 'weekly' } }));
  check('weekly across a clock change keeps the local time', dst === '2027-03-29T09:00', dst);
  await london.context.close();
}

// ── Completing: history kept, next one with the same reminder, Undo ──
if (run('complete')) {
  const { context, page } = await setup();
  await page.check(`${row('w')} .task-checkbox`);
  await calm(page, 400);
  let list = await stored(page);
  const done = list.find(t => t.id === 'w');
  const added = list.filter(t => !['w', 'p', 'o'].includes(t.id));
  check('ticking keeps the done one in history, without its repeat', done.completed === true && !('repeat' in done) && Object.keys(done).join() === [...KEYS, 'completedAt'].join(), JSON.stringify(done));
  check('the next one comes with the next deadline, same details and reminder', added.length === 1 && added[0].datetime === '2027-01-29T09:00'
    && added[0].name === 'Team meeting' && added[0].label === 'work' && added[0].priority === 'medium' && added[0].reminder === 30 && !added[0].completed
    && added[0].repeat.type === 'weekly', JSON.stringify(added));
  check('the new task has the stored fields plus repeat, in order', Object.keys(added[0]).join() === [...KEYS, 'repeat'].join(), Object.keys(added[0]).join());
  check('it sits right after the done one', list.findIndex(t => t.id === 'w') + 1 === list.indexOf(list.find(t => t.id === added[0].id)));
  check('the toast says when the next one is', (await toastText(page)) === 'Task completed. Next one: 29 Jan 2027, 9:00 AM', await toastText(page));
  check('the new card shows the repeat', await page.isVisible(`${row(added[0].id)} .task-repeat`) && (await page.textContent(`${row(added[0].id)} .task-repeat`)).includes('Every week'));
  await page.click('#toast-action');
  await calm(page, 500);
  list = await stored(page);
  check('Undo removes the new one and puts the repeat back', list.length === 3 && list[0].id === 'w' && list[0].completed === false && list[0].repeat.type === 'weekly'
    && !(await page.$(`${row(added[0]?.id)}`)), JSON.stringify(list.map(t => t.id)));

  // Unticking a done one from history doesn't make another
  await page.check(`${row('w')} .task-checkbox`);
  await calm(page, 400);
  await page.evaluate(() => hideToast());
  await page.uncheck(`${row('w')} .task-checkbox`);
  await calm(page, 300);
  list = await stored(page);
  check('unticking the history one leaves it a plain task, one next one only', list.length === 4 && !('repeat' in list.find(t => t.id === 'w')) && list.filter(t => t.repeat).length === 1);
  await context.close();

  // Ends: the last time gives no next one; times count down
  const ends = await setup({ seed: [
    task('t3', 'Three times', '2027-01-21T09:00', { type: 'daily', times: 3 }),
    task('t1', 'Last time', '2027-01-21T10:00', { type: 'daily', times: 1 }),
    task('u', 'Until', '2027-01-21T11:00', { type: 'daily', until: '2027-01-21' }),
  ] });
  for (const id of ['t3', 't1', 'u']) {
    await ends.page.check(`${row(id)} .task-checkbox`);
    await calm(ends.page, 300);
  }
  list = await stored(ends.page);
  const fresh = list.filter(t => !['t3', 't1', 'u'].includes(t.id));
  check('after N times: one fewer left on the next one', fresh.length === 1 && fresh[0].repeat.times === 2 && fresh[0].datetime === '2027-01-22T09:00', JSON.stringify(fresh));
  check('the last time and an end date reached: no next one, done one keeps its repeat',
    list.find(t => t.id === 't1').completed && list.find(t => t.id === 't1').repeat.times === 1 && list.find(t => t.id === 'u').repeat.until === '2027-01-21');
  check('no next one: the plain toast', (await toastText(ends.page)) === '1 task completed', await toastText(ends.page));
  await ends.context.close();

  // Select mode, the card menu and the form's Complete do the same
  const more = await setup({ seed: [
    task('a', 'Daily A', '2027-01-21T09:00', { type: 'daily' }),
    task('b', 'Monthly B', '2027-01-31T09:00', { type: 'monthly', day: 31 }),
    task('c', 'Weekly C', '2027-01-22T09:00', { type: 'weekly' }),
    task('d', 'Yearly D', '2027-02-28T09:00', { type: 'yearly', day: 28 }),
  ] });
  await more.page.click('#btn-select');
  await more.page.click(`${row('a')} .task-name`);
  await more.page.click(`${row('b')} .task-name`);
  await more.page.click('#btn-select-complete');
  await calm(more.page, 500);
  list = await stored(more.page);
  check('select mode: each repeating one gets its next', list.length === 6 && list.some(t => t.datetime === '2027-01-22T09:00' && t.name === 'Daily A')
    && list.some(t => t.datetime === '2027-02-28T09:00' && t.name === 'Monthly B' && t.repeat.day === 31), JSON.stringify(list.map(t => t.datetime)));
  check('select mode: the toast counts them', (await toastText(more.page)) === '2 tasks completed');
  await more.page.click('#toast-action');
  await calm(more.page, 500);
  check('select mode: Undo takes both new ones away', (await stored(more.page)).length === 4);
  await more.page.click(`${row('c')} .task-more`);
  await more.page.click('#task-menu [data-action="complete"]');
  await calm(more.page, 400);
  list = await stored(more.page);
  check('card menu Complete brings the next one', list.some(t => t.name === 'Weekly C' && t.datetime === '2027-01-29T09:00' && !t.completed));
  await more.page.click(`${row('d')} .task-name`);
  await more.page.waitForSelector('#modal-overlay.active');
  await more.page.click('#btn-modal-complete');
  await calm(more.page, 500);
  list = await stored(more.page);
  check('the form\'s Complete brings the next one', !(await modalOpen(more.page)) && list.some(t => t.name === 'Yearly D' && t.datetime === '2028-02-28T09:00' && !t.completed)
    && list.find(t => t.id === 'd').completed);
  await more.page.click('#toast-action');
  await calm(more.page, 500);
  list = await stored(more.page);
  check('the form\'s Complete: Undo takes it back', !list.some(t => t.name === 'Yearly D' && t.datetime === '2028-02-28T09:00') && !list.find(t => t.id === 'd').completed);
  await more.context.close();
}

// ── Overdue repeating tasks ──
if (run('overdue')) {
  const { context, page } = await setup({ seed: [
    task('m', 'Monday report', '2027-01-04T09:00', { type: 'weekly' }),
    task('o', 'Old overdue', '2027-01-10T08:00', null),
  ] });
  const state = await page.evaluate(() => ({
    m: document.querySelector('.task-row[data-id="m"] .task-checkbox').disabled,
    o: document.querySelector('.task-row[data-id="o"] .task-checkbox').disabled,
    group: document.querySelector('.task-row[data-id="m"]').closest('.task-group')?.dataset.group
      || document.querySelector('.task-row[data-id="m"]').classList.contains('overdue'),
  }));
  check('an overdue repeating task is overdue but can still be ticked; others stay locked', state.m === false && state.o === true && !!state.group, JSON.stringify(state));
  await page.check(`${row('m')} .task-checkbox`);
  await calm(page, 400);
  const list = await stored(page);
  const next = list.filter(t => t.id !== 'm' && t.id !== 'o');
  check('ticking it makes one next one, after today: Monday 25 Jan', next.length === 1 && next[0].datetime === '2027-01-25T09:00', JSON.stringify(next));
  check('the next one is not overdue', !(await page.evaluate(id => isOverdue(tasks.find(t => t.id === id)), next[0].id)));
  // The menu and the form's Complete are open to it too, not to plain overdue tasks
  await page.click(`${row('o')} .task-more`);
  check('card menu: a plain overdue task can\'t be completed', await page.$eval('#task-menu [data-action="complete"]', b => b.disabled));
  await page.keyboard.press('Escape');
  await context.close();

  // When it crosses its deadline while open
  const live = await setup({ seed: [task('x', 'Soon', '2027-01-20T10:30', { type: 'daily' })] });
  await live.context.clock.setFixedTime(new Date('2027-01-20T11:00:00+03:00'));
  await live.page.evaluate(() => { updateOverdueTasks(); applyFilterAndSearch(); });
  check('after the deadline passes it shows as overdue and stays tickable',
    await live.page.$eval(row('x'), r => r.classList.contains('overdue')) && !(await live.page.$eval(`${row('x')} .task-checkbox`, b => b.disabled)));
  await live.page.check(`${row('x')} .task-checkbox`);
  await calm(live.page, 300);
  const after = (await stored(live.page)).filter(t => t.id !== 'x');
  check('ticked late the same day: the next one is tomorrow', after.length === 1 && after[0].datetime === '2027-01-21T10:30', JSON.stringify(after));
  await live.context.close();
}

// ── The form: each option, custom, ends, errors, no date ──
if (run('form')) {
  const { context, page } = await setup({ seed: [] });
  const add = async (name, type, extra = async () => {}) => {
    await openForm(page);
    await page.fill('#input-name', name);
    await setDeadline(page, '31/01/2027', '9:00 AM');
    await page.selectOption('#input-repeat', type);
    await extra();
    await page.click('#btn-save');
    await calm(page, 300);
    const list = await stored(page);
    return list[list.length - 1];
  };
  const optionTexts = await page.$$eval('#input-repeat option', os => os.map(o => o.textContent));
  check('Repeat options in English', optionTexts.join('|') === 'Never|Daily|Weekdays (Monday to Friday)|Weekly|Monthly|Yearly|Custom…', optionTexts.join('|'));
  let t = await add('Never', 'none');
  check('Never: no repeat field at all', !('repeat' in t) && Object.keys(t).join() === KEYS.join());
  t = await add('Daily', 'daily');
  check('Daily saves', JSON.stringify(t.repeat) === '{"type":"daily"}', JSON.stringify(t.repeat));
  t = await add('Weekdays', 'weekdays');
  check('Weekdays in English: Monday to Friday', JSON.stringify(t.repeat) === '{"type":"weekdays","days":[1,2,3,4,5]}', JSON.stringify(t.repeat));
  t = await add('Weekly', 'weekly');
  check('Weekly saves', JSON.stringify(t.repeat) === '{"type":"weekly"}');
  t = await add('Monthly', 'monthly');
  check('Monthly keeps the day (31)', JSON.stringify(t.repeat) === '{"type":"monthly","day":31}', JSON.stringify(t.repeat));
  t = await add('Yearly', 'yearly');
  check('Yearly keeps the day', JSON.stringify(t.repeat) === '{"type":"yearly","day":31}');

  // Custom: every 2 weeks on Mon and Wed, until a date
  await openForm(page);
  await page.fill('#input-name', 'Custom');
  await setDeadline(page, '01/02/2027', '9:00 AM');
  await page.selectOption('#input-repeat', 'custom');
  check('Custom shows Every N and days or weeks, and focuses the number', await visible(page, '#repeat-custom') && await page.evaluate(() => document.activeElement.id) === 'input-repeat-every');
  const dayChips = await page.$$eval('#repeat-days .repeat-day', cs => cs.map(c => c.textContent));
  check('weekday chips start on Monday in English', dayChips.join() === 'Mon,Tue,Wed,Thu,Fri,Sat,Sun', dayChips.join());
  await page.fill('#input-repeat-every', '2');
  await page.click('#repeat-days [data-day="1"]');
  await page.click('#repeat-days [data-day="3"]');
  check('picked days are pressed', await page.$eval('#repeat-days [data-day="3"]', c => c.getAttribute('aria-pressed')) === 'true');
  await page.selectOption('#input-repeat-end', 'date');
  check('End on a date shows its field', await visible(page, '#input-repeat-until') && !(await visible(page, '#input-repeat-times')));
  await page.fill('#input-repeat-until', '30/06/2027');
  const summary = await page.textContent('#repeat-summary');
  check('the line under it says how often, the end and the next one', summary === 'Every 2 weeks on Mon, Wed, until Wednesday, 30 June 2027. Next one: 03 Feb 2027, 9:00 AM', summary);
  await page.click('#btn-save');
  await calm(page, 300);
  let list = await stored(page);
  t = list[list.length - 1];
  check('Custom with days and an end date saves', JSON.stringify(t.repeat) === '{"type":"custom","every":2,"unit":"week","days":[1,3],"until":"2027-06-30"}', JSON.stringify(t.repeat));

  // Every N days, after N times
  t = await add('Every 3 days', 'custom', async () => {
    await page.fill('#input-repeat-every', '3');
    await page.selectOption('#input-repeat-unit', 'day');
    check('days hide the weekday chips', !(await visible(page, '#repeat-days')));
    await page.selectOption('#input-repeat-end', 'count');
    await page.fill('#input-repeat-times', '5');
    check('after N times: the line says how many are left', (await page.textContent('#repeat-summary')).startsWith('Every 3 days, 5 times left. Next one:'), await page.textContent('#repeat-summary'));
  });
  check('Every 3 days, 5 times saves', JSON.stringify(t.repeat) === '{"type":"custom","every":3,"unit":"day","times":5}', JSON.stringify(t.repeat));

  // Errors keep the form open with a message
  const count = (await stored(page)).length;
  await openForm(page);
  await page.fill('#input-name', 'Bad');
  await setDeadline(page, '31/01/2027', '9:00 AM');
  await page.selectOption('#input-repeat', 'custom');
  await page.fill('#input-repeat-every', '0');
  await page.click('#btn-save');
  check('every 0: an error on the number', await modalOpen(page) && await visible(page, '#repeat-error')
    && await page.$eval('#input-repeat-every', el => el.getAttribute('aria-invalid')) === 'true' && (await page.textContent('#repeat-error')) === 'Enter how often, from 1 to 99.');
  await page.fill('#input-repeat-every', '1');
  check('typing clears it', !(await visible(page, '#repeat-error')));
  await page.selectOption('#input-repeat-end', 'date');
  await page.fill('#input-repeat-until', '01/01/2027');
  await page.click('#btn-save');
  check('an end date before the task: an error', (await page.textContent('#repeat-error')) === 'The end date is before the task’s date.' && await modalOpen(page));
  await page.fill('#input-repeat-until', '31/02/2027');
  await page.click('#btn-save');
  check('a date that does not exist: the date error', (await page.textContent('#repeat-error')).includes('February') && await modalOpen(page), await page.textContent('#repeat-error'));
  await page.selectOption('#input-repeat-end', 'count');
  await page.fill('#input-repeat-times', 'x');
  await page.click('#btn-save');
  check('times not a number: an error', (await page.textContent('#repeat-error')) === 'Enter how many times, from 1 to 999.');
  check('nothing saved while there are errors', (await stored(page)).length === count);
  await page.keyboard.press('Escape');
  await calm(page, 300);

  // No date: repeat waits, with a note
  await openForm(page);
  await page.fill('#input-name', 'Someday');
  await page.selectOption('#input-repeat', 'weekly');
  await page.click('[data-quick-date="none"]');
  const off = await page.evaluate(() => ({
    disabled: document.getElementById('input-repeat').disabled, note: !document.getElementById('repeat-off').hidden,
    noteText: document.getElementById('repeat-off').textContent, off: document.getElementById('repeat-group').classList.contains('off'),
  }));
  check('no date: the repeat field is off with a note', off.disabled && off.note && off.off && off.noteText === 'Set a date to repeat this task.', JSON.stringify(off));
  await page.click('#btn-save');
  await calm(page, 300);
  list = await stored(page);
  check('no date: saved without a repeat', !('repeat' in list[list.length - 1]) && list[list.length - 1].datetime === '');
  await context.close();

  // Arabic: Sunday to Thursday, chips from Sunday
  const ar = await setup({ lang: 'ar', seed: [] });
  await openForm(ar.page);
  const arOption = await ar.page.$eval('#input-repeat option[value="weekdays"]', o => o.textContent);
  check('Weekdays in Arabic: Sunday to Thursday', arOption === 'أيام العمل (الأحد إلى الخميس)', arOption);
  await ar.page.fill('#input-name', 'دوام');
  await setDeadline(ar.page, '31/01/2027', '9:00 ص');
  await ar.page.selectOption('#input-repeat', 'weekdays');
  await ar.page.click('#btn-save');
  await calm(ar.page, 300);
  const arTask = (await stored(ar.page))[0];
  check('Arabic weekdays save as Sunday to Thursday', JSON.stringify(arTask.repeat) === '{"type":"weekdays","days":[0,1,2,3,4]}', JSON.stringify(arTask.repeat));
  // Its days stay Sunday to Thursday in English too
  await ar.page.evaluate(() => setLanguage('en'));
  await ar.page.click(`${row(arTask.id)} .task-name`);
  await ar.page.waitForSelector('#modal-overlay.active');
  const kept = await ar.page.$eval('#input-repeat option[value="weekdays"]', o => o.textContent);
  check('a saved weekdays task keeps its own days in the other language', kept === 'Weekdays (Sunday to Thursday)', kept);
  await ar.page.evaluate(() => setLanguage('ar'));
  await ar.page.selectOption('#input-repeat', 'custom');
  const arChips = await ar.page.$$eval('#repeat-days .repeat-day', cs => cs.map(c => c.textContent));
  check('weekday chips start on Sunday in Arabic', arChips[0] === 'الأحد' && arChips[6] === 'السبت', arChips.join());
  await ar.context.close();
}

// ── Editing: This task only, or This and future ──
if (run('edit')) {
  const seed = [task('w', 'Team meeting', '2027-01-22T09:00', { type: 'weekly' })];
  const { context, page } = await setup({ seed });
  await page.click(`${row('w')} .task-name`);
  await page.waitForSelector('#modal-overlay.active');
  check('the form shows the task\'s repeat', (await page.inputValue('#input-repeat')) === 'weekly');
  await page.fill('#input-name', 'Team meeting (room 2)');
  await setDeadline(page, '23/01/2027', '11:00 AM');
  await page.click('#btn-save');
  await calm(page, 200);
  const ask = await page.evaluate(() => ({
    shown: !document.getElementById('repeat-ask').hidden, text: document.getElementById('repeat-ask-text').textContent,
    focus: document.activeElement.id, b1: document.getElementById('btn-repeat-this').textContent, b2: document.getElementById('btn-repeat-future').textContent,
  }));
  check('saving changes asks This task only or This and future', ask.shown && ask.focus === 'btn-repeat-this' && ask.b1 === 'This task only' && ask.b2 === 'This and future'
    && await modalOpen(page), JSON.stringify(ask));
  check('nothing saved before the answer', (await stored(page))[0].name === 'Team meeting');
  await page.click('#btn-repeat-this');
  await calm(page, 300);
  let list = await stored(page);
  check('This task only: this one changes, the later ones keep the old details',
    list[0].name === 'Team meeting (room 2)' && list[0].datetime === '2027-01-23T11:00'
    && JSON.stringify(list[0].repeat.keep) === JSON.stringify({ name: 'Team meeting', datetime: '2027-01-22T09:00', label: 'work', priority: 'medium', reminder: 30 }), JSON.stringify(list[0]));
  await page.check(`${row('w')} .task-checkbox`);
  await calm(page, 400);
  list = await stored(page);
  let next = list.find(t => t.id !== 'w');
  check('This task only: the next one is back to the old name and time, on the old weekday',
    next.name === 'Team meeting' && next.datetime === '2027-01-29T09:00' && !('keep' in next.repeat), JSON.stringify(next));
  await context.close();

  const b = await setup({ seed });
  await b.page.click(`${row('w')} .task-name`);
  await b.page.waitForSelector('#modal-overlay.active');
  await b.page.fill('#input-name', 'Team sync');
  await b.page.click('#btn-save');
  await b.page.click('#btn-repeat-future');
  await calm(b.page, 300);
  list = await stored(b.page);
  check('This and future: saved with no kept details', list[0].name === 'Team sync' && !('keep' in list[0].repeat));
  await b.page.check(`${row('w')} .task-checkbox`);
  await calm(b.page, 400);
  next = (await stored(b.page)).find(t => t.id !== 'w');
  check('This and future: the next one has the new name', next.name === 'Team sync' && next.datetime === '2027-01-29T09:00');
  // No ask when only the repeat itself changes, or nothing changes
  await b.page.evaluate(() => hideToast());
  await b.page.click(`${row(next.id)} .task-name`);
  await b.page.waitForSelector('#modal-overlay.active');
  await b.page.selectOption('#input-repeat', 'daily');
  await b.page.click('#btn-save');
  await calm(b.page, 300);
  check('changing only how often saves without asking', !(await modalOpen(b.page)) && (await stored(b.page)).find(t => t.id === next.id).repeat.type === 'daily');
  // Turning the repeat off asks nothing and drops the field
  await b.page.click(`${row(next.id)} .task-name`);
  await b.page.waitForSelector('#modal-overlay.active');
  await b.page.selectOption('#input-repeat', 'none');
  await b.page.click('#btn-save');
  await calm(b.page, 300);
  check('Never: the task no longer repeats', !('repeat' in (await stored(b.page)).find(t => t.id === next.id)));
  await b.context.close();

  // A monthly 31st on 28 February stays on the 31st when edited
  const c = await setup({ seed: [task('m', 'Rent', '2027-02-28T09:00', { type: 'monthly', day: 31 })] });
  await c.page.click(`${row('m')} .task-name`);
  await c.page.waitForSelector('#modal-overlay.active');
  await c.page.fill('#input-name', 'Rent and bills');
  await c.page.click('#btn-save');
  await c.page.click('#btn-repeat-future');
  await calm(c.page, 300);
  check('editing the 28 February one of a 31st keeps day 31', (await stored(c.page))[0].repeat.day === 31, JSON.stringify((await stored(c.page))[0].repeat));
  // Cancel while asked: nothing changes, and it asks afresh next time
  await c.page.click(`${row('m')} .task-name`);
  await c.page.waitForSelector('#modal-overlay.active');
  check('the question is gone when the form opens again', await c.page.$eval('#repeat-ask', el => el.hidden));
  await c.page.fill('#input-name', 'Changed');
  await c.page.click('#btn-save');
  await c.page.click('#btn-cancel');
  await calm(c.page, 300);
  check('Cancel while asked saves nothing', (await stored(c.page))[0].name === 'Rent and bills');
  // Arabic
  await c.page.evaluate(() => setLanguage('ar'));
  await c.page.click(`${row('m')} .task-name`);
  await c.page.waitForSelector('#modal-overlay.active');
  await c.page.fill('#input-name', 'الإيجار');
  await c.page.click('#btn-save');
  const arAsk = await c.page.evaluate(() => [document.getElementById('repeat-ask-text').textContent, document.getElementById('btn-repeat-this').textContent, document.getElementById('btn-repeat-future').textContent]);
  check('the question in Arabic', arAsk.join('|') === 'هل تحفظ التغييرات لهذه المهمة فقط، أم لها وللمرات القادمة؟|هذه المهمة فقط|هذه والقادمة', arAsk.join('|'));
  await c.context.close();
}

// ── Quick add: repeat words ──
if (run('quick')) {
  const { context, page } = await setup({ seed: [] });
  const cases = [
    ['Gym every day', 'Gym', 'daily', null, null],
    ['Read daily 9pm', 'Read', 'daily', null, '21:00'],
    ['Team call every Monday 10am', 'Team call', 'weekly', '2027-01-25', '10:00'],
    ['Standup weekdays 9am', 'Standup', 'weekdays', null, '09:00'],
    ['Pay rent every month', 'Pay rent', 'monthly', null, null],
    ['Clean the house weekly', 'Clean the house', 'weekly', null, null],
    ['Birthday card every year', 'Birthday card', 'yearly', null, null],
    ['Gym every Wednesday', 'Gym', 'weekly', '2027-01-20', null],
    ['Gym every Wednesday 9am', 'Gym', 'weekly', '2027-01-27', '09:00'],
    ['رياضة كل يوم', 'رياضة', 'daily', null, null],
    ['اجتماع كل أسبوع', 'اجتماع', 'weekly', null, null],
    ['إيجار كل شهر', 'إيجار', 'monthly', null, null],
    ['درس كل خميس 7 مساء', 'درس', 'weekly', '2027-01-21', '19:00'],
    ['تمرين كل يوم اثنين', 'تمرين', 'weekly', '2027-01-25', null],
    ['قراءة يوميًا', 'قراءة', 'daily', null, null],
    ['Every day counts', 'counts', 'daily', null, null],
    ['Weekly report tomorrow', 'report', 'weekly', '2027-01-21', null],
    ['Call everyone', 'Call everyone', null, null, null],
  ];
  const out = await page.evaluate(cases => cases.map(([text]) => parseQuickText(text)), cases);
  cases.forEach(([text, name, repeat, date, time], i) => {
    const got = out[i];
    check(`reads "${text}"`, got.name === name && got.repeat === repeat && got.date === date && got.time === time, JSON.stringify(got));
  });
  await quickType(page, 'Gym every day');
  let list = await stored(page);
  check('Enter adds a repeating task, today at 23:59', list.length === 1 && list[0].name === 'Gym' && list[0].datetime === '2027-01-20T23:59' && JSON.stringify(list[0].repeat) === '{"type":"daily"}', JSON.stringify(list));
  check('the toast says how often', (await toastText(page)) === 'Task added: Every day, first on 20 Jan 2027, 11:59 PM', await toastText(page));
  await page.click('#toast-action');
  await calm(page, 400);
  check('Undo takes it away', (await stored(page)).length === 0);
  await quickType(page, 'Rent every month');
  list = await stored(page);
  check('monthly from quick add keeps the day', JSON.stringify(list[0].repeat) === '{"type":"monthly","day":20}');
  // More options fills the form's repeat
  await page.fill('#ai-quick-input', 'Swim every Monday 7am');
  await page.click('#btn-quick-more');
  await page.waitForSelector('#modal-overlay.active');
  check('More options puts the repeat in the form', (await page.inputValue('#input-repeat')) === 'weekly' && (await page.inputValue('#input-name')) === 'Swim'
    && (await page.inputValue('#input-date')) === '25/01/2027');
  await page.keyboard.press('Escape');
  await context.close();

  const ar = await setup({ lang: 'ar', seed: [] });
  await quickType(ar.page, 'اجتماع الفريق أيام الدوام 9 صباحا');
  const arList = await stored(ar.page);
  check('Arabic weekdays from quick add: Sunday to Thursday', arList[0].name === 'اجتماع الفريق' && JSON.stringify(arList[0].repeat) === '{"type":"weekdays","days":[0,1,2,3,4]}', JSON.stringify(arList[0]));
  await ar.context.close();
}

// ── AI features: /parse answers with a repeat ──
if (run('ai')) {
  const mock = { parse: body => ({ body: { name: 'Gym', date: '2027-01-25', time: '07:00', label: 'health', priority: 'low', repeat: 'weekly' } }) };
  const { context, page, calls } = await setup({ seed: [], ai: true, mock });
  await quickType(page, 'gym every monday 7am');
  await wait(400);
  const list = await stored(page);
  check('AI on: the answer\'s repeat goes on the task', calls.some(c => c.path === 'parse') && list.length === 1 && list[0].datetime === '2027-01-25T07:00'
    && JSON.stringify(list[0].repeat) === '{"type":"weekly"}', JSON.stringify(list));
  await page.evaluate(() => hideToast());
  await page.fill('#ai-quick-input', 'gym every monday 7am');
  await page.click('#btn-quick-more');
  await page.waitForSelector('#modal-overlay.active');
  await calm(page, 300);
  check('AI on: More options fills the repeat in the form', (await page.inputValue('#input-repeat')) === 'weekly');
  await page.keyboard.press('Escape');
  await context.close();

  // An answer with no repeat, and an older answer, add a plain task
  const plain = await setup({ seed: [], ai: true, mock: { parse: () => ({ body: { name: 'Call mom', date: '2027-01-21', time: '18:00', label: 'personal', priority: 'low' } }) } });
  await quickType(plain.page, 'call mom tomorrow 6pm');
  await calm(page, 400);
  check('AI on: no repeat in the answer, none on the task', !('repeat' in (await stored(plain.page))[0]));
  await plain.context.close();
  // /parse fails: the local reading still finds the repeat
  const fail = await setup({ seed: [], ai: true });
  await quickType(fail.page, 'Gym every day');
  await wait(600);
  const failed = await stored(fail.page);
  check('AI on but /parse fails: the local reading adds the repeat', failed.length === 1 && failed[0].repeat?.type === 'daily', JSON.stringify(failed));
  await fail.context.close();
}

// ── The card ──
if (run('card')) {
  for (const [lang, theme] of [['en', 'light'], ['ar', 'dark']]) {
    const { context, page } = await setup({ lang, theme });
    const info = await page.evaluate(() => {
      const tag = document.querySelector('.task-row[data-id="w"] .task-repeat');
      return tag && { text: tag.textContent.trim(), title: tag.title, icon: !!tag.querySelector('svg.lucide-repeat, svg'), plain: !!document.querySelector('.task-row[data-id="p"] .task-repeat') };
    });
    const want = lang === 'en' ? ['Repeat: Every week', 'Repeats: Every week'] : ['التكرار: كل أسبوع', 'يتكرر: كل أسبوع'];
    check(`card ${lang}: repeat icon and text, and only on repeating tasks`, info && info.text.replace(/\s+/g, ' ') === want[0] && info.title === want[1] && info.icon && !info.plain, JSON.stringify(info));
    const color = await page.$eval('.task-row[data-id="w"] .task-repeat', el => getComputedStyle(el).color);
    const muted = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--muted').trim());
    check(`card ${lang}/${theme}: repeat text in the muted colour`, !!color && !!muted);
    await context.close();
  }
}

// ── Backup, restore, export; old tasks unchanged ──
if (run('data')) {
  const oldSeed = [
    { id: '1', name: 'Old one', datetime: '2027-01-25T09:00', label: 'work', priority: 'low', completed: false },
    task('w', 'Team meeting', '2027-01-22T09:00', { type: 'weekly', times: 4 }),
  ];
  const { context, page } = await setup({ seed: oldSeed });
  await page.evaluate(() => saveTasks());
  let list = await stored(page);
  check('old tasks keep their exact fields after a save', JSON.stringify(list[0]) === JSON.stringify({ ...oldSeed[0] }), JSON.stringify(list[0]));
  check('repeating tasks keep their repeat after a save', JSON.stringify(list[1].repeat) === '{"type":"weekly","times":4}');
  // Backup
  await page.click('#btn-menu');
  await calm(page, 400);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-backup')]);
  const backup = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
  check('backup includes the repeat', JSON.stringify(backup[1].repeat) === '{"type":"weekly","times":4}' && !('repeat' in backup[0]));
  // Export report
  const [report] = await Promise.all([page.waitForEvent('download'), page.click('#btn-export')]);
  const text = fs.readFileSync(await report.path(), 'utf8');
  check('export lists the repeat on repeating tasks only', text.includes('    Repeat: Every week') && text.split('Repeat:').length === 2);
  // Restore a backup with a repeat, a broken repeat and an old task
  const file = `${process.env.TEMP || process.env.TMPDIR || '/tmp'}/repeat-restore.json`;
  fs.writeFileSync(file, JSON.stringify([
    task('r1', 'Restored daily', '2027-01-21T09:00', { type: 'daily', until: '2027-03-01' }),
    task('r2', 'Broken repeat', '2027-01-21T09:00', { type: 'every hour' }),
    { id: 'r3', name: 'Old', datetime: '2027-01-23T09:00', label: 'work', priority: 'low', completed: false },
  ]));
  await page.setInputFiles('#restore-file-input', file);
  await calm(page, 500);
  list = await stored(page);
  check('restore keeps the repeat as it was', JSON.stringify(list[0].repeat) === '{"type":"daily","until":"2027-03-01"}' && list.length === 3);
  check('a broken repeat restores but never repeats, without errors', !(await page.$(`${row('r2')} .task-repeat`)) && await page.isVisible(`${row('r1')} .task-repeat`));
  await page.evaluate(() => closeAside?.());
  await calm(page, 300);
  await page.check(`${row('r2')} .task-checkbox`);
  await calm(page, 300);
  check('ticking a broken repeat adds nothing', (await stored(page)).length === 3);
  await context.close();
}

// ── Looks: phones, both languages and themes, no overflow, 44px targets ──
if (run('looks') || run('shots')) {
  for (const [name, lang, theme, opts] of [
    ['phone-en-light', 'en', 'light', PHONE],
    ['phone-ar-dark', 'ar', 'dark', PHONE],
    ['phone-320-ar-light', 'ar', 'light', { viewport: { width: 320, height: 640 }, mobile: true }],
    ['desktop-en-dark', 'en', 'dark', {}],
  ]) {
    const { context, page } = await setup({ lang, theme, ...opts });
    await wait(700);
    await page.screenshot({ path: `${SHOTS}/${name}-list.png` });
    await page.click(`${row('w')} .task-name`);
    await page.waitForSelector('#modal-overlay.active');
    await page.selectOption('#input-repeat', 'custom');
    await page.fill('#input-repeat-every', '2');
    await page.click('#repeat-days [data-day="1"]');
    await page.selectOption('#input-repeat-end', 'count');
    await page.fill('#input-repeat-times', '6');
    await page.evaluate(() => document.getElementById('repeat-group').scrollIntoView({ block: 'center' }));
    await calm(page, 400);
    const m = await page.evaluate(() => {
      const group = document.getElementById('repeat-group');
      const modal = document.querySelector('#modal-overlay .modal');
      const box = modal.getBoundingClientRect();
      const fields = [...group.querySelectorAll('select, input, button')].filter(el => el.offsetParent);
      return {
        overflow: document.documentElement.scrollWidth > innerWidth || modal.scrollWidth > modal.clientWidth + 1,
        inside: fields.every(el => { const r = el.getBoundingClientRect(); return r.left >= box.left - 1 && r.right <= box.right + 1; }),
        small: fields.map(el => ({ id: el.id || el.textContent, h: el.getBoundingClientRect().height, w: el.getBoundingClientRect().width })).filter(f => f.h < 43.9 || f.w < 43.9),
        dir: getComputedStyle(group).direction,
      };
    });
    check(`${name}: repeat field fits, no overflow, 44px targets`, !m.overflow && m.inside && m.small.length === 0 && m.dir === (lang === 'ar' ? 'rtl' : 'ltr'), JSON.stringify(m));
    await page.screenshot({ path: `${SHOTS}/${name}-form.png` });
    await page.fill('#input-name', lang === 'ar' ? 'اجتماع' : 'Meeting');
    await page.click('#btn-save');
    await calm(page, 400);
    const ask = await page.evaluate(() => {
      const el = document.getElementById('repeat-ask');
      const r = el.getBoundingClientRect();
      const buttons = [...el.querySelectorAll('button')].map(b => b.getBoundingClientRect());
      return { shown: !el.hidden, inView: r.top >= 0 && r.bottom <= innerHeight + 1, tall: buttons.every(b => b.height >= 43.9) };
    });
    check(`${name}: the question shows on screen with big enough buttons`, ask.shown && ask.inView && ask.tall, JSON.stringify(ask));
    await page.screenshot({ path: `${SHOTS}/${name}-ask.png` });
    await context.close();
  }
  // Contrast of the card's repeat text in both themes
  for (const theme of ['light', 'dark']) {
    const { context, page } = await setup({ theme });
    const ratio = await page.$eval('.task-row[data-id="w"] .task-repeat', el => {
      const rgb = c => c.match(/[\d.]+/g).slice(0, 3).map(Number);
      const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
      let bg = el; let color = 'rgba(0, 0, 0, 0)';
      while (bg && (color === 'rgba(0, 0, 0, 0)' || color === 'transparent')) { color = getComputedStyle(bg).backgroundColor; bg = bg.parentElement; }
      const a = lum(rgb(getComputedStyle(el).color)); const b = lum(rgb(color));
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    });
    check(`card repeat text contrast in ${theme} is AA`, ratio >= 4.5, ratio.toFixed(2));
    await context.close();
  }
}

check('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
const failed = results.filter(r => r.startsWith('FAIL')).length;
console.log(`\n${failed} failed of ${results.length}`);
process.exit(failed ? 1 : 0);
