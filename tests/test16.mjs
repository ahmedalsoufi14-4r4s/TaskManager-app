// Checks for the Statistics page, on a fake clock with seeded data: the
// completion time (set when ticked, cleared when not done, kept on edit,
// absent on old tasks), the numbers (weeks that start on Monday in English and
// Sunday in Arabic, on-time rate, streaks across midnight, empty data, old
// tasks without a time), the page (opens from the menu and the progress card,
// loads only then, Esc, focus, charts with summaries and tables, accent on
// today, mirrored in Arabic, counting up, reduced motion), the tour and Help,
// and the looks on phones in both languages and themes.
// Run: node test16.mjs [all|data,numbers,page,charts,motion,guide,looks]
import { chromium } from './lib.mjs';
import { OUT } from './lib.mjs';
import { calm } from './lib.mjs';
import fs from 'fs';

const BASE = process.env.BASE || 'http://localhost:8765/TaskManager-app/';
const SHOTS = OUT + '/screenshots-stats';
fs.mkdirSync(SHOTS, { recursive: true });
const PARTS = (process.argv[2] || 'all').split(',');
const run = s => PARTS.includes('all') || PARTS.includes(s);
const results = [];
const printResult = line => { results.push(line); console.log(line); };
process.on('exit', code => { if (code) console.log(`CRASH  exit code ${code} after ${results.length} results`); });
const check = (name, ok, extra = '') => printResult(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra !== '' ? '  -> ' + extra : ''}`);
const errors = [];
let blocked = false;
const browser = await chromium.launch({ channel: 'chrome', headless: true });

// Wednesday 20 January 2027, 10:00 in Riyadh. The week starts on Monday 18
// in English and on Sunday 17 in Arabic.
const NOW = '2027-01-20T10:00:00+03:00';
const PHONE = { viewport: { width: 390, height: 844 }, mobile: true };

const task = (id, name, datetime, more = {}) => ({
  id, name, datetime, label: 'work', priority: 'medium', completed: false, reminder: 30, ...more,
});
const done = (id, at, more = {}) => task(id, `Done ${id}`, '', { completed: true, completedAt: at, ...more });
// Done on Sat 16, Sun 17, Mon 18 (23:59), Tue 19 (00:00, just after midnight)
// and Wed 20; one old task without a time; one overdue; one open
const SEED = () => [
  done('a', '2027-01-16T09:00:00', { datetime: '2027-01-16T12:00', priority: 'high' }),
  done('b', '2027-01-17T09:00:00', { datetime: '2027-01-17T08:00', label: 'personal' }),
  done('c', '2027-01-18T23:59:30', { datetime: '2027-01-19T10:00', priority: 'low' }),
  done('d', '2027-01-19T00:00:30', { label: 'health', priority: 'high' }),
  done('e', '2027-01-20T08:00:00', { datetime: '2027-01-20T09:00' }),
  task('f', 'Old finished', '2027-01-05T10:00', { completed: true, label: 'university', priority: 'low' }),
  task('g', 'Overdue one', '2027-01-10T08:00'),
  task('h', 'Open one', '2027-01-25T12:00'),
];

async function setup({ lang = 'en', theme = 'light', seed = SEED(), now = NOW, since = '2027-01-01', viewport = { width: 1280, height: 900 }, mobile = false, reduced = false } = {}) {
  const context = await browser.newContext({
    viewport, isMobile: mobile, hasTouch: mobile, locale: 'en-GB', timezoneId: 'Asia/Riyadh',
    reducedMotion: reduced ? 'reduce' : 'no-preference',
  });
  await context.clock.setFixedTime(new Date(now));
  await context.addInitScript(([lang, theme, seed, since]) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.clear();
    localStorage.setItem('tasks', JSON.stringify(seed));
    localStorage.setItem('lang', lang);
    localStorage.setItem('theme', theme);
    localStorage.setItem('tour', 'done');
    localStorage.setItem('backupCheck', String(Date.now()));
    if (since) localStorage.setItem('statsSince', since);
  }, [lang, theme, seed, since]);
  const page = await context.newPage();
  page.on('console', m => { if (m.type() === 'error' && !(blocked && /ERR_FAILED/.test(m.text()))) errors.push(m.text()); });
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(BASE);
  await page.waitForSelector('#btn-add svg');
  return { context, page };
}

const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('tasks')));
const storedTask = async (page, id) => (await stored(page)).find(x => x.id === id);
const row = id => `.task-row[data-id="${id}"]`;
const isOpen = page => page.$eval('.stats-overlay', el => el.classList.contains('active')).catch(() => false);
const openFromCard = async page => { await page.click('#btn-stats-card'); await page.waitForSelector('.stats-overlay.active .stat-card'); await calm(page); };
const openFromMenu = async page => {
  await page.click('#btn-menu');
  await page.click('#btn-stats');
  await page.waitForSelector('.stats-overlay.active .stat-card');
  await calm(page);
};
// The number on a card, from its screen reader text
const card = (page, id) => page.$eval(`[data-stat="${id}"]`, el => ({
  n: el.dataset.n === undefined ? null : Number(el.dataset.n),
  text: el.querySelector('.stat-value').textContent.replace(/\s+/g, ' ').trim(),
  sub: el.querySelector('.stat-sub').textContent.trim(),
}));
const compute = (page, now = NOW, weekStart = 1) => page.evaluate(([now, weekStart]) => {
  const data = statsCompute(tasks, new Date(now), weekStart, localStorage.getItem('statsSince') || '');
  return { week: [data.thisWeek, data.lastWeek], rate: data.onTime.rate, streak: data.streak, overdue: data.overdue, labels: data.labels, priorities: data.priorities, days: data.days.map(d => d.value), weeks: data.weeks.map(w => w.value), since: data.since, gap: data.gap, completed: data.completed };
}, [now, weekStart]);

// ── The completion time ──
if (run('data')) {
  const { context, page } = await setup({ seed: [
    task('t1', 'Tick me', '2027-01-25T12:00'),
    task('t2', 'Select me', '2027-01-26T12:00'),
    task('t3', 'Menu me', '2027-01-27T12:00'),
    task('t4', 'Repeats', '2027-01-21T12:00', { repeat: { type: 'daily' } }),
    task('old', 'Old finished', '2027-01-05T10:00', { completed: true }),
  ], since: '' });
  const before = await storedTask(page, 'old');
  check('old completed tasks have no time and are not changed on load', before.completedAt === undefined && Object.keys(before).sort().join() === 'completed,datetime,id,label,name,priority,reminder');
  check('tracking start is remembered on first load', /^\d{4}-\d\d-\d\d$/.test(await page.evaluate(() => localStorage.getItem('statsSince'))));

  await page.check(`${row('t1')} .task-checkbox`);
  await calm(page);
  const t1 = await storedTask(page, 't1');
  check('ticking records the time as local text like a deadline', /^2027-01-20T10:00:\d\d$/.test(t1.completedAt), t1.completedAt);
  check('an undone tick leaves the task as it was', await (async () => {
    await page.click('#toast-action');
    await calm(page);
    const back = await storedTask(page, 't1');
    return back.completed === false && !('completedAt' in back);
  })());

  await page.click('#btn-select');
  await page.click(`${row('t2')}`);
  await page.click('#btn-select-complete');
  await calm(page);
  check('Select mode complete records the time', /^2027-01-20T/.test((await storedTask(page, 't2')).completedAt || ''));

  await page.click(`${row('t3')} .task-more`);
  await page.click('.task-menu-item[data-action="complete"]');
  await calm(page);
  check('the card menu records the time', /^2027-01-20T/.test((await storedTask(page, 't3')).completedAt || ''));
  await page.click(`${row('t3')} .task-more`);
  await page.click('.task-menu-item[data-action="complete"]');
  await calm(page);
  const t3 = await storedTask(page, 't3');
  check('not done clears the time', t3.completed === false && !('completedAt' in t3));

  await page.check(`${row('t4')} .task-checkbox`);
  await calm(page);
  const list = await stored(page);
  const finished = list.find(x => x.id === 't4');
  const next = list.find(x => x.name === 'Repeats' && x.id !== 't4');
  check('a repeating task keeps its time and the next one has none', /^2027-01-20T/.test(finished.completedAt) && next && !('completedAt' in next));

  // Edit a finished task: the time stays
  await page.click(`${row('t2')} .task-name`);
  await page.waitForSelector('#modal-overlay.active');
  await page.fill('#input-name', 'Select me, renamed');
  await page.click('#btn-save');
  await calm(page);
  const t2 = await storedTask(page, 't2');
  check('editing a finished task keeps its completion time', t2.name === 'Select me, renamed' && t2.completed && /^2027-01-20T/.test(t2.completedAt), JSON.stringify(t2));

  // A copy of a finished task is not done
  await page.click(`${row('t2')} .task-more`);
  await page.click('.task-menu-item[data-action="duplicate"]');
  await calm(page);
  const copy = (await stored(page)).find(x => x.name === 'Select me, renamed' && x.id !== 't2');
  check('a copy of a finished task is open and has no time', copy && copy.completed === false && !('completedAt' in copy));

  // Backup and restore carry the time
  const backup = await stored(page);
  check('the stored tasks carry completedAt for the finished ones', backup.find(x => x.id === 't2').completedAt && backup.filter(x => x.completed).length >= 2);
  await context.close();
}

// ── The numbers ──
if (run('numbers')) {
  const { context, page } = await setup();
  await openFromCard(page);
  const en = await compute(page, NOW, 1);
  const ar = await compute(page, NOW, 0);
  check('English week starts on Monday: this week counts Mon, Tue and Wed', en.week[0] === 3, JSON.stringify(en.week));
  check('English last week is Sat and Sun', en.week[1] === 2, JSON.stringify(en.week));
  check('Arabic week starts on Sunday: this week also counts Sunday', ar.week[0] === 4 && ar.week[1] === 1, JSON.stringify(ar.week));
  check('on-time rate counts only finished tasks that had a deadline and a time', en.rate === 75, String(en.rate));
  check('streak runs across midnight (23:59 then 00:00) and today counts', en.streak.current === 5 && en.streak.best === 5 && en.streak.todayDone, JSON.stringify(en.streak));
  check('overdue counts open tasks past their deadline only', en.overdue === 1, String(en.overdue));
  check('labels and priorities count every finished task, even old ones', en.labels.find(x => x.label === 'university')?.count === 1 && en.priorities.map(x => x.count).join() === '2,2,2', JSON.stringify([en.labels, en.priorities]));
  check('last 7 days: one a day from Sat 16, nothing before', en.days.join() === '0,0,1,1,1,1,1', en.days.join());
  check('last 8 weeks: this week is last and counts the week so far', en.weeks.length === 8 && en.weeks[7] === 3 && en.weeks[6] === 2, en.weeks.join());

  // The page shows them
  check('the cards show the numbers', (await card(page, 'thisWeek')).n === 3 && (await card(page, 'onTime')).n === 75 && (await card(page, 'streak')).n === 5 && (await card(page, 'overdue')).n === 1);
  check('this week says where it starts', /18/.test((await card(page, 'thisWeek')).sub), (await card(page, 'thisWeek')).sub);
  check('the tracking note appears where history is missing', /01\/01\/2027/.test(await page.textContent('.stats-note')), await page.textContent('.stats-note'));

  // Streaks on other days
  const later = await compute(page, '2027-01-21T10:00:00+03:00');
  check('a streak is kept until the day after: nothing yet today still counts', later.streak.current === 5 && !later.streak.todayDone, JSON.stringify(later.streak));
  const lost = await compute(page, '2027-01-22T10:00:00+03:00');
  check('a streak ends after a full day without one, the best stays', lost.streak.current === 0 && lost.streak.best === 5, JSON.stringify(lost.streak));
  await context.close();

  // A day and a half of real use across midnight: the page counts both days
  {
    const { context, page } = await setup({ seed: [task('x', 'Before midnight', '2027-01-21T12:00'), task('y', 'After midnight', '2027-01-21T13:00')], now: '2027-01-20T23:59:50+03:00', since: '2027-01-20' });
    await page.check(`${row('x')} .task-checkbox`);
    await calm(page);
    await context.clock.setFixedTime(new Date('2027-01-21T00:00:30+03:00'));
    await page.reload();
    await page.waitForSelector('#btn-add svg');
    await page.check(`${row('y')} .task-checkbox`);
    await calm(page);
    await openFromCard(page);
    const streak = await card(page, 'streak');
    check('ticking before and after midnight makes a 2 day streak', streak.n === 2, JSON.stringify(streak));
    await context.close();
  }

  // Empty data
  {
    const { context, page } = await setup({ seed: [], since: '' });
    await openFromCard(page);
    const empty = await compute(page);
    check('no tasks: zeros (last week has no data: tracking started this week), no streak, no rate, no crash', empty.week.join() === '0,' && empty.rate === null && empty.streak.current === 0 && empty.completed === 0);
    check('no tasks: says where to begin and draws the charts', (await page.$('.stats-empty')) && (await page.$$('.stat-chart svg')).length === 3);
    check('no tasks: the on-time card shows no data instead of 0%', (await card(page, 'onTime')).n === null && /No data/.test((await card(page, 'onTime')).text));
    check('no tasks: summaries say nothing was completed', /0 tasks/.test(await page.textContent('[data-chart="days"] .stat-summary')) && /Nothing completed/.test(await page.textContent('[data-chart="labels"] .stat-summary')));
    await context.close();
  }

  // Only old completed tasks: totals by label and priority, no time based numbers
  {
    const { context, page } = await setup({ seed: [task('o1', 'Old 1', '', { completed: true }), task('o2', 'Old 2', '', { completed: true, label: 'health', priority: 'high' })], since: '2027-01-20' });
    await openFromCard(page);
    const old = await compute(page);
    check('old tasks without a time count by label and priority only', old.completed === 2 && old.week.join() === '0,' && old.streak.best === 0 && old.labels.length === 2);
    check('the note says tracking started on the saved day', /20\/01\/2027/.test(await page.textContent('.stats-note')));
    check('days before tracking show no data instead of zero', (await page.$$('[data-chart="days"] table td')).length === 7 && (await page.$$eval('[data-chart="days"] table td', els => els.filter(e => e.textContent === 'No data').length)) === 6);
    await context.close();
  }
}

// ── The page ──
if (run('page')) {
  const { context, page } = await setup();
  const requests = [];
  page.on('request', r => requests.push(r.url()));
  check('the page code is not loaded before it is opened', !(await page.$('script[src="stats.js"]')) && !requests.some(u => /stats\.(js|css)/.test(u)));
  await page.click('#btn-menu');
  check('the menu has a Statistics row', /Statistics/.test(await page.textContent('#btn-stats')));
  await page.click('#btn-stats');
  await page.waitForSelector('.stats-overlay.active .stat-card');
  await calm(page);
  check('opening from the menu loads stats.js and stats.css', requests.some(u => /stats\.js/.test(u)) && requests.some(u => /stats\.css/.test(u)));
  check('it opens as a dialog with a name and focus on Close', await page.evaluate(() => {
    const d = document.querySelector('.stats-dialog');
    return d.getAttribute('role') === 'dialog' && d.getAttribute('aria-modal') === 'true' && document.getElementById('stats-title').textContent === 'Statistics' && document.activeElement.classList.contains('stats-close');
  }));
  check('it has six cards and four charts', (await page.$$('.stat-card')).length === 6 && (await page.$$('.stat-chart')).length === 4);
  await page.keyboard.press('Tab');
  check('Tab stays inside the page', await page.evaluate(() => document.querySelector('.stats-dialog').contains(document.activeElement)));
  await page.keyboard.press('n');
  check('the N shortcut does not open a new task behind the page', !(await page.$eval('#modal-overlay', el => el.classList.contains('active'))));
  await page.keyboard.press('Escape');
  await calm(page);
  check('Esc closes the page and keeps the side menu open', !(await isOpen(page)) && await page.$eval('#aside-overlay', el => el.classList.contains('active')));
  check('focus goes back to the Statistics row', await page.evaluate(() => document.activeElement.id === 'btn-stats'));
  await page.click('#btn-close-aside');
  await calm(page);

  await page.click('#btn-stats-card');
  await page.waitForSelector('.stats-overlay.active .stat-card');
  check('the progress card opens it too', await isOpen(page));
  await page.click('.stats-close');
  await calm(page);
  check('Close returns focus to the progress card', !(await isOpen(page)) && await page.evaluate(() => document.activeElement.id === 'btn-stats-card'));
  await page.click('#btn-stats-card');
  await page.waitForSelector('.stats-overlay.active .stat-card');
  await page.mouse.click(5, 5);
  await calm(page);
  check('clicking outside closes it', !(await isOpen(page)));

  // Numbers follow the tasks: tick a task, open again
  await page.check(`${row('h')} .task-checkbox`);
  await calm(page);
  await openFromCard(page);
  check('opening again shows the new numbers', (await card(page, 'thisWeek')).n === 4 && (await card(page, 'overdue')).n === 1);
  await context.close();

  // A failed load says so and can be tried again
  {
    const { context, page } = await setup();
    blocked = true;
    await context.route('**/stats.js', route => route.abort());
    await page.click('#btn-stats-card');
    await page.waitForFunction(() => document.getElementById('toast')?.classList.contains('active'));
    check('a failed load shows a message and no half page', /could not load/.test(await page.textContent('#toast-message')) && !(await isOpen(page)));
    await context.unroute('**/stats.js');
    await page.click('#btn-stats-card');
    await page.waitForSelector('.stats-overlay.active .stat-card');
    check('and works on the next try', await isOpen(page));
    await context.close();
  }
}

// ── The charts ──
if (run('charts')) {
  for (const lang of ['en', 'ar']) {
    const { context, page } = await setup({ lang });
    await openFromCard(page);
    const info = await page.evaluate(() => {
      const box = id => document.querySelector(`[data-chart="${id}"]`);
      const xs = id => [...box(id).querySelectorAll('svg .chart-lab')].filter(l => !l.classList.contains('sub')).map(l => Number(l.getAttribute('x')));
      return {
        hidden: [...document.querySelectorAll('.stat-chart svg')].every(s => s.getAttribute('aria-hidden') === 'true'),
        summary: ['days', 'weeks', 'labels', 'priority'].map(id => box(id).querySelector('.stat-summary').textContent.length > 8),
        rows: ['days', 'weeks', 'labels', 'priority'].map(id => box(id).querySelectorAll('table tbody tr').length),
        srOnly: [...document.querySelectorAll('.stat-chart table')].every(t => t.classList.contains('sr-only') && t.querySelector('caption') && t.querySelector('th[scope="col"]') && t.querySelector('th[scope="row"]')),
        nowBars: ['days', 'weeks'].map(id => box(id).querySelectorAll('.bar.now').length),
        nowFill: getComputedStyle(box('days').querySelector('.bar.now')).fill,
        barFill: getComputedStyle(box('days').querySelector('.bar:not(.now)')).fill,
        nowX: Number(box('days').querySelector('.bar.now').getAttribute('x')),
        otherX: Number(box('days').querySelector('.bar:not(.now)').getAttribute('x')),
        weekNowX: Number(box('weeks').querySelector('.bar.now').getAttribute('x')),
        weekOtherX: Number(box('weeks').querySelector('.bar:not(.now)').getAttribute('x')),
        labelX: xs('days'),
        width: document.documentElement.scrollWidth <= innerWidth,
        summaryDays: box('days').querySelector('.stat-summary').textContent,
      };
    });
    check(`${lang}: each chart is hidden from screen readers and has a text summary`, info.hidden && info.summary.every(Boolean));
    check(`${lang}: each chart has a table for screen readers (7 days, 8 weeks, labels, 3 priorities)`, info.srOnly && info.rows[0] === 7 && info.rows[1] === 8 && info.rows[2] >= 1 && info.rows[3] === 3, info.rows.join());
    check(`${lang}: only today and this week are the accent`, info.nowBars.join() === '1,1' && info.nowFill !== info.barFill, `${info.nowFill} vs ${info.barFill}`);
    check(`${lang}: the summary is written in the language`, lang === 'en' ? /last 7 days/.test(info.summaryDays) : /آخر 7 أيام/.test(info.summaryDays), info.summaryDays);
    check(`${lang}: today is on the ${lang === 'en' ? 'right' : 'left'} (charts mirror)`, lang === 'en' ? info.nowX > info.otherX && info.weekNowX > info.weekOtherX : info.nowX < info.otherX && info.weekNowX < info.weekOtherX, `${info.nowX} ${info.otherX}`);
    const sorted = [...info.labelX].sort((a, b) => a - b);
    check(`${lang}: day names are in order along the axis`, lang === 'en' ? info.labelX.join() === sorted.join() : info.labelX.join() === sorted.reverse().join(), info.labelX.join());
    check(`${lang}: nothing makes the page scroll sideways`, info.width);
    // Rows start on the start side
    const rows = await page.evaluate(() => {
      const svg = document.querySelector('[data-chart="priority"] svg');
      const bar = svg.querySelector('.hbar');
      const name = svg.querySelector('.chart-name');
      return { barX: Number(bar.getAttribute('x')), barW: Number(bar.getAttribute('width')), width: Number(svg.getAttribute('width')), anchor: name.getAttribute('text-anchor') };
    });
    check(`${lang}: priority and label rows start on the start side`, lang === 'en' ? rows.barX === 0 && rows.anchor === 'start' : Math.abs(rows.barX + rows.barW - rows.width) < 1 && rows.anchor === 'end', JSON.stringify(rows));
    await context.close();
  }

  // The chart follows a resize without redrawing the whole page
  {
    const { context, page } = await setup();
    await openFromCard(page);
    const w1 = await page.$eval('[data-chart="days"] svg', el => Number(el.getAttribute('width')));
    await page.setViewportSize({ width: 420, height: 800 });
    await page.waitForFunction(w => Number(document.querySelector('[data-chart="days"] svg').getAttribute('width')) < w, w1);
    check('the charts redraw at the new width', true);
    check('and a redraw does not replay the entrance', await page.$eval('[data-chart="days"] svg', el => !el.classList.contains('enter')));
    await context.close();
  }
}

// ── Numbers count up, reduced motion ──
if (run('motion')) {
  {
    const { context, page } = await setup();
    await page.click('#btn-stats-card');
    await page.waitForSelector('.stats-overlay.active .stat-card');
    const early = await page.$eval('[data-stat="thisWeek"] .count', el => getComputedStyle(el).getPropertyValue('--n').trim());
    await calm(page, 3000);
    const late = await page.$eval('[data-stat="thisWeek"] .count', el => getComputedStyle(el).getPropertyValue('--n').trim());
    check('numbers count up to the real value when the page opens', late === '3' && early !== late, `${early} -> ${late}`);
    check('the percentage counts up with its sign', (await page.$eval('[data-stat="onTime"] .count', el => getComputedStyle(el).getPropertyValue('--n').trim())) === '75' && await page.$eval('[data-stat="onTime"] .count', el => el.classList.contains('pct')));
    // Switching language redraws without replaying the count or the entrance
    await page.evaluate(() => setLanguage('ar'));
    const after = await page.evaluate(() => ({
      content: getComputedStyle(document.querySelector('[data-stat="thisWeek"] .count')).getPropertyValue('--n').trim(),
      enter: document.querySelector('.stats-body').classList.contains('enter'),
      grow: document.querySelector('.chart.enter') !== null,
      title: document.getElementById('stats-title').textContent,
    }));
    check('a language switch redraws in Arabic with the numbers already there', after.content === '4' && !after.enter && !after.grow && after.title === 'الإحصائيات', JSON.stringify(after));
    await context.close();
  }
  {
    const { context, page } = await setup({ reduced: true });
    await page.click('#btn-stats-card');
    await page.waitForSelector('.stats-overlay.active .stat-card');
    const state = await page.evaluate(() => ({
      content: getComputedStyle(document.querySelector('[data-stat="thisWeek"] .count')).getPropertyValue('--n').trim(),
      animated: [...document.querySelectorAll('.stats-dialog *')].some(el => getComputedStyle(el).animationName !== 'none' && getComputedStyle(el).animationName !== ''),
    }));
    check('reduced motion: numbers are there at once and nothing animates', state.content === '3' && !state.animated, JSON.stringify(state));
    await context.close();
  }
}

// ── Tour and Help ──
if (run('guide')) {
  const { context, page } = await setup();
  await page.click('#btn-menu');
  await page.click('#btn-help');
  await page.waitForSelector('.help-overlay.active');
  await calm(page);
  await page.fill('.help-input', 'statistics');
  const topics = await page.$$eval('.help-match:not([hidden])', els => els.map(e => e.textContent));
  check('Help finds the Statistics topic and tip', topics.length >= 2 && topics.some(x => /streak/i.test(x)), topics.length + '');
  await page.keyboard.press('Escape');
  await context.close();

  const arCtx = await setup({ lang: 'ar' });
  await arCtx.page.click('#btn-menu');
  await arCtx.page.click('#btn-help');
  await arCtx.page.waitForSelector('.help-overlay.active');
  await arCtx.page.fill('.help-input', 'إحصائيات');
  check('Arabic Help finds it too', (await arCtx.page.$$('.help-match:not([hidden])')).length >= 2);
  await arCtx.context.close();

  const tourCtx = await setup();
  await tourCtx.page.evaluate(() => startTour({ opener: document.body }));
  await tourCtx.page.waitForSelector('.tour-card');
  let found = false;
  for (let i = 0; i < 60 && !found; i++) {
    const title = await tourCtx.page.textContent('.tour-title');
    if (/statistics/i.test(title)) {
      found = true;
      const open = await tourCtx.page.$eval('#aside-overlay', el => el.classList.contains('active'));
      check('the tour has a Statistics step that points at the menu row', open);
    } else {
      await tourCtx.page.keyboard.press('ArrowRight');
      await calm(tourCtx.page);
    }
  }
  if (!found) check('the tour has a Statistics step that points at the menu row', false, 'step not reached');
  await tourCtx.context.close();
}

// ── Looks ──
if (run('looks')) {
  for (const [lang, theme] of [['en', 'light'], ['ar', 'dark'], ['en', 'dark']]) {
    const { context, page } = await setup({ lang, theme, ...PHONE });
    await openFromCard(page);
    const layout = await page.evaluate(() => {
      const d = document.querySelector('.stats-dialog');
      const cards = [...document.querySelectorAll('.stat-card')];
      return {
        fits: document.documentElement.scrollWidth <= innerWidth && d.scrollWidth <= d.clientWidth + 1,
        cards: cards.every(c => c.scrollWidth <= c.clientWidth + 1),
        charts: [...document.querySelectorAll('.chart')].every(s => s.getBoundingClientRect().right <= d.getBoundingClientRect().right + 1 && s.getBoundingClientRect().left >= d.getBoundingClientRect().left - 1),
        close: document.querySelector('.stats-close').getBoundingClientRect().height >= 44,
        bar: getComputedStyle(document.querySelector('.bar:not(.now):not(.nodata)')).fill,
        tint: getComputedStyle(document.documentElement).getPropertyValue('--main-tint').trim(),
        dir: getComputedStyle(d).direction,
      };
    });
    check(`${lang} ${theme} phone: no sideways scroll, cards and charts fit, Close is 44 px`, layout.fits && layout.cards && layout.charts && layout.close, JSON.stringify(layout));
    check(`${lang} ${theme} phone: bars use the main tint token`, (() => {
      const hex = layout.tint.replace('#', '');
      const rgb = `rgb(${parseInt(hex.slice(0, 2), 16)}, ${parseInt(hex.slice(2, 4), 16)}, ${parseInt(hex.slice(4, 6), 16)})`;
      return layout.bar === rgb;
    })(), `${layout.bar} ${layout.tint}`);
    check(`${lang} ${theme} phone: the page reads in the right direction`, layout.dir === (lang === 'ar' ? 'rtl' : 'ltr'));
    await page.screenshot({ path: `${SHOTS}/${lang}-${theme}-top.png` });
    await page.evaluate(() => { document.querySelector('.stats-dialog').scrollTop = 99999; });
    await calm(page);
    await page.screenshot({ path: `${SHOTS}/${lang}-${theme}-bottom.png` });
    await context.close();
  }
  {
    const { context, page } = await setup({ viewport: { width: 1280, height: 900 } });
    await openFromMenu(page);
    await page.screenshot({ path: `${SHOTS}/desktop-en-light.png` });
    await context.close();
  }
}

check('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
const failed = results.filter(r => r.startsWith('FAIL')).length;
console.log(`\n${failed} failed of ${results.length}`);
process.exit(failed ? 1 : 0);
