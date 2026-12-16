// First-time user walk through on the live site, for the usability review in
// docs/USABILITY.md. Five tasks, on a phone (375 px) and a desktop, in English
// and Arabic, each from a fresh browser. It counts taps and clicks, times each
// step and notes what it can measure (small targets, overflow, console errors).
// Run: node usability.mjs            (live site)   BASE=... to use another address
// Writes out/usability.json and out/usability/*.png (not committed).
import fs from 'fs';
import { chromium, calm, OUT } from './lib.mjs';

const BASE = process.env.BASE || 'https://ahmedalsoufi14-4r4s.github.io/TaskManager-app/';
const SHOTS = OUT + '/usability';
fs.mkdirSync(SHOTS, { recursive: true });

const SIZES = {
  phone: { viewport: { width: 375, height: 800 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
  desktop: { viewport: { width: 1280, height: 800 } },
};
const LOCALES = { en: 'en-US', ar: 'ar-SA' };

// Small things the page itself can tell us
async function measure(page) {
  return page.evaluate(() => {
    const vis = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    const small = [...document.querySelectorAll('button, a[href], select, input:not([type=hidden]):not([type=file]), [role=button], [role=menuitem]')]
      .filter(vis).filter(el => !el.closest('[inert], [hidden]')).map(el => {
        const r = (el.type === 'checkbox' ? (el.closest('label') || el) : el).getBoundingClientRect();
        return { el, w: Math.round(r.width), h: Math.round(r.height) };
      }).filter(x => x.w < 44 || x.h < 44)
      .map(x => `${x.el.id || x.el.className || x.el.tagName}(${x.w}x${x.h})`);
    return {
      overflowX: document.documentElement.scrollWidth > innerWidth + 1,
      small: [...new Set(small)].slice(0, 12),
      dir: document.documentElement.dir,
      lang: document.documentElement.lang,
    };
  });
}

async function run(sizeName, langName) {
  const browser = await chromium.launch({ channel: 'chrome' });
  const ctx = await browser.newContext({ ...SIZES[sizeName], locale: LOCALES[langName], timezoneId: 'Asia/Riyadh' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 120)); });
  page.on('pageerror', e => errors.push('page: ' + e.message.slice(0, 120)));

  const tag = `${sizeName}-${langName}`;
  const out = { size: sizeName, lang: langName, steps: {}, errors };
  let taps = 0, typed = 0;
  let slow = [];
  const tap = async loc => { taps++; const t0 = Date.now(); await loc.click(); const ms = Date.now() - t0; if (ms > 1500) slow.push(ms); };
  const type = async (loc, text) => { typed++; await loc.fill(text); };
  const shot = name => page.screenshot({ path: `${SHOTS}/${tag}-${name}.png` });
  // One step: counts taps and typed fields, times it, keeps notes
  async function step(name, fn) {
    taps = 0; typed = 0; slow = [];
    const notes = [];
    const t0 = Date.now();
    try { await fn(notes); } catch (e) { notes.push('FAILED: ' + e.message.split('\n')[0]); }
    if (slow.length) notes.push('a tap waited ' + slow.join(', ') + ' ms to be clickable');
    out.steps[name] = { taps, typed, ms: Date.now() - t0, notes };
  }
  const card = () => page.locator('.task-row', { hasText: /Study for exam|Study/i }).first();
  const time = () => card().locator('.task-date').innerText().catch(() => '');

  // First load
  await step('first load', async notes => {
    const t0 = Date.now();
    await page.goto(BASE, { waitUntil: 'load' });
    await page.locator('#btn-add').waitFor();
    notes.push(`ready in ${Date.now() - t0} ms`);
    notes.push('welcome dialog on top: ' + await page.locator('#welcome-overlay').evaluate(el => getComputedStyle(el).display !== 'none'));
    notes.push('sample toggle default on: ' + await page.locator('#welcome-samples').isChecked());
    await shot('0-welcome');
    Object.assign(out, { first: await measure(page) });
    await tap(page.locator('#btn-welcome-skip'));
    await calm(page);
    notes.push('tasks after skip: ' + await page.locator('.task-row').count());
    await shot('1-empty');
  });

  // Task 1: add "Study for exam" tomorrow at 8 PM
  await step('1 add task', async notes => {
    await tap(page.locator('#btn-add'));
    await calm(page);
    await shot('2-form');
    notes.push('name field focused: ' + await page.evaluate(() => document.activeElement?.id === 'input-name'));
    notes.push('time default period: ' + await page.locator('.ampm-btn[aria-pressed=true]').innerText());
    await type(page.locator('#input-name'), 'Study for exam');
    await tap(page.locator('[data-quick-date=tomorrow]'));
    await type(page.locator('#input-time'), '8:00');
    await tap(page.locator('.ampm-btn[data-period=PM]'));
    notes.push('summary: ' + (await page.locator('#deadline-summary').innerText().catch(() => '')).replace(/\s+/g, ' '));
    await calm(page);
    await shot('3-form-filled');
    out.form = await measure(page);
    await tap(page.locator('#btn-save'));
    await calm(page);
    notes.push('card time: ' + await time());
    notes.push('toast: ' + (await page.locator('#toast-message').innerText()).replace(/\s+/g, ' '));
    await shot('4-added');
  });

  // Task 2: change it to 9 PM
  await step('2 change to 9 PM', async notes => {
    await tap(card());
    await calm(page);
    notes.push('period kept: ' + await page.locator('.ampm-btn[aria-pressed=true]').innerText());
    notes.push('time shown: ' + await page.locator('#input-time').inputValue());
    await type(page.locator('#input-time'), '9:00');
    await tap(page.locator('#btn-save'));
    await calm(page);
    notes.push('card time: ' + await time());
  });

  // Task 3: mark it complete
  await step('3 mark complete', async notes => {
    await tap(card().locator('.task-checkbox'));
    await calm(page);
    notes.push('toast: ' + (await page.locator('#toast-message').innerText()).replace(/\s+/g, ' '));
    notes.push('card now under: ' + await card().evaluate(el => { let p = el.previousElementSibling; while (p && !p.dataset.group && !p.hasAttribute('data-group')) p = p.previousElementSibling; return p ? p.innerText.replace(/\s+/g, ' ').trim() : 'no header'; }));
    notes.push('struck through: ' + await card().locator('.task-name').evaluate(el => getComputedStyle(el).textDecorationLine).catch(() => '?'));
    await shot('5-completed');
  });

  // Task 4: delete a task and undo (card menu)
  await step('4 delete and undo', async notes => {
    await tap(card().locator('.task-more'));
    await calm(page);
    await shot('6-card-menu');
    notes.push('menu items: ' + (await page.locator('#task-menu .task-menu-item:visible').allInnerTexts()).join(' / '));
    await tap(page.locator('#task-menu [data-action=delete]'));
    await calm(page);
    notes.push('confirm dialog first: ' + await page.locator('#modal-overlay').evaluate(el => getComputedStyle(el).display !== 'none'));
    notes.push('task gone: ' + (await page.locator('.task-row').count() === 0));
    notes.push('toast: ' + (await page.locator('#toast-message').innerText()).replace(/\s+/g, ' '));
    const toast = await page.locator('#toast').boundingBox();
    const fab = await page.locator('#btn-add').boundingBox();
    if (toast && fab) {
      const hit = !(toast.x + toast.width < fab.x || fab.x + fab.width < toast.x || toast.y + toast.height < fab.y || fab.y + fab.height < toast.y);
      notes.push('toast overlaps the Add button: ' + hit);
    }
    await shot('7-deleted');
    await tap(page.locator('#toast-action'));
    await calm(page);
    notes.push('task back: ' + (await page.locator('.task-row').count() === 1));
  });

  // Task 5: switch the language
  await step('5 switch language', async notes => {
    const before = await page.locator('#btn-lang').innerText();
    const rowBefore = await page.locator('.task-row').count();
    notes.push('button says: ' + before);
    await tap(page.locator('#btn-lang'));
    await calm(page);
    const m = await measure(page);
    notes.push(`now dir=${m.dir} lang=${m.lang}`);
    notes.push('tasks kept: ' + (await page.locator('.task-row').count() === rowBefore));
    notes.push('card time after switch: ' + await page.locator('.task-row .task-date').first().innerText());
    out.after = m;
    await shot('8-switched');
  });


  // Extra: the quick add bar, mistakes in the form, and the menu
  await step('6 quick add bar', async notes => {
    const before = await page.locator('.task-row').count();
    await type(page.locator('#ai-quick-input'), 'Read book tomorrow 7pm');
    await page.keyboard.press('Enter');
    taps++;
    await calm(page);
    notes.push('cards: ' + before + ' -> ' + await page.locator('.task-row').count());
    notes.push('newest card time: ' + await page.locator('.task-row', { hasText: /Read book/i }).first().locator('.task-date').innerText().catch(() => 'not found'));
    notes.push('toast: ' + (await page.locator('#toast-message').innerText()).replace(/\s+/g, ' '));
  });

  await step('7 form mistakes', async notes => {
    await tap(page.locator('#btn-add'));
    await calm(page);
    const inView = async sel => page.locator(sel).evaluate(el => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
    notes.push('Save button visible without scrolling: ' + await inView('#btn-save') + ' (needs ' + await page.locator('#btn-save').evaluate(el => Math.round(el.getBoundingClientRect().bottom - innerHeight)) + ' px of scrolling)');
    // What a first-time user might type in the time field
    await tap(page.locator('[data-quick-date=tomorrow]'));
    const tries = [];
    for (const text of ['8', '8pm', '8 PM', '20:00', '8.30', '25:00']) {
      await page.locator('#input-time').fill(text);
      await page.keyboard.press('Tab');
      await calm(page);
      const shown = await page.locator('#input-time').inputValue();
      const period = await page.locator('.ampm-btn[aria-pressed=true]').innerText();
      const err = (await page.locator('#deadline-error').innerText().catch(() => '')).replace(/\s+/g, ' ');
      tries.push(text + ' -> ' + shown + ' ' + period + (err ? ' [error: ' + err + ']' : ''));
    }
    notes.push('time typed as: ' + tries.join(' | '));
    await page.locator('#input-time').fill('');
    await tap(page.locator('#btn-save'));
    await calm(page);
    const invalid = await page.evaluate(() => [...document.querySelectorAll('#modal-overlay [aria-invalid=true], #modal-overlay .invalid, #modal-overlay .error:not([hidden])')].map(e => (e.id || e.className)).join(','));
    notes.push('empty save: form still open ' + await page.locator('#modal-overlay').evaluate(el => getComputedStyle(el).display !== 'none') + ', marked: ' + (invalid || 'nothing found') + ', focus on: ' + await page.evaluate(() => document.activeElement?.id));
    await type(page.locator('#input-name'), 'Past task');
    await type(page.locator('#input-date'), '01/01/2020');
    await type(page.locator('#input-time'), '9:00');
    await calm(page);
    notes.push('past date message: ' + (await page.locator('#deadline-warning').innerText().catch(() => '')).replace(/\s+/g, ' '));
    await page.keyboard.press('Escape');
    await calm(page);
    notes.push('Esc closes the form: ' + await page.locator('#modal-overlay').evaluate(el => getComputedStyle(el).display === 'none'));
    notes.push('data lost silently on Esc: tasks now ' + await page.locator('.task-row').count());
  });

  await step('8 menu', async notes => {
    await tap(page.locator('#btn-menu'));
    await calm(page);
    notes.push('menu rows: ' + (await page.locator('#aside-panel .menu-row:visible').allInnerTexts()).map(x => x.replace(/\s+/g, ' ').trim()).join(' / '));
    await shot('9-menu');
    await tap(page.locator('#btn-close-aside'));
    await calm(page);
  });

  // Enter in the name field
  await step('9 Enter in the form', async notes => {
    await tap(page.locator('#btn-add'));
    await calm(page);
    await type(page.locator('#input-name'), 'Enter test');
    const before = await page.locator('.task-row').count();
    await page.keyboard.press('Enter');
    await calm(page);
    notes.push('Enter saves: ' + (await page.locator('.task-row').count() === before + 1));
    if (await page.locator('#modal-overlay').evaluate(el => getComputedStyle(el).display !== 'none')) await page.keyboard.press('Escape');
  });

  out.errors = errors;
  await browser.close();
  return out;
}

const results = [];
for (const size of ['phone', 'desktop']) for (const lang of ['en', 'ar']) results.push(await run(size, lang));
fs.writeFileSync(OUT + '/usability.json', JSON.stringify(results, null, 1));
for (const r of results) {
  console.log(`\n== ${r.size} ${r.lang}  (overflow ${r.first?.overflowX}, errors ${r.errors.length})`);
  for (const [name, s] of Object.entries(r.steps)) {
    console.log(`${name}: ${s.taps} taps, ${s.typed} fields, ${s.ms} ms`);
    s.notes.forEach(n => console.log('    ' + n));
  }
  console.log('  small targets, main page: ' + (r.first?.small || []).join(', '));
  console.log('  small targets, form: ' + (r.form?.small || []).join(', '));
  if (r.errors.length) console.log('  errors: ' + r.errors.join(' | '));
}
