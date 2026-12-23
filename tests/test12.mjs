// Checks for the first-time-user changes: tapping a card opens it, the
// form's Complete and Delete, the card's ... menu (Edit, Complete,
// Duplicate, Delete), Select mode (long press, Select button, bar, keys),
// Undo for complete and delete, the simpler header with Add task (text on
// desktop, a round + on phones, mirrored in Arabic), tasks changed in
// another tab, the 4-step basics tour with Show me everything, Help, and
// that stored tasks keep their format.
// Run: node test12.mjs [all|header,open,form,menu,select,keys,sync,basics,help,looks,shots]
import { chromium } from './lib.mjs';
import { OUT } from './lib.mjs';
import { calm } from './lib.mjs';
import fs from 'fs';

const BASE = process.env.BASE || 'http://localhost:8765/TaskManager-app/';
const SHOTS = OUT + '/screenshots-easier';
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
const local = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const inMin = m => local(new Date(Date.now() + m * 60000));
const KEYS = ['id', 'name', 'datetime', 'label', 'priority', 'completed', 'reminder'];

const SEED = () => [
  { id: 'a', name: 'Write report', datetime: inMin(120), label: 'work', priority: 'high', completed: false, reminder: 15 },
  { id: 'b', name: 'Gym', datetime: inMin(60 * 30), label: 'health', priority: 'low', completed: false, reminder: 60 },
  { id: 'c', name: 'Read book', datetime: inMin(60 * 50), label: 'personal', priority: 'medium', completed: false, reminder: null },
  { id: 'd', name: 'Pay bill', datetime: inMin(-90), label: 'personal', priority: 'medium', completed: false, reminder: 15 },
];

const PHONE = { viewport: { width: 390, height: 844 }, mobile: true };

async function setup({ lang = 'en', theme = 'light', seed = SEED(), tour = 'done', viewport = { width: 1280, height: 900 }, mobile = false, reduced = false } = {}) {
  const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, locale: 'en-GB', reducedMotion: reduced ? 'reduce' : 'no-preference' });
  await context.addInitScript(([lang, theme, seed, tour]) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.clear();
    localStorage.setItem('tasks', JSON.stringify(seed));
    localStorage.setItem('lang', lang);
    localStorage.setItem('theme', theme);
    if (tour) localStorage.setItem('tour', tour);
  }, [lang, theme, seed, tour]);
  const page = await context.newPage();
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(BASE);
  await page.waitForSelector('#btn-add svg');
  return { context, page };
}

const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('tasks')));
const row = id => `.task-row[data-id="${id}"]`;
const modalOpen = page => page.$eval('#modal-overlay', el => el.classList.contains('active'));
const toastText = page => page.$eval('#toast', el => el.classList.contains('active') ? document.getElementById('toast-message').textContent : '');
const focusedInfo = page => page.evaluate(() => {
  const el = document.activeElement;
  return { id: el.id, cls: el.className, row: el.closest('.task-row')?.dataset.id || null };
});
async function closeModal(page) {
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('modal-overlay').classList.contains('active'));
}
async function clickUndo(page) {
  await page.click('#toast-action');
  await calm(page, 100);
}

// ── Header ──
if (run('header')) {
  for (const lang of ['en', 'ar']) {
    const { context, page } = await setup({ lang });
    const h = await page.evaluate(() => ({
      buttons: [...document.querySelectorAll('.header button')].map(b => b.id),
      old: ['btn-edit', 'btn-delete', 'btn-reload'].filter(id => document.getElementById(id)),
      addInHeader: !!document.querySelector('.header #btn-add'),
      add: (() => { const b = document.getElementById('btn-add'); const r = b.getBoundingClientRect(); return { pos: getComputedStyle(b).position, text: b.innerText.trim(), w: r.width, h: r.height, inToolbar: !!b.closest('.list-toolbar') }; })(),
      captions: [...document.querySelectorAll('.header-caption')].map(c => getComputedStyle(c).display),
    }));
    check(`${lang} desktop: header has only search, filter, help mode, language, menu`, JSON.stringify(h.buttons) === '["btn-search","btn-filter","btn-help-mode","btn-lang","btn-menu"]' && !h.old.length && !h.addInHeader, JSON.stringify(h.buttons));
    check(`${lang} desktop: Add task is a text button by the list`, h.add.pos !== 'fixed' && h.add.inToolbar && h.add.text === (lang === 'en' ? 'Add task' : 'إضافة مهمة') && h.add.h >= 44, JSON.stringify(h.add));
    check(`${lang} desktop: no captions under header icons (tooltips there)`, h.captions.every(d => d === 'none'));
    await context.close();

    const ph = await setup({ lang, ...PHONE });
    const p = await ph.page.evaluate(() => {
      const b = document.getElementById('btn-add').getBoundingClientRect();
      const header = document.querySelector('.header').getBoundingClientRect();
      return {
        add: { left: b.left, right: b.right, bottom: b.bottom, w: b.width, h: b.height, pos: getComputedStyle(document.getElementById('btn-add')).position },
        vw: document.documentElement.clientWidth, vh: innerHeight,
        // Every header button shows a word on phones
        words: [...document.querySelectorAll('.header button')].map(btn => btn.innerText.trim()),
        small: [...document.querySelectorAll('.header button, #btn-add, #btn-select')].filter(el => { const r = el.getBoundingClientRect(); return r.width < 44 || r.height < 44; }).map(el => el.id),
        headerH: header.height,
        title: document.querySelector('.app-title').getBoundingClientRect().top < header.top + 40,
      };
    });
    const endSide = lang === 'en' ? p.vw - p.add.right < 40 : p.add.left < 40;
    check(`${lang} phone: round + fixed in the bottom ${lang === 'en' ? 'right' : 'left'} corner`, p.add.pos === 'fixed' && endSide && p.vh - p.add.bottom < 50 && Math.abs(p.add.w - p.add.h) < 2 && p.add.w >= 56, JSON.stringify(p.add));
    check(`${lang} phone: no icon-only header buttons`, p.words.every(w => w.length > 0), JSON.stringify(p.words));
    check(`${lang} phone: tap targets at least 44px`, !p.small.length, p.small.join());
    check(`${lang} phone: header is one short row`, p.headerH <= 70 && p.title, p.headerH);
    await ph.context.close();
  }
}

// ── Tapping a card opens it ──
if (run('open')) {
  const { context, page } = await setup();
  await page.click(`${row('a')} .task-info`, { position: { x: 300, y: 10 } });
  await page.waitForSelector('#modal-overlay.active');
  const m = await page.evaluate(() => ({
    title: document.getElementById('modal-title').textContent, name: document.getElementById('input-name').value,
    actions: !document.getElementById('modal-task-actions').hidden,
    complete: document.querySelector('#btn-modal-complete span').textContent, del: document.querySelector('#btn-modal-delete span').textContent,
  }));
  check('tap on a card opens it in the edit form', m.title === 'Edit Task' && m.name === 'Write report', JSON.stringify(m));
  check('form shows Complete and Delete when editing', m.actions && m.complete === 'Complete' && m.del === 'Delete', JSON.stringify(m));
  await closeModal(page);
  check('closing puts focus back on the card', (await focusedInfo(page)).row === 'a', JSON.stringify(await focusedInfo(page)));
  check('no card is selected by a tap', (await page.$$('.task-row.selected')).length === 0);

  await page.click('#btn-add');
  await page.waitForSelector('#modal-overlay.active');
  check('add form has no Complete or Delete', await page.$eval('#modal-task-actions', el => el.hidden));
  await closeModal(page);

  // Keyboard: Tab to the name, Enter opens
  await page.focus(`${row('b')} .task-name`);
  await page.keyboard.press('Enter');
  await page.waitForSelector('#modal-overlay.active');
  check('Enter on a card name opens it', (await page.inputValue('#input-name')) === 'Gym');
  await closeModal(page);
  const ring = await page.$eval(row('b'), el => getComputedStyle(el).outlineStyle);
  check('focused card shows a focus ring', ring === 'solid', ring);
  const name = await page.$eval(`${row('b')} .task-name`, el => ({ tag: el.tagName, popup: el.getAttribute('aria-haspopup') }));
  check('card name is a button that opens a dialog', name.tag === 'BUTTON' && name.popup === 'dialog', JSON.stringify(name));

  // The checkbox still only ticks, with Undo
  await page.click(`${row('b')} .task-checkbox`);
  await calm(page, 100);
  check('checkbox ticks without opening the form', !(await modalOpen(page)) && (await stored(page)).find(t => t.id === 'b').completed);
  check('ticking shows Undo', (await toastText(page)) === '1 task completed' && await page.isVisible('#toast-action'), await toastText(page));
  await clickUndo(page);
  check('Undo unticks it', !(await stored(page)).find(t => t.id === 'b').completed);
  await context.close();
}

// ── Form: Complete and Delete ──
if (run('form')) {
  const { context, page } = await setup();
  await page.click(row('a'));
  await page.waitForSelector('#modal-overlay.active');
  await page.fill('#input-name', 'Write the report');
  await page.click('#btn-modal-complete');
  await calm(page, 100);
  let a = (await stored(page)).find(t => t.id === 'a');
  check('Complete in the form saves the edit and completes', !(await modalOpen(page)) && a.completed && a.name === 'Write the report', JSON.stringify(a));
  check('Complete shows Undo', (await toastText(page)) === '1 task completed');
  check('the completed card pops its box', await page.$eval(`${row('a')} .task-checkbox`, el => el.classList.contains('pop')));
  await clickUndo(page);
  a = (await stored(page)).find(t => t.id === 'a');
  check('Undo reopens it and keeps the edit', !a.completed && a.name === 'Write the report');

  // A done task offers Mark not done
  await page.click(`${row('c')} .task-checkbox`);
  await page.click(row('c'));
  await page.waitForSelector('#modal-overlay.active');
  check('done task: form offers Mark not done', (await page.textContent('#btn-modal-complete span')) === 'Mark not done');
  await page.click('#btn-modal-complete');
  await calm(page, 100);
  check('Mark not done unticks it', !(await stored(page)).find(t => t.id === 'c').completed);

  // Locked (overdue) task: Complete is disabled
  await page.click(row('d'));
  await page.waitForSelector('#modal-overlay.active');
  check('overdue task: Complete disabled with a reason', await page.$eval('#btn-modal-complete', el => el.disabled && el.title === 'Deadline passed — locked'));
  // A field error stops Complete too
  await closeModal(page);
  await page.click(row('b'));
  await page.waitForSelector('#modal-overlay.active');
  await page.fill('#input-name', '');
  await page.click('#btn-modal-complete');
  check('Complete with an empty name keeps the form open', await modalOpen(page) && !(await stored(page)).find(t => t.id === 'b').completed);
  await closeModal(page);

  await page.click(row('b'));
  await page.waitForSelector('#modal-overlay.active');
  await page.click('#btn-modal-delete');
  await calm(page, 400);
  check('Delete in the form removes the task', !(await modalOpen(page)) && !(await stored(page)).some(t => t.id === 'b') && !(await page.$(row('b'))));
  check('Delete shows Undo', (await toastText(page)) === '1 task deleted');
  await clickUndo(page);
  check('Undo puts it back in place', (await stored(page)).map(t => t.id).join() === 'a,b,c,d');
  check('stored tasks keep their format', (await stored(page)).every(t => Object.keys(t).every(k => KEYS.includes(k))));
  await context.close();
}

// ── Card menu ──
if (run('menu')) {
  for (const lang of ['en', 'ar']) {
    const { context, page } = await setup({ lang });
    await page.click(`${row('a')} .task-more`);
    await page.waitForSelector('#task-menu:not([hidden])');
    await calm(page, 250);
    const m = await page.evaluate(() => {
      const menu = document.getElementById('task-menu').getBoundingClientRect();
      const btn = document.querySelector('.task-row[data-id="a"] .task-more').getBoundingClientRect();
      return {
        items: [...document.querySelectorAll('.task-menu-item')].map(i => i.innerText.trim()),
        expanded: document.querySelector('.task-row[data-id="a"] .task-more').getAttribute('aria-expanded'),
        focus: document.activeElement.dataset.action,
        endGap: document.documentElement.dir === 'rtl' ? Math.abs(menu.left - btn.left) : Math.abs(menu.right - btn.right),
        below: menu.top >= btn.bottom - 1,
        modal: document.getElementById('modal-overlay').classList.contains('active'),
        small: [...document.querySelectorAll('.task-menu-item')].filter(i => i.getBoundingClientRect().height < 44).length,
      };
    });
    const names = lang === 'en' ? 'Edit,Complete,Duplicate,Delete' : 'تعديل,إنجاز,إنشاء نسخة,حذف';
    check(`${lang}: ... opens a menu with Edit, Complete, Duplicate, Delete`, m.items.join() === names && m.expanded === 'true' && !m.modal, m.items.join());
    check(`${lang}: menu lines up with the button's end side and focuses Edit`, m.endGap < 2 && m.below && m.focus === 'edit', JSON.stringify(m));
    check(`${lang}: menu items are 44px tall`, m.small === 0);
    await page.keyboard.press('ArrowDown');
    check(`${lang}: arrow keys move through the menu`, (await page.evaluate(() => document.activeElement.dataset.action)) === 'complete');
    await page.keyboard.press('Escape');
    const f = await focusedInfo(page);
    check(`${lang}: Esc closes the menu, focus back on ...`, (await page.$eval('#task-menu', el => el.hidden)) && f.cls.includes('task-more') && f.row === 'a', JSON.stringify(f));
    await context.close();
  }

  const { context, page } = await setup();
  const openMenu = async id => { await page.click(`${row(id)} .task-more`); await page.waitForSelector('#task-menu:not([hidden])'); };
  await openMenu('a');
  await page.click('[data-action="edit"]');
  await page.waitForSelector('#modal-overlay.active');
  check('menu Edit opens the form', (await page.inputValue('#input-name')) === 'Write report');
  await closeModal(page);

  await openMenu('a');
  await page.click('[data-action="complete"]');
  await calm(page, 100);
  check('menu Complete completes with Undo', (await stored(page)).find(t => t.id === 'a').completed && (await toastText(page)) === '1 task completed');
  await openMenu('a');
  check('done task: menu says Mark not done', (await page.textContent('[data-action="complete"] span')) === 'Mark not done');
  await page.click('[data-action="complete"]');
  await calm(page, 100);
  check('menu Mark not done unticks', !(await stored(page)).find(t => t.id === 'a').completed);

  await openMenu('d');
  check('overdue task: menu Complete disabled', await page.$eval('[data-action="complete"]', el => el.disabled));
  await page.mouse.click(5, 5);
  check('a tap elsewhere closes the menu', await page.$eval('#task-menu', el => el.hidden));

  await openMenu('a');
  await page.click('[data-action="duplicate"]');
  await wait(60);
  const list = await stored(page);
  const entering = await page.$eval(row(list[1].id), el => el.classList.contains('enter'));
  const copy = list[1];
  const orig = list[0];
  check('Duplicate adds a copy right after it', list.length === 5 && copy.id !== 'a' && copy.name === orig.name && copy.datetime === orig.datetime && copy.label === orig.label && copy.priority === orig.priority && copy.reminder === orig.reminder && copy.completed === false, JSON.stringify(copy));
  check('the copy keeps the stored format', JSON.stringify(Object.keys(copy)) === JSON.stringify(Object.keys(orig)));
  check('Duplicate toast offers Edit', (await toastText(page)) === 'Task duplicated' && (await page.textContent('#toast-action')) === 'Edit');
  check('the copy animates in', entering);
  await page.click('#toast-action');
  await page.waitForSelector('#modal-overlay.active');
  check('toast Edit opens the copy', (await page.evaluate(() => editingId)) === copy.id);
  await closeModal(page);

  await openMenu(copy.id);
  await page.click('[data-action="delete"]');
  await calm(page, 400);
  check('menu Delete removes it with Undo', (await stored(page)).length === 4 && (await toastText(page)) === '1 task deleted');
  await clickUndo(page);
  check('Undo brings it back', (await stored(page)).length === 5);
  await context.close();
}

// ── Select mode ──
if (run('select')) {
  for (const opts of [{}, PHONE]) {
    const tag = opts.mobile ? 'phone' : 'desktop';
    const { context, page } = await setup(opts);
    check(`${tag}: bar hidden outside Select mode`, await page.$eval('#select-bar', el => getComputedStyle(el).visibility === 'hidden' && el.inert));
    await page.click('#btn-select');
    await calm(page, 350);
    const s1 = await page.evaluate(() => ({
      bar: getComputedStyle(document.getElementById('select-bar')).visibility, count: document.getElementById('select-count').textContent,
      pressed: document.getElementById('btn-select').getAttribute('aria-pressed'),
      fab: getComputedStyle(document.getElementById('btn-add')).visibility,
      more: getComputedStyle(document.querySelector('.task-more')).visibility,
      complete: document.getElementById('btn-select-complete').disabled, del: document.getElementById('btn-select-delete').disabled,
    }));
    check(`${tag}: Select shows the bar with a hint`, s1.bar === 'visible' && s1.count === 'Tap tasks to select them' && s1.pressed === 'true' && s1.complete && s1.del, JSON.stringify(s1));
    if (opts.mobile) check('phone: the + button steps aside in Select mode', s1.fab === 'hidden');
    check(`${tag}: card controls rest in Select mode`, s1.more === 'hidden');
    await page.click(row('a'));
    // Scrolled to the end, the last card clears the bar
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await calm(page, 100);
    const clear = await page.evaluate(() => {
      const last = [...document.querySelectorAll('.task-row')].pop().getBoundingClientRect();
      return last.bottom <= document.getElementById('select-bar').getBoundingClientRect().top;
    });
    check(`${tag}: scrolled to the end, the bar does not cover the last card`, clear);
    await page.click(`${row('c')} .task-checkbox`, { force: true });
    await calm(page, 100);
    const s2 = await page.evaluate(() => ({
      count: document.getElementById('select-count').textContent, sel: [...document.querySelectorAll('.task-row.selected')].map(r => r.dataset.id),
      pressed: document.querySelector('.task-row[data-id="a"] .task-name').getAttribute('aria-pressed'),
      modal: document.getElementById('modal-overlay').classList.contains('active'),
    }));
    check(`${tag}: taps select cards instead of opening them`, s2.count === '2 selected' && s2.sel.join() === 'a,c' && s2.pressed === 'true' && !s2.modal, JSON.stringify(s2));
    check(`${tag}: the checkbox selects in Select mode, it doesn't tick`, !(await stored(page)).find(t => t.id === 'c').completed);
    if (!opts.mobile) {
      const bar = await page.$eval('#select-bar', el => { const r = el.getBoundingClientRect(); return { cx: r.left + r.width / 2, w: innerWidth, bottom: innerHeight - r.bottom }; });
      check('desktop: bar centred at the bottom', Math.abs(bar.cx - bar.w / 2) < 2 && bar.bottom < 40, JSON.stringify(bar));
    }
    await page.click('#btn-select-complete');
    await calm(page, 150);
    const done = (await stored(page)).filter(t => t.completed).map(t => t.id).join();
    check(`${tag}: bar Complete completes the selection and leaves Select mode`, done === 'a,c' && !(await page.evaluate(() => selecting)), done);
    check(`${tag}: bar Complete shows Undo`, (await toastText(page)) === '2 tasks completed');
    await clickUndo(page);
    check(`${tag}: Undo reopens both`, (await stored(page)).every(t => !t.completed));

    // Long press starts Select mode with that card
    const box = await page.$eval(row('b'), el => { const r = el.getBoundingClientRect(); return { x: r.left + 40, y: r.top + 20 }; });
    if (opts.mobile) {
      const cdp = await context.newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x, y: box.y }] });
      await wait(650);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await page.mouse.move(box.x, box.y);
      await page.mouse.down();
      await wait(650);
      await page.mouse.up();
    }
    await calm(page, 150);
    const lp = await page.evaluate(() => ({ selecting, sel: [...selectedIds], modal: document.getElementById('modal-overlay').classList.contains('active') }));
    check(`${tag}: long press selects the card in Select mode`, lp.selecting && lp.sel.join() === 'b' && !lp.modal, JSON.stringify(lp));
    // The next tap works normally (selects another)
    await page.click(row('c'));
    check(`${tag}: next tap after a long press selects`, (await page.evaluate(() => [...selectedIds].sort().join())) === 'b,c');
    await page.click('#btn-select-delete');
    await wait(400);
    check(`${tag}: bar Delete removes the selection with Undo`, (await stored(page)).map(t => t.id).join() === 'a,d' && (await toastText(page)) === '2 tasks deleted');
    await clickUndo(page);
    check(`${tag}: Undo brings both back`, (await stored(page)).map(t => t.id).join() === 'a,b,c,d');

    await page.click('#btn-select');
    await page.click(row('d'));
    check(`${tag}: Complete off for an overdue task only`, await page.$eval('#btn-select-complete', el => el.disabled) && !(await page.$eval('#btn-select-delete', el => el.disabled)));
    await page.click('#btn-select-cancel');
    await wait(50);
    const c = await page.evaluate(() => ({ selecting, sel: selectedIds.size, rows: document.querySelectorAll('.task-row.selected').length, focus: document.activeElement.id }));
    check(`${tag}: Cancel leaves Select mode and clears it`, !c.selecting && !c.sel && !c.rows && c.focus === 'btn-select', JSON.stringify(c));
    // A short tap opens again
    await page.click(row('a'));
    await page.waitForSelector('#modal-overlay.active');
    check(`${tag}: after Select mode a tap opens the task`, true);
    await closeModal(page);
    await context.close();
  }

  // Arabic phone: bar text and mirrored halo stays
  const { context, page } = await setup({ lang: 'ar', ...PHONE });
  await page.click('#btn-select');
  await page.click(row('a'));
  await page.click(row('b'));
  check('ar: bar counts in Arabic', (await page.textContent('#select-count')) === 'مهمتان محددتان', await page.textContent('#select-count'));
  await page.click('#btn-select-complete');
  await calm(page, 100);
  check('ar: completed toast in Arabic', (await toastText(page)) === 'أُنجزت مهمتان', await toastText(page));
  await context.close();

  // Filters drop hidden tasks from the selection
  const f = await setup();
  await f.page.click('#btn-select');
  await f.page.click(row('a'));
  await f.page.click(row('d'));
  await f.page.click('#btn-filter');
  await f.page.click('[data-filter="overdue"]');
  check('filter keeps only visible tasks selected', (await f.page.evaluate(() => [...selectedIds].join())) === 'd' && (await f.page.textContent('#select-count')) === '1 selected');
  await f.context.close();
}

// ── Keyboard ──
if (run('keys')) {
  const { context, page } = await setup();
  await page.keyboard.press('s');
  check('S starts Select mode', await page.evaluate(() => selecting));
  await page.click(row('a'));
  await page.keyboard.press('Delete');
  await calm(page, 400);
  check('Delete removes the selected tasks', !(await stored(page)).some(t => t.id === 'a') && !(await page.evaluate(() => selecting)));
  await clickUndo(page);
  await page.keyboard.press('s');
  await page.keyboard.press('Escape');
  check('Esc leaves Select mode', !(await page.evaluate(() => selecting)));
  await page.keyboard.press('s');
  await page.keyboard.press('s');
  check('S again ends Select mode', !(await page.evaluate(() => selecting)));
  await page.focus(`${row('c')} .task-name`);
  await page.keyboard.press('Delete');
  await calm(page, 400);
  check('Delete on a focused card removes it', !(await stored(page)).some(t => t.id === 'c'));
  await page.focus('#search-input').catch(() => {});
  await page.click('#btn-search');
  await page.fill('#search-input', 'gym');
  await page.keyboard.press('s');
  await page.keyboard.press('Delete');
  check('S and Delete wait while typing', !(await page.evaluate(() => selecting)) && (await stored(page)).some(t => t.id === 'b') && (await page.inputValue('#search-input')) === 'gyms');
  await page.keyboard.press('Escape');
  await page.click(row('b')).catch(() => {});
  await page.waitForSelector('#modal-overlay.active');
  await page.keyboard.press('s');
  check('S waits while the form is open', !(await page.evaluate(() => selecting)));
  await closeModal(page);
  const sc = await page.$$eval('.shortcuts kbd', els => els.map(e => e.textContent).join());
  check('menu lists the S and Delete shortcuts', sc === 'N,Enter,Esc,S,Delete,Alt,←→↑↓', sc);
  await context.close();
}

// ── Another tab ──
if (run('sync')) {
  const { context, page } = await setup();
  const other = await context.newPage();
  await other.goto(BASE);
  await other.waitForSelector('#btn-add svg');
  await other.evaluate(() => {
    const list = JSON.parse(localStorage.getItem('tasks'));
    list[0].name = 'Changed elsewhere';
    localStorage.setItem('tasks', JSON.stringify(list));
  });
  await page.waitForFunction(() => document.querySelector('.task-row[data-id="a"] .task-name').textContent === 'Changed elsewhere', null, { timeout: 3000 }).catch(() => {});
  check('a change in another tab shows without reloading', (await page.textContent(`${row('a')} .task-name`)) === 'Changed elsewhere');
  await context.close();
}

// ── Basics tour ──
async function tourState(page) {
  return page.evaluate(() => ({
    count: document.querySelector('.tour-count')?.textContent, title: document.querySelector('.tour-title')?.textContent,
    all: document.querySelector('.tour-all') ? !document.querySelector('.tour-all').hidden : false,
    allText: document.querySelector('.tour-all span')?.textContent,
    next: document.querySelector('.tour-next-text')?.textContent,
  }));
}
if (run('basics')) {
  for (const [lang, opts] of [['en', {}], ['ar', PHONE], ['en', PHONE]]) {
    const tag = `${lang} ${opts.mobile ? 'phone' : 'desktop'}`;
    const { context, page } = await setup({ lang, seed: [], tour: null, ...opts });
    await page.waitForSelector('#welcome-overlay.active');
    const w = await page.evaluate(() => ({ start: document.getElementById('btn-welcome-start').textContent, text: document.getElementById('welcome-text').textContent }));
    check(`${tag}: first visit offers the basics`, w.start === (lang === 'en' ? 'Show me the basics' : 'أرني الأساسيات') && /Four|أربع/.test(w.text), JSON.stringify(w));
    await page.click('#btn-welcome-start');
    await page.waitForSelector('.tour-card');
    const titles = [];
    // The basics are a short tour; its length is read from the first card
    let n = 1;
    for (let i = 0; i < n; i++) {
      await calm(page, 250);
      const st = await tourState(page);
      titles.push(st.title);
      if (i === 0) {
        n = Number(st.count.match(/(\d+)$/)?.[1] || 0);
        check(`${tag}: basics is a short tour`, n >= 3 && n <= 6, st.count);
      }
      if (i < n - 1) await page.click('.tour-next');
    }
    check(`${tag}: basics starts with quick add and every step has its own title`, titles.length === n && new Set(titles).size === n && titles[0] === (lang === 'en' ? 'Quick add' : 'الإضافة السريعة'), titles.join());
    const last = await tourState(page);
    check(`${tag}: last step offers Show me everything`, last.all && last.allText === (lang === 'en' ? 'Show me everything' : 'أرني كل شيء') && last.next === (lang === 'en' ? 'Finish' : 'إنهاء'), JSON.stringify(last));
    // Each step's highlight is on screen and the card does not cover it
    await calm(page, 500);
    const geo = await page.evaluate(() => {
      const spot = document.querySelector('.tour-spot').getBoundingClientRect();
      const card = document.querySelector('.tour-card').getBoundingClientRect();
      const overlap = Math.max(0, Math.min(spot.right, card.right) - Math.max(spot.left, card.left)) * Math.max(0, Math.min(spot.bottom, card.bottom) - Math.max(spot.top, card.top));
      return { overlap, inView: card.top >= 0 && card.bottom <= innerHeight && card.left >= 0 && card.right <= innerWidth };
    });
    check(`${tag}: menu step card beside the menu button, on screen`, geo.overlap === 0 && geo.inView, JSON.stringify(geo));
    if (tag === 'en desktop') {
      await page.click('.tour-all');
      await calm(page, 300);
      const all = await tourState(page);
      const total = Number(all.count.match(/of (\d+)/)[1]);
      check('Show me everything starts the full tour', all.count.startsWith('Step 1 of') && total >= 20 && all.title === 'Quick add' && !all.all, all.count);
      // Walk to the Select mode step: the bar shows with one card selected
      for (let i = 0; i < 30; i++) {
        if ((await tourState(page)).title === 'Select several') break;
        await page.click('.tour-next');
        await calm(page, 120);
      }
      await calm(page, 400);
      const sel = await page.evaluate(() => ({ selecting, n: selectedIds.size, bar: getComputedStyle(document.getElementById('select-bar')).visibility }));
      check('full tour shows Select mode on its step', sel.selecting && sel.n === 1 && sel.bar === 'visible', JSON.stringify(sel));
      await page.click('.tour-next');
      await calm(page, 200);
      check('next step leaves Select mode', !(await page.evaluate(() => selecting)));
      await page.keyboard.press('Escape');
      await calm(page, 500);
      const end = await page.evaluate(() => ({ tour: localStorage.getItem('tour'), tasks: tasks.length, selecting }));
      check('Esc ends it: samples gone, remembered as skipped', end.tour === 'skipped' && end.tasks === 0 && !end.selecting, JSON.stringify(end));
    } else {
      await page.click('.tour-next');
      await calm(page, 400);
      const end = await page.evaluate(() => ({ tour: localStorage.getItem('tour'), tasks: tasks.length, toast: document.getElementById('toast-message').textContent }));
      check(`${tag}: Finish ends the basics, remembered as done`, end.tour === 'done' && end.tasks === 0 && /How to use|طريقة الاستخدام/.test(end.toast), JSON.stringify(end));
    }
    await context.close();
  }

  // Someone with tasks gets the basics offered once in a toast
  const { context, page } = await setup({ tour: null });
  await page.waitForFunction(() => document.getElementById('toast').classList.contains('active'), null, { timeout: 4000 }).catch(() => {});
  check('existing user: toast offers the basics', (await toastText(page)).includes('4-step') && (await page.textContent('#toast-action')) === 'Show me', await toastText(page));
  await page.click('#toast-action');
  await page.waitForSelector('.tour-card');
  await calm(page, 200);
  check('Show me starts the short basics tour', /^Step 1 of [3-6]$/.test((await tourState(page)).count));
  await page.keyboard.press('Escape');
  await calm(page, 300);
  check('tour leaves the user tasks as they were', (await stored(page)).length === 4 && (await page.$$('.task-row')).length === 4);
  await context.close();

  // The menu's How to use is still the full tour
  const m = await setup();
  await m.page.click('#btn-menu');
  await m.page.click('#btn-tour');
  await m.page.waitForSelector('.tour-card');
  await calm(m.page, 200);
  const full = await tourState(m.page);
  check('How to use runs the full tour', Number(full.count.match(/of (\d+)/)[1]) >= 20 && !full.all, full.count);
  await m.page.keyboard.press('Escape');
  await m.context.close();
}

// ── Help ──
if (run('help')) {
  for (const lang of ['en', 'ar']) {
    const { context, page } = await setup({ lang });
    await page.click('#btn-menu');
    await page.click('#btn-help');
    await page.waitForSelector('.help-overlay.active');
    const h = await page.evaluate(() => ({
      tips: [...document.querySelectorAll('.help-tips span')].map(s => s.dataset.i18n.replace('help.tip.', '')),
      topics: [...document.querySelectorAll('.help-topic')].map(a => a.dataset.topic),
      keys: [...document.querySelectorAll('.help-keys dt')].map(d => d.textContent.trim()),
      tour: document.querySelector('.help-tour span').textContent,
      text: document.querySelector('.help-dialog').innerText,
    }));
    check(`${lang}: Help tips cover open, long press and other tabs, not Reload`, h.tips.includes('open') && h.tips.includes('longpress') && h.tips.includes('sync') && !h.tips.includes('reload') && !h.tips.includes('select'), h.tips.join());
    check(`${lang}: Help topics have open, more, select and no edit`, ['open', 'more', 'select'].every(x => h.topics.includes(x)) && !h.topics.includes('edit'), h.topics.join());
    check(`${lang}: Help lists S and Delete`, h.keys.includes('S') && h.keys.includes('Delete'), h.keys.join('|'));
    check(`${lang}: Help button runs the full tour`, h.tour === (lang === 'en' ? 'Take the full tour' : 'ابدأ الجولة الكاملة'), h.tour);
    check(`${lang}: Help no longer mentions the pencil, bin or reload`, !/pencil|circular arrow|القلم|السهم الدائري/i.test(h.text));
    await page.fill('.help-input', lang === 'en' ? 'duplicate' : 'نسخة');
    check(`${lang}: Help search finds the card menu`, (await page.$$eval('.help-topic:not([hidden])', els => els.map(e => e.dataset.topic))).includes('more'));
    await context.close();
  }
}

// ── Looks: contrast, motion off, layout ──
if (run('looks')) {
  for (const [lang, theme] of [['en', 'light'], ['ar', 'dark']]) {
    for (const opts of [{}, PHONE]) {
      const tag = `${lang} ${theme} ${opts.mobile ? 'phone' : 'desktop'}`;
      const { context, page } = await setup({ lang, theme, ...opts });
      await page.click('#btn-select');
      await page.click(row('a'));
      await calm(page, 400);
      const r = await page.evaluate(() => {
        const rgb = s => { const n = s.match(/[\d.]+/g).slice(0, 3).map(Number); return s.startsWith('color(') ? n.map(v => v * 255) : n; };
        const lum = c => { const [r, g, b] = c.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        const ratio = (a, b) => { const [x, y] = [lum(rgb(a)), lum(rgb(b))].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
        const cs = sel => getComputedStyle(document.querySelector(sel));
        const bar = cs('#select-bar').backgroundColor;
        const surface = cs('.task-row').backgroundColor;
        return {
          count: ratio(cs('#select-count').color, bar),
          action: ratio(cs('#btn-select-cancel').color, bar),
          addText: ratio(cs('#btn-add').color, cs('#btn-add').backgroundColor),
          select: ratio(cs('#btn-select').color, cs('#btn-select').backgroundColor),
          more: ratio(cs('.task-row:not(.selected) .task-more').color, surface),
          overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        };
      });
      check(`${tag}: text meets AA (bar, Add task, Select, ...)`, r.count >= 4.5 && r.action >= 4.5 && r.addText >= 4.5 && r.select >= 4.5 && r.more >= 3, JSON.stringify(r));
      check(`${tag}: no sideways scrolling`, !r.overflow);
      await page.click('#btn-select-cancel');
      await page.click(`${row('a')} .task-more`);
      await calm(page, 250);
      const mr = await page.evaluate(() => {
        const m = document.getElementById('task-menu').getBoundingClientRect();
        return m.left >= 0 && m.right <= innerWidth && m.bottom <= innerHeight;
      });
      check(`${tag}: card menu stays on screen`, mr);
      await context.close();
    }
  }
  const { context, page } = await setup({ reduced: true });
  await page.click('#btn-select');
  const rm = await page.$eval('#select-bar', el => getComputedStyle(el).transitionDuration);
  check('reduced motion: Select bar appears at once', rm.split(',').every(d => parseFloat(d) === 0), rm);
  await context.close();
}

// ── Screenshots ──
if (run('shots')) {
  for (const [lang, theme, opts, name] of [['en', 'light', {}, 'desktop-en-light'], ['ar', 'dark', {}, 'desktop-ar-dark'],
    ['en', 'light', PHONE, 'phone-en-light'], ['ar', 'dark', PHONE, 'phone-ar-dark']]) {
    const { context, page } = await setup({ lang, theme, ...opts });
    await wait(900);
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
    await page.click(`${row('a')} .task-more`);
    await calm(page, 300);
    await page.screenshot({ path: `${SHOTS}/${name}-menu.png` });
    await page.keyboard.press('Escape');
    await page.click('#btn-select');
    await page.click(row('a'));
    await page.click(row('b'));
    await calm(page, 400);
    await page.screenshot({ path: `${SHOTS}/${name}-select.png` });
    await page.click('#btn-select-cancel');
    await page.click(row('a'));
    await calm(page, 400);
    await page.screenshot({ path: `${SHOTS}/${name}-form.png`, fullPage: false });
    await context.close();
  }
  for (const [lang, opts, name] of [['en', PHONE, 'tour-basics-phone-en'], ['ar', {}, 'tour-basics-desktop-ar']]) {
    const { context, page } = await setup({ lang, seed: [], tour: null, ...opts });
    await page.click('#btn-welcome-start');
    await page.waitForSelector('.tour-card');
    for (let i = 0; i < 3; i++) { await wait(200); await page.click('.tour-next'); }
    await calm(page, 500);
    await page.screenshot({ path: `${SHOTS}/${name}-last.png` });
    await context.close();
  }
  check('screenshots saved', true, SHOTS);
}

check('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
const failed = results.filter(r => r.startsWith('FAIL')).length;
console.log(`\n${failed} failed of ${results.length}`);
process.exit(failed ? 1 : 0);
