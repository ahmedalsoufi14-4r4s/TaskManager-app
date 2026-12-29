// Checks for checklists (subtasks) inside tasks, on a fake clock: the form
// (Enter adds, inline edit, tick, delete, reorder by keyboard and by drag),
// the card (progress chip, opening the items, ticking in place, the toast
// at the last item), repeating tasks and duplicates, search, backup,
// restore and export, old data, the tour and Help, and the looks on phones
// in both languages and themes.
// Run: node test15.mjs [all|data,form,reorder,card,redraw,toast,search,files,repeat,looks]
import { chromium } from './lib.mjs';
import { OUT } from './lib.mjs';
import { calm } from './lib.mjs';
import fs from 'fs';

const BASE = process.env.BASE || 'http://localhost:8765/TaskManager-app/';
const SHOTS = OUT + '/screenshots-checklist';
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

// Wednesday 20 January 2027, 10:00 in Riyadh
const NOW = '2027-01-20T10:00:00+03:00';
const KEYS = ['id', 'name', 'datetime', 'label', 'priority', 'completed', 'reminder'];
const PHONE = { viewport: { width: 390, height: 844 }, mobile: true };

const task = (id, name, datetime, more = {}) => ({
  id, name, datetime, label: 'work', priority: 'medium', completed: false, reminder: 30, ...more,
});
const items = (...list) => list.map(x => typeof x === 'string' ? { text: x, done: false } : { text: x[0], done: x[1] });
const SEED = () => [
  task('a', 'Groceries', '2027-01-25T12:00', { checklist: items(['Milk', true], 'Eggs', 'Bread', ['Rice', true], 'Tea') }),
  task('b', 'Plain task', '2027-01-26T12:00'),
  task('c', 'Old overdue', '2027-01-10T08:00', { checklist: items(['One', true], 'Two') }),
  task('d', 'No date', '', { checklist: items('Solo') }),
];

async function setup({ lang = 'en', theme = 'light', seed = SEED(), now = NOW, viewport = { width: 1280, height: 900 }, mobile = false, tour = 'done', reduced = false } = {}) {
  const context = await browser.newContext({
    viewport, isMobile: mobile, hasTouch: mobile, locale: 'en-GB', timezoneId: 'Asia/Riyadh', acceptDownloads: true,
    reducedMotion: reduced ? 'reduce' : 'no-preference',
  });
  await context.clock.setFixedTime(new Date(now));
  await context.addInitScript(([lang, theme, seed, tour]) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.clear();
    localStorage.setItem('tasks', JSON.stringify(seed));
    localStorage.setItem('lang', lang);
    localStorage.setItem('theme', theme);
    if (tour) localStorage.setItem('tour', tour);
    localStorage.setItem('backupCheck', String(Date.now()));
  }, [lang, theme, seed, tour]);
  const page = await context.newPage();
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(BASE);
  await page.waitForSelector('#btn-add svg');
  return { context, page };
}

const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('tasks')));
const storedTask = async (page, id) => (await stored(page)).find(x => x.id === id);
const row = id => `.task-row[data-id="${id}"]`;
const modalOpen = page => page.$eval('#modal-overlay', el => el.classList.contains('active'));
const toastText = page => page.textContent('#toast-message');
const toastOn = page => page.$eval('#toast', el => el.classList.contains('active'));
const formItems = page => page.$$eval('#checklist-items .check-row', rows => rows.map(r => ({
  text: r.querySelector('.check-text').value, done: r.querySelector('.sub-check').checked,
})));
const texts = page => formItems(page).then(list => list.map(x => x.text).join(','));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
async function openForm(page) {
  await page.click('#btn-add');
  await page.waitForSelector('#modal-overlay.active');
}
async function addItems(page, ...list) {
  for (const text of list) {
    await page.fill('#input-checklist', text);
    await page.press('#input-checklist', 'Enter');
  }
}
const open = (page, id) => page.click(`${row(id)} .task-sub`);

// ── Old data: no field, junk, and storage that doesn't change ──
if (run('data')) {
  const junk = [
    task('j1', 'Junk list', '2027-01-25T12:00', { checklist: 'oops' }),
    task('j2', 'Mixed items', '2027-01-25T13:00', { checklist: [null, 5, { text: '' }, { text: '  ' }, { text: 'Real', done: 'yes' }, { text: 'Fine', done: true }, { done: true }] }),
    task('j3', 'Not an array', '2027-01-25T14:00', { checklist: { text: 'x' } }),
    task('p', 'Plain', '2027-01-25T15:00'),
  ];
  const { context, page } = await setup({ seed: junk });
  check('old tasks and junk lists load without errors', (await page.$$('.task-row')).length === 4 && errors.length === 0, errors.join('|'));
  check('a task with no list has no chip and no panel', (await page.$$(`${row('p')} .task-sub, ${row('p')} .sub-panel`)).length === 0);
  check('junk (text, not an array, an object) shows no chip', (await page.$$(`${row('j1')} .task-sub, ${row('j3')} .task-sub`)).length === 0);
  const mixed = await page.$$eval(`${row('j2')} .sub-text`, els => els.map(e => e.textContent));
  check('only real items count: empty ones go, done must be true to count', same(mixed, ['Real', 'Fine']), mixed.join('|'));
  check('the chip of the mixed one reads 1/2', (await page.textContent(`${row('j2')} .task-sub-count`)) === '1/2');
  // Saving a task with no items stores it exactly as before
  await page.click(`${row('p')} .task-name`);
  await page.waitForSelector('#modal-overlay.active');
  await page.fill('#input-name', 'Plain renamed');
  await page.click('#btn-save');
  await calm(page, 300);
  const p = await storedTask(page, 'p');
  check('a task saved with no items has the same keys as before', Object.keys(p).join() === KEYS.join(), Object.keys(p).join());
  // A new task with no items
  await openForm(page);
  await page.fill('#input-name', 'Brand new');
  await page.click('#btn-save');
  await calm(page, 300);
  const fresh = (await stored(page)).find(x => x.name === 'Brand new');
  check('a new task with no items has no checklist key', fresh && !('checklist' in fresh), Object.keys(fresh || {}).join());
  // Quick add never adds the field
  await page.fill('#ai-quick-input', 'Quick one');
  await page.press('#ai-quick-input', 'Enter');
  await calm(page, 400);
  const quick = (await stored(page)).find(x => x.name === 'Quick one');
  check('quick add has no checklist key', quick && !('checklist' in quick));
  // Clearing every item removes the field again
  await page.click(`${row('j2')} .task-name`);
  await page.waitForSelector('#modal-overlay.active');
  check('the form shows only the real items of the mixed list', (await texts(page)) === 'Real,Fine', await texts(page));
  await page.click('#checklist-items .check-row:first-child .check-del');
  await page.click('#checklist-items .check-row:first-child .check-del');
  check('after the last delete the list is empty and hidden', (await page.$$('#checklist-items .check-row')).length === 0 && !(await page.isVisible('#checklist-items')));
  await page.click('#btn-save');
  await calm(page, 300);
  check('an emptied list leaves no field behind', !('checklist' in (await storedTask(page, 'j2'))));
  await context.close();
}

// ── Form: add with Enter, edit in place, tick, delete, limits ──
if (run('form')) {
  const { context, page } = await setup({ seed: [] });
  await openForm(page);
  check('the form has a Checklist section with an add field', (await page.textContent('#checklist-label')) === 'Checklist' && await page.isVisible('#input-checklist'));
  check('no rows and no count yet', (await page.$$('#checklist-items .check-row')).length === 0 && (await page.textContent('#checklist-count')) === '');
  await page.fill('#input-name', 'Trip prep');
  await page.fill('#input-checklist', 'Passport');
  await page.press('#input-checklist', 'Enter');
  check('Enter adds an item and does not save the form', (await modalOpen(page)) && (await texts(page)) === 'Passport' && (await stored(page)).length === 0);
  check('the add field is cleared and keeps focus for the next one', (await page.inputValue('#input-checklist')) === '' && await page.evaluate(() => document.activeElement.id) === 'input-checklist');
  await addItems(page, 'Tickets', '   ', 'Charger');
  check('blank text adds nothing', (await texts(page)) === 'Passport,Tickets,Charger', await texts(page));
  await page.click('#btn-checklist-add', { trial: false }).catch(() => {});
  check('the add button with nothing typed adds nothing', (await texts(page)) === 'Passport,Tickets,Charger');
  await page.fill('#input-checklist', 'Snacks');
  await page.click('#btn-checklist-add');
  check('the add button adds one too, and focus goes back to the field', (await texts(page)) === 'Passport,Tickets,Charger,Snacks' && await page.evaluate(() => document.activeElement.id) === 'input-checklist');
  check('the count reads 0 of 4 done', (await page.textContent('#checklist-count')) === '0 of 4 done', await page.textContent('#checklist-count'));
  // tick, edit, Enter in an item
  await page.check('#checklist-items .check-row:nth-child(2) .sub-check');
  check('ticking updates the count', (await page.textContent('#checklist-count')) === '1 of 4 done');
  await page.fill('#checklist-items .check-row:nth-child(2) .check-text', 'Train tickets');
  await page.press('#checklist-items .check-row:nth-child(2) .check-text', 'Enter');
  check('Enter in an item moves to the add field and does not save', (await modalOpen(page)) && await page.evaluate(() => document.activeElement.id) === 'input-checklist');
  check('the edited text and its tick are kept', same(await formItems(page), items('Passport', ['Train tickets', true], 'Charger', 'Snacks')), JSON.stringify(await formItems(page)));
  // delete and where focus goes
  await page.click('#checklist-items .check-row:nth-child(3) .check-del');
  check('delete removes the row and focuses the next one', (await texts(page)) === 'Passport,Train tickets,Snacks' && await page.evaluate(() => document.activeElement.classList.contains('check-text') && document.activeElement.value) === 'Snacks');
  await page.click('#checklist-items .check-row:nth-child(3) .check-del');
  check('deleting the last row focuses the one before', await page.evaluate(() => document.activeElement.value) === 'Train tickets');
  // the field is limited
  const max = await page.$eval('#input-checklist', el => el.maxLength);
  check('item text is limited to 200 characters', max === 200 && (await page.$eval('#checklist-items .check-text', el => el.maxLength)) === 200, String(max));
  // Save and read back
  await page.click('#btn-save');
  await calm(page, 300);
  const saved = await storedTask(page, (await stored(page))[0].id);
  check('saved as one checklist field of {text, done}', same(saved.checklist, items('Passport', ['Train tickets', true])), JSON.stringify(saved.checklist));
  check('the other fields are as before', Object.keys(saved).filter(k => k !== 'checklist').join() === KEYS.join(), Object.keys(saved).join());
  // Reopen: the same items
  await page.click(`${row(saved.id)} .task-name`);
  await page.waitForSelector('#modal-overlay.active');
  check('reopening shows the saved items and ticks', same(await formItems(page), saved.checklist));
  // Cancel throws changes away
  await page.fill('#input-checklist', 'Thrown away');
  await page.press('#input-checklist', 'Enter');
  await page.click('#btn-cancel');
  await calm(page, 300);
  check('cancel keeps the old list', same((await storedTask(page, saved.id)).checklist, saved.checklist));
  // Opening a new task after an edit starts clean
  await openForm(page);
  check('a new form starts with no items', (await page.$$('#checklist-items .check-row')).length === 0 && (await page.inputValue('#input-checklist')) === '');
  // The 50 item limit
  for (let i = 0; i < 52; i++) await addItems(page, `Item ${i + 1}`);
  const n = (await page.$$('#checklist-items .check-row')).length;
  const note = await page.isVisible('#checklist-error');
  check('a list stops at 50 items and says so', n === 50 && note, `${n} ${await page.textContent('#checklist-error')}`);
  await page.click('#checklist-items .check-row:first-child .check-del');
  check('the note goes when there is room again', !(await page.isVisible('#checklist-error')));
  await context.close();
}

// ── Reorder: keyboard and drag ──
if (run('reorder')) {
  const { context, page } = await setup({ seed: [] });
  await openForm(page);
  await addItems(page, 'A', 'B', 'C', 'D');
  const grip = n => `#checklist-items .check-row:nth-child(${n}) .check-grip`;
  await page.focus(grip(1));
  await page.keyboard.press('ArrowDown');
  check('ArrowDown on the handle moves the row down and keeps focus on the handle', (await texts(page)) === 'B,A,C,D' && await page.evaluate(() => document.activeElement.classList.contains('check-grip') && document.activeElement.closest('.check-row').querySelector('.check-text').value) === 'A', await texts(page));
  check('the move is announced', (await page.textContent('#checklist-status')) === 'Moved to position 2 of 4', await page.textContent('#checklist-status'));
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  check('the last row cannot go further down', (await texts(page)) === 'B,C,D,A', await texts(page));
  await page.keyboard.press('ArrowUp');
  check('ArrowUp moves it back up', (await texts(page)) === 'B,C,A,D');
  check('the handle says what it does', /Move item 3/.test(await page.getAttribute(grip(3), 'aria-label')), await page.getAttribute(grip(3), 'aria-label'));
  // Alt+arrow from the text
  await page.focus('#checklist-items .check-row:nth-child(1) .check-text');
  await page.keyboard.press('Alt+ArrowDown');
  check('Alt and the arrows move a row from its text', (await texts(page)) === 'C,B,A,D' && await page.evaluate(() => document.activeElement.value) === 'B', await texts(page));
  await page.keyboard.press('ArrowDown');
  check('plain arrows in the text do not move it', (await texts(page)) === 'C,B,A,D');
  // Tick state travels with the row
  await page.check('#checklist-items .check-row:nth-child(1) .sub-check');
  await page.focus(grip(1));
  await page.keyboard.press('ArrowDown');
  check('a ticked item stays ticked after moving', same(await formItems(page), items('B', ['C', true], 'A', 'D')), JSON.stringify(await formItems(page)));
  // Drag with the mouse
  // The list is centred in the dialog first: near the dialog's top or bottom edge a
  // drag scrolls the dialog along (by design), which would move the rows under the pointer
  const centre = async sel => { await page.$eval('#checklist-items', el => el.scrollIntoView({ block: 'center', behavior: 'instant' })); await calm(page, 300); return page.$eval(sel, el => { const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }); };
  // Letting go ends the drag in the same event: wait for that, not for a time
  const dragOver = pg => pg.waitForFunction(() => { const l = document.querySelector('#checklist-items'); return !l.classList.contains('sorting') && !l.querySelector('.dragging'); }, null, { timeout: 3000 }).then(() => true, () => false);
  let from = await centre(grip(1));
  let to = await centre(grip(4));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y + 20, { steps: 4 });
  check('while dragging the row is lifted', await page.$eval('#checklist-items', el => el.classList.contains('sorting')) && (await page.$$('#checklist-items .check-row.dragging')).length === 1);
  await page.mouse.move(to.x, to.y + 10, { steps: 12 });
  await page.mouse.up();
  const ended = await dragOver(page);
  check('dragging the first row to the bottom moves it there', (await texts(page)) === 'C,A,D,B', await texts(page));
  check('the drag ends cleanly', ended);
  from = await centre(grip(4));
  to = await centre(grip(1));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y - 10, { steps: 12 });
  await page.mouse.up();
  await dragOver(page);
  check('dragging the last row to the top moves it there', (await texts(page)) === 'B,C,A,D', await texts(page));
  check('a drag does not save or close the form', await modalOpen(page));
  // Saved in the new order
  await page.fill('#input-name', 'Order');
  await page.click('#btn-save');
  await calm(page, 300);
  const saved = (await stored(page))[0];
  check('the saved order is the one shown', saved.checklist.map(x => x.text).join() === 'B,C,A,D', saved.checklist.map(x => x.text).join());
  await context.close();

  // Touch drag on a phone (pointer events from a finger)
  const phone = await setup({ seed: [], ...PHONE });
  const p = phone.page;
  await openForm(p);
  await addItems(p, 'A', 'B', 'C');
  const cdp = await phone.context.newCDPSession(p);
  // Centre the list once, then read both handles (scrolling between them would move the first)
  await p.$eval('#checklist-items', el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await calm(p, 300);
  const spot = async sel => p.$eval(sel, el => { const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  const g1 = await spot('#checklist-items .check-row:nth-child(1) .check-grip');
  const g3 = await spot('#checklist-items .check-row:nth-child(3) .check-grip');
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await touch('touchStart', g1.x, g1.y);
  for (let i = 1; i <= 10; i++) await touch('touchMove', g1.x, g1.y + (g3.y - g1.y + 14) * i / 10);
  await touch('touchEnd');
  await p.waitForFunction(() => { const l = document.querySelector('#checklist-items'); return !l.classList.contains('sorting') && !l.querySelector('.dragging'); }, null, { timeout: 3000 }).catch(() => {});
  check('a finger drag on the handle reorders and the dialog does not scroll away', (await texts(p)) === 'B,C,A', await texts(p));
  await phone.context.close();
}

// ── Card: chip, opening the items, ticking in place ──
if (run('card')) {
  const { context, page } = await setup();
  check('the card shows the progress as 2/5', (await page.textContent(`${row('a')} .task-sub-count`)) === '2/5');
  const fill = await page.$eval(`${row('a')} .task-sub-bar span`, el => getComputedStyle(el).getPropertyValue('--done') || el.style.getPropertyValue('--done'));
  check('the bar is filled 2 of 5', Math.abs(Number(fill) - 0.4) < 0.001, fill);
  check('the chip says what it is to a screen reader', (await page.textContent(`${row('a')} .task-sub .sr-only`)) === 'Checklist: 2 of 5 done');
  check('closed: the items are not shown and not focusable', !(await page.isVisible(`${row('a')} .sub-text`)) && (await page.getAttribute(`${row('a')} .task-sub`, 'aria-expanded')) === 'false');
  const heightClosed = await page.$eval(row('a'), el => el.getBoundingClientRect().height);
  await open(page, 'a');
  await calm(page, 450);
  check('tapping the chip opens the items and not the form', !(await modalOpen(page)) && await page.isVisible(`${row('a')} .sub-text`) && (await page.getAttribute(`${row('a')} .task-sub`, 'aria-expanded')) === 'true');
  const heightOpen = await page.$eval(row('a'), el => el.getBoundingClientRect().height);
  check('the card grows to fit 5 items of 44px or more', heightOpen - heightClosed >= 5 * 44, `${heightClosed} -> ${heightOpen}`);
  const shown = await page.$$eval(`${row('a')} .sub-text`, els => els.map(e => e.textContent));
  check('all five items show in order', shown.join() === 'Milk,Eggs,Bread,Rice,Tea', shown.join());
  const done = await page.$$eval(`${row('a')} .sub-item`, els => els.map(e => e.classList.contains('done') && getComputedStyle(e.querySelector('.sub-text')).textDecorationLine.includes('line-through')));
  check('done items are struck through', same(done, [true, false, false, true, false]), done.join());
  const small = await page.$$eval(`${row('a')} .sub-item`, els => els.filter(e => e.getBoundingClientRect().height < 43.9).length);
  check('every item row is 44px tall at least', small === 0);
  // Ticking: in place, nothing redraws
  await page.evaluate(id => { document.querySelector(`.task-row[data-id="${id}"]`).dataset.mark = 'same'; }, 'a');
  await page.check(`${row('a')} .sub-item:nth-child(2) .sub-check`.replace('.sub-item:nth-child(2)', 'li:nth-child(2) .sub-item'));
  await calm(page, 100);
  check('ticking changes the data', same((await storedTask(page, 'a')).checklist.map(x => x.done), [true, true, false, true, false]));
  check('the chip and bar follow at once', (await page.textContent(`${row('a')} .task-sub-count`)) === '3/5' && Math.abs(Number(await page.$eval(`${row('a')} .task-sub-bar span`, el => el.style.getPropertyValue('--done'))) - 0.6) < 0.001);
  check('the card was not redrawn', (await page.getAttribute(row('a'), 'data-mark')) === 'same');
  check('the item is struck through and the box keeps focus', await page.evaluate(() => document.activeElement.classList.contains('sub-check') && document.activeElement.closest('.sub-item').classList.contains('done')));
  check('the task itself is not completed, and the form did not open', !(await storedTask(page, 'a')).completed && !(await modalOpen(page)));
  // Click the text (the label) and untick
  await page.click(`${row('a')} li:nth-child(2) .sub-text`);
  await calm(page, 100);
  check('tapping the text ticks and unticks too', same((await storedTask(page, 'a')).checklist.map(x => x.done), [true, false, false, true, false]) && !(await modalOpen(page)));
  check('unticking offers no toast', !(await toastOn(page)));
  // Keyboard
  await page.focus(`${row('a')} .task-sub`);
  await page.keyboard.press('Space');
  await calm(page, 450);
  check('Space on the chip closes the items', (await page.getAttribute(`${row('a')} .task-sub`, 'aria-expanded')) === 'false' && !(await page.isVisible(`${row('a')} .sub-text`)));
  await page.keyboard.press('Enter');
  await calm(page, 450);
  check('Enter opens them again', await page.isVisible(`${row('a')} .sub-text`));
  // Tab order is the card's own: chip, its checkbox, its ... button, then the items
  const order = [];
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Tab');
    order.push(await page.evaluate(() => document.activeElement.className.split(' ')[0]));
  }
  check('Tab goes chip, card checkbox, ... button, then the first item', order.join() === 'task-checkbox,task-more,sub-check', order.join());
  await page.keyboard.press('Space');
  await calm(page, 100);
  check('Space on the first item unticks it', (await storedTask(page, 'a')).checklist[0].done === false && !(await storedTask(page, 'a')).completed);
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  check('Shift+Tab goes back to the chip', await page.evaluate(() => document.activeElement.classList.contains('task-sub')));
  await context.close();

  // Long text wraps and does not stretch the card
  const long = [task('l', 'Long', '2027-01-25T12:00', { checklist: items('word '.repeat(60).trim(), 'Averyveryveryveryveryveryveryveryveryveryveryveryveryveryveryverylongwordwithoutspaces'.repeat(2)) })];
  const phone = await setup({ seed: long, ...PHONE });
  await open(phone.page, 'l');
  await calm(page, 450);
  const over = await phone.page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  check('long items wrap on a phone with no sideways scroll', !over);
  await phone.context.close();
}

// ── Redraws keep it open and never replay entrances ──
if (run('redraw')) {
  const { context, page } = await setup();
  await open(page, 'a');
  await wait(450);
  await page.evaluate(() => { window.scrollTo(0, 30); });
  // Filter, sort, 30 s refresh, language
  await page.click('[data-filter="active"]').catch(() => {});
  await page.evaluate(() => applyFilterAndSearch());
  await calm(page, 100);
  check('after a redraw the card is still open', await page.isVisible(`${row('a')} .sub-text`) && (await page.getAttribute(`${row('a')} .task-sub`, 'aria-expanded')) === 'true');
  check('no entrance animation replays on the redraw', (await page.$$('.enter, .fade-in')).length === 0);
  const opened = await page.$eval(`${row('a')} .sub-panel`, el => getComputedStyle(el).transitionProperty && el.classList.contains('open'));
  check('the panel was created open, not opening', opened);
  await page.evaluate(() => updateOverdueTasks());
  await calm(page, 100);
  check('the 30 s refresh keeps it open', await page.isVisible(`${row('a')} .sub-text`));
  await page.click('#btn-lang');
  await calm(page, 400);
  check('switching language keeps it open and translates the chip', await page.isVisible(`${row('a')} .sub-text`) && /قائمة التحقق/.test(await page.textContent(`${row('a')} .task-sub .sr-only`)), await page.textContent(`${row('a')} .task-sub .sr-only`));
  check('the digits and the dir of the count are kept in Arabic', await page.$eval(`${row('a')} .task-sub-count`, el => el.getAttribute('dir') === 'ltr' && el.textContent === '2/5'));
  const origin = await page.$eval(`${row('a')} .task-sub-bar span`, el => getComputedStyle(el).transformOrigin);
  check('in Arabic the bar grows from the right', parseFloat(origin) > 1, origin);
  await page.click('#btn-lang');
  await calm(page, 400);
  const originEn = await page.$eval(`${row('a')} .task-sub-bar span`, el => getComputedStyle(el).transformOrigin);
  check('in English the bar grows from the left', parseFloat(originEn) < 1, originEn);
  // Another tab changes the data
  await page.evaluate(() => {
    const list = JSON.parse(localStorage.getItem('tasks'));
    list.find(x => x.id === 'a').checklist[2].done = true;
    localStorage.setItem('tasks', JSON.stringify(list));
    window.dispatchEvent(new StorageEvent('storage', { key: 'tasks', newValue: localStorage.getItem('tasks') }));
  });
  await wait(200);
  check('a change from another tab shows in the open card', (await page.textContent(`${row('a')} .task-sub-count`)) === '3/5' && await page.isVisible(`${row('a')} .sub-text`));
  // Select mode
  await page.keyboard.press('s');
  await calm(page, 200);
  await page.click(`${row('a')} .task-sub`, { force: true });
  check('in Select mode the chip selects the card and does not open it', (await page.$eval(row('a'), el => el.classList.contains('selected'))) && (await page.getAttribute(`${row('a')} .task-sub`, 'aria-expanded')) === 'true');
  await page.keyboard.press('Escape');
  await context.close();
}

// ── The toast at the last item ──
if (run('toast')) {
  // A numeric id from very old data must not break the card
  {
    const old = await setup({ seed: [{ id: 12345, name: 'Numeric id', datetime: '2027-01-25T12:00', label: 'work', priority: 'low', checklist: items('x', ['y', true]) }] });
    check('a task with a numeric id shows its chip and opens', (await old.page.textContent('.task-sub-count')) === '1/2' && await old.page.$eval('.task-sub', el => document.getElementById(el.getAttribute('aria-controls')) !== null));
    await old.page.click('.task-sub');
    await calm(old.page, 400);
    check('and its items tick', await old.page.isVisible('.sub-text'));
    await old.page.check('.sub-item:first-child .sub-check').catch(() => {});
    await old.context.close();
  }
  const seed = [
    task('a', 'Almost', '2027-01-25T12:00', { checklist: items(['One', true], 'Two') }),
    task('o', 'Overdue', '2027-01-10T08:00', { checklist: items(['One', true], 'Two') }),
    task('r', 'Repeating overdue', '2027-01-10T08:00', { checklist: items(['One', true], 'Two'), repeat: { type: 'weekly' } }),
    task('x', 'Done already', '2027-01-25T12:00', { completed: true, checklist: items(['One', true], 'Two') }),
    task('n', 'No date', '', { checklist: items(['One', true], 'Two') }),
    task('z', 'Zero', '2027-01-25T12:00', { checklist: items('Only') }),
  ];
  const { context, page } = await setup({ seed });
  await open(page, 'a');
  await wait(450);
  await page.check(`${row('a')} li:nth-child(2) .sub-check`);
  check('the ticked box pops once', await page.$eval(`${row('a')} li:nth-child(2) .sub-check`, el => el.classList.contains('pop')));
  await calm(page, 500);
  check('and the pop class goes again', await page.$eval(`${row('a')} li:nth-child(2) .sub-check`, el => !el.classList.contains('pop')));
  check('ticking the last item shows a toast offering to complete', (await toastOn(page)) && /All items are done/.test(await toastText(page)) && (await page.textContent('#toast-action')) === 'Complete', await toastText(page));
  check('the task is not completed by itself', !(await storedTask(page, 'a')).completed);
  await page.mouse.move(1, 1);
  await page.waitForFunction(() => !document.getElementById('toast').classList.contains('active'), null, { timeout: 20000 });
  check('and it is not completed when the toast goes', !(await storedTask(page, 'a')).completed && !(await toastOn(page)));
  await page.uncheck(`${row('a')} li:nth-child(2) .sub-check`);
  await page.check(`${row('a')} li:nth-child(2) .sub-check`);
  await calm(page, 150);
  check('ticking the last one again offers it again', await toastOn(page));
  await page.click('#toast-action');
  await calm(page, 300);
  check('the Complete button completes the task', (await storedTask(page, 'a')).completed === true && /completed/.test(await toastText(page)), await toastText(page));
  check('items keep their ticks in a completed task', (await storedTask(page, 'a')).checklist.every(x => x.done));
  await page.click('#toast-action');
  await calm(page, 300);
  check('Undo puts the task back, items still ticked', (await storedTask(page, 'a')).completed === false && (await storedTask(page, 'a')).checklist.every(x => x.done));
  // One item list: ticking it is the last
  await open(page, 'z');
  await calm(page, 450);
  await page.check(`${row('z')} .sub-check`);
  await calm(page, 150);
  check('a one-item list offers it when its item is ticked', await toastOn(page));
  // Not offered where it cannot be done
  for (const [id, why] of [['o', 'an overdue one (locked)'], ['x', 'an already completed one'], ['n', 'one with no date (can complete)']]) {
    await page.evaluate(() => { document.getElementById('toast').classList.remove('active'); });
    await open(page, id);
    await calm(page, 450);
    await page.check(`${row(id)} li:nth-child(2) .sub-check`);
    await calm(page, 150);
    const shownToast = await toastOn(page);
    const want = id === 'n';
    check(`toast for ${why}: ${want ? 'offered' : 'not offered'}`, shownToast === want, await toastText(page));
  }
  await page.evaluate(() => { document.getElementById('toast').classList.remove('active'); });
  await open(page, 'r');
  await calm(page, 450);
  await page.check(`${row('r')} li:nth-child(2) .sub-check`);
  await calm(page, 150);
  check('an overdue repeating one can still be completed, so it is offered', await toastOn(page));
  await context.close();

  // From the form: offered after saving, and only when it newly became all done
  const form = await setup({ seed: [task('f', 'Form task', '2027-01-25T12:00', { checklist: items(['One', true], 'Two') })] });
  const fp = form.page;
  await fp.click(`${row('f')} .task-name`);
  await fp.waitForSelector('#modal-overlay.active');
  await fp.check('#checklist-items .check-row:nth-child(2) .sub-check');
  check('nothing is offered while the form is still open', !(await toastOn(fp)));
  await fp.click('#btn-save');
  await wait(300);
  check('saving with every item ticked offers to complete', (await toastOn(fp)) && /All items are done/.test(await toastText(fp)), await toastText(fp));
  check('the task is not completed by saving', !(await storedTask(fp, 'f')).completed);
  await fp.evaluate(() => { document.getElementById('toast').classList.remove('active'); });
  await fp.click(`${row('f')} .task-name`);
  await fp.waitForSelector('#modal-overlay.active');
  await fp.fill('#input-name', 'Form task renamed');
  await fp.click('#btn-save');
  await wait(300);
  check('saving again without a change in the ticks does not offer it again', !(await toastOn(fp)));
  await form.context.close();
}

// ── Search matches items ──
if (run('search')) {
  const seed = [
    task('a', 'Groceries', '2027-01-25T12:00', { checklist: items('Buy almonds', 'Éclair', 'مَشروب') }),
    task('b', 'Other', '2027-01-26T12:00', { checklist: items('Nothing here') }),
    task('c', 'Plain', '2027-01-27T12:00'),
  ];
  const { context, page } = await setup({ seed });
  const shown = async () => (await page.$$eval('.task-row .task-name', els => els.map(e => e.textContent))).join();
  await page.click('#btn-search');
  await page.fill('#search-input', 'almond');
  await calm(page, 300);
  check('a word in a checklist item finds the task', (await shown()) === 'Groceries', await shown());
  await page.fill('#search-input', 'GROCER');
  await calm(page, 300);
  check('names still match', (await shown()) === 'Groceries');
  await page.fill('#search-input', 'nothing');
  await calm(page, 300);
  check('another task by its item', (await shown()) === 'Other', await shown());
  await page.fill('#search-input', 'مشروب');
  await calm(page, 300);
  check('Arabic items match without the vowel marks', (await shown()) === 'Groceries', await shown());
  await page.fill('#search-input', 'zzz');
  await calm(page, 300);
  check('no match shows nothing', (await shown()) === '');
  await context.close();
}

// ── Search opens the card and marks the matching item ──
if (run('search')) {
  const seed = [
    task('a', 'Groceries', '2027-01-25T12:00', { checklist: items('Buy almonds', 'Éclair', 'Almond milk', 'مَشروب') }),
    task('b', 'Almond run', '2027-01-26T12:00', { checklist: items('Almond flour', 'Sugar') }),
    task('c', 'Chores', '2027-01-27T12:00', { checklist: items('Sweep', 'Mop') }),
  ];
  const rowOf = id => `.task-row[data-id="${id}"]`;
  const { context, page } = await setup({ seed });
  const open = id => page.getAttribute(`${rowOf(id)} .task-sub`, 'aria-expanded').then(v => v === 'true');
  const marked = id => page.$$eval(`${rowOf(id)} .sub-item.match .sub-text`, els => els.map(e => e.firstChild.textContent));
  const rows = n => page.waitForFunction(n => document.querySelectorAll('.task-row').length === n, n);
  // Card c is opened by hand before the search
  await page.click(`${rowOf('c')} .task-sub`);
  await page.click('#btn-search');
  await page.fill('#search-input', 'almond');
  await rows(2);
  check('only items match: the card opens by itself', await open('a') && await page.isVisible(`${rowOf('a')} .sub-text`));
  const hit = await marked('a');
  check('the matching items are marked and the others are not', hit.join('|') === 'Buy almonds|Almond milk' && (await page.$$(`${rowOf('a')} .sub-item`)).length === 4, hit.join('|'));
  check('a name match leaves the card closed but still marks its item', !(await open('b')) && (await marked('b')).join() === 'Almond flour');
  const look = await page.evaluate(() => {
    const m = document.querySelector('.task-row[data-id="a"] .sub-item.match');
    const n = document.querySelector('.task-row[data-id="a"] .sub-item:not(.match)');
    return { bg: getComputedStyle(m).backgroundColor !== getComputedStyle(n).backgroundColor, weight: +getComputedStyle(m.querySelector('.sub-text')).fontWeight, plain: +getComputedStyle(n.querySelector('.sub-text')).fontWeight, height: m.getBoundingClientRect().height };
  });
  check('a marked item differs by background and by weight, not only colour, and stays 44px', look.bg && look.weight > look.plain && look.height >= 43.9, JSON.stringify(look));
  check('a screen reader is told which items match', /matches your search/.test(await page.textContent(`${rowOf('a')} .sub-item.match`)));
  // Ticking a marked item changes it in place
  await page.click(`${rowOf('a')} .sub-item.match .sub-text`);
  check('ticking a marked item keeps the card open and the mark', await open('a') && (await marked('a')).length === 2 && (await page.textContent(`${rowOf('a')} .task-sub-count`)) === '1/4');
  await page.click(`${rowOf('a')} .task-sub`);
  // The panel hides when its closing motion ends
  const hidden = await page.waitForSelector(`${rowOf('a')} .sub-text`, { state: 'hidden' }).then(() => true, () => false);
  check('the user can close a card the search opened', !(await open('a')) && hidden);
  await page.fill('#search-input', 'almonds');
  await rows(1);
  check('another search text opens it again', await open('a') && (await marked('a')).join() === 'Buy almonds');
  await page.fill('#search-input', '');
  await rows(3);
  check('clearing the search closes what it opened and keeps what the user opened', !(await open('a')) && await open('c'));
  await page.fill('#search-input', 'sweep');
  await rows(1);
  await page.click(`${rowOf('c')} .task-sub`);
  check('a card the user had open can also be closed during a search', !(await open('c')));
  await page.fill('#search-input', 'مشروب');
  await rows(1);
  check('an Arabic item opens its card and is marked', await open('a') && (await marked('a')).length === 1);
  await page.click('#btn-lang');
  await page.waitForFunction(() => document.documentElement.lang === 'ar');
  check('the screen-reader note is in Arabic', /يطابق بحثك/.test(await page.textContent(`${rowOf('a')} .sub-item.match`)));
  await context.close();

  // Dark theme on a phone: the marked item is readable and fits
  const dark = await setup({ seed, theme: 'dark', ...PHONE });
  await dark.page.click('#btn-search');
  await dark.page.fill('#search-input', 'almond');
  await dark.page.waitForFunction(() => document.querySelectorAll('.task-row').length === 2);
  const c = await dark.page.evaluate(() => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 1;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    const parse = col => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = '#000'; ctx.fillStyle = col; ctx.fillRect(0, 0, 1, 1); const d = ctx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
    const behind = el => { const layers = []; for (let e = el; e; e = e.parentElement) layers.push(parse(getComputedStyle(e).backgroundColor)); let o = [0, 0, 0]; for (const [r, g, b, a] of layers.reverse()) o = [r * a + o[0] * (1 - a), g * a + o[1] * (1 - a), b * a + o[2] * (1 - a)]; return o; };
    const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    const ratio = el => { const a = lum(parse(getComputedStyle(el).color)), b = lum(behind(el)); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
    const m = document.querySelector('.task-row[data-id="a"] .sub-item.match');
    const r = m.getBoundingClientRect();
    return { ratio: ratio(m.querySelector('.sub-text')), inside: r.left >= 0 && r.right <= innerWidth, overflow: document.documentElement.scrollWidth > innerWidth };
  });
  check('dark phone: the marked item text is AA and the list fits the screen', c.ratio >= 4.5 && c.inside && !c.overflow, JSON.stringify(c));
  await dark.page.screenshot({ path: `${SHOTS}/search-marked-dark-phone.png` });
  await dark.context.close();
}

// ── Backup, restore, export ──
if (run('files')) {
  const { context, page } = await setup();
  await page.click('#btn-menu');
  await calm(page, 400);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-backup')]);
  const file = await download.path();
  const backup = JSON.parse(fs.readFileSync(file, 'utf8'));
  check('the backup includes each checklist', same(backup.find(x => x.id === 'a').checklist, SEED()[0].checklist), JSON.stringify(backup.find(x => x.id === 'a').checklist));
  check('and a task without one has no field', !('checklist' in backup.find(x => x.id === 'b')));
  const [report] = await Promise.all([page.waitForEvent('download'), page.click('#btn-export')]);
  const text = fs.readFileSync(await report.path(), 'utf8');
  check('the export report lists the checklist with ticks', /Checklist: 2 of 5 done\n\s+\[x\] Milk\n\s+\[ \] Eggs\n\s+\[ \] Bread\n\s+\[x\] Rice\n\s+\[ \] Tea/.test(text), text.slice(text.indexOf('Groceries'), text.indexOf('Groceries') + 400));
  check('a task with no checklist has no checklist line in the report', text.split('Plain task')[1].split('[')[0].indexOf('Checklist') === -1);
  // Restore: old format (no field) and new
  const restoreFile = (name, data) => {
    const path = `${process.env.TEMP || process.env.TMPDIR || '/tmp'}/${name}`;
    fs.writeFileSync(path, JSON.stringify(data));
    return path;
  };
  const oldBackup = restoreFile('old-backup.json', [{ id: '1', name: 'Old one', datetime: '2027-02-01T10:00', label: 'work', priority: 'low' }]);
  await page.setInputFiles('#restore-file-input', oldBackup);
  await calm(page, 500);
  check('an old backup with no checklists restores as before', (await stored(page)).length === 1 && !('checklist' in (await stored(page))[0]) && (await page.$$('.task-row .task-sub')).length === 0);
  const newBackup = restoreFile('new-backup.json', backup);
  await page.click('#btn-menu').catch(() => {});
  await page.setInputFiles('#restore-file-input', newBackup);
  await calm(page, 500);
  check('a backup with checklists restores them', same((await storedTask(page, 'a')).checklist, SEED()[0].checklist) && (await page.textContent(`${row('a')} .task-sub-count`)) === '2/5');
  // Arabic export
  await page.click('#btn-lang');
  await calm(page, 300);
  const [reportAr] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => document.getElementById('btn-export').click())]);
  const textAr = fs.readFileSync(await reportAr.path(), 'utf8');
  check('the Arabic report lists the items too', /قائمة التحقق: أُنجز 2 من 5/.test(textAr) && textAr.includes('[x] Milk'), textAr.slice(textAr.indexOf('Groceries'), textAr.indexOf('Groceries') + 200));
  await context.close();
}

// ── Repeating tasks and copies ──
if (run('repeat')) {
  const seed = [
    task('w', 'Weekly review', '2027-01-22T09:00', { repeat: { type: 'weekly' }, checklist: items(['Inbox', true], ['Calendar', true], 'Plan') }),
    task('c', 'Copy me', '2027-01-25T09:00', { checklist: items(['Inbox', true], 'Plan') }),
  ];
  const { context, page } = await setup({ seed });
  await page.check(`${row('w')} .task-checkbox`);
  await calm(page, 400);
  const all = await stored(page);
  const done = all.find(x => x.id === 'w');
  const next = all.find(x => x.id !== 'w' && x.name === 'Weekly review');
  check('the finished one keeps its ticks', same(done.checklist, items(['Inbox', true], ['Calendar', true], 'Plan')));
  check('the next one has the same items, all unticked', next && same(next.checklist, items('Inbox', 'Calendar', 'Plan')), JSON.stringify(next && next.checklist));
  await page.click('#toast-action');
  await calm(page, 300);
  check('Undo takes the next one away and restores the ticks', (await stored(page)).length === 2 && same((await storedTask(page, 'w')).checklist, items(['Inbox', true], ['Calendar', true], 'Plan')));
  // Duplicate
  await page.click(`${row('c')} .task-more`);
  await page.click('.task-menu-item[data-action="duplicate"]');
  await calm(page, 300);
  const copy = (await stored(page)).find(x => x.name === 'Copy me' && x.id !== 'c');
  check('a copy has the items, unticked, and does not share them', copy && same(copy.checklist, items('Inbox', 'Plan')) && same((await storedTask(page, 'c')).checklist, items(['Inbox', true], 'Plan')), JSON.stringify(copy && copy.checklist));
  // Editing the items of a repeating task doesn't ask this or future
  await page.click(`${row('w')} .task-name`);
  await page.waitForSelector('#modal-overlay.active');
  await addItems(page, 'Extra');
  await page.click('#btn-save');
  await calm(page, 300);
  check('changing only the items saves without the this/future question', !(await modalOpen(page)) && (await storedTask(page, 'w')).checklist.length === 4);
  await context.close();
}

// ── Looks: phones, both languages and themes, no overflow, 44px targets ──
if (run('looks')) {
  for (const [name, lang, theme, opts] of [
    ['phone-en-light', 'en', 'light', PHONE],
    ['phone-ar-dark', 'ar', 'dark', PHONE],
    ['phone-320-ar-light', 'ar', 'light', { viewport: { width: 320, height: 640 }, mobile: true }],
    ['desktop-en-dark', 'en', 'dark', {}],
    ['desktop-ar-light', 'ar', 'light', {}],
  ]) {
    const { context, page } = await setup({ lang, theme, ...opts });
    await wait(700);
    await open(page, 'a');
    await open(page, 'c');
    await wait(500);
    await page.screenshot({ path: `${SHOTS}/${name}-card.png` });
    const names = await page.$$eval('.task-row .task-name', els => els.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.textContent));
    check(`${name}: no card name is cut short by the checklist chip`, names.length === 0, names.join('|'));
    const m = await page.evaluate(() => {
      const box = el => el.getBoundingClientRect();
      const chip = document.querySelector('.task-row[data-id="a"] .task-sub');
      const hit = getComputedStyle(chip, '::after');
      const chipBox = box(chip);
      // The hit area grows the chip by the ::after insets
      const tall = chipBox.height + Math.abs(parseFloat(hit.top)) * 2;
      const rows = [...document.querySelectorAll('.task-row[data-id="a"] .sub-item')].map(r => box(r));
      return {
        overflow: document.documentElement.scrollWidth > innerWidth,
        tapHeight: tall,
        itemsOk: rows.every(r => r.height >= 43.9 && r.right <= innerWidth + 1 && r.left >= -1),
        chipInside: chipBox.right <= innerWidth && chipBox.left >= 0,
        overlapBtns: (() => {
          const more = box(document.querySelector('.task-row[data-id="a"] .task-more'));
          return rows.some(r => !(r.bottom <= more.top || r.top >= more.bottom || r.right <= more.left || r.left >= more.right));
        })(),
      };
    });
    check(`${name}: no sideways scroll, chip tap area 44px, items 44px and inside, clear of the ... button`, !m.overflow && m.tapHeight >= 43.9 && m.itemsOk && m.chipInside && !m.overlapBtns, JSON.stringify(m));
    // Contrast: chip text, done items, in this theme
    const ratios = await page.evaluate(() => {
      // Any CSS colour (color-mix too) resolved through a canvas, then laid over what is behind it
      const cv = document.createElement('canvas');
      cv.width = cv.height = 1;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      const parse = c => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = '#000'; ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); const d = ctx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
      const behind = el => {
        const layers = [];
        for (let e = el; e; e = e.parentElement) layers.push(parse(getComputedStyle(e).backgroundColor));
        let out = [255, 255, 255];
        for (const [r, g, b, a] of layers.reverse()) out = [r * a + out[0] * (1 - a), g * a + out[1] * (1 - a), b * a + out[2] * (1 - a)];
        return out;
      };
      const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
      const between = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
      const ratio = el => between(parse(getComputedStyle(el).color), behind(el));
      const nonText = el => between(parse(getComputedStyle(el).backgroundColor), behind(el.parentElement));
      const q = s => document.querySelector(s);
      return {
        chip: ratio(q('.task-row[data-id="a"] .task-sub-count')),
        item: ratio(q('.task-row[data-id="a"] .sub-item:not(.done) .sub-text')),
        itemDone: ratio(q('.task-row[data-id="a"] .sub-item.done .sub-text')),
        fill: nonText(q('.task-row[data-id="a"] .task-sub-bar span')),
        box: between(parse(getComputedStyle(q('.task-row[data-id="a"] .sub-check')).borderTopColor), behind(q('.task-row[data-id="a"] .sub-item'))),
      };
    });
    check(`${name}: chip text, item text, done item text AA (4.5), bar fill and box edge 3:1`, ratios.chip >= 4.5 && ratios.item >= 4.5 && ratios.itemDone >= 4.5 && ratios.fill >= 3 && ratios.box >= 3, JSON.stringify(ratios));
    // The form
    await page.click(`${row('a')} .task-name`, { force: true }).catch(() => {});
    await page.evaluate(() => openTask('a'));
    await page.waitForSelector('#modal-overlay.active');
    await calm(page, 400);
    await page.evaluate(() => document.getElementById('checklist-group').scrollIntoView({ block: 'center' }));
    await calm(page, 300);
    const f = await page.evaluate(() => {
      const modal = document.querySelector('#modal-overlay .modal');
      const group = document.getElementById('checklist-group');
      const els = [...group.querySelectorAll('button, input:not([type="checkbox"])')].filter(el => el.offsetParent);
      const boxes = els.map(el => ({ el, r: el.getBoundingClientRect() }));
      const hit = [...group.querySelectorAll('.sub-check')].map(el => { const s = getComputedStyle(el, '::after'); const r = el.getBoundingClientRect(); return r.height + Math.abs(parseFloat(s.top)) * 2; });
      return {
        overflow: document.documentElement.scrollWidth > innerWidth || modal.scrollWidth > modal.clientWidth + 1,
        small: boxes.filter(b => b.r.height < 43.9 || (b.el.tagName === 'BUTTON' && b.r.width < 43.9)).map(b => `${b.el.className}:${Math.round(b.r.width)}x${Math.round(b.r.height)}`),
        boxHit: hit.every(h => h >= 43.9),
        inside: boxes.every(b => b.r.left >= modal.getBoundingClientRect().left - 1 && b.r.right <= modal.getBoundingClientRect().right + 1),
        rows: group.querySelectorAll('.check-row').length,
        addButton: Math.round(group.querySelector('#btn-checklist-add').getBoundingClientRect().width),
        addField: Math.round(group.querySelector('#input-checklist').getBoundingClientRect().width),
        rowField: Math.round(group.querySelector('.check-text').getBoundingClientRect().width),
      };
    });
    check(`${name}: the form's checklist has no overflow and 44px targets, all inside`, !f.overflow && f.small.length === 0 && f.boxHit && f.inside && f.rows === 5 && f.addButton >= 44 && f.addButton <= 52 && f.addField >= 150 && f.rowField >= (opts.viewport && opts.viewport.width < 340 ? 100 : 150), JSON.stringify(f));
    if (lang === 'ar') {
      const dir = await page.evaluate(() => { const el = document.getElementById('input-checklist'); return [el.value, getComputedStyle(el).direction, getComputedStyle(el).textAlign]; });
      check(`${name}: the empty add field's hint starts on the right in Arabic`, dir[0] === '' && dir[1] === 'rtl', dir.join());
    }
    await page.screenshot({ path: `${SHOTS}/${name}-form.png` });
    await context.close();
  }

  // Reduced motion: opens at once, no animation names left running
  {
    const { context, page } = await setup({ reduced: true });
    await open(page, 'a');
    await wait(60);
    check('reduced motion: the panel opens at once', await page.isVisible(`${row('a')} .sub-text`));
    await page.check(`${row('a')} li:nth-child(2) .sub-check`);
    check('reduced motion: ticking pops nothing', (await page.$eval(`${row('a')} li:nth-child(2) .sub-check`, el => getComputedStyle(el).animationName)) === 'none');
    await context.close();
  }
}

check('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
const failed = results.filter(r => r.startsWith('FAIL')).length;
console.log(`\n${failed} failed of ${results.length}`);
process.exit(failed ? 1 : 0);
