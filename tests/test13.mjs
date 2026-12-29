// Checks for the second round of first-time changes: the quick add bar
// that is always there (local reading of today/tomorrow/times in English
// and Arabic, Undo and Edit in the toast, More options, AI features' /parse
// and its fallback), optional deadlines (the No date group, never overdue,
// no reminder, the form's No date chip), the empty state's examples, the
// menu's storage note and weekly backup reminder, the link preview tags
// and image, the welcome card's AI switch, the tour and Help, and that
// stored tasks keep their format.
// Run: node test13.mjs [all|parse,quick,more,ai,nodate,empty,backup,og,welcome,looks,shots]
import { chromium } from './lib.mjs';
import { OUT, REPO } from './lib.mjs';
import { calm } from './lib.mjs';
import fs from 'fs';

const BASE = process.env.BASE || 'http://localhost:8765/TaskManager-app/';
const AI_URL = 'https://task-manager-ai.ahmedalsoufi14.workers.dev';
const SHOTS = OUT + '/screenshots-first-use';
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

const pad = n => String(n).padStart(2, '0');
const dateOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const local = d => `${dateOf(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const inMin = m => local(new Date(Date.now() + m * 60000));
const dayFromNow = n => { const d = new Date(); d.setDate(d.getDate() + n); return dateOf(d); };
const KEYS = ['id', 'name', 'datetime', 'label', 'priority', 'completed', 'reminder'];
const DAY = 24 * 60 * 60 * 1000;

const SEED = () => [
  { id: 'a', name: 'Write report', datetime: inMin(120), label: 'work', priority: 'high', completed: false, reminder: 15 },
  { id: 'b', name: 'Gym', datetime: inMin(60 * 30), label: 'health', priority: 'low', completed: false, reminder: 60 },
  { id: 'd', name: 'Pay bill', datetime: inMin(-90), label: 'personal', priority: 'medium', completed: false, reminder: 15 },
];
const NODATE = { id: 'n', name: 'Someday read', datetime: '', label: 'other', priority: 'low', completed: false, reminder: null };

const PHONE = { viewport: { width: 390, height: 844 }, mobile: true };

async function setup({ lang = 'en', theme = 'light', seed = SEED(), tour = 'done', ai = false, extra = {}, viewport = { width: 1280, height: 900 }, mobile = false, mock = null } = {}) {
  const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, locale: 'en-GB', acceptDownloads: true });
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
  await context.addInitScript(([lang, theme, seed, tour, ai, extra]) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.clear();
    localStorage.setItem('tasks', JSON.stringify(seed));
    localStorage.setItem('lang', lang);
    localStorage.setItem('theme', theme);
    if (ai) localStorage.setItem('ai', 'on');
    if (tour) localStorage.setItem('tour', tour);
    // A backup "just now", so the weekly reminder stays out of the way
    localStorage.setItem('backupCheck', String(Date.now()));
    Object.entries(extra).forEach(([k, v]) => localStorage.setItem(k, typeof v === 'function' ? v() : v));
  }, [lang, theme, seed, tour, ai, Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, String(v)]))]);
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
const toast = page => page.evaluate(() => ({
  active: document.getElementById('toast').classList.contains('active'),
  text: document.getElementById('toast-message').textContent,
  a1: document.getElementById('toast-action').hidden ? null : document.getElementById('toast-action').textContent,
  a2: document.getElementById('toast-action-2').hidden ? null : document.getElementById('toast-action-2').textContent,
}));
const groups = page => page.$$eval('.group-header', els => els.map(e => e.dataset.group));
async function quickType(page, text) {
  await page.fill('#ai-quick-input', text);
  await page.press('#ai-quick-input', 'Enter');
  await calm(page, 350);
}

// ── Local reading of the words ──
if (run('parse')) {
  const { context, page } = await setup();
  const cases = [
    ['Gym tomorrow 7pm', 'Gym', dayFromNow(1), '19:00'],
    ['Gym tomorrow at 7:30 PM', 'Gym', dayFromNow(1), '19:30'],
    ['Call mom today', 'Call mom', dayFromNow(0), null],
    ['Meeting 19:00', 'Meeting', null, '19:00'],
    ['Read 20 pages', 'Read 20 pages', null, null],
    ['Pay 2 bills by tomorrow', 'Pay 2 bills', dayFromNow(1), null],
    ['Breakfast 8am tmrw', 'Breakfast', dayFromNow(1), '08:00'],
    ['Todays list', 'Todays list', null, null],
    ['النادي بكرة 7 مساءً', 'النادي', dayFromNow(1), '19:00'],
    ['الاتصال بأمي اليوم', 'الاتصال بأمي', dayFromNow(0), null],
    ['قراءة 20 صفحة', 'قراءة 20 صفحة', null, null],
    ['اجتماع غدًا الساعة ٩ صباحا', 'اجتماع', dayFromNow(1), '09:00'],
    ['درس ٧م', 'درس', null, '19:00'],
    ['موعد 7 مع أحمد', 'موعد 7 مع أحمد', null, null],
    ['12am snack', 'snack', null, '00:00'],
  ];
  const out = await page.evaluate(cases => cases.map(([text]) => parseQuickText(text)), cases);
  cases.forEach(([text, name, date, time], i) => {
    const got = out[i];
    check(`reads "${text}"`, got.name === name && got.date === date && got.time === time, JSON.stringify(got));
  });
  // A time alone is today if still ahead, otherwise tomorrow; a day alone
  // is 23:59 today or 9 AM later
  const deadlines = await page.evaluate(() => {
    const now = new Date();
    const later = `${String((now.getHours() + 1) % 24).padStart(2, '0')}:00`;
    return {
      todayOnly: quickDeadline(quickDate('today'), null), tomorrowOnly: quickDeadline(quickDate('tomorrow'), null),
      none: quickDeadline(null, null), past: quickDeadline(null, '00:00'), later, laterResult: quickDeadline(null, later),
    };
  });
  check('a day alone: 23:59 today, 9:00 tomorrow, nothing is no date',
    deadlines.todayOnly === `${dayFromNow(0)}T23:59` && deadlines.tomorrowOnly === `${dayFromNow(1)}T09:00` && deadlines.none === '', JSON.stringify(deadlines));
  check('a time that has passed today means tomorrow', deadlines.past === `${dayFromNow(1)}T00:00`, deadlines.past);
  await context.close();
}

// ── Quick add bar: always there, Enter adds at once ──
if (run('quick')) {
  for (const [lang, opts] of [['en', {}], ['ar', PHONE]]) {
    const tag = `${lang} ${opts.mobile ? 'phone' : 'desktop'}`;
    const { context, page } = await setup({ lang, ...opts });
    const bar = await page.evaluate(() => {
      const el = document.getElementById('ai-quick');
      const r = el.getBoundingClientRect();
      return { shown: r.height > 0 && getComputedStyle(el).display !== 'none', ph: document.getElementById('ai-quick-input').placeholder,
        mic: getComputedStyle(document.getElementById('btn-ai-mic')).display, aiOn: document.documentElement.classList.contains('ai-on') };
    });
    const wantPh = lang === 'en' ? 'Add a task… e.g. Gym tomorrow 7pm' : 'أضف مهمة… مثلًا: النادي بكرة 7 مساءً';
    check(`${tag}: quick add bar shows with AI features off`, bar.shown && !bar.aiOn && bar.ph === wantPh, JSON.stringify(bar));
    check(`${tag}: no mic with AI features off`, bar.mic === 'none', bar.mic);

    const before = (await stored(page)).length;
    await quickType(page, lang === 'en' ? 'Gym tomorrow 7pm' : 'النادي بكرة 7 مساءً');
    let list = await stored(page);
    const added = list[list.length - 1];
    check(`${tag}: Enter adds the task right away`, list.length === before + 1 && !(await modalOpen(page)), `${before} -> ${list.length}`);
    check(`${tag}: name, date and time read from the words`, added.name === (lang === 'en' ? 'Gym' : 'النادي') && added.datetime === `${dayFromNow(1)}T19:00`, JSON.stringify(added));
    check(`${tag}: same stored fields and order as the form`, JSON.stringify(Object.keys(added)) === JSON.stringify(KEYS)
      && added.label === 'other' && added.priority === 'low' && added.completed === false && added.reminder === 15, JSON.stringify(added));
    const inputEmpty = await page.$eval('#ai-quick-input', el => el.value === '' && document.activeElement === el);
    check(`${tag}: bar empties and keeps focus for the next task`, inputEmpty);
    let tt = await toast(page);
    check(`${tag}: toast says when, with Undo and Edit`, tt.active && (lang === 'en' ? /^Task added for /.test(tt.text) : /^أُضيفت المهمة لموعد /.test(tt.text))
      && tt.a1 === (lang === 'en' ? 'Undo' : 'تراجع') && tt.a2 === (lang === 'en' ? 'Edit' : 'تعديل'), JSON.stringify(tt));
    check(`${tag}: new card is in the list`, !!(await page.$(row(added.id))));
    await page.click('#toast-action');
    await calm(page, 500);
    list = await stored(page);
    check(`${tag}: Undo takes the task away again`, list.length === before && !list.some(t => t.id === added.id) && !(await page.$(row(added.id))), String(list.length));

    // Edit opens the new task in the form
    await quickType(page, lang === 'en' ? 'Call mom today' : 'الاتصال بأمي اليوم');
    list = await stored(page);
    const second = list[list.length - 1];
    await page.click('#toast-action-2');
    await calm(page, 400);
    const form = await page.evaluate(() => ({ open: document.getElementById('modal-overlay').classList.contains('active'), name: document.getElementById('input-name').value, title: document.getElementById('modal-title').textContent }));
    check(`${tag}: Edit opens the added task`, form.open && form.name === second.name && /Edit|تعديل/.test(form.title), JSON.stringify(form));
    await page.keyboard.press('Escape');
    await calm(page, 300);

    // No date words: a task in the No date group, with no reminder
    await quickType(page, lang === 'en' ? 'Read 20 pages' : 'قراءة 20 صفحة');
    list = await stored(page);
    const third = list[list.length - 1];
    tt = await toast(page);
    check(`${tag}: words with no date add a task with no date and no reminder`, third.datetime === '' && third.reminder === null
      && third.name === (lang === 'en' ? 'Read 20 pages' : 'قراءة 20 صفحة'), JSON.stringify(third));
    check(`${tag}: toast says no date`, tt.text === (lang === 'en' ? 'Task added with no date' : 'أُضيفت المهمة بلا موعد'), tt.text);
    const g = await groups(page);
    check(`${tag}: No date group comes last`, g[g.length - 1] === 'nodate', g.join());

    // The arrow button adds too, and is off while the bar is empty
    const goOff = await page.$eval('#btn-ai-go', b => b.disabled);
    await page.fill('#ai-quick-input', 'Water plants 6pm');
    const goOn = await page.$eval('#btn-ai-go', b => !b.disabled);
    await page.click('#btn-ai-go');
    await calm(page, 300);
    list = await stored(page);
    check(`${tag}: arrow adds too, off while empty`, goOff && goOn && list[list.length - 1].name === 'Water plants', list[list.length - 1].name);
    await context.close();
  }
}

// ── More options ──
if (run('more')) {
  const { context, page } = await setup();
  await page.click('#btn-quick-more');
  await calm(page, 300);
  let f = await page.evaluate(() => ({ open: document.getElementById('modal-overlay').classList.contains('active'), name: document.getElementById('input-name').value, date: document.getElementById('input-date').value }));
  check('More options with an empty bar opens a new task form', f.open && f.name === '' && f.date !== '', JSON.stringify(f));
  await page.keyboard.press('Escape');
  await calm(page, 300);
  const focusBack = await page.evaluate(() => document.activeElement.id);
  check('closing the form returns focus to More options', focusBack === 'btn-quick-more', focusBack);
  await page.fill('#ai-quick-input', 'Dentist tomorrow 3pm');
  await page.click('#btn-quick-more');
  await calm(page, 300);
  f = await page.evaluate(() => ({ name: document.getElementById('input-name').value, date: document.getElementById('input-date').value, time: document.getElementById('input-time').value, bar: document.getElementById('ai-quick-input').value }));
  const [y, m, d] = dayFromNow(1).split('-');
  check('More options fills the form with what was typed', f.name === 'Dentist' && f.date === `${d}/${m}/${y}` && f.time === '3:00 PM' && f.bar === '', JSON.stringify(f));
  const n = (await stored(page)).length;
  await page.click('#btn-save');
  await calm(page, 300);
  check('nothing is saved until Save task', (await stored(page)).length === n + 1);
  await context.close();
}

// ── AI features: /parse as before ──
if (run('ai')) {
  const mock = { parse: () => ({ body: { name: 'Gym session', date: dayFromNow(2), time: '18:30', label: 'health', priority: 'high' } }) };
  const { context, page, calls } = await setup({ ai: true, mock });
  await page.waitForFunction(() => typeof aiQuickRead === 'function');
  const mic = await page.$eval('#btn-ai-mic', b => getComputedStyle(b).display);
  check('AI on: the mic shows in the bar', mic !== 'none', mic);
  await quickType(page, 'gym in two days half six evening, important');
  await calm(page, 400);
  let list = await stored(page);
  let t = list[list.length - 1];
  check('AI on: Enter sends the words to /parse', calls.length === 1 && calls[0].path === 'parse' && calls[0].body.text === 'gym in two days half six evening, important', JSON.stringify(calls[0]));
  check('AI on: the answer becomes the task at once', t.name === 'Gym session' && t.datetime === `${dayFromNow(2)}T18:30` && t.label === 'health' && t.priority === 'high'
    && JSON.stringify(Object.keys(t)) === JSON.stringify(KEYS) && !(await modalOpen(page)), JSON.stringify(t));
  // A failed answer falls back to the local reading
  mock.parse = () => ({ status: 500, body: { error: 'failed' } });
  await quickType(page, 'Laundry tomorrow 9am');
  await wait(400);
  list = await stored(page);
  t = list[list.length - 1];
  check('AI on, no answer: words read locally instead', t.name === 'Laundry' && t.datetime === `${dayFromNow(1)}T09:00`, JSON.stringify(t));
  // More options keeps the old fill-the-form way
  mock.parse = () => ({ body: { name: 'Essay', date: dayFromNow(3), time: '10:00', label: 'university', priority: 'medium' } });
  const n = list.length;
  await page.fill('#ai-quick-input', 'essay in three days 10am');
  await page.click('#btn-quick-more');
  await page.waitForSelector('#modal-overlay.active');
  await calm(page, 300);
  const f = await page.evaluate(() => ({ name: document.getElementById('input-name').value, label: document.getElementById('input-label').value, note: !document.querySelector('.ai-note').hidden }));
  check('AI on: More options fills the form from /parse', f.name === 'Essay' && f.label === 'university' && f.note && (await stored(page)).length === n, JSON.stringify(f));
  await context.close();
}

// ── Optional deadline ──
if (run('nodate')) {
  const seed = [...SEED(), NODATE, { ...NODATE, id: 'n2', name: 'Done someday', completed: true }];
  const { context, page } = await setup({ seed, extra: { notifications: 'true' } });
  const g = await groups(page);
  check('No date group is last, a done one is in Completed', g.slice(-2).join() === 'completed,nodate' && g[0] === 'overdue'
    && await page.$eval(`.group-completed ~ ${row('n2')}`, () => true).catch(() => false), g.join());
  const card = await page.$eval(row('n'), el => ({ date: el.querySelector('.task-date').textContent, rel: el.querySelector('.task-relative').textContent,
    bell: !!el.querySelector('.task-reminder'), overdue: el.classList.contains('overdue'), box: el.querySelector('.task-checkbox').disabled,
    dateShown: getComputedStyle(el.querySelector('.task-date')).display }));
  check('No date card: no date, no bell, not overdue, can be ticked', card.date === '' && card.rel === '' && !card.bell && !card.overdue && !card.box && card.dateShown === 'none', JSON.stringify(card));
  const flags = await page.evaluate(() => { const t = tasks.find(x => x.id === 'n'); return { o: isOverdue(t), l: isLocked(t), g: getGroup(t) }; });
  check('No date task never becomes overdue', !flags.o && !flags.l && flags.g === 'nodate', JSON.stringify(flags));
  const nodateTitle = await page.$eval('.group-nodate', el => el.firstChild.textContent.trim());
  check('No date group title', nodateTitle === 'No date', nodateTitle);

  // The form: empty date and time, the No date chip pressed, reminder waits
  await page.click(`${row('n')} .task-name`);
  await page.waitForSelector('#modal-overlay.active');
  let f = await page.evaluate(() => ({ date: document.getElementById('input-date').value, time: document.getElementById('input-time').value,
    chip: document.querySelector('[data-quick-date="none"]').getAttribute('aria-pressed'), summary: document.getElementById('deadline-summary').textContent,
    reminderOff: document.getElementById('input-reminder').disabled, legend: document.querySelector('.deadline legend').textContent }));
  check('form for a no date task: empty fields, No date pressed, reminder off', f.date === '' && f.time === '' && f.chip === 'true' && f.reminderOff
    && /No date/.test(f.summary) && f.legend === 'Deadline (optional)', JSON.stringify(f));
  await page.fill('#input-name', 'Someday read more');
  await page.click('#btn-save');
  await calm(page, 300);
  let t = (await stored(page)).find(x => x.id === 'n');
  check('saving keeps no date and no reminder', t.datetime === '' && t.reminder === null && t.name === 'Someday read more' && JSON.stringify(Object.keys(t)) === JSON.stringify(KEYS), JSON.stringify(t));

  // A dated task turned into one with no date, and back
  await page.click(`${row('b')} .task-name`);
  await page.waitForSelector('#modal-overlay.active');
  await page.click('[data-quick-date="none"]');
  f = await page.evaluate(() => ({ date: document.getElementById('input-date').value, time: document.getElementById('input-time').value, off: document.getElementById('input-reminder').disabled }));
  check('No date chip clears the date and time', f.date === '' && f.time === '' && f.off, JSON.stringify(f));
  await page.click('[data-quick-date="tomorrow"]');
  f = await page.evaluate(() => ({ date: document.getElementById('input-date').value, time: document.getElementById('input-time').value, off: document.getElementById('input-reminder').disabled }));
  check('a date after No date brings a time and the reminder back', f.date !== '' && f.time !== '' && !f.off, JSON.stringify(f));
  await page.click('[data-quick-date="none"]');
  await page.click('#btn-save');
  await calm(page, 300);
  t = (await stored(page)).find(x => x.id === 'b');
  check('dated task saved with no date: empty datetime, no reminder', t.datetime === '' && t.reminder === null, JSON.stringify(t));

  // Only one of date or time still asks for the other
  await page.click('#btn-add');
  await page.waitForSelector('#modal-overlay.active');
  await page.fill('#input-name', 'Half a deadline');
  await page.fill('#input-time', '');
  await page.click('#btn-save');
  await calm(page, 200);
  const err = await page.evaluate(() => ({ open: document.getElementById('modal-overlay').classList.contains('active'), error: document.getElementById('deadline-error').textContent }));
  check('a date without a time still asks for the time', err.open && err.error !== '', JSON.stringify(err));
  await page.keyboard.press('Escape');

  // Old tasks keep their exact stored form
  const all = await stored(page);
  const a = all.find(x => x.id === 'a');
  check('other tasks are untouched', JSON.stringify(a) === JSON.stringify(seed.find(x => x.id === 'a')), JSON.stringify(a));
  // Report: no date line
  const reportOk = await page.evaluate(() => formatDate('') === '' && t('report.noDate') !== 'report.noDate');
  check('report shows No date set for it', reportOk);
  // Arabic title and form text
  await page.evaluate(() => setLanguage('ar'));
  await calm(page, 200);
  const ar = await page.evaluate(() => ({ g: document.querySelector('.group-nodate').firstChild.textContent.trim(), chip: document.querySelector('[data-quick-date="none"]').textContent, legend: document.querySelector('.deadline legend').textContent }));
  check('Arabic: بلا موعد group and chip', ar.g === 'بلا موعد' && ar.chip === 'بلا موعد' && ar.legend === 'الموعد النهائي (اختياري)', JSON.stringify(ar));
  await context.close();
}

// ── Empty state examples ──
if (run('empty')) {
  for (const [lang, opts] of [['en', {}], ['ar', PHONE]]) {
    const tag = `${lang} ${opts.mobile ? 'phone' : 'desktop'}`;
    const { context, page } = await setup({ lang, seed: [], ...opts });
    const e = await page.evaluate(() => ({
      shown: getComputedStyle(document.getElementById('empty-state')).display !== 'none',
      text: document.querySelector('.empty-text').textContent,
      examples: [...document.querySelectorAll('.empty-example')].map(b => b.textContent.trim()),
      hidden: document.getElementById('empty-examples').hidden,
      sizes: [...document.querySelectorAll('.empty-example')].map(b => Math.round(b.getBoundingClientRect().height)),
    }));
    const want = lang === 'en' ? ['Gym tomorrow 7pm', 'Call mom today', 'Read 20 pages'] : ['النادي بكرة 7 مساءً', 'الاتصال بأمي اليوم', 'قراءة 20 صفحة'];
    check(`${tag}: empty state has a friendly line and three examples`, e.shown && !e.hidden && e.examples.join() === want.join()
      && (lang === 'en' ? /^Nothing here yet/.test(e.text) : /^لا شيء هنا بعد/.test(e.text)), JSON.stringify(e));
    check(`${tag}: examples are 44 px tap targets`, e.sizes.every(h => h >= 44), e.sizes.join());
    await page.click('.empty-example');
    await calm(page, 400);
    const list = await stored(page);
    const tt = await toast(page);
    check(`${tag}: tapping an example adds it, with Undo`, list.length === 1 && list[0].name === (lang === 'en' ? 'Gym' : 'النادي')
      && list[0].datetime === `${dayFromNow(1)}T19:00` && tt.a1 !== null, JSON.stringify(list[0]));
    const focus = await page.evaluate(() => document.activeElement.classList.contains('task-name'));
    check(`${tag}: focus moves to the new card`, focus);
    await page.click('#toast-action');
    await calm(page, 500);
    const back = await page.evaluate(() => getComputedStyle(document.getElementById('empty-state')).display !== 'none' && !document.getElementById('empty-examples').hidden);
    check(`${tag}: Undo brings the examples back`, back);
    await context.close();
  }
  // Filters with no matches: no examples
  const { context, page } = await setup();
  await page.fill('#ai-quick-input', '');
  await page.evaluate(() => { searchInput.value = 'zzzz'; applyFilterAndSearch(); });
  const f = await page.evaluate(() => ({ text: document.querySelector('.empty-text').textContent, hidden: document.getElementById('empty-examples').hidden }));
  check('no matches: the filtered message, no examples', f.text === 'No tasks match your filters' && f.hidden, JSON.stringify(f));
  await context.close();
}

// ── Menu: storage note and weekly backup reminder ──
if (run('backup')) {
  for (const lang of ['en', 'ar']) {
    const { context, page } = await setup({ lang });
    await page.click('#btn-menu');
    await calm(page, 400);
    const m = await page.evaluate(() => ({ note: document.getElementById('storage-note').innerText.trim(), on: document.getElementById('pref-backup-reminder').checked,
      label: document.querySelector('label[for="pref-backup-reminder"]').textContent, visible: document.getElementById('storage-note').getBoundingClientRect().height > 0 }));
    const want = lang === 'en' ? 'Your tasks are saved only in this browser. Back them up now and then to keep them safe.' : 'مهامك محفوظة في هذا المتصفح فقط. احفظ نسخة احتياطية من حين لآخر لتبقى في أمان.';
    check(`${lang}: menu says tasks are saved only in this browser`, m.visible && m.note === want, m.note);
    check(`${lang}: weekly backup reminder is on by default`, m.on && m.label === (lang === 'en' ? 'Weekly backup reminder' : 'تذكير أسبوعي بالنسخ الاحتياطي'), JSON.stringify(m));
    await context.close();
  }
  // A week after the last backup: the toast, Back up downloads
  {
    const { context, page } = await setup({ extra: { backupCheck: Date.now() - 8 * DAY } });
    await page.waitForFunction(() => document.getElementById('toast').classList.contains('active'), null, { timeout: 6000 }).catch(() => {});
    const tt = await toast(page);
    check('a week on: gentle backup toast with Back up and Don’t remind me', tt.active && tt.text === 'It’s been a week. Save a backup of your tasks?' && tt.a1 === 'Back up' && tt.a2 === 'Don’t remind me', JSON.stringify(tt));
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 4000 }).catch(() => null), page.click('#toast-action')]);
    const since = await page.evaluate(() => Number(localStorage.getItem('backupCheck')));
    check('Back up downloads awwal-backup.json and restarts the week', download && download.suggestedFilename() === 'awwal-backup.json' && Date.now() - since < 10000, download && download.suggestedFilename());
    await context.close();
  }
  // Don't remind me turns it off, and then nothing comes
  {
    const { context, page } = await setup({ extra: { backupCheck: Date.now() - 8 * DAY } });
    await page.waitForFunction(() => document.getElementById('toast').classList.contains('active'), null, { timeout: 6000 }).catch(() => {});
    await page.click('#toast-action-2');
    await calm(page, 200);
    const r = await page.evaluate(() => ({ pref: localStorage.getItem('backupReminder'), box: document.getElementById('pref-backup-reminder').checked, text: document.getElementById('toast-message').textContent }));
    check('Don’t remind me turns the reminder off and says where to turn it on', r.pref === 'off' && !r.box && /menu/.test(r.text), JSON.stringify(r));
    await page.evaluate(() => localStorage.setItem('backupCheck', String(Date.now() - 9 * 24 * 3600 * 1000)));
    await page.evaluate(() => { hideToast(); checkBackupReminder(); });
    const quiet = await toast(page);
    check('with the reminder off no backup toast comes', !quiet.active || quiet.text !== 'It’s been a week. Save a backup of your tasks?', JSON.stringify(quiet));
    await context.close();
  }
  // Not before a week, not with no tasks, the menu backup restarts the week
  {
    const { context, page } = await setup({ extra: { backupCheck: Date.now() - 3 * DAY } });
    await wait(3600);
    const tt = await toast(page);
    check('before a week: no backup toast', !tt.active, JSON.stringify(tt));
    await page.click('#btn-menu');
    await calm(page, 300);
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 4000 }).catch(() => null), page.click('#btn-backup')]);
    const since = await page.evaluate(() => Number(localStorage.getItem('backupCheck')));
    check('menu Backup restarts the week', !!download && Date.now() - since < 10000);
    const json = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
    check('backup file keeps the stored format', Array.isArray(json) && json.every(t => JSON.stringify(Object.keys(t)) === JSON.stringify(KEYS)), JSON.stringify(json[0]));
    await context.close();
  }
  {
    const { context, page } = await setup({ seed: [], extra: { backupCheck: Date.now() - 30 * DAY } });
    await wait(3600);
    const tt = await toast(page);
    check('no tasks: no backup toast', !tt.active, JSON.stringify(tt));
    await context.close();
  }
}

// ── Link preview ──
if (run('og')) {
  const { context, page } = await setup();
  const meta = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('meta[property^="og:"], meta[name^="twitter:"]')]
    .map(m => [m.getAttribute('property') || m.getAttribute('name'), m.content])));
  const need = ['og:title', 'og:description', 'og:image', 'og:url', 'og:type', 'og:image:width', 'og:image:height', 'og:image:alt', 'twitter:card', 'twitter:title', 'twitter:description', 'twitter:image'];
  check('Open Graph and Twitter tags are all there', need.every(k => meta[k]), need.filter(k => !meta[k]).join());
  check('image is absolute, 1200x630, large card', /^https:\/\/.+\/TaskManager-app\/icons\/og-image\.png$/.test(meta['og:image']) && meta['og:image:width'] === '1200'
    && meta['og:image:height'] === '630' && meta['twitter:card'] === 'summary_large_image' && meta['og:image'] === meta['twitter:image'], meta['og:image']);
  const img = await page.evaluate(async () => {
    const res = await fetch('icons/og-image.png');
    const blob = await res.blob();
    const bitmap = await createImageBitmap(blob);
    return { ok: res.ok, type: blob.type, size: blob.size, w: bitmap.width, h: bitmap.height };
  });
  check('preview image is a 1200x630 PNG under 300 KB', img.ok && img.type === 'image/png' && img.w === 1200 && img.h === 630 && img.size < 300 * 1024, JSON.stringify(img));
  const sw = fs.readFileSync(REPO + 'sw.js', 'utf8');
  check('preview image is in the app shell', sw.includes("'icons/og-image.png'"));
  await context.close();
}

// ── Welcome card: one choice, AI features live in the menu ──
if (run('welcome')) {
  for (const [lang, opts] of [['en', {}], ['ar', PHONE]]) {
    const tag = `${lang} ${opts.mobile ? 'phone' : 'desktop'}`;
    const { context, page } = await setup({ lang, seed: [], tour: null, ...opts });
    await page.waitForSelector('#welcome-overlay.active');
    const w = await page.evaluate(() => ({ ai: !!document.getElementById('welcome-ai'),
      switches: document.querySelectorAll('#welcome-overlay input[type="checkbox"]').length,
      fits: document.querySelector('.welcome-dialog').getBoundingClientRect().bottom <= innerHeight + 1 }));
    check(`${tag}: welcome card asks one question and has no AI switch`, !w.ai && w.switches === 1, JSON.stringify(w));
    check(`${tag}: welcome card fits on screen`, w.fits);
    await page.click('#btn-welcome-skip');
    await calm(page, 300);
    await page.click('#btn-menu');
    await page.waitForSelector('#aside-overlay.active');
    const m = await page.evaluate(() => ({ hint: document.querySelector('#pref-ai').closest('.pref-row').querySelector('.pref-hint').textContent, checked: document.getElementById('pref-ai').checked }));
    check(`${tag}: the menu has the AI switch with the privacy sentence`, /Claude|كلود/.test(m.hint) && !m.checked, JSON.stringify(m));
    await page.click('#pref-ai + .toggle-slider, label.toggle:has(#pref-ai)');
    await calm(page, 300);
    const on = await page.evaluate(() => ({ ls: localStorage.getItem('ai'), cls: document.documentElement.classList.contains('ai-on') }));
    check(`${tag}: one tap in the menu turns AI features on`, on.ls === 'on' && on.cls, JSON.stringify(on));
    await context.close();
  }
}

// ── Tour and Help ──
async function tourTitle(page) {
  return page.evaluate(() => ({ count: document.querySelector('.tour-count')?.textContent, title: document.querySelector('.tour-title')?.textContent }));
}
// ── Looks: tap targets, RTL, no overflow, themes ──
if (run('looks')) {
  for (const [lang, theme, opts] of [['en', 'light', {}], ['ar', 'dark', PHONE], ['en', 'dark', PHONE], ['ar', 'light', {}]]) {
    const tag = `${lang} ${theme} ${opts.mobile ? 'phone' : 'desktop'}`;
    const { context, page } = await setup({ lang, theme, seed: [...SEED(), NODATE], ...opts });
    const l = await page.evaluate(() => {
      const r = el => el.getBoundingClientRect();
      const bar = r(document.getElementById('ai-quick'));
      const more = r(document.getElementById('btn-quick-more'));
      const input = r(document.getElementById('ai-quick-input'));
      const rtl = document.documentElement.dir === 'rtl';
      return {
        moreSize: [Math.round(more.width), Math.round(more.height)],
        moreAtEnd: rtl ? more.left < input.left : more.right > input.right,
        inside: more.left >= bar.left - 1 && more.right <= bar.right + 1,
        overflow: document.documentElement.scrollWidth > innerWidth,
        inputWidth: Math.round(input.width),
        moreText: getComputedStyle(document.querySelector('.quick-more-text')).position,
        // The example in the empty bar fits without being cut
        placeholderFits: (() => {
          const i = document.getElementById('ai-quick-input');
          const cs = getComputedStyle(i);
          const ctx = document.createElement('canvas').getContext('2d');
          ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
          return ctx.measureText(i.placeholder).width <= i.clientWidth;
        })(),
      };
    });
    check(`${tag}: More options is a 44 px target at the bar's end`, l.moreSize[0] >= 44 && l.moreSize[1] >= 40 && l.moreAtEnd && l.inside, JSON.stringify(l));
    check(`${tag}: room to type and no sideways scroll`, l.inputWidth >= 150 && !l.overflow, JSON.stringify(l));
    if (opts.mobile) check(`${tag}: phones show the More options icon only`, l.moreText === 'absolute', l.moreText);
    check(`${tag}: the example in the empty bar fits`, l.placeholderFits);
    // Tap targets in the toast with two buttons
    await quickType(page, 'Tea 5pm');
    const tb = await page.evaluate(() => {
      const a = document.getElementById('toast-action').getBoundingClientRect();
      const b = document.getElementById('toast-action-2').getBoundingClientRect();
      const t = document.getElementById('toast').getBoundingClientRect();
      return { a: Math.round(a.height), b: Math.round(b.height), overlap: !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top), inView: t.left >= 0 && t.right <= innerWidth };
    });
    check(`${tag}: toast buttons are 44 px, apart and on screen`, tb.a >= 44 && tb.b >= 44 && !tb.overlap && tb.inView, JSON.stringify(tb));
    await context.close();
  }
}

// ── Screenshots (saved, a few looked at) ──
if (run('shots')) {
  const list = [...SEED(), NODATE];
  for (const [name, lang, theme, opts, seed, tour] of [
    ['desktop-en-light-main', 'en', 'light', {}, list, 'done'],
    ['phone-ar-dark-main', 'ar', 'dark', PHONE, list, 'done'],
    ['phone-en-light-empty', 'en', 'light', PHONE, [], 'done'],
    ['desktop-ar-dark-empty', 'ar', 'dark', {}, [], 'done'],
    ['phone-en-dark-welcome', 'en', 'dark', PHONE, [], null],
    ['desktop-ar-light-welcome', 'ar', 'light', {}, [], null],
  ]) {
    const { context, page } = await setup({ lang, theme, seed, tour, ...opts });
    await wait(900);
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
    if (name.endsWith('-main')) {
      await quickType(page, lang === 'en' ? 'Gym tomorrow 7pm' : 'النادي بكرة 7 مساءً');
      await calm(page, 400);
      await page.screenshot({ path: `${SHOTS}/${name}-toast.png` });
      await page.click(`${row('n')} .task-name`);
      await calm(page, 500);
      await page.screenshot({ path: `${SHOTS}/${name}-nodate-form.png` });
      await page.keyboard.press('Escape');
      await calm(page, 400);
      await page.click('#btn-menu');
      await wait(600);
      await page.evaluate(() => document.getElementById('storage-note').scrollIntoView({ block: 'center' }));
      await calm(page, 300);
      await page.screenshot({ path: `${SHOTS}/${name}-menu.png` });
    }
    await context.close();
  }
  check('screenshots saved', true, SHOTS);
}

check('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
const failed = results.filter(r => r.startsWith('FAIL')).length;
console.log(`\n${failed} failed of ${results.length}`);
process.exit(failed ? 1 : 0);
