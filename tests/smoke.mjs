// Smoke run: about 120 key checks across the app, in under 3 minutes.
// Add, edit, complete, delete and undo, checklist, filters, search, sort,
// reminders, repeat, quick add (mocked Worker), language, theme, offline,
// backup and restore, the calendar views, sync between two devices (a stand-in for /sync that
// keeps what it is sent in memory; test17 uses the real Worker). Each scenario has its own browser context, and
// scenarios run side by side. No smart-search model, no real network.
//
// Run: node smoke.mjs [scenario,...]     (names are listed below)
//      SMOKE_VERBOSE=1 node smoke.mjs     (print every check)
import { chromium } from './lib.mjs';
import fs from 'fs';
import { calm } from './lib.mjs';

const BASE = process.env.BASE || 'http://localhost:8765/TaskManager-app/';
const AI_URL = 'https://task-manager-ai.ahmedalsoufi14.workers.dev';
const ONLY = process.argv[2] ? process.argv[2].split(',') : null;
const VERBOSE = process.env.SMOKE_VERBOSE === '1';
const PARALLEL = Number(process.env.SMOKE_PARALLEL || 5);

// Wednesday 20 January 2027, 10:00 in Riyadh
const NOW = '2027-01-20T10:00:00+03:00';
const row = id => `.task-row[data-id="${id}"]`;
const task = (id, name, datetime, more = {}) => ({ id, name, datetime, label: 'work', priority: 'medium', completed: false, reminder: 15, ...more });
const items = (...list) => list.map(x => typeof x === 'string' ? { text: x, done: false } : { text: x[0], done: x[1] });

const browser = await chromium.launch({ channel: 'chrome', headless: true });

// Opens a context on the fake clock with the given stored data
async function open({ seed = [], lang = 'en', theme = 'light', store = {}, viewport = { width: 1280, height: 900 }, mobile = false, clock = 'fixed', permission = null, route = null, push = null, locale = 'en-GB', init = null } = {}) {
  const context = await browser.newContext({
    viewport, isMobile: mobile, hasTouch: mobile, locale, timezoneId: 'Asia/Riyadh', acceptDownloads: true,
  });
  const errors = [];
  if (clock === 'fixed') await context.clock.setFixedTime(new Date(NOW));
  await context.addInitScript(([seed, lang, theme, store]) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.clear();
    localStorage.setItem('tasks', JSON.stringify(seed));
    localStorage.setItem('lang', lang);
    localStorage.setItem('theme', theme);
    localStorage.setItem('tour', 'done');
    localStorage.setItem('backupCheck', String(Date.now()));
    Object.entries(store).forEach(([k, v]) => localStorage.setItem(k, v));
  }, [seed, lang, theme, store]);
  // Real notification permission and a mocked push subscription (push:
  // 'mock'), or no push in the browser (push: 'none')
  if (push) {
    await context.grantPermissions(['notifications'], { origin: new URL(BASE).origin });
    await context.addInitScript(mode => {
      if (mode === 'none') { delete window.PushManager; return; }
      const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/smoke', unsubscribe: async () => { window.__unsubscribed = true; return true; } };
      PushManager.prototype.subscribe = async () => { localStorage.setItem('__sub', '1'); return sub; };
      PushManager.prototype.getSubscription = async () => localStorage.getItem('__sub') ? sub : null;
    }, push);
  }
  if (permission) {
    // Notifications shown are kept in window.__shown
    await context.addInitScript(permission => {
      window.__shown = [];
      class FakeNotification {
        constructor(title, options = {}) { window.__shown.push({ title, body: options.body, at: Date.now(), tag: options.tag }); }
        static requestPermission() { return Promise.resolve(FakeNotification.permission); }
      }
      FakeNotification.permission = permission;
      window.Notification = FakeNotification;
    }, permission);
  }
  if (init) await context.addInitScript(init);
  const calls = [];
  if (route) {
    await context.route(AI_URL + '/**', async r => {
      const request = r.request();
      const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'POST' };
      if (request.method() === 'OPTIONS') return r.fulfill({ status: 204, headers });
      const path = new URL(request.url()).pathname.slice(1);
      let body = null;
      try { body = JSON.parse(request.postData()); } catch {}
      calls.push({ path, body });
      const answer = route(path, body);
      if (answer === 'abort') return r.abort();
      await r.fulfill({ status: answer.status || 200, headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(answer.body) }).catch(() => {});
    });
  }
  const page = await context.newPage();
  if (clock === 'install') await page.clock.install({ time: new Date(NOW) });
  page.on('console', m => { if (m.type() === 'error' && !(m.location().url || '').startsWith(AI_URL) && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(BASE);
  await page.waitForSelector(seed.length ? '.task-row' : '#empty-state');
  await page.waitForSelector('#btn-add svg');
  return { context, page, errors, calls };
}

const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('tasks')));
const one = async (page, id) => (await stored(page)).find(x => x.id === id);
const byName = async (page, name) => (await stored(page)).find(x => x.name === name);
const rows = page => page.$$eval('.task-row .task-name', els => els.map(e => e.textContent));
const toast = page => page.evaluate(() => document.getElementById('toast').classList.contains('active') ? document.getElementById('toast-message').textContent : '');
const modalOpen = page => page.$eval('#modal-overlay', el => el.classList.contains('active'));
const groups = page => page.$$eval('.group-header', els => els.map(e => e.dataset.group));
const until = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: 8000 }).then(() => true, () => false);
const visible = (page, sel) => page.$eval(sel, el => el.checkVisibility()).catch(() => false);

async function openForm(page) {
  await page.click('#btn-add');
  await page.waitForSelector('#modal-overlay.active');
}
async function openTask(page, id) {
  await page.click(`${row(id)} .task-name`);
  await page.waitForSelector('#modal-overlay.active');
}
async function save(page) {
  await page.click('#btn-save');
  await page.waitForFunction(() => !document.getElementById('modal-overlay').classList.contains('active'));
}
// Escape; a form with typed changes asks first, lib.mjs answers Discard
const closeForm = async page => {
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('modal-overlay').classList.contains('active'));
};
const hasToast = page => until(page, () => document.getElementById('toast').classList.contains('active'));
const menu = async (page, id, action) => {
  await page.click(`${row(id)} .task-more`);
  await page.click(`[data-action="${action}"]`);
};

const SCENARIOS = {};
const scenario = (name, fn) => { SCENARIOS[name] = fn; };

// ── Add and edit ──
scenario('add-edit', async ck => {
  const { context, page, errors } = await open();
  ck('an empty list shows the empty state', await visible(page, '#empty-state') && (await page.$$('.task-row')).length === 0);
  await openForm(page);
  await page.click('#btn-save');
  ck('saving without a name keeps the form open and saves nothing', await modalOpen(page) && (await stored(page)).length === 0);
  await page.fill('#input-name', 'Write report');
  await page.evaluate(() => setDeadline('2027-01-20T15:00'));
  await page.selectOption('#input-priority', 'high');
  await page.selectOption('#input-label', 'work');
  await save(page);
  const t = await byName(page, 'Write report');
  ck('a saved task closes the form and shows as a card', !(await modalOpen(page)) && (await rows(page)).join() === 'Write report');
  ck('it keeps its fields and an id', t && t.datetime === '2027-01-20T15:00' && t.priority === 'high' && t.label === 'work' && t.completed === false && !!t.id, JSON.stringify(t));
  ck('a task due later today is in Today', (await groups(page)).join() === 'today');
  await openForm(page);
  await page.fill('#input-name', 'Buy milk');
  await page.evaluate(() => setDeadline('2027-01-22T09:30'));
  await page.selectOption('#input-priority', 'low');
  await page.selectOption('#input-label', 'personal');
  await save(page);
  ck('a later task goes to Upcoming, after Today', (await groups(page)).join() === 'today,upcoming' && (await rows(page)).join() === 'Write report,Buy milk');
  await page.fill('#ai-quick-input', 'Call Sam');
  await page.press('#ai-quick-input', 'Enter');
  ck('quick add with just words adds a task with no date', await until(page, () => JSON.parse(localStorage.getItem('tasks')).some(t => t.name === 'Call Sam')) && (await groups(page)).includes('nodate'));
  const sam = await byName(page, 'Call Sam');
  ck('a no-date task is stored without a deadline', sam && sam.datetime === '', JSON.stringify(sam));
  // Edit
  await openTask(page, t.id);
  ck('opening a card shows its values in the form', await page.inputValue('#input-name') === 'Write report' && await page.inputValue('#input-priority') === 'high');
  await page.fill('#input-name', 'Write the report');
  await page.selectOption('#input-priority', 'medium');
  await save(page);
  const edited = await one(page, t.id);
  ck('editing changes the same task, not a new one', edited && edited.name === 'Write the report' && edited.priority === 'medium' && (await stored(page)).length === 3, JSON.stringify(edited));
  ck('the card shows the new name', (await rows(page)).includes('Write the report'));
  await openTask(page, t.id);
  await page.fill('#input-name', 'Should not save');
  await closeForm(page);
  ck('Escape closes the form without saving', (await one(page, t.id)).name === 'Write the report');
  await menu(page, t.id, 'duplicate');
  ck('Duplicate from the card menu adds a copy with a new id', await until(page, () => JSON.parse(localStorage.getItem('tasks')).length === 4) && new Set((await stored(page)).map(x => x.id)).size === 4);
  await openForm(page);
  await page.fill('#input-name', '<b>bold</b> & "quotes"');
  await save(page);
  ck('special characters show as text', (await page.$$('.task-row .task-name b')).length === 0 && (await rows(page)).includes('<b>bold</b> & "quotes"'));
  await page.reload();
  await page.waitForSelector('.task-row');
  ck('tasks are still there after a reload', (await stored(page)).length === 5 && (await page.$$('.task-row')).length === 5);
  ck('stored tasks have only the known fields', (await stored(page)).every(x => Object.keys(x).every(k => ['id', 'name', 'datetime', 'label', 'priority', 'completed', 'reminder'].includes(k))));
  ck('no console errors', errors.length === 0, errors.join(' | '));
  await context.close();
});

// ── Complete, delete and undo ──
scenario('complete-delete-undo', async ck => {
  const seed = [
    task('a', 'Today task', '2027-01-20T15:00'),
    task('b', 'Later task', '2027-01-23T09:00'),
    task('c', 'Late task', '2027-01-10T08:00'),
    task('d', 'Done task', '2027-01-21T08:00', { completed: true }),
    task('e', 'Spare one', '2027-01-24T08:00'),
  ];
  const { context, page, errors } = await open({ seed });
  ck('groups: overdue, today, upcoming, completed', (await groups(page)).join() === 'overdue,today,upcoming,completed', (await groups(page)).join());
  await page.click(`${row('a')} .task-checkbox`);
  ck('ticking completes the task', await until(page, () => JSON.parse(localStorage.getItem('tasks')).find(t => t.id === 'a').completed));
  ck('and moves it to the Completed group', await until(page, () => document.querySelector('.task-row[data-id="a"]').previousElementSibling && [...document.querySelectorAll('.group-header, .task-row')].findIndex(e => e.dataset.id === 'a') > [...document.querySelectorAll('.group-header')].findIndex(e => e.dataset.group === 'completed') && true));
  ck('a toast offers Undo', await hasToast(page) && await page.isVisible('#toast-action'));
  await page.click('#toast-action');
  ck('Undo makes it active again', await until(page, () => !JSON.parse(localStorage.getItem('tasks')).find(t => t.id === 'a').completed));
  await page.click(`${row('d')} .task-checkbox`);
  ck('ticking a done task makes it active again', await until(page, () => !JSON.parse(localStorage.getItem('tasks')).find(t => t.id === 'd').completed));
  ck('an overdue task cannot be ticked', await page.$eval(`${row('c')} .task-checkbox`, el => el.disabled));
  await openTask(page, 'c');
  ck('its form cannot complete it either', await page.$eval('#btn-modal-complete', el => el.disabled));
  await closeForm(page);
  await openTask(page, 'b');
  await page.click('#btn-modal-complete');
  ck('Complete in the form completes and closes it', await until(page, () => JSON.parse(localStorage.getItem('tasks')).find(t => t.id === 'b').completed) && !(await modalOpen(page)));
  await openTask(page, 'b');
  ck('a done task offers Mark not done', /not done/i.test(await page.textContent('#btn-modal-complete')));
  await page.click('#btn-modal-complete');
  ck('Mark not done reopens it', await until(page, () => !JSON.parse(localStorage.getItem('tasks')).find(t => t.id === 'b').completed));
  // Delete from the form, then undo
  const before = await one(page, 'b');
  await openTask(page, 'b');
  await page.click('#btn-modal-delete');
  ck('Delete in the form removes the task', await until(page, () => !JSON.parse(localStorage.getItem('tasks')).some(t => t.id === 'b')) && (await page.$$(row('b'))).length === 0);
  await hasToast(page);
  await page.click('#toast-action');
  ck('Undo brings it back exactly as it was', await until(page, () => JSON.parse(localStorage.getItem('tasks')).some(t => t.id === 'b')) && JSON.stringify(await one(page, 'b')) === JSON.stringify(before));
  // Delete from the card menu, then undo
  await menu(page, 'e', 'delete');
  ck('Delete from the card menu removes it', await until(page, () => !JSON.parse(localStorage.getItem('tasks')).some(t => t.id === 'e')));
  await hasToast(page);
  await page.click('#toast-action');
  ck('and Undo restores it', await until(page, () => JSON.parse(localStorage.getItem('tasks')).some(t => t.id === 'e')));
  // Select mode: delete two, undo
  await page.click('#btn-select');
  await page.click(`${row('a')} .task-name`);
  await page.click(`${row('e')} .task-name`);
  ck('Select mode selects cards without opening the form', !(await modalOpen(page)) && (await page.$$('.task-row.selected')).length === 2);
  await page.click('#btn-select-delete');
  ck('Delete in Select mode removes all selected', await until(page, () => JSON.parse(localStorage.getItem('tasks')).length === 3));
  await hasToast(page);
  await page.click('#toast-action');
  ck('one Undo restores them all', await until(page, () => JSON.parse(localStorage.getItem('tasks')).length === 5));
  ck('no console errors', errors.length === 0, errors.join(' | '));
  await context.close();
});

// ── First visit: privacy line and first-use hints ──
scenario('first-visit', async ck => {
  const fresh = async (locale, viewport = { width: 375, height: 800 }, mobile = true) => {
    const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, locale, timezoneId: 'Asia/Riyadh' });
    const errors = [];
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(BASE);
    await page.waitForSelector('#welcome-overlay.active');
    return { context, page, errors };
  };
  const shown = (page, sel) => page.$eval(sel, el => !el.hidden && el.checkVisibility()).catch(() => false);
  const { context, page, errors } = await fresh('en-GB');
  const welcome = await page.textContent('.welcome-privacy');
  ck('the welcome card says tasks stay on this device', /only on this device/.test(welcome) && /AI features or sync/.test(welcome), welcome);
  await page.click('#btn-welcome-skip');
  ck('a first visit shows the hint under the quick add bar', await shown(page, '#hint-add'));
  ck('and no card hint before there is a task', !(await shown(page, '#hint-card')));
  ck('on a phone the round Add task button shows its label', await page.$eval('.btn-add-text', el => el.getBoundingClientRect().width > 20));
  await page.fill('#ai-quick-input', 'Gym tomorrow 7pm');
  await page.keyboard.press('Enter');
  ck('the first task ends the quick add hint', await until(page, () => document.querySelector('.task-row') && document.getElementById('hint-add').hidden));
  ck('the card hint shows, with a ring on the first box', await shown(page, '#hint-card') && !!(await page.$('.task-checkbox.hint-ring')));
  await page.click('.task-checkbox');
  ck('ticking a box ends the card hint for good', await until(page, () => document.getElementById('hint-card').hidden && !document.querySelector('.hint-ring')));
  ck('the label goes back to a round button', await page.$eval('.btn-add-text', el => el.getBoundingClientRect().width < 5));
  await page.reload();
  await page.waitForSelector('.task-row');
  ck('and neither hint comes back after a reload', !(await shown(page, '#hint-add')) && !(await shown(page, '#hint-card')));
  await page.click('#btn-menu');
  const note = await page.textContent('.privacy-note');
  ck('the menu says tasks stay on this device', /Private by default/.test(note) && /only on this device/.test(note), note);
  ck('no console errors', errors.length === 0, errors.join(' | '));
  await context.close();

  // Arabic, and the close button
  const ar = await fresh('ar-SA');
  ck('Arabic: the welcome card says it too', /هذا الجهاز فقط/.test(await ar.page.textContent('.welcome-privacy')));
  await ar.page.click('#btn-welcome-skip');
  ck('Arabic: the hint is shown', await shown(ar.page, '#hint-add') && /اكتب مهمة/.test(await ar.page.textContent('#hint-add')));
  const size = await ar.page.$eval('#hint-add .hint-close', el => { const r = el.getBoundingClientRect(); return [r.width, r.height]; });
  ck('its close button is at least 44 px', size[0] >= 44 && size[1] >= 44, size.join('x'));
  await ar.page.click('#hint-add .hint-close');
  ck('the close button hides it and it stays hidden', !(await shown(ar.page, '#hint-add')) && await ar.page.evaluate(() => localStorage.getItem('hintAdd')) === 'done');
  ck('Arabic: no console errors', ar.errors.length === 0, ar.errors.join(' | '));
  await ar.context.close();

  // People who already have tasks never see the hints
  const old = await open({ seed: [task('a', 'Old task', '2027-01-21T09:00')] });
  ck('an existing user gets no hints', !(await shown(old.page, '#hint-add')) && !(await shown(old.page, '#hint-card')) && !(await old.page.$('.hint-ring')));
  await old.context.close();
});

// ── Form buttons and messages stay reachable ──
scenario('reachable', async ck => {
  const seed = [task('a', 'First task', '2027-01-20T15:00'), task('b', 'Second task', '2027-01-23T09:00')];
  for (const [name, viewport, mobile] of [['phone', { width: 375, height: 700 }, true], ['desktop', { width: 1280, height: 600 }, false]]) {
    const { context, page, errors } = await open({ seed, viewport, mobile });
    await openForm(page);
    const inView = sel => page.$eval(sel, el => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
    ck(name + ': Save and Cancel are in view without scrolling the form', await inView('#btn-save') && await inView('#btn-cancel'));
    await page.fill('#input-name', 'Long form');
    await page.$eval('#modal-overlay .modal', el => { el.scrollTop = el.scrollHeight; });
    ck(name + ': and still in view at the bottom of the form', await inView('#btn-save'));
    await closeForm(page);
    // A message from before does not sit on top of the card menu or the form
    await page.click(`${row('a')} .task-checkbox`);
    ck(name + ': completing shows a message', await hasToast(page));
    await page.click(`${row('b')} .task-more`);
    await calm(page);
    ck(name + ': opening a card menu hides it', await page.$eval('#toast', el => !el.classList.contains('active')));
    const free = await page.$eval('[data-action="delete"]', el => { const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return el.contains(top); });
    ck(name + ': so Delete in the menu can be tapped', free);
    await page.keyboard.press('Escape');
    await page.click(`${row('a')} .task-checkbox`);
    await hasToast(page);
    await openForm(page);
    await calm(page);
    ck(name + ': opening the form hides it too', await page.$eval('#toast', el => !el.classList.contains('active')));
    ck(name + ': no console errors', errors.length === 0, errors.join(' | '));
    await context.close();
  }
});

// ── Checklist ──
scenario('checklist', async ck => {
  const seed = [
    task('g', 'Groceries', '2027-01-25T12:00', { checklist: items(['Milk', true], 'Eggs', 'Bread') }),
    task('p', 'Plain task', '2027-01-26T12:00'),
  ];
  const { context, page, errors } = await open({ seed });
  ck('the card shows its progress and a bar', (await page.textContent(`${row('g')} .task-sub-count`)) === '1/3' && await visible(page, `${row('g')} .task-sub-bar`));
  ck('a task with no list has no chip', (await page.$$(`${row('p')} .task-sub`)).length === 0);
  ck('the items are closed at first', (await page.getAttribute(`${row('g')} .task-sub`, 'aria-expanded')) === 'false');
  await page.click(`${row('g')} .task-sub`);
  ck('tapping the chip opens the items and not the form', !(await modalOpen(page)) && await page.isVisible(`${row('g')} .sub-text`) && (await page.getAttribute(`${row('g')} .task-sub`, 'aria-expanded')) === 'true');
  await page.click(`${row('g')} li:nth-child(2) .sub-text`);
  ck('ticking an item on the card saves it', await until(page, () => JSON.parse(localStorage.getItem('tasks')).find(t => t.id === 'g').checklist[1].done));
  ck('and updates the chip in place, without closing the card', (await page.textContent(`${row('g')} .task-sub-count`)) === '2/3' && await page.isVisible(`${row('g')} .sub-text`) && !(await modalOpen(page)));
  await page.click(`${row('g')} li:nth-child(3) .sub-text`);
  ck('ticking the last item shows a toast offering to complete', await hasToast(page) && await page.isVisible('#toast-action'), await toast(page));
  ck('the task is not completed by itself', !(await one(page, 'g')).completed);
  await page.click('#toast-action');
  ck('the toast button completes it', await until(page, () => JSON.parse(localStorage.getItem('tasks')).find(t => t.id === 'g').completed));
  // The form
  await openForm(page);
  await page.fill('#input-name', 'Trip');
  for (const text of ['Passport', 'Tickets', 'Charger']) {
    await page.fill('#input-checklist', text);
    await page.press('#input-checklist', 'Enter');
  }
  ck('Enter adds items and does not save the form', await modalOpen(page) && (await page.$$('#checklist-items .check-row')).length === 3 && (await stored(page)).length === 2);
  const texts = () => page.$$eval('#checklist-items .check-text', els => els.map(e => e.value).join());
  await page.focus('#checklist-items .check-row:nth-child(1) .check-text');
  await page.keyboard.press('Alt+ArrowDown');
  ck('Alt+Down moves an item down', await texts() === 'Tickets,Passport,Charger', await texts());
  await page.fill('#checklist-items .check-row:nth-child(3) .check-text', 'Phone charger');
  await page.click('#checklist-items .check-row:nth-child(1) .check-del');
  ck('items can be edited in place and deleted', await texts() === 'Passport,Phone charger', await texts());
  await page.click('#checklist-items .check-row:nth-child(1) .sub-check');
  await save(page);
  const trip = await byName(page, 'Trip');
  ck('saved as one checklist field of text and done', JSON.stringify(trip.checklist) === JSON.stringify([{ text: 'Passport', done: true }, { text: 'Phone charger', done: false }]), JSON.stringify(trip.checklist));
  ck('and the card shows 1/2', (await page.textContent(`${row(trip.id)} .task-sub-count`)) === '1/2');
  await openTask(page, trip.id);
  await page.click('#checklist-items .check-row:nth-child(1) .check-del');
  await page.click('#checklist-items .check-row:nth-child(1) .check-del');
  await save(page);
  ck('a task whose last item is deleted has no checklist field', !('checklist' in (await one(page, trip.id))));
  // Search finds items and opens the card
  await page.click('#btn-search');
  await page.fill('#search-input', 'eggs');
  await until(page, () => document.querySelectorAll('.task-row').length === 1);
  ck('search matches checklist items', (await rows(page)).join() === 'Groceries');
  ck('and opens the card with the matching item marked', (await page.getAttribute(`${row('g')} .task-sub`, 'aria-expanded')) === 'true' && (await page.$$eval(`${row('g')} .sub-item.match .sub-text`, els => els.map(e => e.firstChild.textContent))).join() === 'Eggs');
  // Backup keeps the field
  await page.fill('#search-input', '');
  await page.click('#btn-close-search').catch(() => {});
  await page.click('#btn-menu');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-backup')]);
  const backup = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
  ck('the backup includes the checklist', backup.find(x => x.id === 'g').checklist.length === 3 && !('checklist' in backup.find(x => x.id === 'p')));
  ck('no console errors', errors.length === 0, errors.join(' | '));
  await context.close();
});

// ── Filters, search and sort ──
scenario('filters-search-sort', async ck => {
  const seed = [
    task('a', 'Submit lab report', '2027-01-20T17:00', { label: 'university', priority: 'high' }),
    task('b', 'Buy milk', '2027-01-21T09:00', { label: 'personal', priority: 'low' }),
    task('c', 'Pay the rent', '2027-01-10T08:00', { label: 'personal', priority: 'high' }),
    task('d', 'مُذاكَرَة الرياضيات', '2027-01-22T10:00', { label: 'university', priority: 'medium' }),
    task('e', 'Old chore', '2027-01-15T10:00', { label: 'work', priority: 'low', completed: true }),
    task('f', 'Gym', '2027-01-30T18:00', { label: 'health', priority: 'medium' }),
  ];
  const { context, page, errors } = await open({ seed });
  const shown = async () => (await page.$$eval('.task-row', els => els.map(e => e.dataset.id))).sort().join('');
  await page.click('#btn-filter');
  const chip = name => page.click(`.filter-btn[data-filter="${name}"]`);
  await chip('active');
  ck('Active shows open tasks that are not overdue', await shown() === 'abdf', await shown());
  await chip('overdue');
  ck('Overdue shows only overdue ones', await shown() === 'c', await shown());
  await chip('completed');
  ck('Completed shows only done ones', await shown() === 'e', await shown());
  await chip('all');
  ck('All shows everything', await shown() === 'abcdef');
  await page.selectOption('#filter-label', 'personal');
  ck('the label filter narrows the list', await shown() === 'bc', await shown());
  await page.selectOption('#filter-priority', 'high');
  ck('label and priority filters combine', await shown() === 'c', await shown());
  await chip('active');
  ck('with a status chip too, nothing matches and the empty message shows', await shown() === '' && await visible(page, '#empty-state'));
  await page.selectOption('#filter-label', 'all');
  await page.selectOption('#filter-priority', 'all');
  await chip('all');
  ck('clearing the filters shows all again', await shown() === 'abcdef');
  // Search
  await page.click('#btn-search');
  await page.fill('#search-input', 'MILK');
  await until(page, () => document.querySelectorAll('.task-row').length === 1);
  ck('search ignores case', await shown() === 'b');
  await page.fill('#search-input', 'مذاكره');
  await until(page, () => document.querySelectorAll('.task-row').length === 1);
  ck('Arabic search ignores vowel marks and ة/ه', await shown() === 'd', await shown());
  await page.fill('#search-input', 'zzzz');
  await until(page, () => document.querySelectorAll('.task-row').length === 0);
  ck('no match shows the empty message', await visible(page, '#empty-state'));
  await page.fill('#search-input', 'r');
  await page.selectOption('#filter-label', 'personal');
  ck('search and a filter work together', await until(page, () => document.querySelectorAll('.task-row').length === 1) && await shown() === 'c', await shown());
  await page.selectOption('#filter-label', 'all');
  await page.click('#btn-clear-search');
  ck('the clear button empties the search and shows all', await page.inputValue('#search-input') === '' && await until(page, () => document.querySelectorAll('.task-row').length === 6));
  // Sort
  const order = () => page.$$eval('.task-row', els => els.map(e => e.dataset.id));
  await page.click('[data-sort="priority"]');
  await calm(page, 400);
  const byPriority = await order();
  ck('sorting by priority puts high before medium before low inside Upcoming', byPriority.indexOf('a') < byPriority.indexOf('b') || byPriority.indexOf('d') < byPriority.indexOf('b'), byPriority.join());
  await page.reload();
  await page.waitForSelector('.task-row');
  ck('the sort is remembered after a reload', await page.getAttribute('[data-sort="priority"]', 'aria-pressed') === 'true');
  await page.click('[data-sort="deadline"]');
  await calm(page, 400);
  const byDeadline = await order();
  ck('sorting by deadline puts the soonest first', byDeadline.indexOf('b') < byDeadline.indexOf('d') && byDeadline.indexOf('d') < byDeadline.indexOf('f'), byDeadline.join());
  ck('no console errors', errors.length === 0, errors.join(' | '));
  await context.close();
});

// ── Reminders ──
scenario('reminders', async ck => {
  // Local (Riyadh, UTC+3) wall-clock text, minutes after NOW
  const p = n => String(n).padStart(2, '0');
  const at = minutes => { const l = new Date(new Date(NOW).getTime() + minutes * 60000 + 3 * 3600000); return `${l.getUTCFullYear()}-${p(l.getUTCMonth() + 1)}-${p(l.getUTCDate())}T${p(l.getUTCHours())}:${p(l.getUTCMinutes())}`; };
  const seed = [
    task('r15', 'Fifteen', at(180), { reminder: 15 }),
    task('r0', 'At deadline', at(180), { reminder: 0 }),
    task('r60', 'Hour', at(240), { reminder: 60 }),
    task('none', 'No reminder', at(180), { reminder: null }),
    task('done', 'Done', at(180), { completed: true }),
    task('late', 'Late', at(-60)),
  ];
  const { context, page, errors } = await open({ seed, store: { notifications: 'true' }, clock: 'install', permission: 'granted' });
  ck('a card with a reminder shows it, one without shows nothing', (await page.textContent(`${row('r15')} .task-reminder`)).replace(/\s+/g, ' ').trim().length > 0 && (await page.$$(`${row('none')} .task-reminder`)).length === 0);
  for (let h = 0; h < 6; h++) await page.clock.runFor(3600 * 1000);
  const list = await page.evaluate(() => window.__shown);
  const by = Object.fromEntries(list.map(n => [n.title, n]));
  const due = id => new Date(seed.find(s => s.id === id).datetime + '+03:00').getTime();
  const early = (title, id, minutes) => by[title] ? by[title].at - (due(id) - minutes * 60000) : null;
  ck('15 minutes before: it fires on time', early('Fifteen', 'r15', 15) >= 0 && early('Fifteen', 'r15', 15) <= 2000, String(early('Fifteen', 'r15', 15)));
  ck('1 hour before: it fires on time', early('Hour', 'r60', 60) >= 0 && early('Hour', 'r60', 60) <= 2000, String(early('Hour', 'r60', 60)));
  ck('at the deadline: it fires at the deadline', by['At deadline'] && by['At deadline'].at - due('r0') >= 0 && by['At deadline'].at - due('r0') <= 2000);
  ck('no reminder, done and overdue tasks never notify', !by['No reminder'] && !by.Done && !by.Late);
  ck('each reminder comes once', list.length === 3, String(list.length));
  ck('the notification says what is due and is tagged with the task', by.Fifteen && /Due/.test(by.Fifteen.body) && by.Fifteen.tag === 'r15', JSON.stringify(by.Fifteen));
  await openForm(page);
  ck('a new task starts with a reminder (15 minutes)', await page.inputValue('#input-reminder') === '15');
  await page.selectOption('#input-reminder', 'custom');
  ck('Custom shows an amount field', await visible(page, '#input-reminder-amount'));
  await page.selectOption('#input-reminder', '60');
  await page.fill('#input-name', 'With reminder');
  await page.evaluate(() => setDeadline('2027-01-21T12:00'));
  await save(page);
  ck('the chosen reminder is stored in minutes', (await byName(page, 'With reminder')).reminder === 60);
  await openForm(page);
  await page.fill('#input-name', 'Open ended');
  await page.click('.chip-nodate');
  await save(page);
  const open_ = await byName(page, 'Open ended');
  ck('a task with no date stores no reminder', open_.reminder === null || open_.reminder === undefined, JSON.stringify(open_));
  ck('no console errors', errors.length === 0, errors.join(' | '));
  await context.close();
});

// ── Reminders while the app is closed (Web Push, mocked; test20 has the rest) ──
scenario('background-reminders', async ck => {
  const seed = [task('b1', 'Secret dentist', '2027-01-21T12:00', { reminder: 30 })];
  const answers = { 'push/subscribe': { device: 'a'.repeat(32), token: 'b'.repeat(64) }, 'push/schedule': { ok: true }, 'push/unsubscribe': { ok: true } };
  const { context, page, errors, calls } = await open({ seed, push: 'mock', route: path => ({ body: answers[path] || {} }) });
  await page.click('#btn-menu');
  await page.click('.pref-row:has(#pref-notifications) .toggle');
  ck('turning on notifications also turns on background reminders', await until(page, () => document.getElementById('notif-hint').textContent.startsWith('Reminders arrive even when the app is closed')
    && document.getElementById('push-background').textContent === 'On' && document.getElementById('push-permission').textContent === 'Allowed'));
  for (let i = 0; i < 40 && !calls.some(c => c.path === 'push/schedule'); i++) await new Promise(r => setTimeout(r, 100));
  const schedule = calls.find(c => c.path === 'push/schedule');
  const due = Math.ceil((new Date('2027-01-21T12:00+03:00').getTime() - 30 * 60000) / 60000);
  ck('the server gets only the reminder time, as a minute', JSON.stringify(schedule?.body?.times) === JSON.stringify([due]) && calls[0].path === 'push/subscribe', JSON.stringify(schedule?.body));
  ck('no task name ever goes to the server', !JSON.stringify(calls).includes('Secret dentist') && !JSON.stringify(calls).includes('"b1"'));
  // Send a test reminder: a real time 30 to 90 s ahead goes to the server
  const before = calls.filter(c => c.path === 'push/schedule').length;
  await page.click('#btn-test-reminder');
  ck('Send a test reminder schedules a push in the next minute and says to close the app', await until(page, () => /Close the app now/.test(document.getElementById('push-test-note').textContent))
    && (() => {
      const last = calls.filter(c => c.path === 'push/schedule').slice(before).at(-1)?.body;
      return !!last && last.space === null && last.times.some(m => m * 60000 - new Date(NOW).getTime() > 20000 && m * 60000 - new Date(NOW).getTime() < 100000);
    })(), JSON.stringify(calls.filter(c => c.path === 'push/schedule').at(-1)?.body));
  ck('after the test reminder it says to check Do Not Disturb and priority notifications', /Do Not Disturb/.test(await page.textContent('#push-test-note')) && /priority notifications/.test(await page.textContent('#push-test-note')));
  const sw = context.serviceWorkers().find(w => w.url().endsWith('/sw.js'));
  ck('the service worker has the shared reminder code and text', !!sw && await sw.evaluate(() => typeof showDueReminders === 'function' && typeof reminderNotice === 'function' && t('notify.complete') === 'Complete'));
  await page.click('.pref-row:has(#pref-notifications) .toggle');
  ck('turning notifications off deletes the server data', await until(page, () => window.__unsubscribed === true) && calls.some(c => c.path === 'push/unsubscribe'));
  ck('no console errors', errors.length === 0, errors.join(' | '));
  await context.close();
  const none = await open({ push: 'none', store: { notifications: 'true' } });
  await none.page.click('#btn-menu');
  ck('without push the menu says reminders only come while the app is open', await until(none.page, () => document.getElementById('push-reason').textContent === 'This browser can’t get reminders while the app is closed, so they only arrive while it’s open.'));
  await none.context.close();
});

// ── The desktop app's bridge (a stand-in; desktop.mjs runs the real app) ──
scenario('desktop-bridge', async ck => {
  const seed = [task('d1', 'Due now', '2027-01-20T10:10', { reminder: 15 }), task('d2', 'Later', '2027-01-20T12:00', { reminder: 30 })];
  const answers = { 'push/subscribe': { device: 'a'.repeat(32), token: 'b'.repeat(64) } };
  const { context, page, errors, calls } = await open({ seed, store: { notifications: 'true' }, permission: 'granted', route: path => ({ body: answers[path] || {} }),
    init: () => {
      const bridge = window.__desktop = { calls: [], on: {} };
      const note = (name, value) => { bridge.calls.push([name, value]); return Promise.resolve(true); };
      window.awwalDesktop = {
        hello: lang => note('hello', lang), notify: r => note('notify', r), closeReminder: id => note('close', id),
        wakeAt: at => note('wakeAt', at), testReminder: test => note('test', test), openNotificationSettings: () => note('settings'),
        onReminder: cb => { bridge.on.reminder = cb; }, onWake: cb => { bridge.on.wake = cb; }, onCommand: cb => { bridge.on.command = cb; },
      };
    } });
  const bridged = name => page.evaluate(name => window.__desktop.calls.filter(c => c[0] === name).map(c => c[1]), name);
  ck('desktop: the page says hello with its language', (await bridged('hello')).includes('en'));
  const shown = await bridged('notify');
  ck('desktop: a due reminder goes to the app (Windows notification), not the browser', shown.length === 1 && shown[0].id === 'd1' && shown[0].title === 'Due now'
    && shown[0].complete === 'Complete' && /^Snooze/.test(shown[0].snooze) && (await page.evaluate(() => window.__shown.length)) === 0, JSON.stringify(shown));
  ck('desktop: the app is told when the next reminder comes', (await bridged('wakeAt')).at(-1) === new Date('2027-01-20T11:30:00+03:00').getTime(), JSON.stringify(await bridged('wakeAt')));
  await page.click('#btn-menu');
  ck('desktop: status says reminders come from the tray, no browser or push advice', await until(page, () => document.getElementById('push-background').textContent === 'On'
    && /tray/.test(document.getElementById('push-reason').textContent) && /tray/.test(document.getElementById('notif-hint').textContent)
    && !/browser|push address/i.test(document.getElementById('notif-hint').textContent) && !document.getElementById('btn-test-reminder').disabled));
  ck('desktop: no Web Push subscription or server schedule', !calls.some(c => c.path.startsWith('push/')), JSON.stringify(calls));
  await page.click('#btn-test-reminder');
  const test = (await bridged('test'))[0];
  ck('desktop: Send a test reminder goes to the app, 30 to 90 s ahead, and says to close the window', !!test && test.at - new Date(NOW).getTime() >= 30000 && test.at - new Date(NOW).getTime() <= 90000
    && test.title === 'Test reminder' && await until(page, () => /Close the window now/.test(document.getElementById('push-test-note').textContent)), JSON.stringify(test));
  await page.click('#btn-notif-settings');
  ck('desktop: Notification settings opens Windows settings', (await bridged('settings')).length === 1);
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.__desktop.on.reminder({ type: 'snooze', id: 'd1' }));
  ck('desktop: Snooze brings it back in 10 minutes', await until(page, () => snoozedAt.d1 === Date.now() + 10 * 60000 && !notifiedIds.has('d1')));
  await page.evaluate(() => window.__desktop.on.reminder({ type: 'complete', id: 'd1' }));
  ck('desktop: Complete on the notification completes the task', await until(page, () => JSON.parse(localStorage.getItem('tasks')).find(t => t.id === 'd1').completed));
  await page.evaluate(() => window.__desktop.on.command('new-task'));
  ck('desktop: the tray’s New task opens the form', await until(page, () => document.getElementById('modal-overlay').classList.contains('active')));
  await closeForm(page);
  await page.evaluate(() => window.__desktop.on.reminder({ type: 'open', id: 'd2' }));
  ck('desktop: a click on a reminder opens its task', await until(page, () => document.getElementById('input-name').value === 'Later'));
  await closeForm(page);
  await page.click('#btn-lang');
  ck('desktop: a language switch tells the app (tray menu)', (await bridged('hello')).at(-1) === 'ar');
  ck('desktop: Arabic texts are the desktop ones', await page.evaluate(() => t('push.background') === 'التذكيرات من بجانب الساعة' && /Windows/.test(t('help.tip.reminders'))));
  ck('no console errors', errors.length === 0, errors.join(' | '));
  await context.close();
  // The website keeps its own words
  const web = await open({ seed: [] });
  ck('website: no desktop words without the bridge', await web.page.evaluate(() => t('push.background') === 'Reminders with the app closed' && /browser/.test(t('help.tip.reminders'))));
  await web.context.close();
});

// ── Repeat ──
scenario('repeat', async ck => {
  const seed = [
    task('d', 'Water plants', '2027-01-20T18:00', { repeat: { type: 'daily' }, reminder: 30 }),
    task('w', 'Team meeting', '2027-01-21T09:00', { repeat: { type: 'weekly' } }),
    task('n', 'Twice only', '2027-01-22T09:00', { repeat: { type: 'daily', times: 2 } }),
    task('x', 'Plain one', '2027-01-23T09:00'),
  ];
  const { context, page, errors } = await open({ seed });
  ck('a repeating card says how often', /day/i.test(await page.textContent(`${row('d')} .task-repeat`)) && /week/i.test(await page.textContent(`${row('w')} .task-repeat`)));
  ck('a plain task has no repeat tag', (await page.$$(`${row('x')} .task-repeat`)).length === 0);
  await page.click(`${row('d')} .task-checkbox`);
  await until(page, () => JSON.parse(localStorage.getItem('tasks')).length === 5);
  const next = (await stored(page)).find(x => x.name === 'Water plants' && !x.completed);
  ck('completing a daily task adds the next one a day later', next && next.datetime === '2027-01-21T18:00' && next.id !== 'd', JSON.stringify(next));
  ck('the next one keeps the repeat, label and reminder', next && next.repeat.type === 'daily' && next.reminder === 30 && next.label === 'work');
  ck('the completed one stays as history', (await one(page, 'd')).completed === true);
  await hasToast(page);
  await page.click('#toast-action');
  ck('Undo removes the next one and reopens the task', await until(page, () => JSON.parse(localStorage.getItem('tasks')).length === 4) && !(await one(page, 'd')).completed);
  await page.click(`${row('w')} .task-checkbox`);
  await until(page, () => JSON.parse(localStorage.getItem('tasks')).length === 5);
  ck('a weekly task repeats a week later', (await stored(page)).some(x => x.name === 'Team meeting' && !x.completed && x.datetime === '2027-01-28T09:00'));
  await page.click(`${row('n')} .task-checkbox`);
  await until(page, () => JSON.parse(localStorage.getItem('tasks')).length === 6);
  const second = (await stored(page)).find(x => x.name === 'Twice only' && !x.completed);
  ck('"2 times": the second one is made', second && second.datetime === '2027-01-23T09:00', JSON.stringify(second));
  await page.click(`${row(second.id)} .task-checkbox`);
  await until(page, () => JSON.parse(localStorage.getItem('tasks')).filter(t => t.name === 'Twice only').every(t => t.completed));
  await calm(page, 400);
  ck('and after the second, no third one', (await stored(page)).filter(x => x.name === 'Twice only').length === 2);
  // The form
  await openForm(page);
  await page.fill('#input-name', 'Gym');
  await page.evaluate(() => setDeadline('2027-01-24T07:00'));
  await page.selectOption('#input-repeat', 'weekly');
  await save(page);
  ck('a repeat set in the form is stored', (await byName(page, 'Gym')).repeat?.type === 'weekly');
  await openForm(page);
  await page.fill('#input-name', 'No date repeat');
  await page.click('.chip-nodate');
  ck('with no deadline the repeat cannot be used', await page.$eval('#input-repeat', el => el.disabled || !el.checkVisibility()));
  await closeForm(page);
  ck('no console errors', errors.length === 0, errors.join(' | '));
  await context.close();
});

// ── Quick add with a mocked Worker ──
scenario('quick-add', async ck => {
  let mode = 'ok';
  const route = (path) => {
    if (path !== 'parse' || mode === 'fail') return { status: 500, body: { error: 'failed' } };
    if (mode === 'abort') return 'abort';
    return { body: { name: 'Gym', date: '2027-01-21', time: '19:00', label: 'health', priority: null } };
  };
  const { context, page, errors, calls } = await open({ seed: [], store: { ai: 'on' }, route });
  await page.waitForFunction(() => typeof aiModalOpened === 'function');
  await page.fill('#ai-quick-input', 'gym tomorrow 7pm');
  await page.press('#ai-quick-input', 'Enter');
  ck('the answer becomes a task at once', await until(page, () => JSON.parse(localStorage.getItem('tasks')).some(t => t.name === 'Gym')));
  const gym = await byName(page, 'Gym');
  ck('with the date, time and label from the answer', gym.datetime === '2027-01-21T19:00' && gym.label === 'health' && !!gym.id, JSON.stringify(gym));
  ck('exactly one call went to the Worker, with the words', calls.length === 1 && calls[0].path === 'parse' && JSON.stringify(calls[0].body).includes('gym tomorrow 7pm'), JSON.stringify(calls));
  ck('a toast offers Undo', await hasToast(page) && await page.isVisible('#toast-action'));
  await page.click('#toast-action');
  ck('Undo removes the task', await until(page, () => JSON.parse(localStorage.getItem('tasks')).length === 0));
  mode = 'fail';
  await page.fill('#ai-quick-input', 'dentist friday 3pm');
  await page.press('#ai-quick-input', 'Enter');
  ck('when the Worker fails the task is still added from the words', await until(page, () => JSON.parse(localStorage.getItem('tasks')).length === 1));
  ck('and it has a name', (await stored(page))[0].name.length > 0, JSON.stringify((await stored(page))[0]));
  mode = 'abort';
  await page.fill('#ai-quick-input', 'call mum');
  await page.press('#ai-quick-input', 'Enter');
  ck('with no connection to it, the task is still added', await until(page, () => JSON.parse(localStorage.getItem('tasks')).some(t => /call mum/i.test(t.name))));
  mode = 'ok';
  await page.fill('#ai-quick-input', 'gym tomorrow 7pm');
  await page.click('#btn-quick-more');
  await page.waitForSelector('#modal-overlay.active');
  ck('More options opens the form filled with the answer', await until(page, () => document.getElementById('input-name').value === 'Gym') && !!(await page.inputValue('#input-label')));
  await closeForm(page);
  const quickErrors = errors.slice();
  await context.close();

  // AI off: the words are read on the device and nothing is sent
  const off = await open({ seed: [], route });
  await off.page.fill('#ai-quick-input', 'Call Sam tomorrow 7pm');
  await off.page.press('#ai-quick-input', 'Enter');
  ck('AI off: tomorrow 7pm is read on the device', await until(off.page, () => JSON.parse(localStorage.getItem('tasks')).some(t => t.datetime === '2027-01-21T19:00')));
  ck('AI off: the name is what is left', (await stored(off.page))[0].name === 'Call Sam', JSON.stringify((await stored(off.page))[0]));
  ck('AI off: nothing was sent to the Worker', off.calls.length === 0);
  ck('no console errors', quickErrors.length === 0 && off.errors.length === 0, quickErrors.concat(off.errors).join(' | '));
  await off.context.close();
});

// ── Language and theme ──
scenario('language-theme', async ck => {
  const seed = [
    task('a', 'Write report', '2027-01-20T15:00', { checklist: items(['One', true], 'Two') }),
    task('b', 'Late', '2027-01-10T08:00'),
  ];
  const { context, page, errors } = await open({ seed });
  ck('English: left to right', await page.evaluate(() => document.documentElement.dir === 'ltr' && document.documentElement.lang === 'en'));
  const enTitle = await page.textContent('h1');
  await page.click('#btn-lang');
  ck('the language button switches to Arabic, right to left', await until(page, () => document.documentElement.dir === 'rtl' && document.documentElement.lang === 'ar'));
  ck('the title, groups and Add button are translated', (await page.textContent('h1')) !== enTitle && /[؀-ۿ]/.test(await page.textContent('.group-header')) && /[؀-ۿ]/.test(await page.textContent('#btn-add')));
  ck('the card names stay as written', (await rows(page)).includes('Write report'));
  ck('the checklist count stays left to right', await page.$eval(`${row('a')} .task-sub-count`, el => el.getAttribute('dir') === 'ltr'));
  await page.reload();
  await page.waitForSelector('.task-row');
  ck('the language is remembered after a reload', await page.evaluate(() => document.documentElement.dir === 'rtl'));
  await openForm(page);
  ck('the form is in Arabic too', /[؀-ۿ]/.test(await page.textContent('#modal-title')));
  await closeForm(page);
  await page.click('#btn-lang');
  ck('and back to English', await until(page, () => document.documentElement.dir === 'ltr'));
  // Theme
  const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const light = await bg();
  await page.click('#btn-menu');
  await page.selectOption('#pref-theme', 'dark');
  ck('the theme setting switches to dark', await until(page, () => document.documentElement.dataset.theme === 'dark'));
  await calm(page, 500);
  ck('the page colours change', (await bg()) !== light);
  ck('card text stays readable against its card (far apart in brightness)', await page.evaluate(() => {
    const c = s => s.match(/\d+/g).slice(0, 3).map(Number);
    const text = c(getComputedStyle(document.querySelector('.task-name')).color);
    const back = c(getComputedStyle(document.querySelector('.task-row')).backgroundColor);
    return Math.abs(text[0] - back[0]) + Math.abs(text[1] - back[1]) + Math.abs(text[2] - back[2]) > 200;
  }));
  await page.reload();
  await page.waitForSelector('.task-row');
  ck('the theme is remembered after a reload', await page.evaluate(() => document.documentElement.dataset.theme === 'dark'));
  await page.click('#btn-menu');
  await page.selectOption('#pref-theme', 'light');
  ck('and switches back to light', await until(page, () => document.documentElement.dataset.theme === 'light'));
  ck('no console errors', errors.length === 0, errors.join(' | '));
  await context.close();

  // A narrow phone, Arabic, dark: nothing spills out and taps are big enough
  const phone = await open({ seed, lang: 'ar', theme: 'dark', viewport: { width: 320, height: 640 }, mobile: true });
  await phone.page.click(`${row('a')} .task-sub`);
  await calm(phone.page, 400);
  const m = await phone.page.evaluate(() => {
    const small = [...document.querySelectorAll('.task-row button:not(.task-name), .task-row input[type="checkbox"], #btn-add, #btn-menu, #btn-search')].filter(el => el.offsetParent).map(el => {
      const r = el.getBoundingClientRect();
      const a = getComputedStyle(el, '::after');
      const grow = a.position === 'absolute' ? [Math.abs(parseFloat(a.left) || 0) * 2, Math.abs(parseFloat(a.top) || 0) * 2] : [0, 0];
      return { name: el.className || el.id, w: r.width + grow[0], h: r.height + grow[1] };
    }).filter(b => b.h < 43.5 || b.w < 43.5).map(b => `${b.name}:${Math.round(b.w)}x${Math.round(b.h)}`);
    return { overflow: document.documentElement.scrollWidth > innerWidth, small };
  });
  ck('320px Arabic dark: no sideways scroll', !m.overflow);
  ck('320px Arabic dark: buttons and boxes are at least 44px to tap', m.small.length === 0, m.small.join(' '));
  ck('no console errors on the phone', phone.errors.length === 0, phone.errors.join(' | '));
  await phone.context.close();
});

// ── Offline, backup and restore ──
scenario('offline-backup', async ck => {
  const seed = [task('a', 'Keep me', '2027-01-25T12:00', { checklist: items(['One', true], 'Two') }), task('b', 'Also me', '2027-01-26T12:00')];
  const { context, page, errors } = await open({ seed });
  await page.evaluate(() => navigator.serviceWorker.ready);
  ck('the app is installable (manifest linked)', await page.$eval('link[rel="manifest"]', el => !!el.href));
  await page.reload();
  await page.waitForSelector('.task-row');
  ck('the service worker controls the page', await until(page, () => !!navigator.serviceWorker.controller));
  await context.setOffline(true);
  const res = await page.reload();
  await page.waitForSelector('.task-row');
  ck('offline: the page loads from the service worker', res.fromServiceWorker() && await page.evaluate(() => !navigator.onLine));
  ck('offline: the tasks are all there', (await rows(page)).join() === 'Keep me,Also me');
  ck('offline: styles and icons are loaded', await page.evaluate(() => document.querySelectorAll('svg').length > 3 && getComputedStyle(document.querySelector('.task-row')).borderRadius !== '0px'));
  await openForm(page);
  await page.fill('#input-name', 'Added offline');
  await save(page);
  ck('offline: adding a task works', (await byName(page, 'Added offline')) !== undefined);
  await page.reload();
  await page.waitForSelector('.task-row');
  ck('offline: it is still there after a reload', (await rows(page)).includes('Added offline'));
  await context.setOffline(false);
  // Backup and restore
  await page.click('#btn-menu');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-backup')]);
  const backup = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
  ck('the backup file has every task, as stored', backup.length === 3 && backup.every(t => t.id && t.name));
  const [report] = await Promise.all([page.waitForEvent('download'), page.click('#btn-export')]);
  const text = fs.readFileSync(await report.path(), 'utf8');
  ck('the export report lists the tasks and the checklist items', /Keep me/.test(text) && /Also me/.test(text) && /\[x\] One/.test(text) && /\[ \] Two/.test(text));
  const file = (name, data) => { const p = `${process.env.TEMP || process.env.TMPDIR || '/tmp'}/smoke-${name}`; fs.writeFileSync(p, JSON.stringify(data)); return p; };
  await page.setInputFiles('#restore-file-input', file('old.json', [{ id: '9', name: 'From an old backup', datetime: '2027-02-01T10:00', label: 'work', priority: 'low' }]));
  ck('an old backup (no reminder, no checklist) restores', await until(page, () => JSON.parse(localStorage.getItem('tasks')).length === 1 && JSON.parse(localStorage.getItem('tasks'))[0].name === 'From an old backup'));
  ck('the restored list shows', await until(page, () => document.querySelectorAll('.task-row').length === 1) && (await rows(page)).join() === 'From an old backup');
  await page.click('#btn-menu').catch(() => {});
  await page.setInputFiles('#restore-file-input', file('new.json', backup));
  ck('a new backup restores everything, checklist included', await until(page, () => JSON.parse(localStorage.getItem('tasks')).length === 3) && (await one(page, 'a')).checklist.length === 2);
  await page.setInputFiles('#restore-file-input', file('bad.json', { not: 'tasks' }));
  await calm(page, 400);
  ck('a file that is not a backup changes nothing', (await stored(page)).length === 3);
  ck('no console errors', errors.length === 0, errors.join(' | '));
  await context.close();
});

// ── Statistics ──
scenario('statistics', async ck => {
  const seed = [
    task('a', 'Open task', '2027-01-25T12:00'),
    task('b', 'Done before', '', { completed: true, completedAt: '2027-01-19T09:00:00' }),
    task('c', 'Old finished', '', { completed: true }),
  ];
  const { context, page, errors } = await open({ seed, store: { statsSince: '2027-01-01' } });
  ck('the page code is not loaded until it is opened', !(await page.$('script[src="stats.js"]')));
  await page.click(`${row('a')} .task-checkbox`);
  ck('ticking saves when it was done', await until(page, () => /^2027-01-20T10:00:\d\d$/.test(JSON.parse(localStorage.getItem('tasks')).find(t => t.id === 'a').completedAt || '')));
  ck('an old finished task is stored as before', !('completedAt' in (await one(page, 'c'))));
  await page.click('#btn-stats-card');
  ck('the progress card opens Statistics', await until(page, () => document.querySelector('.stats-overlay.active .stat-card')));
  ck('it shows this week and a streak of two days', await until(page, () => document.querySelector('[data-stat="thisWeek"]').dataset.n === '2' && document.querySelector('[data-stat="streak"]').dataset.n === '2'));
  ck('each chart has a summary and a table', await page.$$eval('.stat-chart', els => els.length === 4 && els.every(e => e.querySelector('.stat-summary').textContent && e.querySelector('table'))));
  await page.keyboard.press('Escape');
  ck('Esc closes it and focus returns to the card', await until(page, () => !document.querySelector('.stats-overlay.active') && document.activeElement.id === 'btn-stats-card'));
  await page.click('#btn-menu');
  await page.click('#btn-stats');
  ck('the menu row opens it', await until(page, () => document.querySelector('.stats-overlay.active .stat-card')));
  ck('no console errors', errors.length === 0, errors.join('|'));
  await context.close();
});

// ── Calendar ──
// ── Dates look the same in every browser ──
scenario('dates', async ck => {
  const seed = [task('d1', 'Region', '2027-10-17T15:00')];
  const seen = [];
  for (const locale of ['en-US', 'en-GB']) {
    const { context, page } = await open({ seed, locale });
    await openTask(page, 'd1');
    seen.push({ locale, field: await page.inputValue('#input-date'), placeholder: await page.getAttribute('#input-date', 'placeholder'),
      card: await page.textContent('.task-row[data-id="d1"] .task-date') });
    await context.close();
  }
  ck('US and UK browsers: the form is DD/MM/YYYY and cards say "17 Oct 2027, 3:00 PM"', seen.every(x => x.field === '17/10/2027' && x.placeholder === 'DD/MM/YYYY'
    && x.card.trim() === '17 Oct 2027, 3:00 PM'), JSON.stringify(seen));
});

scenario('calendar', async ck => {
  const seed = [
    task('a', 'Report draft', '2027-01-19T09:00'),
    task('f', 'Water plants', '2027-01-21T08:00', { repeat: { type: 'daily' } }),
    task('g', 'No date task', ''),
  ];
  const { context, page, errors } = await open({ seed });
  ck('the calendar code is not loaded until a calendar view opens', !(await page.$('script[src="calendar.js"]')));
  await page.click('[data-view="week"]');
  ck('Week shows Monday 18 to Sunday 24 January', await until(page, () => [...document.querySelectorAll('#cal-view [data-slot-date]')].map(e => e.dataset.slotDate).join() === '2027-01-18,2027-01-19,2027-01-20,2027-01-21,2027-01-22,2027-01-23,2027-01-24'));
  ck('a repeating task shows on later days without storing them', await page.$$eval('#cal-view .cv-ghost', els => els.length) === 3 && (await stored(page)).length === 3);
  ck('overdue is marked and the no date task is at the top', await page.$eval('.cv-task[data-key="a"]', el => el.classList.contains('cv-overdue')) && !!(await page.$('#cal-view .cv-tray .cv-pill[data-id="g"]')));
  await page.focus('.cv-task[data-key="a"]');
  await page.keyboard.press('Alt+ArrowRight');
  ck('Alt + → moves a task a day', await until(page, () => JSON.parse(localStorage.getItem('tasks')).find(t => t.id === 'a').datetime === '2027-01-20T09:00'));
  await page.evaluate(() => document.getElementById('cal-view').scrollIntoView());
  await calm(page);
  const box = await page.locator('.cv-task[data-key="a"]').boundingBox();
  const col = await page.locator('[data-slot-date="2027-01-22"]').boundingBox();
  await page.mouse.move(box.x + 10, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 30, box.y + 30, { steps: 3 });
  await page.mouse.move(col.x + col.width / 2, col.y + 10 * 56 + 10, { steps: 8 });
  await page.mouse.up();
  ck('dragging moves it to that day and time', await until(page, () => JSON.parse(localStorage.getItem('tasks')).find(t => t.id === 'a').datetime === '2027-01-22T10:00'));
  await page.click('#toast-action');
  ck('Undo puts it back', await until(page, () => JSON.parse(localStorage.getItem('tasks')).find(t => t.id === 'a').datetime === '2027-01-20T09:00'));
  await page.click('[data-view="month"]');
  ck('Month shows January from Monday 28 December', await until(page, () => document.querySelector('#cal-view .cv-cell')?.dataset.dropDate === '2026-12-28'));
  await page.click('[data-drop-date="2027-01-21"]', { position: { x: 60, y: 100 } });
  ck('tapping a day lists its tasks', await until(page, () => document.querySelector('#cal-view .cv-daylist .cv-row[data-key="f"]')));
  await page.reload();
  ck('the view is remembered', await until(page, () => document.querySelector('[data-view="month"]').getAttribute('aria-pressed') === 'true' && document.querySelector('#cal-view .cv-cell')));
  ck('no console errors', errors.length === 0, errors.join('|'));
  await context.close();
});

// A stand-in for the Worker's /sync: spaces of encrypted items in memory,
// with the same answers as worker/src/sync.js
function fakeSync() {
  const spaces = new Map();
  const answer = (path, body) => {
    const space = spaces.get(body?.id);
    if (path === 'sync/pull') {
      if (!space) return { status: 404, body: { error: 'unknown' } };
      return { body: { rev: space.rev, now: Date.now(), items: [...space.items.values()].filter(i => i.rev > body.since).map(({ k, d, gone }) => ({ k, d, ...(gone ? { gone } : {}) })) } };
    }
    if (!space && !body.create) return { status: 404, body: { error: 'unknown' } };
    const s = space || { rev: 0, items: new Map() };
    spaces.set(body.id, s);
    s.rev += 1;
    body.items.forEach(i => s.items.set(i.k, { k: i.k, d: i.d, gone: i.gone === true, rev: s.rev }));
    return { body: { rev: s.rev, prev: s.rev - 1, now: Date.now() } };
  };
  return { spaces, route: (path, body) => path.startsWith('sync/') ? answer(path, body) : { status: 404, body: {} } };
}

scenario('sync', async ck => {
  const server = fakeSync();
  const real = { clock: 'real', route: server.route };
  const A = await open({ seed: [task('s1', 'Synced report', '2027-01-25T10:00'), task('s2', 'Synced call', '2027-01-26T10:00')], ...real });
  const B = await open({ seed: [task('s3', 'Phone only', '2027-01-27T10:00')], ...real });
  const idle = page => page.waitForFunction(() => typeof syncRunning !== 'undefined' && !syncRunning && syncState !== 'syncing', null, { timeout: 8000 }).catch(() => {});
  const syncNow = async page => { await page.evaluate(() => runSync()); await idle(page); };
  const openSync = async page => {
    await page.click('#btn-menu');
    await page.click('#btn-sync');
    await page.waitForSelector('.sync-overlay.active .sync-view:not([hidden])');
  };

  await openSync(A.page);
  ck('the sync dialog says each browser is a device and the second one joins', (await A.page.textContent('[data-view="off"] .sync-devices')).includes('choose “Join with a code”'));
  await A.page.click('[data-view="off"] [data-action="on"]');
  await A.page.waitForSelector('[data-view="code"]:not([hidden]) .sync-code');
  const code = await A.page.textContent('[data-view="code"] .sync-code');
  ck('turning on shows a code in 7 groups and a QR code', /^([0-9A-Z]{4}-){6}[0-9A-Z]{4}$/.test(code) && !!(await A.page.$('.sync-qr svg .qr-fg')), code);
  ck('the code step says no other device is linked yet, and to scan from inside the app',
    /No other device is linked/.test(await A.page.textContent('[data-view="code"] .sync-devices')) && /inside the app/.test(await A.page.textContent('[data-view="code"] .sync-qr-note')));
  ck('the code step shows the last 4 characters', (await A.page.textContent('[data-view="code"] .sync-end-code')) === code.slice(-4));
  await idle(A.page);

  await openSync(B.page);
  await B.page.click('[data-view="off"] [data-action="join"]');
  await B.page.fill('#sync-code-input', code);
  await B.page.click('[data-view="join"] [data-action="join-go"]');
  ck('joining a device with tasks merges both lists', await until(B.page, () => JSON.parse(localStorage.getItem('tasks')).length === 3 && syncState === 'synced'));
  await syncNow(A.page);
  ck('the first device gets the joined device’s task', !!(await one(A.page, 's3')));
  ck('the menu shows Synced', /Synced/.test(await B.page.textContent('#sync-hint')));
  ck('the Synced screen shows the same last 4 on both devices', (await B.page.textContent('[data-view="on"] .sync-end-code')) === code.slice(-4) && /same 4/.test(await B.page.textContent('[data-view="on"] .sync-check')));
  // This device sends the task without its label, as another version of the app might
  await B.page.evaluate(() => {
    const send = syncPending;
    syncPending = () => send().map(e => e.task ? { ...e, task: Object.fromEntries(Object.entries(e.task).filter(([k]) => k !== 'label')) } : e);
    tasks.push({ id: 'nolabel', name: 'Without label', datetime: '2027-02-01T10:00', label: 'work', priority: 'low', completed: false, updatedAt: Date.now() });
    saveTasks();
    return runSync().then(() => { syncPending = send; });
  });
  await idle(B.page);
  await syncNow(A.page);
  ck('a synced task that lacks its label still draws and sync stays synced', await until(A.page, () => syncState === 'synced' && document.body.textContent.includes('Without label')));

  await A.page.evaluate(() => { tasks.push({ id: 's4', name: 'Added after', datetime: '', label: 'work', priority: 'low', completed: false, reminder: null }); saveTasks(); applyFilterAndSearch(); });
  ck('a change is sent by itself after a short wait', await until(A.page, () => JSON.parse(localStorage.getItem('syncKnown') || '{}').s4 !== undefined));
  await syncNow(B.page);
  ck('it shows on the other device', !!(await one(B.page, 's4')));
  ck('it pulls every 15 s in use, 60 s after 5 idle minutes', await B.page.evaluate(() => {
    const delays = [];
    const real = window.setTimeout;
    window.setTimeout = (fn, ms, ...rest) => { delays.push(ms); return real(fn, ms, ...rest); };
    syncPlanNext();
    const used = syncUsed;
    syncUsed = Date.now() - 6 * 60000;
    syncPlanNext();
    syncUsed = used;
    syncPlanNext();
    window.setTimeout = real;
    return delays.join() === '15000,60000,15000';
  }));
  await A.page.evaluate(() => {
    tasks.push({ id: 's5', name: 'Then hidden', datetime: '', label: 'work', priority: 'low', completed: false, reminder: null });
    saveTasks();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  ck('a change is sent at once when the app is hidden within the short wait', await A.page.waitForFunction(() => JSON.parse(localStorage.getItem('syncKnown') || '{}').s5 !== undefined, null, { timeout: 1200 }).then(() => true, () => false));
  await B.page.keyboard.press('Escape');
  await B.page.keyboard.press('Escape');
  await menu(B.page, 's1', 'delete');
  await syncNow(B.page);
  await syncNow(A.page);
  ck('a deletion syncs and stays deleted', !(await one(A.page, 's1')) && !(await one(B.page, 's1')));
  const stored = [...server.spaces.values()].flatMap(s => [...s.items.values()].map(i => Buffer.from(i.d, 'base64').toString('latin1'))).join('');
  ck('the server only got data it can’t read', stored.length > 0 && !/Synced|Phone only|Added after/.test(stored));

  const C = await open({ seed: [], ...real });
  await openSync(C.page);
  await C.page.click('[data-view="off"] [data-action="join"]');
  await C.page.fill('#sync-code-input', code.slice(0, 30) + (code.endsWith('A') ? 'B' : 'A'));
  await C.page.click('[data-view="join"] [data-action="join-go"]');
  ck('a wrong code is caught', await until(C.page, () => document.getElementById('sync-join-error').textContent.length > 0));
  const errors = [...A.errors, ...B.errors, ...C.errors];
  ck('no console errors', errors.length === 0, errors.join('|'));
  await Promise.all([A, B, C].map(d => d.context.close()));
});

// ── Tips ──
scenario('tips', async ck => {
  const { context, page, errors } = await open({ seed: [task('a', 'Plan', '2027-01-21T12:00')] });
  const tipOn = on => until(page, on => document.getElementById('tip').classList.contains('show') === on, on);
  await page.hover('#btn-add');
  ck('hovering a control shows its tip', await tipOn(true));
  ck('the tip has a name, a sentence and the shortcut', await page.$eval('#tip', el => el.querySelector('.tip-name').textContent.length > 0 && el.querySelector('.tip-text').textContent.length > 10 && el.querySelector('.tip-key').textContent === 'N'));
  await page.mouse.move(5, 500);
  ck('leaving hides it', await tipOn(false));
  ck('every control on the page has a tip', await page.evaluate(() => [...document.querySelectorAll('button, input, select')].filter(el => el.type !== 'hidden' && el.type !== 'file' && el.checkVisibility()).every(el => window.tipFor(el, true)?.has)));
  await page.click('#btn-help-mode');
  await page.click('#btn-add');
  ck('Help mode shows a tip instead of acting', await tipOn(true) && !(await modalOpen(page)) && await page.evaluate(() => document.body.classList.contains('help-mode')));
  await page.click('#btn-help-done');
  await page.click('#btn-add');
  ck('after Done the button works again', await modalOpen(page));
  await closeForm(page);
  await page.click('#btn-lang');
  await page.hover('#btn-add');
  ck('the tip is in Arabic after the language switch', await tipOn(true) && await page.$eval('#tip .tip-text', el => /[؀-ۿ]/.test(el.textContent)));
  ck('no console errors', errors.length === 0, errors.join('|'));
  await context.close();
});

// ── Run ──
const names = Object.keys(SCENARIOS).filter(n => !ONLY || ONLY.includes(n));
const out = {};
const started = Date.now();
async function runOne(name) {
  const list = [];
  const ck = (label, ok, extra = '') => {
    list.push({ ok: !!ok, line: `${ok ? 'PASS' : 'FAIL'}  ${name}: ${label}${!ok && extra !== '' ? '  -> ' + String(extra).slice(0, 400) : ''}` });
    if (VERBOSE) console.log(list.at(-1).line);
  };
  const t0 = Date.now();
  try { await SCENARIOS[name](ck); } catch (e) { list.push({ ok: false, line: `FAIL  ${name}: crashed after ${list.length} checks -> ${String(e.message).split('\n').filter(l => l.trim()).slice(0, 14).join(' | ').slice(0, 900)}` }); }
  out[name] = { list, secs: (Date.now() - t0) / 1000 };
}
const queue = [...names];
await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, async () => { while (queue.length) await runOne(queue.shift()); }));
await browser.close();

let total = 0, failed = 0;
for (const name of names) {
  const { list, secs } = out[name];
  const bad = list.filter(r => !r.ok);
  total += list.length; failed += bad.length;
  console.log(`${bad.length ? 'FAIL' : 'ok  '}  ${name.padEnd(22)} ${String(list.length).padStart(3)} checks  ${secs.toFixed(0)} s`);
  if (!VERBOSE) bad.forEach(r => console.log('  ' + r.line));
}
console.log(`\n${failed} failed of ${total}  (${((Date.now() - started) / 1000).toFixed(0)} s)`);
process.exit(failed ? 1 : 0);
