import { chromium } from './lib.mjs';
import { calm } from './lib.mjs';
import fs from 'fs';

const BASE = process.env.BASE || 'http://localhost:8765/TaskManager-app/';
const results = [];
// Prints each result as it happens, so a crash never hides the ones before it
const printResult = line => { results.push(line); console.log(line); };
process.on('exit', code => { if (code) console.log(`CRASH  exit code ${code} after ${results.length} results`); });
const check = (name, ok, extra = '') => printResult(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra !== '' ? '  -> ' + extra : ''}`);
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const errors = [];

const browser = await chromium.launch({ channel: 'chrome', headless: true });

async function setup({ time, timezoneId = 'Europe/London', locale = 'en-GB', seed = [], viewport = { width: 1000, height: 900 }, store = {}, notify = false }) {
  const context = await browser.newContext({ timezoneId, locale, viewport, acceptDownloads: true });
  await context.addInitScript(() => { try { if (localStorage.getItem('tour') === null) localStorage.setItem('tour', 'done'); } catch {} });
  const page = await context.newPage();
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(e.message));
  if (notify) {
    await page.addInitScript(() => {
      window.__notes = [];
      window.Notification = class {
        constructor(title, opts) { window.__notes.push({ title, body: opts && opts.body }); }
        static permission = 'granted';
        static requestPermission() { return Promise.resolve('granted'); }
      };
    });
  }
  await page.clock.install({ time });
  await page.goto(BASE);
  await page.evaluate(([s, extra]) => {
    localStorage.clear();
    localStorage.setItem('tasks', JSON.stringify(s));
    Object.entries(extra).forEach(([k, v]) => localStorage.setItem(k, v));
  }, [seed, store]);
  await page.reload();
  await page.waitForSelector(seed.length ? '.task-row' : '#empty-state');
  return { context, page };
}

const fields = page => page.evaluate(() => ({
  date: document.getElementById('input-date').value,
  time: document.getElementById('input-time').value,
  period: [...document.querySelectorAll('.ampm-btn[aria-pressed="true"]')].map(b => b.textContent).join(),
  summary: document.getElementById('deadline-summary').textContent,
  warning: !document.getElementById('deadline-warning').hidden,
  error: document.getElementById('deadline-error').hidden ? '' : document.getElementById('deadline-error').textContent,
  pressed: [...document.querySelectorAll('.chip[aria-pressed="true"]')].map(c => c.textContent),
}));
const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('tasks')));
const focused = page => page.evaluate(() => document.activeElement.id || document.activeElement.getAttribute('aria-label') || document.activeElement.textContent.trim());
const isOpen = page => page.$eval('#modal-overlay', el => el.classList.contains('active'));
const calOpen = page => page.$eval('#calendar', el => !el.hidden);
// Marked invalid: aria-invalid plus the red border (inline style before the restyle, a class after it)
const invalid = (page, id) => page.$eval(`#${id}`, el => el.getAttribute('aria-invalid') === 'true'
  && (el.style.borderColor === 'rgb(239, 68, 68)' || el.classList.contains('invalid')));
const FORMAT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const SAT = '2026-10-17T14:20:00+01:00';
async function typeInto(page, sel, text) {
  await page.fill(sel, '');
  await page.focus(sel);
  await page.keyboard.type(text);
  await page.focus('#input-name');
}
async function setPeriod(page, p) { await page.click(`.ampm-btn[data-period="${p}"]`); }

// ── Defaults, quick dates and quick times ──
{
  const { context, page } = await setup({ time: SAT });
  await page.click('#btn-add');
  let f = await fields(page);
  check('default: today at next full hour, 12-hour', f.date === '17/10/2026' && f.time === '3:00 PM' && f.period === 'PM', JSON.stringify(f));
  check('default summary', f.summary === 'Due Sat 17 Oct 2026, 3:00 PM · in 40 min · Reminder 2:45 PM' && eq(f.pressed, ['Today']) && !f.warning, f.summary);
  const titles = await page.$$eval('[data-quick-date]:not([data-quick-date="none"])', els => els.map(e => e.title));
  check('quick date tooltips (next week is +7 days)', eq(titles, ['Saturday, 17 October 2026', 'Sunday, 18 October 2026', 'Saturday, 24 October 2026']), titles.join(' | '));
  await page.click('[data-quick-date="tomorrow"]');
  check('Tomorrow', (await fields(page)).date === '18/10/2026');
  await page.click('[data-quick-date="next-week"]');
  f = await fields(page);
  check('Next week is today + 7', f.date === '24/10/2026' && f.summary.startsWith('Due Sat 24 Oct 2026, 3:00 PM') && eq(f.pressed, ['Next week']), JSON.stringify(f));
  const labels = await page.$$eval('[data-quick-time]', els => els.map(e => e.textContent));
  check('quick time labels', eq(labels, ['9:00 AM', '12:00 PM', '5:00 PM', '11:59 PM']), labels.join(','));
  for (const [v, text, period] of [['09:00', '9:00 AM', 'AM'], ['12:00', '12:00 PM', 'PM'], ['17:00', '5:00 PM', 'PM'], ['23:59', '11:59 PM', 'PM']]) {
    await page.click(`[data-quick-time="${v}"]`);
    f = await fields(page);
    check(`quick time ${text}`, f.time === text && f.period === period && f.pressed.includes(text), JSON.stringify(f));
  }
  await page.fill('#input-date', '');
  await page.click('[data-quick-time="17:00"]');
  check('quick time with empty date fills today', (await fields(page)).date === '17/10/2026');
  await context.close();
}

for (const [now, key, expect] of [
  ['2026-10-28T10:00:00Z', 'next-week', '04/11/2026'],
  ['2026-12-28T10:00:00Z', 'next-week', '04/01/2027'],
  ['2028-02-22T10:00:00Z', 'next-week', '29/02/2028'],
  ['2027-02-22T10:00:00Z', 'next-week', '01/03/2027'],
  ['2026-10-31T10:00:00Z', 'tomorrow', '01/11/2026'],
  ['2026-12-31T10:00:00Z', 'tomorrow', '01/01/2027'],
  ['2028-02-28T10:00:00Z', 'tomorrow', '29/02/2028'],
  ['2027-02-28T10:00:00Z', 'tomorrow', '01/03/2027'],
]) {
  const { context, page } = await setup({ time: now });
  await page.click('#btn-add');
  await page.click(`[data-quick-date="${key}"]`);
  const f = await fields(page);
  check(`${key} from ${now.slice(0, 10)}`, f.date === expect, f.date);
  await context.close();
}

// ── Typed times ──
{
  const { context, page } = await setup({ time: SAT });
  await page.click('#btn-add');
  const cases = [
    ['2:30pm', 'AM', '2:30 PM', 'PM', '14:30'], ['2:30 PM', 'AM', '2:30 PM', 'PM', '14:30'],
    ['230pm', 'AM', '2:30 PM', 'PM', '14:30'], ['2.30 pm', 'AM', '2:30 PM', 'PM', '14:30'],
    ['2:30 p.m.', 'AM', '2:30 PM', 'PM', '14:30'], ['2:30P', 'AM', '2:30 PM', 'PM', '14:30'],
    ['9', 'AM', '9:00 AM', 'AM', '09:00'], ['9', 'PM', '9:00 PM', 'PM', '21:00'],
    ['9am', 'PM', '9:00 AM', 'AM', '09:00'], ['930', 'AM', '9:30 AM', 'AM', '09:30'],
    ['14:30', 'AM', '2:30 PM', 'PM', '14:30'], ['1430', 'AM', '2:30 PM', 'PM', '14:30'],
    ['12am', 'PM', '12:00 AM', 'AM', '00:00'], ['12:00 AM', 'PM', '12:00 AM', 'AM', '00:00'],
    ['12pm', 'AM', '12:00 PM', 'PM', '12:00'], ['12:00 PM', 'AM', '12:00 PM', 'PM', '12:00'],
    ['12:30 am', 'PM', '12:30 AM', 'AM', '00:30'], ['12:30 pm', 'AM', '12:30 PM', 'PM', '12:30'],
    ['11:59 pm', 'AM', '11:59 PM', 'PM', '23:59'], ['0', 'PM', '12:00 AM', 'AM', '00:00'],
    ['00:00', 'PM', '12:00 AM', 'AM', '00:00'], ['0:30', 'PM', '12:30 AM', 'AM', '00:30'],
    ['23:59', 'AM', '11:59 PM', 'PM', '23:59'], ['12', 'PM', '12:00 PM', 'PM', '12:00'],
    ['12', 'AM', '12:00 AM', 'AM', '00:00'],
  ];
  const bad = [];
  for (const [typed, before, shown, after, value] of cases) {
    await page.fill('#input-time', '');
    await setPeriod(page, before);
    await typeInto(page, '#input-time', typed);
    const f = await fields(page);
    const live = await page.evaluate(tx => parseTime(tx), shown);
    if (f.time !== shown || f.period !== after || !live || live.time !== value) bad.push(`${typed}/${before} -> ${f.time} ${f.period} ${live && live.time}`);
  }
  check(`all ${cases.length} typed time formats tidy correctly`, bad.length === 0, bad.join(' | '));

  for (const [typed, expect] of [['12:00 AM', '2026-10-18T00:00'], ['12:00 PM', '2026-10-18T12:00'], ['12:30 AM', '2026-10-18T00:30'], ['12:30 PM', '2026-10-18T12:30'], ['11:59 PM', '2026-10-18T23:59']]) {
    await page.fill('#input-name', `Save ${typed}`);
    await page.fill('#input-date', '18/10/2026');
    await page.fill('#input-time', typed);
    await page.click('#btn-save');
    const s = await stored(page);
    if (s[s.length - 1].datetime !== expect) check(`save ${typed}`, false, s[s.length - 1].datetime);
    await page.click('#btn-add');
  }
  check('12 AM, 12 PM, 12:30 AM/PM and 11:59 PM save correctly', true);
  const listTimes = await page.$$eval('.task-date', els => els.map(e => e.textContent));
  check('list shows them in 12-hour form', eq(listTimes, ['18 Oct 2026, 12:00 AM', '18 Oct 2026, 12:30 AM', '18 Oct 2026, 12:00 PM', '18 Oct 2026, 12:30 PM', '18 Oct 2026, 11:59 PM']), listTimes.join(' | '));

  await page.fill('#input-name', 'Bad time');
  const badTimes = [];
  for (const tm of ['13pm', '0am', '24:00', '12:60', '25', 'abc', '2:3', '2:30xm']) {
    await page.fill('#input-time', tm);
    await page.click('#btn-save');
    const f = await fields(page);
    if (!(await isOpen(page)) || f.error !== 'Enter a time like 2:30 PM' || !(await invalid(page, 'input-time')) || (await focused(page)) !== 'input-time') badTimes.push(`${tm}: ${f.error}`);
  }
  check('invalid times blocked with message, red border and focus', badTimes.length === 0, badTimes.join(' | '));
  await page.fill('#input-time', '');
  await page.click('#btn-save');
  check('empty time blocked', (await fields(page)).error === 'Enter a time');
  await page.fill('#input-time', '4');
  check('typing clears the time error', (await fields(page)).error === '' && !(await invalid(page, 'input-time')));

  await page.fill('#input-time', '2:30 PM');
  await setPeriod(page, 'AM');
  let f = await fields(page);
  check('PM -> AM rewrites the time', f.time === '2:30 AM' && f.period === 'AM' && f.summary.includes('2:30 AM'), JSON.stringify(f));
  await setPeriod(page, 'PM');
  check('AM -> PM rewrites back', (await fields(page)).time === '2:30 PM');
  await page.fill('#input-time', '12:00 PM');
  await setPeriod(page, 'AM');
  check('12:00 PM -> AM is midnight', (await fields(page)).time === '12:00 AM' && (await page.evaluate(() => parseTime(document.getElementById('input-time').value).time)) === '00:00');
  await setPeriod(page, 'PM');
  check('12:00 AM -> PM is noon', (await fields(page)).time === '12:00 PM');
  await page.fill('#input-time', '14:30');
  await setPeriod(page, 'AM');
  check('typed 14:30 then AM gives 2:30 AM', (await fields(page)).time === '2:30 AM');
  await page.fill('#input-time', '');
  await setPeriod(page, 'PM');
  await typeInto(page, '#input-time', '5');
  check('empty field: pick PM, type 5 -> 5:00 PM', (await fields(page)).time === '5:00 PM');
  await page.fill('#input-time', '7:1');
  await setPeriod(page, 'AM');
  check('toggle on a half-typed time keeps the text', (await fields(page)).time === '7:1' && (await fields(page)).period === 'AM');
  await context.close();
}

// ── Typed dates ──
{
  const { context, page } = await setup({ time: SAT });
  await page.click('#btn-add');
  await page.fill('#input-date', '');
  await page.focus('#input-date');
  await page.keyboard.type('17');
  check('slash added after the day', (await page.inputValue('#input-date')) === '17/');
  await page.keyboard.type('10');
  check('slash added after the month', (await page.inputValue('#input-date')) === '17/10/');
  await page.keyboard.type('2026');
  check('full date typed with auto slashes', (await page.inputValue('#input-date')) === '17/10/2026');
  for (let i = 0; i < 5; i++) await page.keyboard.press('Backspace');
  check('backspace removes the slash without adding it back', (await page.inputValue('#input-date')) === '17/10');
  for (const [tx, expect] of [['17102026', '17/10/2026'], ['1/2/2026', '01/02/2026'], ['1/12/2026', '01/12/2026'], ['01022026', '01/02/2026'], ['1-2-2026', '01/02/2026'], ['1.2.2026', '01/02/2026'], ['29/02/2028', '29/02/2028'], ['31/12/2026', '31/12/2026']]) {
    await typeInto(page, '#input-date', tx);
    const v = await page.inputValue('#input-date');
    if (v !== expect) check(`typed date ${tx}`, false, v);
  }
  check('typed dates tidy to DD/MM/YYYY', true);

  const impossible = [
    ['31/02/2026', 'Day must be between 01 and 28 for February 2026'],
    ['29/02/2026', 'Day must be between 01 and 28 for February 2026'],
    ['30/02/2028', 'Day must be between 01 and 29 for February 2028'],
    ['31/04/2026', 'Day must be between 01 and 30 for April 2026'],
    ['00/01/2026', 'Day must be between 01 and 31 for January 2026'],
    ['15/13/2026', 'Month must be between 01 and 12'],
    ['15/00/2026', 'Month must be between 01 and 12'],
    ['17/10/1899', 'Year must be 1900 or later'],
    ['1/2/26', 'Enter the date as DD/MM/YYYY'],
    ['17/10', 'Enter the date as DD/MM/YYYY'],
  ];
  await page.fill('#input-name', 'Date check');
  const badDates = [];
  for (const [tx, msg] of impossible) {
    await typeInto(page, '#input-date', tx);
    const blur = await fields(page);
    const blurRed = await invalid(page, 'input-date');
    await page.click('#btn-save');
    const f = await fields(page);
    if (blur.error !== msg || !blurRed || f.error !== msg || (await focused(page)) !== 'input-date' || !(await isOpen(page))) badDates.push(`${tx}: blur "${blur.error}" save "${f.error}"`);
  }
  check('impossible dates rejected on blur and save with clear messages', badDates.length === 0, badDates.join(' | '));
  const summaryShown = () => page.$eval('#deadline-summary', el => !el.hidden);
  await typeInto(page, '#input-date', '31/02/2026');
  check('error replaces the preview line', !(await summaryShown()) && (await fields(page)).error !== '');
  await typeInto(page, '#input-date', '28/02/2026');
  check('preview returns once fixed', (await summaryShown()) && (await fields(page)).error === '' && (await fields(page)).summary.startsWith('Due Sat 28 Feb 2026'), (await fields(page)).summary);
  await page.fill('#input-time', '');
  check('prompt says only the time is missing', (await fields(page)).summary === 'Pick a time');
  await page.fill('#input-time', '5pm');
  await page.fill('#input-date', '');
  check('prompt says only the date is missing', (await fields(page)).summary === 'Pick a date');
  await page.click('#btn-save');
  check('empty date blocked', (await fields(page)).error === 'Pick a date' && (await invalid(page, 'input-date')) && !(await summaryShown()));
  await page.fill('#input-date', '29/02/2028');
  await page.fill('#input-time', '9am');
  await page.click('#btn-save');
  check('leap day saves', (await stored(page))[0].datetime === '2028-02-29T09:00');
  await context.close();
}

// ── Calendar ──
{
  const { context, page } = await setup({ time: SAT });
  await page.click('#btn-add');
  await page.click('#btn-calendar');
  const cal = await page.evaluate(() => ({
    open: !document.getElementById('calendar').hidden,
    expanded: document.getElementById('btn-calendar').getAttribute('aria-expanded'),
    title: document.getElementById('cal-title').textContent,
    head: [...document.querySelectorAll('.calendar-grid th')].map(x => x.textContent).join(' '),
    blanks: [...document.querySelectorAll('#cal-body tr:first-child td')].filter(td => !td.children.length).length,
    days: document.querySelectorAll('.cal-day').length,
    focus: document.activeElement.dataset.date,
    today: document.querySelector('.cal-day[aria-current="date"]').dataset.date,
    selected: document.querySelector('.cal-day[aria-pressed="true"]').dataset.date,
    label: document.querySelector('[data-date="2026-10-17"]').getAttribute('aria-label'),
  }));
  check('calendar opens on the selected month, Monday first', cal.open && cal.expanded === 'true' && cal.title === 'October 2026' && cal.head === 'Mo Tu We Th Fr Sa Su' && cal.blanks === 3 && cal.days === 31, JSON.stringify(cal));
  check('calendar focus, today and selected day', cal.focus === '2026-10-17' && cal.today === '2026-10-17' && cal.selected === '2026-10-17' && cal.label === 'Saturday, 17 October 2026', JSON.stringify(cal));
  await page.click('[data-date="2026-10-20"]');
  check('click a day sets the field and closes', (await fields(page)).date === '20/10/2026' && !(await calOpen(page)) && (await focused(page)) === 'btn-calendar');

  await page.keyboard.press('Enter');
  check('Enter on calendar button opens it, does not save', (await calOpen(page)) && (await isOpen(page)) && (await stored(page)).length === 0);
  for (const [k, expect] of [['ArrowRight', '2026-10-21'], ['ArrowDown', '2026-10-28'], ['ArrowLeft', '2026-10-27'], ['ArrowUp', '2026-10-20'], ['PageDown', '2026-11-20'], ['Home', '2026-11-16'], ['End', '2026-11-22'], ['PageUp', '2026-10-22']]) {
    await page.keyboard.press(k);
    const now = await page.evaluate(() => document.activeElement.dataset.date);
    if (now !== expect) check(`calendar key ${k}`, false, now);
  }
  check('calendar keyboard navigation', true);
  await page.keyboard.press('PageDown');
  await page.keyboard.press('Enter');
  check('Enter on a day picks it', (await fields(page)).date === '22/11/2026' && !(await calOpen(page)));
  await page.click('#btn-calendar');
  await page.keyboard.press('Escape');
  check('Esc closes only the calendar', !(await calOpen(page)) && (await isOpen(page)) && (await focused(page)) === 'btn-calendar');
  await page.click('#btn-calendar');
  await page.click('#input-name');
  check('click outside closes the calendar', !(await calOpen(page)));
  await page.click('#btn-calendar');
  await page.click('#cal-next');
  await page.click('#cal-next');
  check('next month button', (await page.textContent('#cal-title')) === 'January 2027');
  await page.click('#cal-prev');
  check('previous month button', (await page.textContent('#cal-title')) === 'December 2026');
  await page.keyboard.press('Escape');
  await page.fill('#input-date', '15/02/2028');
  await page.click('#btn-calendar');
  check('leap February has 29 days', (await page.$$('.cal-day')).length === 29);
  await page.keyboard.press('Escape');
  await page.fill('#input-date', '15/02/2027');
  await page.click('#btn-calendar');
  check('February 2027 has 28 days', (await page.$$('.cal-day')).length === 28);
  await page.keyboard.press('Escape');
  await page.fill('#input-date', '31/02/2026');
  await page.click('#btn-calendar');
  check('impossible typed date opens on today', (await page.textContent('#cal-title')) === 'October 2026' && !(await page.$('.cal-day[aria-pressed="true"]')));
  await page.click('[data-date="2026-10-30"]');
  check('picking a day clears the date error', (await fields(page)).error === '' && !(await invalid(page, 'input-date')) && (await fields(page)).date === '30/10/2026');
  await page.click('#btn-calendar');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  check('second Esc closes the modal', !(await isOpen(page)));
  await page.keyboard.press('n');
  await page.click('#btn-calendar');
  await page.click('#btn-cancel');
  await page.click('#btn-add');
  check('calendar closed when modal reopens', !(await calOpen(page)));
  await context.close();
}

// ── US and UK browsers look the same, except the order in the date field ──
{
  const snaps = [];
  for (const [locale, timezoneId] of [['en-US', 'Europe/London'], ['en-GB', 'Europe/London'], ['en-US', 'America/New_York'], ['en-GB', 'America/New_York']]) {
    const seed = [{ id: '1', name: 'Region', datetime: '2026-10-17T15:05', label: 'work', priority: 'low', completed: false }];
    const { context, page } = await setup({ time: SAT, locale, timezoneId, seed });
    await page.locator('.task-row .task-name').click();
    const f = await fields(page);
    await page.click('#btn-calendar');
    snaps.push({
      locale, date: f.date, time: f.time, period: f.period, summaryStart: f.summary.split(' · ')[0],
      list: await page.textContent('.task-date'), tip: await page.getAttribute('.task-date', 'title'),
      calTitle: await page.textContent('#cal-title'), calHead: await page.$$eval('.calendar-grid th', x => x.map(y => y.textContent).join(' ')),
    });
    await context.close();
  }
  const rest = ({ locale, date, ...others }) => others;
  check('US and UK browsers show identical dates and times', snaps.every(s => eq(rest(s), rest(snaps[0]))), JSON.stringify(snaps[0]));
  check('the date field follows the browser: month first for US, day first for UK', snaps.every(s => s.date === (s.locale === 'en-US' ? '10/17/2026' : '17/10/2026')), JSON.stringify(snaps.map(s => s.date)));
  check('region snapshot values', snaps[0].time === '3:05 PM' && snaps[0].list === '17 Oct 2026, 3:05 PM' && snaps[0].tip === 'Saturday, 17 October 2026 at 3:05 PM' && snaps[0].summaryStart === 'Due Sat 17 Oct 2026, 3:05 PM', JSON.stringify(snaps[0]));
}

// ── Save, reload, edit round trip; validation reset; keyboard; tab order ──
{
  const { context, page } = await setup({ time: SAT, store: { notifications: 'true' } });
  await page.click('#btn-add');
  await page.fill('#input-name', 'Round trip');
  await typeInto(page, '#input-date', '1/11/2026');
  await typeInto(page, '#input-time', '3:45pm');
  await page.click('#btn-save');
  check('saved in stored format', (await stored(page))[0].datetime === '2026-11-01T15:45' && FORMAT.test((await stored(page))[0].datetime));
  await page.reload();
  await page.waitForSelector('.task-row');
  check('after reload the list shows it', (await page.textContent('.task-date')) === '01 Nov 2026, 3:45 PM');
  await page.locator('.task-row .task-name').click();
  let f = await fields(page);
  check('edit shows the same date and time back', f.date === '01/11/2026' && f.time === '3:45 PM' && f.period === 'PM', JSON.stringify(f));
  await page.evaluate(() => localStorage.setItem('notifiedIds', JSON.stringify([JSON.parse(localStorage.getItem('tasks'))[0].id])));
  await page.click('#btn-save');
  check('saving unchanged keeps the value', (await stored(page))[0].datetime === '2026-11-01T15:45');
  await page.reload();
  await page.waitForSelector('.task-row');
  await page.locator('.task-row .task-name').click();
  await page.click('#btn-save');
  check('unchanged deadline keeps notified id', (await page.evaluate(() => JSON.parse(localStorage.getItem('notifiedIds')))).length === 1);
  await page.locator('.task-row .task-name').click();
  await setPeriod(page, 'AM');
  await page.click('#btn-save');
  check('AM/PM change saves and clears notified id', (await stored(page))[0].datetime === '2026-11-01T03:45' && (await page.evaluate(() => JSON.parse(localStorage.getItem('notifiedIds')))).length === 0);

  await page.click('#btn-add');
  await page.fill('#input-name', 'x');
  await page.fill('#input-date', '31/02/2026');
  await page.click('#btn-save');
  await page.fill('#input-name', '');
  await page.click('#btn-save');
  await page.click('#btn-cancel');
  await page.click('#btn-add');
  f = await fields(page);
  check('cancel and reopen resets', !(await invalid(page, 'input-name')) && !(await invalid(page, 'input-date')) && f.error === '' && f.date === '17/10/2026' && f.time === '3:00 PM', JSON.stringify(f));

  await page.fill('#input-name', 'Enter in date');
  await page.fill('#input-date', '2/1/2027');
  await page.focus('#input-date');
  let before = (await stored(page)).length;
  await page.keyboard.press('Enter');
  check('Enter in date field saves and tidies', (await stored(page)).length === before + 1 && (await stored(page))[before].datetime === '2027-01-02T15:00');
  await page.keyboard.press('n');
  await page.fill('#input-name', 'Enter in time');
  await page.fill('#input-time', '930pm');
  await page.focus('#input-time');
  before = (await stored(page)).length;
  await page.keyboard.press('Enter');
  check('Enter in time field saves', (await stored(page)).length === before + 1 && (await stored(page))[before].datetime === '2026-10-17T21:30');
  await page.keyboard.press('n');
  await page.focus('.ampm-btn[data-period="AM"]');
  await page.keyboard.press('Enter');
  check('Enter on AM button toggles, does not save', (await isOpen(page)) && (await fields(page)).time === '3:00 AM');
  await page.focus('[data-quick-time="12:00"]');
  await page.keyboard.press('Enter');
  check('Enter on a quick time picks it', (await isOpen(page)) && (await fields(page)).time === '12:00 PM');

  await page.focus('#input-name');
  const order = [];
  for (let i = 0; i < 19; i++) {
    await page.keyboard.press('Tab');
    const id = await focused(page);
    if (order[order.length - 1] !== id) order.push(id);
  }
  check('tab order', eq(order.slice(0, 19), ['input-checklist', 'btn-checklist-add', 'input-date', 'btn-calendar', 'Today', 'Tomorrow', 'Next week', 'No date', 'input-time', 'AM', 'PM', '9:00 AM', '12:00 PM', '5:00 PM', '11:59 PM', 'input-reminder', 'btn-reminder-on', 'input-repeat', 'input-label']), order.join(' > '));
  await page.keyboard.press('Escape');
  await context.close();
}

// ── Past warning, overdue, groups, stats; midnight; DST ──
{
  const { context, page } = await setup({ time: '2026-10-17T23:50:00+01:00' });
  await page.click('#btn-add');
  let f = await fields(page);
  check('default after 11 PM: tomorrow 12:00 AM', f.date === '18/10/2026' && f.time === '12:00 AM' && f.period === 'AM', JSON.stringify(f));
  await page.fill('#input-name', 'Last minute');
  await page.click('[data-quick-date="today"]');
  await page.click('[data-quick-time="23:59"]');
  await page.click('#btn-save');
  await page.click('#btn-add');
  await page.fill('#input-name', 'Midnight');
  await page.click('[data-quick-date="tomorrow"]');
  await page.fill('#input-time', '12am');
  await page.click('#btn-save');
  await page.click('#btn-add');
  await page.fill('#input-name', 'Missed');
  await page.click('[data-quick-date="today"]');
  await page.fill('#input-time', '9:00 PM');
  f = await fields(page);
  check('past time warning', f.warning && f.summary === 'Due Sat 17 Oct 2026, 9:00 PM · overdue by 3 h', f.summary);
  await page.click('#btn-save');
  const s = await stored(page);
  check('11:59 PM, next day 12:00 AM, past 9 PM stored', eq(s.map(x => x.datetime), ['2026-10-17T23:59', '2026-10-18T00:00', '2026-10-17T21:00']));
  let groups = await page.$$eval('.group-header', els => els.map(e => e.firstChild.textContent.trim()));
  check('groups: Overdue, Today, Upcoming', eq(groups, ['Overdue', 'Today', 'Upcoming']), groups.join(','));
  check('overdue locked', await page.locator('.task-row', { hasText: 'Missed' }).locator('.task-checkbox').isDisabled());
  check('stats', (await page.textContent('#stats-text')) === '0 of 2 done today');
  await page.clock.runFor(11 * 60000);
  groups = await page.$$eval('.group-header', els => els.map(e => e.firstChild.textContent.trim()));
  check('after midnight all three are overdue', eq(groups, ['Overdue']) && (await page.$$('.task-row.overdue')).length === 3, groups.join(','));
  check('relative after midnight', (await page.locator('.task-row', { hasText: 'Midnight' }).locator('.task-relative').textContent()) === 'overdue by 1 min');
  await context.close();
}
{
  const { context, page } = await setup({ time: '2026-03-28T12:00:00+01:00', timezoneId: 'Europe/Berlin' });
  await page.click('#btn-add');
  await page.fill('#input-name', 'Skipped hour');
  await page.click('[data-quick-date="tomorrow"]');
  await page.fill('#input-time', '2:30 am');
  const f = await fields(page);
  check('DST gap note in 12-hour form', f.summary.includes('(clocks change, so 2:30 AM becomes 3:30 AM)'), f.summary);
  await page.click('#btn-save');
  check('DST stored as real time', (await stored(page))[0].datetime === '2026-03-29T03:30' && (await page.textContent('.task-date')) === '29 Mar 2026, 3:30 AM');
  await context.close();
}
{
  const { context, page } = await setup({ time: '2026-03-29T01:30:00+01:00', timezoneId: 'Europe/Berlin' });
  await page.click('#btn-add');
  const f = await fields(page);
  check('default across DST gap', f.date === '29/03/2026' && f.time === '3:00 AM', JSON.stringify(f));
  await context.close();
}

// ── Old data, export, notification text, restore ──
{
  const OLD = [
    { id: '1760000000000', name: 'Old soon', datetime: '2026-10-17T14:30', label: 'work', priority: 'high', completed: false },
    { id: '1760000000001', name: 'Old done', datetime: '2026-10-16T00:15', label: 'health', priority: 'low', completed: true },
    { id: '1760000000002', name: 'Old with seconds', datetime: '2026-10-20T12:15:00', label: 'personal', priority: 'low', completed: false },
    { id: '1760000000003', name: 'Broken date', datetime: 'not a date', label: 'personal', priority: 'low', completed: false },
  ];
  const { context, page } = await setup({ time: SAT, seed: OLD, notify: true, store: { notifications: 'true' } });
  const row = n => page.locator('.task-row', { hasText: n });
  const lists = await page.$$eval('.task-date', els => els.map(e => e.textContent));
  check('list times for old data', lists.includes('17 Oct 2026, 2:30 PM') && lists.includes('16 Oct 2026, 12:15 AM') && lists.includes('20 Oct 2026, 12:15 PM') && !(await page.textContent('#task-list')).includes('Invalid'), lists.join(' | '));
  await page.clock.runFor(30000);
  const notes = await page.evaluate(() => window.__notes.map(n => `${n.title}: ${n.body}`));
  check('notification text in 12-hour form', eq(notes, ['Old soon: Due in 10 minutes · 17 Oct 2026, 2:30 PM']), notes.join(' | '));
  await row('Old done').locator('.task-name').click();
  let f = await fields(page);
  check('edit old 00:15 shows 12:15 AM, no warning when completed', f.date === '16/10/2026' && f.time === '12:15 AM' && f.period === 'AM' && !f.warning, JSON.stringify(f));
  await page.click('#btn-cancel');
  await row('Old with seconds').locator('.task-name').click();
  f = await fields(page);
  check('old value with seconds shows 12:15 PM', f.date === '20/10/2026' && f.time === '12:15 PM', JSON.stringify(f));
  await page.click('#btn-cancel');
  check('cancel leaves stored value untouched', (await stored(page))[2].datetime === '2026-10-20T12:15:00');
  await row('Broken date').locator('.task-name').click();
  f = await fields(page);
  check('broken stored date gives empty fields', f.date === '' && f.time === '' && /^No date/.test(f.summary), JSON.stringify(f));
  await page.click('#btn-cancel');

  await page.click('#btn-menu');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btn-export')]);
  const report = fs.readFileSync(await dl.path(), 'utf8');
  const dateLines = report.split('\n').filter(l => /Date:|Generated:/.test(l)).map(l => l.trim());
  check('export uses the same 12-hour format', eq(dateLines, ['Generated: 17 Oct 2026, 2:20 PM', 'Date:     17 Oct 2026, 2:30 PM', 'Date:     16 Oct 2026, 12:15 AM', 'Date:     20 Oct 2026, 12:15 PM', 'Date:     No date set']), dateLines.join(' | '));

  const [bk] = await Promise.all([page.waitForEvent('download'), page.click('#btn-backup')]);
  check('backup keeps stored format', eq(JSON.parse(fs.readFileSync(await bk.path(), 'utf8')).map(x => x.datetime), OLD.map(x => x.datetime)));
  const older = [
    { id: 1700000000000, name: 'Restored numeric', datetime: '2026-10-17T00:00', label: 'work', priority: 'low' },
    { id: '1700000000001', name: 'Restored noon', datetime: '2026-10-25T12:00', label: 'work', priority: 'high', completed: false },
    { id: '1700000000001', name: 'Restored dup', datetime: '2026-10-26T23:59', label: 'work', priority: 'high', completed: false },
  ];
  await page.setInputFiles('#restore-file-input', { name: 'old.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(older)) });
  await page.waitForFunction(() => document.querySelectorAll('.task-row').length === 3);
  const s = await stored(page);
  check('restore keeps datetimes and fixes duplicate id', eq(s.map(x => x.datetime), older.map(x => x.datetime)) && new Set(s.map(x => x.id)).size === 3 && s[0].id === '1700000000000');
  await row('Restored numeric').locator('.task-name').click();
  f = await fields(page);
  check('restored midnight task edits as 12:00 AM', f.date === '17/10/2026' && f.time === '12:00 AM' && f.warning, JSON.stringify(f));
  await page.click('#btn-cancel');
  await page.setInputFiles('#restore-file-input', await bk.path());
  await page.waitForFunction(() => document.querySelectorAll('.task-row').length === 4);
  check('backup restores identically', eq((await stored(page)).map(x => x.datetime), OLD.map(x => x.datetime)));
  await context.close();
}

// ── Phones and themes: layout, targets, contrast ──
for (const theme of ['light', 'dark']) {
  for (const [w, h] of [[320, 640], [375, 740], [414, 896]]) {
    const { context, page } = await setup({ time: SAT, viewport: { width: w, height: h }, store: { theme } });
    await page.click('#btn-add');
    await page.fill('#input-name', 'Phone task');
    await page.click('[data-quick-time="09:00"]');
    const m = await page.evaluate(() => {
      const modal = document.querySelector('.modal');
      const mr = modal.getBoundingClientRect();
      const targets = [...document.querySelectorAll('.chip, .ampm-btn, #btn-calendar, #input-date, #input-time')].filter(e => e.offsetParent).map(e => e.getBoundingClientRect());
      return {
        overflow: modal.scrollWidth > modal.clientWidth || document.documentElement.scrollWidth > innerWidth,
        minHeight: Math.min(...targets.map(r => r.height)),
        inside: targets.every(r => r.left >= mr.left - 0.5 && r.right <= mr.right + 0.5),
      };
    });
    await page.click('#btn-calendar');
    await calm(page, 400);
    const c = await page.evaluate(() => {
      const r = document.getElementById('calendar').getBoundingClientRect();
      const days = [...document.querySelectorAll('.cal-day')].map(d => d.getBoundingClientRect());
      return { inView: r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5 && r.top >= 0, minDay: Math.min(...days.map(d => d.height)) };
    });
    check(`${theme} ${w}px: no overflow, 44px targets, calendar sheet fits`, !m.overflow && m.minHeight >= 43.99 && m.inside && c.inView && c.minDay >= 44, JSON.stringify({ ...m, ...c }));
    await context.close();
  }

  const { context, page } = await setup({ time: SAT, store: { theme } });
  await page.click('#btn-add');
  await page.fill('#input-name', 'Contrast');
  await page.click('[data-quick-time="09:00"]');
  await page.click('#btn-calendar');
  await calm(page, 500);
  const contrast = await page.evaluate(() => {
    const lum = c => { const [r, g, b] = (c.startsWith('color(') ? c.match(/[\d.]+/g).slice(0, 3).map(v => v * 255) : c.match(/[\d.]+/g).slice(0, 3).map(Number)).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return +((x + 0.05) / (y + 0.05)).toFixed(2); };
    const parse = c => { const n = c.match(/[\d.]+/g).map(Number); return c.startsWith('color(') ? [n[0] * 255, n[1] * 255, n[2] * 255, n[3] ?? 1] : n; };
    const blend = (top, base) => { const tt = parse(top), b = parse(base); const a = tt[3] ?? 1; return `rgb(${[0, 1, 2].map(i => Math.round(tt[i] * a + b[i] * (1 - a))).join(',')})`; };
    // The solid colour under an element: its own background, or the nearest ancestor's
    const under = el => { for (let e = el; e; e = e.parentElement) { const bg = getComputedStyle(e).backgroundColor; if (parse(bg)[3] !== 0) return blend(bg, e.parentElement ? under(e.parentElement) : 'rgb(255,255,255)'); } return 'rgb(255,255,255)'; };
    const own = el => ratio(getComputedStyle(el).color, under(el));
    return {
      legend: own(document.querySelector('.deadline legend')),
      label: own(document.querySelector('label[for="input-date"]')),
      summary: own(document.getElementById('deadline-summary')),
      warning: own(document.getElementById('deadline-warning')),
      chip: own(document.querySelector('[data-quick-date="tomorrow"]')),
      chipOn: own(document.querySelector('.chip[aria-pressed="true"]')),
      am: own(document.querySelector('.ampm-btn[aria-pressed="true"]')),
      pm: own(document.querySelector('.ampm-btn[aria-pressed="false"]')),
      inputs: own(document.getElementById('input-time')),
      calTitle: own(document.getElementById('cal-title')),
      calHead: own(document.querySelector('.calendar-grid th')),
      calDay: own(document.querySelector('.cal-day:not([aria-pressed="true"])')),
      calSelected: own(document.querySelector('.cal-day[aria-pressed="true"]')),
    };
  });
  const low = Object.entries(contrast).filter(([, v]) => v < 4.5);
  check(`${theme}: all deadline text >= 4.5:1`, low.length === 0, JSON.stringify(contrast));
  await context.close();
}

check('no console errors', errors.length === 0, errors.join(' | '));
console.log(`\n${results.filter(r => r.startsWith('FAIL')).length} failed of ${results.length}`);
await browser.close();
