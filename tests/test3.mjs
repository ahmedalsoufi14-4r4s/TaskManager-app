import { chromium } from './lib.mjs';
import { calm } from './lib.mjs';

const BASE = process.env.BASE || 'http://localhost:8765/TaskManager-app/';
const STEPS = (process.argv[2] || 'keys,buttons,ids').split(',');
const results = [];
// Prints each result as it happens, so a crash never hides the ones before it
const printResult = line => { results.push(line); console.log(line); };
process.on('exit', code => { if (code) console.log(`CRASH  exit code ${code} after ${results.length} results`); });
const check = (name, ok, extra = '') => printResult(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra !== '' ? '  -> ' + extra : ''}`);
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const OLD = [
  { id: '1760000000000', name: 'Old one',   datetime: '2030-01-01T10:00', label: 'work',     priority: 'high', completed: false },
  { id: '1760000000001', name: 'Old two',   datetime: '2030-01-02T10:00', label: 'personal', priority: 'low',  completed: false },
  { id: '1760000000002', name: 'Old three', datetime: '2030-01-03T10:00', label: 'health',   priority: 'low',  completed: true },
];

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1000, height: 900 }, acceptDownloads: true });
await context.addInitScript(() => { try { if (localStorage.getItem('tour') === null) localStorage.setItem('tour', 'done'); } catch {} });
const fillDeadline = async v => { const [y, mo, d] = v.slice(0, 10).split('-'); const [h, mi] = v.slice(11, 16).split(':').map(Number); await page.fill('#input-date', `${d}/${mo}/${y}`); await page.fill('#input-time', `${h % 12 || 12}:${String(mi).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`); };
const page = await context.newPage();
const errors = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', e => errors.push(e.message));
page.on('response', r => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
await page.addInitScript(() => {
  window.__notes = [];
  window.Notification = class {
    constructor(title, opts) { window.__notes.push({ title, body: opts && opts.body }); }
    static permission = 'granted';
    static requestPermission() { return Promise.resolve('granted'); }
  };
});

let clockInstalled = false;
await page.goto(BASE);
async function fresh(seed = OLD) {
  await page.evaluate(s => { localStorage.clear(); localStorage.setItem('tasks', JSON.stringify(s)); }, seed);
  await page.reload();
  await page.waitForSelector(seed.length ? '.task-row' : '#empty-state');
}

const active = sel => page.$eval(sel, el => el.classList.contains('active'));
const focused = () => page.evaluate(() => document.activeElement.id || document.activeElement.tagName);
const taskCount = () => page.evaluate(() => JSON.parse(localStorage.getItem('tasks') || '[]').length);
const names = () => page.$$eval('.task-row .task-name', els => els.map(e => e.textContent));
const rowFor = name => page.locator('.task-row', { hasText: name });
const toastText = () => page.$eval('#toast', el => el.classList.contains('active') ? el.textContent.replace(/\s+/g, ' ').trim() : '');
const synthKey = (key, mods = {}, target = 'body') => page.evaluate(([k, m, t]) => {
  document.querySelector(t).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...m }));
}, [key, mods, target]);

if (STEPS.includes('keys')) {
  await fresh();
  await page.locator('body').click({ position: { x: 5, y: 880 } });
  await page.keyboard.press('n');
  check('N opens modal', await active('#modal-overlay'));
  check('N modal is Add Task', (await page.textContent('#modal-title')) === 'Add Task');
  check('focus in name field', (await focused()) === 'input-name');
  check('N not typed into field', (await page.inputValue('#input-name')) === '');
  await page.keyboard.press('Escape');
  check('Esc closes modal', !(await active('#modal-overlay')));
  check('focus back on add button after N + Esc', (await focused()) === 'btn-add', await focused());

  await page.keyboard.press('Shift+N');
  check('Shift+N also opens', await active('#modal-overlay'));
  await page.keyboard.press('Escape');

  for (const [label, mods] of [['Ctrl', { ctrlKey: true }], ['Cmd', { metaKey: true }], ['Alt', { altKey: true }]]) {
    await synthKey('n', { ...mods, code: 'KeyN' });
    check(`${label}+N does not open`, !(await active('#modal-overlay')));
  }
  await synthKey('n', { code: 'KeyN' });
  check('plain synthetic KeyN opens (control for the modifier checks)', await active('#modal-overlay'));
  await page.keyboard.press('Escape');
  await page.click('#btn-search');
  await page.keyboard.type('nan');
  check('N in search input types instead', !(await active('#modal-overlay')) && (await page.inputValue('#search-input')) === 'nan');
  await page.keyboard.press('Escape');
  check('Esc closes search and clears it', !(await active('#search-bar')) && (await page.inputValue('#search-input')) === '');
  check('focus back on search button', (await focused()) === 'btn-search', await focused());
  await page.click('#btn-filter');
  await page.focus('#filter-priority');
  await page.keyboard.press('n');
  check('N in select does not open', !(await active('#modal-overlay')));
  await page.focus(await page.$('#sort-select') ? '#sort-select' : '#filter-label');
  await page.keyboard.press('n');
  check('N in sort select does not open', !(await active('#modal-overlay')));
  await page.evaluate(() => { const t = document.createElement('textarea'); t.id = 'tmp-ta'; document.body.appendChild(t); });
  await page.focus('#tmp-ta');
  await page.keyboard.press('n');
  check('N in textarea does not open', !(await active('#modal-overlay')));
  await page.evaluate(() => document.getElementById('tmp-ta').remove());
  await page.focus('.task-row .task-checkbox');
  await page.keyboard.press('n');
  check('N on a checkbox input does not open', !(await active('#modal-overlay')));
  await page.click('#btn-menu');
  check('focus moves into menu', (await focused()) === 'btn-close-aside', await focused());
  await page.keyboard.press('n');
  check('N with menu open does not open modal', !(await active('#modal-overlay')));
  await page.keyboard.press('Escape');
  check('Esc closes menu', !(await active('#aside-overlay')));
  check('focus back on menu button', (await focused()) === 'btn-menu', await focused());

  await rowFor('Old one').locator('.task-name').click();
  check('tapping a card opens it with focus in name', (await focused()) === 'input-name');
  await page.focus('#btn-cancel');
  await page.keyboard.press('n');
  check('N with modal open keeps the edit modal', (await page.textContent('#modal-title')) === 'Edit Task' && (await page.inputValue('#input-name')) === 'Old one');
  await page.keyboard.press('Escape');
  check('focus back on the card', await rowFor('Old one').evaluate(el => el.querySelector('.task-name') === document.activeElement));

  await page.click('#btn-search');
  await page.fill('#search-input', 'old');
  await page.click('#btn-add');
  await page.keyboard.press('Escape');
  check('Esc closes modal first, search stays', !(await active('#modal-overlay')) && (await active('#search-bar')));
  await page.click('#btn-menu');
  await page.keyboard.press('Escape');
  check('Esc closes menu first, search stays', !(await active('#aside-overlay')) && (await active('#search-bar')) && (await page.inputValue('#search-input')) === 'old');
  await page.keyboard.press('Escape');
  check('then Esc closes search', !(await active('#search-bar')));
  await page.keyboard.press('Escape');
  check('Esc with nothing open is harmless', !(await active('#search-bar')) && !(await active('#modal-overlay')));

  let before = await taskCount();
  await page.keyboard.press('n');
  await page.keyboard.type('Enter task');
  await fillDeadline('2030-03-01T09:00');
  await page.focus('#input-name');
  await page.keyboard.press('Enter');
  check('Enter in name saves', !(await active('#modal-overlay')) && (await taskCount()) === before + 1);
  check('focus back on the opener after Enter save', (await focused()) === 'btn-search', await focused());

  before = await taskCount();
  await page.keyboard.press('n');
  await page.keyboard.type('Held enter');
  await fillDeadline('2030-03-02T09:00');
  await page.focus('#input-date');
  await page.keyboard.down('Enter');
  await synthKey('Enter', { repeat: true }, '#input-date');
  await page.keyboard.up('Enter');
  check('Enter in date field saves once, repeat ignored', (await taskCount()) === before + 1, String((await taskCount()) - before));

  before = await taskCount();
  await page.keyboard.press('n');
  await page.keyboard.type('Custom label task');
  await fillDeadline('2030-03-03T09:00');
  await page.selectOption('#input-label', 'other');
  await page.fill('#input-custom-label', 'side');
  await page.focus('#input-custom-label');
  await page.keyboard.press('Enter');
  check('Enter in custom label saves', (await taskCount()) === before + 1);

  before = await taskCount();
  await page.keyboard.press('n');
  await page.keyboard.type('Select enter');
  await fillDeadline('2030-03-04T09:00');
  await page.focus('#input-priority');
  await page.keyboard.press('Enter');
  check('Enter on select does not save', (await active('#modal-overlay')) && (await taskCount()) === before);
  await page.focus('#btn-cancel');
  await page.keyboard.press('Enter');
  // Typed text: Cancel asks first
  if (await page.isVisible('#discard-ask')) await page.click('#btn-discard');
  check('Enter on Cancel button cancels', !(await active('#modal-overlay')) && (await taskCount()) === before);

  await page.keyboard.press('n');
  await page.keyboard.type('Button enter');
  await fillDeadline('2030-03-05T09:00');
  await page.focus('#btn-save');
  await page.keyboard.press('Enter');
  check('Enter on Save button saves exactly once', (await taskCount()) === before + 1, String((await taskCount()) - before));

  before = await taskCount();
  await page.keyboard.press('n');
  await page.keyboard.press('Enter');
  check('Enter with empty name does not save', (await active('#modal-overlay')) && (await taskCount()) === before && (await focused()) === 'input-name');
  await page.keyboard.press('Escape');

  await page.click('#btn-menu');
  const hint = await page.$$eval('.shortcut-row', rows => rows.map(r => r.textContent.replace(/\s+/g, ' ').trim()));
  check('shortcut hint in menu', eq(hint, ['N New task', 'Enter Save task', 'Esc Close window, menu or search', 'S Start or end Select mode', 'Delete Delete the selected or focused tasks', 'Alt + ←→↑↓ Move a task in the calendar']), hint.join(' | '));
  await page.keyboard.press('Escape');

  await page.keyboard.press('Tab');
  // The quick add bar draws the ring around the whole bar
  const ring = await page.evaluate(() => getComputedStyle(document.activeElement.closest('.ai-quick') || document.activeElement).outlineStyle);
  check('focus ring on keyboard focus', ring === 'solid', `${await focused()} ${ring}`);
}

// The Select bar: Complete needs a selected task that can still be ticked,
// Delete at least one selected task
const btnState = () => page.evaluate(() => {
  const c = document.getElementById('btn-select-complete'), d = document.getElementById('btn-select-delete');
  return { complete: !c.disabled, del: !d.disabled, count: document.getElementById('select-count').textContent, selecting };
});
const selectMode = async () => { if (!(await page.evaluate(() => selecting))) await page.click('#btn-select'); };
// What another tab's change sends this page
const otherTabChange = () => page.evaluate(() => window.dispatchEvent(new StorageEvent('storage', { key: 'tasks', newValue: localStorage.getItem('tasks') })));

if (STEPS.includes('buttons')) {
  await fresh();
  await page.click('#btn-select');
  let s = await btnState();
  check('none selected: both disabled', !s.complete && !s.del && s.selecting, JSON.stringify(s));
  check('none selected: the bar says what to do', s.count === 'Tap tasks to select them', s.count);
  await calm(page, 350);
  const style = await page.$eval('#btn-select-delete', el => { const c = getComputedStyle(el); return { opacity: c.opacity, cursor: c.cursor }; });
  check('disabled style', style.opacity === '0.45' && style.cursor === 'not-allowed', JSON.stringify(style));
  await page.hover('#btn-select-delete');
  await calm(page, 300);
  check('no hover lift when disabled', (await page.$eval('#btn-select-delete', el => getComputedStyle(el).transform)) === 'none');
  await page.click('#btn-select-complete', { force: true });
  await page.click('#btn-select-delete', { force: true });
  check('clicking disabled buttons does nothing', !(await active('#modal-overlay')) && (await toastText()) === '' && (await names()).length === 3);

  await rowFor('Old one').locator('.task-name').click();
  s = await btnState();
  check('one selected: both enabled', s.complete && s.del && s.count === '1 selected', JSON.stringify(s));
  await page.hover('#btn-select-delete');
  await calm(page, 300);
  check('hover lift when enabled', (await page.$eval('#btn-select-delete', el => getComputedStyle(el).transform)) !== 'none');
  await rowFor('Old two').locator('.task-name').click();
  s = await btnState();
  check('two selected: count says so', s.complete && s.del && s.count === '2 selected', JSON.stringify(s));
  await rowFor('Old two').locator('.task-name').click();
  check('deselect back to one', (await btnState()).count === '1 selected');
  await rowFor('Old one').locator('.task-name').click();
  check('deselect all: both off, still in Select mode', !(await btnState()).complete && !(await btnState()).del && (await btnState()).selecting);

  await rowFor('Old one').locator('.task-name').click();
  await rowFor('Old two').locator('.task-name').click();
  await page.click('#btn-select-delete');
  s = await btnState();
  check('after delete: Select mode ends', !s.selecting && !s.del);
  await page.click('#toast-action');
  s = await btnState();
  check('after undo: tasks back, not selecting', (await names()).length === 3 && !s.selecting);

  await selectMode();
  await rowFor('Old one').locator('.task-name').click();
  await rowFor('Old three').locator('.task-name').click();
  check('two selected before filter', (await btnState()).count === '2 selected');
  await page.click('#btn-filter');
  await page.click('.filter-btn[data-filter="completed"]');
  s = await btnState();
  check('filter hides one: only visible stays selected', s.del && s.count === '1 selected' && (await page.$$eval('.task-row.selected', els => els.length)) === 1, JSON.stringify(s));
  check('a done task alone: Complete off', !s.complete);
  await page.click('.filter-btn[data-filter="all"]');
  check('hidden task not reselected when shown again', (await page.$$eval('.task-row.selected .task-name', els => els.map(e => e.textContent))).join() === 'Old three');
  await page.click('#btn-select-delete');
  check('delete only removed the visible selected task', eq((await names()).sort(), ['Old one', 'Old two']));
  await page.click('#toast-action');

  await selectMode();
  await rowFor('Old one').locator('.task-name').click();
  await page.selectOption('#filter-label', 'personal');
  check('label filter clears hidden selection', !(await btnState()).del);
  await page.selectOption('#filter-label', 'all');
  await rowFor('Old one').locator('.task-name').click();
  await page.selectOption('#filter-priority', 'low');
  check('priority filter clears hidden selection', !(await btnState()).del);
  await page.selectOption('#filter-priority', 'all');

  await rowFor('Old one').locator('.task-name').click();
  await rowFor('Old two').locator('.task-name').click();
  await page.click('#btn-search');
  await page.fill('#search-input', 'two');
  s = await btnState();
  check('search hides one: one stays selected', s.del && s.count === '1 selected', JSON.stringify(s));
  await page.click('#btn-close-search');
  check('closing search keeps visible selection', (await page.$$eval('.task-row.selected', els => els.length)) === 1);

  await page.click('#btn-menu');
  await page.setInputFiles('#restore-file-input', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(OLD)) });
  await page.waitForFunction(() => document.getElementById('toast').classList.contains('active'));
  s = await btnState();
  check('after restore: Select mode ends', !s.selecting && !s.del);

  await selectMode();
  await rowFor('Old one').locator('.task-name').click();
  await page.reload();
  await page.waitForSelector('.task-row');
  s = await btnState();
  check('after page reload: not selecting', !s.selecting && !s.del);
  await selectMode();
  await rowFor('Old one').locator('.task-name').click();
  await otherTabChange();
  check('a change from another tab keeps a visible selection', (await btnState()).count === '1 selected');
  await page.click('#btn-select-cancel');

  await page.evaluate(() => {
    const t = JSON.parse(localStorage.getItem('tasks'));
    t.push({ id: 'soon', name: 'Due soon', datetime: (() => { const d = new Date(Date.now() + 60000); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; })(), label: 'work', priority: 'low', completed: false });
    localStorage.setItem('tasks', JSON.stringify(t));
  });
  if (!clockInstalled) { await page.clock.install(); clockInstalled = true; }
  await page.reload();
  await page.waitForSelector('.task-row');
  await page.click('#btn-filter');
  await page.click('.filter-btn[data-filter="active"]');
  await selectMode();
  await rowFor('Due soon').locator('.task-name').click();
  check('selected active task', (await btnState()).complete);
  await page.clock.runFor(3 * 60000);
  s = await btnState();
  check('task turning overdue under Active filter leaves selection', !s.complete && !s.del && !(await names()).includes('Due soon'), JSON.stringify(s));
}

if (STEPS.includes('ids')) {
  if (!clockInstalled) { await page.clock.install(); clockInstalled = true; }
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('tasks')));
  const localIn = mins => page.evaluate(m => { const d = new Date(Date.now() + m * 60000); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; }, mins);
  async function addTask(name, datetime) {
    await page.click('#btn-add');
    await page.fill('#input-name', name);
    await fillDeadline(datetime);
    await page.click('#btn-save');
  }

  await fresh();
  await addTask('New one', '2030-02-01T10:00');
  await addTask('New two', '2030-02-02T10:00');
  let s = await stored();
  check('new tasks get UUIDs', UUID.test(s[3].id) && UUID.test(s[4].id) && s[3].id !== s[4].id, `${s[3].id} ${s[4].id}`);
  check('old tasks untouched in storage', eq(s.slice(0, 3), OLD));

  await selectMode();
  await rowFor('Old one').locator('.task-name').click();
  await rowFor('New one').locator('.task-name').click();
  check('select old and new together', (await page.$$eval('.task-row.selected', els => els.length)) === 2 && (await btnState()).count === '2 selected');
  await page.click('#btn-select-cancel');
  await rowFor('Old one').locator('.task-name').click();
  await page.fill('#input-name', 'Old one edited');
  await page.click('#btn-save');
  s = await stored();
  check('edit old-id task keeps its id', s.find(t => t.id === '1760000000000').name === 'Old one edited' && s.length === 5);
  await rowFor('New two').locator('.task-name').click();
  await page.fill('#input-name', 'New two edited');
  await page.click('#btn-save');
  const newTwoId = (await stored())[4].id;
  check('edit uuid task keeps its id', (await stored())[4].name === 'New two edited' && UUID.test(newTwoId));
  await rowFor('Old two').locator('.task-checkbox').check();
  await rowFor('New one').locator('.task-checkbox').check();
  s = await stored();
  check('checkbox works for both id kinds', s.find(t => t.id === '1760000000001').completed && s[3].completed);
  await rowFor('Old two').locator('.task-checkbox').uncheck();
  await rowFor('New one').locator('.task-checkbox').uncheck();

  await selectMode();
  await rowFor('Old two').locator('.task-name').click();
  await rowFor('New one').locator('.task-name').click();
  await page.click('#btn-select-delete');
  check('delete old and new', (await stored()).length === 3 && !(await names()).includes('Old two') && !(await names()).includes('New one'));
  await page.click('#toast-action');
  check('undo restores both with same ids and order', eq((await stored()).map(t => t.id), s.map(t => t.id)));

  await fresh([...OLD.slice(0, 1).map(t => ({ ...t, datetime: '' })), ...OLD.slice(1)]);
  await page.evaluate(() => { localStorage.setItem('notifications', 'true'); localStorage.setItem('notifiedIds', JSON.stringify(['1760000000001'])); });
  await page.reload();
  await page.waitForSelector('.task-row');
  await page.evaluate(() => { window.__notes = []; });
  const soon = await localIn(10);
  await page.evaluate(d => {
    const t = JSON.parse(localStorage.getItem('tasks'));
    t.find(x => x.id === '1760000000001').datetime = d;
    localStorage.setItem('tasks', JSON.stringify(t));
  }, soon);
  await otherTabChange();
  await addTask('Uuid soon', soon);
  await page.clock.runFor(30000);
  let notes = await page.evaluate(() => window.__notes.map(n => n.title));
  check('notified old id stays quiet, new uuid task notifies', eq(notes, ['Uuid soon']), notes.join(','));
  const nids = await page.evaluate(() => JSON.parse(localStorage.getItem('notifiedIds')));
  check('notifiedIds holds old and uuid ids', nids.includes('1760000000001') && nids.some(id => UUID.test(id)), nids.join(','));
  await rowFor('Old two').locator('.task-name').click();
  await fillDeadline(await localIn(12));
  await page.click('#btn-save');
  await page.clock.runFor(30000);
  notes = await page.evaluate(() => window.__notes.map(n => n.title));
  check('editing old-id deadline clears it and notifies again', eq(notes, ['Uuid soon', 'Old two']), notes.join(','));

  const fb = await page.evaluate(() => {
    const orig = crypto.randomUUID;
    crypto.randomUUID = undefined;
    const ids = Array.from({ length: 2000 }, () => generateId());
    crypto.randomUUID = orig;
    return { sample: ids[0], unique: new Set(ids).size, ok: ids.every(id => typeof id === 'string' && /^[0-9a-z]{18,}$/.test(id)) };
  });
  check('fallback ids are strings and unique', fb.ok && fb.unique === 2000, JSON.stringify(fb));
  await page.evaluate(() => { window.__origUUID = crypto.randomUUID; crypto.randomUUID = undefined; });
  await addTask('Fallback task', '2030-04-01T10:00');
  await page.evaluate(() => { crypto.randomUUID = window.__origUUID; });
  const fbId = (await stored()).find(t => t.name === 'Fallback task').id;
  check('task added with fallback id', /^[0-9a-z]{18,}$/.test(fbId) && !UUID.test(fbId), fbId);
  await selectMode();
  await rowFor('Fallback task').locator('.task-name').click();
  await page.click('#btn-select-delete');
  check('fallback-id task deletes', !(await names()).includes('Fallback task'));
  await page.click('#toast-action');
  check('fallback-id task undo', (await names()).includes('Fallback task'));

  const backup = [
    { id: 'dup', name: 'First dup', datetime: '2030-05-01T10:00', label: 'work', priority: 'low', completed: false },
    { id: 'dup', name: 'Second dup', datetime: '2030-05-02T10:00', label: 'work', priority: 'low', completed: false },
    { id: 5, name: 'Numeric id', datetime: '2030-05-03T10:00', label: 'work', priority: 'low', completed: false },
    { name: 'No id', datetime: '2030-05-04T10:00', label: 'work', priority: 'low', completed: false },
    { id: '1760000000000', name: 'Old restored', datetime: '2030-05-05T10:00', label: 'work', priority: 'low', completed: false },
    { id: '1760000000000', name: 'Old dup', datetime: '2030-05-06T10:00', label: 'work', priority: 'low' },
  ];
  await page.click('#btn-menu');
  await page.setInputFiles('#restore-file-input', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
  await page.waitForFunction(() => document.querySelectorAll('.task-row').length === 6);
  s = await stored();
  const ids = s.map(t => t.id);
  check('restore: all ids unique strings', new Set(ids).size === 6 && ids.every(id => typeof id === 'string' && id), ids.join(','));
  check('restore: first of each duplicate keeps its id', ids[0] === 'dup' && ids[4] === '1760000000000');
  check('restore: duplicates and missing get new ids', UUID.test(ids[1]) && UUID.test(ids[3]) && UUID.test(ids[5]), ids.join(','));
  check('restore: numeric id kept as string', ids[2] === '5');
  check('restore toast', (await toastText()) === 'Restored 6 tasks successfully.', await toastText());
  await selectMode();
  for (const n of ['First dup', 'Second dup', 'Numeric id', 'No id', 'Old restored', 'Old dup']) await rowFor(n).locator('.task-name').click();
  check('restore: every task selectable on its own', (await page.$$eval('.task-row.selected', els => els.length)) === 6);
  await page.click('#btn-select-cancel');
  await rowFor('Second dup').locator('.task-name').click();
  await page.fill('#input-name', 'Second dup edited');
  await page.click('#btn-save');
  check('restore: editing a re-ided duplicate only changes it', (await stored())[0].name === 'First dup' && (await stored())[1].name === 'Second dup edited');
  await selectMode();
  await rowFor('Numeric id').locator('.task-name').click();
  await page.click('#btn-select-delete');
  check('restore: delete numeric-id task only', eq((await names()).sort(), ['First dup', 'No id', 'Old dup', 'Old restored', 'Second dup edited']));
  await page.click('#toast-action');

  const before = (await stored()).map(t => t.id);
  await page.click('#btn-menu');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btn-backup')]);
  const file = await dl.path();
  await page.setInputFiles('#restore-file-input', file);
  await page.waitForFunction(() => document.getElementById('toast').classList.contains('active'));
  check('backup round trip keeps ids', eq((await stored()).map(t => t.id), before));
}

check('no console errors', errors.length === 0, errors.join(' | '));
console.log(`\n${results.filter(r => r.startsWith('FAIL')).length} failed of ${results.length}`);
await browser.close();
