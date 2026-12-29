// Checks for the purple and yellow restyle: tokens, contrast, state
// indicators, hover/focus/press, moving background, entrance animations,
// sliding indicators, layout shift and where the accent is used.
// Run: node test7.mjs [all|hex,contrast,indicators,interact,motion,entrance,slide,cls,accent]
import { chromium } from './lib.mjs';
import { REPO } from './lib.mjs';
import { PNG } from 'pngjs';
import fs from 'fs';

const BASE = process.env.BASE || 'http://localhost:8765/TaskManager-app/';
// What a change in another tab sends the page (it replaced the Reload button)
const syncTasks = page => page.evaluate(() => window.dispatchEvent(new StorageEvent('storage', { key: 'tasks', newValue: localStorage.getItem('tasks') })));
const STEPS = (process.argv[2] || 'all').split(',');
const run = s => STEPS.includes('all') || STEPS.includes(s);
const results = [];
// Prints each result as it happens, so a crash never hides the ones before it
const printResult = line => { results.push(line); console.log(line); };
process.on('exit', code => { if (code) console.log(`CRASH  exit code ${code} after ${results.length} results`); });
const check = (name, ok, extra = '') => printResult(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra !== '' ? '  -> ' + extra : ''}`);
const errors = [];
const NOW = '2026-10-17T14:20:00+01:00';
const browser = await chromium.launch({ channel: 'chrome', headless: true });

const SEED = [
  { id: 'a1', name: 'Submit project report', datetime: '2026-10-17T09:00', label: 'university', priority: 'high', completed: false },
  { id: 'a2', name: 'Weekly team meeting', datetime: '2026-10-17T16:30', label: 'work', priority: 'medium', completed: false },
  { id: 'a3', name: 'Call the bank', datetime: '2026-10-17T18:00', label: 'personal', priority: 'low', completed: false },
  { id: 'a4', name: 'Review chapter 3', datetime: '2026-10-18T10:00', label: 'gym', priority: 'low', completed: false },
  { id: 'a5', name: 'Book doctor appointment', datetime: '2026-10-20T11:15', label: 'health', priority: 'medium', completed: false },
  { id: 'a6', name: 'Buy a gift', datetime: '2026-10-17T10:00', label: 'personal', priority: 'medium', completed: true },
];

async function setup({ lang = 'en', theme = 'light', seed = SEED, viewport = { width: 1280, height: 900 }, clock = true, reducedMotion = 'no-preference' } = {}) {
  const context = await browser.newContext({ viewport, timezoneId: 'Europe/London', locale: 'en-GB', reducedMotion });
  await context.addInitScript(() => { try { if (localStorage.getItem('tour') === null) localStorage.setItem('tour', 'done'); } catch {} });
  const page = await context.newPage();
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(e.message));
  if (clock) await page.clock.install({ time: NOW });
  await page.goto(BASE);
  await page.evaluate(([s, lang, theme]) => {
    localStorage.clear();
    localStorage.setItem('tasks', JSON.stringify(s));
    localStorage.setItem('lang', lang);
    localStorage.setItem('theme', theme);
  }, [seed, lang, theme]);
  await page.reload();
  await page.waitForSelector(seed.length ? '.task-row' : '#empty-state');
  await settle(page);
  return { context, page };
}

// Waits for every finite animation and transition to end
const settle = page => page.evaluate(() => Promise.all(document.getAnimations()
  .filter(a => a.effect && a.effect.getComputedTiming().iterations !== Infinity)
  .map(a => a.finished.catch(() => {}))));

const rowFor = (page, name) => page.locator('.task-row', { hasText: name });

// ── Colour maths, shared by the page and Node ──
const COLOR_LIB = String.raw`
  const parse = c => { const n = c.match(/[\d.]+/g).map(Number); return c.startsWith('color(') ? [n[0] * 255, n[1] * 255, n[2] * 255, n[3] ?? 1] : [n[0], n[1], n[2], n[3] ?? 1]; };
  const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const over = (top, base) => [0, 1, 2].map(i => top[i] * top[3] + base[i] * (1 - top[3]));
  // Solid colour behind an element, or null when it is the page itself (the moving background)
  const behind = el => {
    const layers = [];
    for (let e = el; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
      const bg = parse(getComputedStyle(e).backgroundColor);
      if (bg[3] > 0) { layers.push(bg); if (bg[3] >= 1) break; }
    }
    if (!layers.length || layers[layers.length - 1][3] < 1) return null;
    let base = layers.pop();
    while (layers.length) base = [...over(layers.pop(), base), 1];
    return base;
  };
`;
const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

// Every visible text in the page: solid backgrounds are checked here,
// text over the moving background is returned for pixel sampling
const AUDIT = new Function(COLOR_LIB + String.raw`
  const out = { fails: [], over: [], checked: 0, min: 99 };
  const desc = (el, text) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.classList.length ? '.' + [...el.classList].join('.') : '') + ' "' + text.slice(0, 28) + '"';
  const test = (el, colorText, text, pseudoBg) => {
    const cs = getComputedStyle(el);
    const color = parse(colorText);
    if (color[3] === 0) return;
    const size = parseFloat(cs.fontSize), weight = Number(cs.fontWeight);
    const need = size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5;
    const bg = pseudoBg || behind(el);
    out.checked++;
    if (!bg) return 'over';
    const k = ratio(color[3] < 1 ? over(color, bg) : color, bg);
    out.min = Math.min(out.min, k);
    if (k < need) out.fails.push(desc(el, text) + ' ' + k.toFixed(2) + ' < ' + need);
  };
  // Text under an open dialog or menu is covered by its backdrop, not shown
  const overlays = '.modal-overlay.active, .aside-overlay.active';
  const covered = el => {
    if (el.closest(overlays) || !document.querySelector(overlays)) return false;
    const b = el.getBoundingClientRect();
    const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
    return !!(hit && hit.closest(overlays));
  };
  const visible = el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    && !el.closest('button:disabled, input:disabled, .leaving') && !covered(el);
  let n = 0;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const text = node.textContent.trim();
    const el = node.parentElement;
    if (!text || !el || el.closest('script, style, option, select') || !visible(el)) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const rects = [...range.getClientRects()].filter(b => b.width > 1 && b.height > 1);
    if (!rects.length) continue;
    if (test(el, getComputedStyle(el).color, text) === 'over') {
      el.dataset.audit = ++n;
      out.over.push({ id: n, desc: desc(el, text), color: parse(getComputedStyle(el).color).slice(0, 3),
        need: parseFloat(getComputedStyle(el).fontSize) >= 24 ? 3 : 4.5,
        rects: rects.map(b => ({ x: b.x, y: b.y, w: b.width, h: b.height })) });
    }
  }
  // Field values, placeholders and the picked option of each dropdown
  document.querySelectorAll('input[type="text"], select').forEach(el => {
    if (!visible(el)) return;
    if (el.tagName === 'SELECT' || el.value) test(el, getComputedStyle(el).color, el.value || el.id);
    else if (el.placeholder) test(el, getComputedStyle(el, '::placeholder').color, 'placeholder ' + el.id);
  });
  // Generated text: the percentage and the error badge
  document.querySelectorAll('.stats-percent:not(.empty), .deadline-error:not([hidden])').forEach(el => {
    if (!visible(el)) return;
    if (el.classList.contains('stats-percent')) test(el, getComputedStyle(el).color, 'percent');
    else {
      const b = getComputedStyle(el, '::before');
      test(el, b.color, 'error badge', [...parse(b.backgroundColor).slice(0, 3), 1]);
    }
  });
  return out;
`);

// Samples the pixels under text that sits on the moving background, with
// the text hidden, at several moments
async function sampleOver(page, items, moments = [0, 900, 1800, 2700, 3600]) {
  if (!items.length) return [];
  await page.evaluate(ids => ids.forEach(id => document.querySelector('[data-audit="' + id + '"]').style.setProperty('color', 'transparent', 'important')), items.map(i => i.id));
  const worst = items.map(i => ({ ...i, min: 99 }));
  let last = 0;
  for (const t of moments) {
    await page.waitForTimeout(t - last);
    last = t;
    const png = PNG.sync.read(await page.screenshot());
    for (const item of worst) {
      for (const r of item.rects) {
        for (let y = Math.max(0, Math.floor(r.y)); y < Math.min(png.height, Math.ceil(r.y + r.h)); y++) {
          for (let x = Math.max(0, Math.floor(r.x)); x < Math.min(png.width, Math.ceil(r.x + r.w)); x++) {
            const i = (y * png.width + x) * 4;
            item.min = Math.min(item.min, ratio(item.color, [png.data[i], png.data[i + 1], png.data[i + 2]]));
          }
        }
      }
    }
  }
  await page.evaluate(ids => ids.forEach(id => document.querySelector('[data-audit="' + id + '"]').style.removeProperty('color')), items.map(i => i.id));
  return worst;
}

async function audit(page, label) {
  const a = await page.evaluate(AUDIT);
  const sampled = await sampleOver(page, a.over);
  const overFails = sampled.filter(s => s.min < s.need).map(s => `${s.desc} ${s.min.toFixed(2)} < ${s.need}`);
  check(`${label}: all text AA (${a.checked} texts, ${a.over.length} over the moving background, lowest ${Math.min(a.min, ...sampled.map(s => s.min)).toFixed(2)})`,
    a.fails.length === 0 && overFails.length === 0 && a.checked > 5, [...a.fails, ...overFails].slice(0, 6).join(' | '));
}

// ── 1. No raw colours outside the token blocks ──
if (run('hex')) {
  const css = fs.readFileSync(REPO + 'style.css', 'utf8');
  const blocks = [':root {', ':root[data-theme="dark"] {'].map(head => {
    const start = css.indexOf(head);
    return [start, css.indexOf('\n}', start) + 2];
  });
  check('two token blocks found (light :root and dark)', blocks.every(([s]) => s >= 0));
  let rest = css;
  [...blocks].sort((a, b) => b[0] - a[0]).forEach(([s, e]) => { rest = rest.slice(0, s) + rest.slice(e); });
  const tokenText = blocks.map(([s, e]) => css.slice(s, e)).join('\n');
  const hexOut = rest.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
  const fnOut = rest.match(/\b(rgba?|hsla?)\(/g) || [];
  check('style.css: no raw hex outside the token blocks', hexOut.length === 0, hexOut.join(' '));
  check('style.css: no rgb()/hsl() literals outside the token blocks', fnOut.length === 0, fnOut.join(' '));
  check('style.css: no encoded colours in data URIs', !/%23/.test(rest));
  const palette = ['#f7f6fb', '#ffffff', '#1c1633', '#5d5775', '#2e1f6b', '#ffd43b', '#c62828', '#100d1c', '#1c1731', '#f2effa', '#b3abcf', '#3a2a85', '#b9a8ff', '#ff8a80'];
  const used = [...new Set((tokenText.match(/#[0-9a-fA-F]{6}\b/g) || []).map(h => h.toLowerCase()))];
  const extra = used.filter(h => !palette.includes(h) && h !== '#05030c');
  check('token blocks use the given palette (plus one near-black shade)', extra.length === 0 && palette.every(h => used.includes(h)), `extra: ${extra.join(' ')} missing: ${palette.filter(h => !used.includes(h)).join(' ')}`);
  for (const f of ['app.js', 'i18n.js', 'sw.js']) {
    const src = fs.readFileSync(REPO + f, 'utf8').replace(/&#\d+;/g, '');
    const found = src.match(/['"`]#[0-9a-fA-F]{3,8}['"`]|\b(rgba?|hsla?)\(/g) || [];
    check(`${f}: no colours`, found.length === 0, found.join(' '));
  }
  const appJs = fs.readFileSync(REPO + 'app.js', 'utf8');
  check('app.js: no inline colour styles and no theme values', !/style\.(background|color|border)|setProperty\('--(?!seg|i\b|pct|done\b)/.test(appJs));
  const html = fs.readFileSync(REPO + 'index.html', 'utf8').replace(/<meta name="theme-color" content="#[0-9a-f]{6}"[^>]*>/g, '');
  check('index.html: hex only in the theme-color tags', !/#[0-9a-fA-F]{3,8}\b/.test(html) && !/style="[^"]*(color|background)/.test(html));
}

// ── 2. AA contrast everywhere ──
if (run('contrast')) {
  for (const lang of ['en', 'ar']) {
    for (const theme of ['light', 'dark']) {
      const tag = `${lang} ${theme}`;
      const { context, page } = await setup({ lang, theme, viewport: { width: 1280, height: 1100 } });
      await page.click('#btn-select');
      await rowFor(page, 'Weekly team meeting').locator('.task-name').click();
      await page.click('#btn-filter');
      await page.click('#btn-search');
      await page.fill('#search-input', 'e');
      await page.selectOption('#filter-priority', 'medium');
      await page.selectOption('#filter-priority', 'all');
      await page.mouse.move(5, 1090);
      await settle(page);
      await audit(page, `${tag} list with filters, search and a selected task`);

      // The page clock is paused so the toast stays up while it is sampled
      await page.click('#btn-select-delete');
      await page.clock.pauseAt(await page.evaluate(() => Date.now() + 50));
      await page.mouse.move(5, 1090);
      await settle(page);
      await audit(page, `${tag} delete toast with Undo`);
      await page.click('#toast-action');
      await page.clock.resume();

      await page.click('#btn-add');
      await page.fill('#input-name', 'Contrast');
      await page.click('[data-quick-time="09:00"]');
      await page.click('#btn-calendar');
      await page.mouse.move(5, 5);
      await settle(page);
      await audit(page, `${tag} dialog with past-time warning and calendar`);
      await page.keyboard.press('Escape');
      await page.fill('#input-date', '31/02/2026');
      await page.selectOption('#input-label', 'other');
      await page.click('#btn-save');
      await settle(page);
      await audit(page, `${tag} dialog with a date error and custom label`);
      await page.keyboard.press('Escape');
      await settle(page);

      await page.locator('.task-more').first().click();
      await page.mouse.move(5, 1090);
      await settle(page);
      await audit(page, `${tag} card menu`);
      await page.keyboard.press('Escape');

      await page.click('#btn-menu');
      // On the scrim, clear of the menu on either side, so no button is
      // caught leaving its hover state
      await page.mouse.move(640, 1090);
      await settle(page);
      await audit(page, `${tag} side menu`);
      await page.click('#btn-notif-settings');
      await settle(page);
      await audit(page, `${tag} side menu with a toast`);
      await page.keyboard.press('Escape');

      await page.evaluate(() => { localStorage.setItem('tasks', '[]'); });
      await syncTasks(page);
      await settle(page);
      await audit(page, `${tag} empty state`);
      await context.close();
    }
    // Phone width: different layout, same colours
    const { context, page } = await setup({ lang, theme: 'light', viewport: { width: 375, height: 1500 } });
    await page.click('#btn-filter');
    await settle(page);
    await audit(page, `${lang} light 375px list`);
    await context.close();
  }
}

// ── 3. State indicators and focus rings reach 3:1 ──
if (run('indicators')) {
  for (const theme of ['light', 'dark']) {
    const { context, page } = await setup({ theme });
    await page.click('#btn-select');
    await rowFor(page, 'Weekly team meeting').locator('.task-name').click();
    await page.click('#btn-filter');
    await page.mouse.move(5, 890);
    await settle(page);
    const r = await page.evaluate(new Function(COLOR_LIB + String.raw`
      const cs = (s, p) => getComputedStyle(document.querySelector(s), p);
      const canvas = parse(getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim().replace(/^#(..)(..)(..)$/, (m, a, b, c) => 'rgb(' + parseInt(a, 16) + ',' + parseInt(b, 16) + ',' + parseInt(c, 16) + ')'));
      const surface = parse(cs('.task-row').backgroundColor);
      const edge = s => parse(cs(s).boxShadow.match(/(rgb|color)\([^)]*\)/)[0]);
      const box = document.querySelector('.task-checkbox:not(:checked):not(:disabled)');
      const checked = document.querySelector('.task-checkbox:checked');
      const track = parse(cs('.progress').backgroundColor);
      return {
        selectedOutline: ratio(parse(cs('.task-row.selected').outlineColor), canvas),
        checkboxBorder: ratio(parse(getComputedStyle(box).borderTopColor), surface),
        checkedFill: ratio(parse(getComputedStyle(checked).backgroundColor), surface),
        checkedTick: ratio(parse(getComputedStyle(checked, '::before').backgroundColor), parse(getComputedStyle(checked).backgroundColor)),
        overdueBarOnCard: ratio(parse(cs('.task-row.overdue').borderInlineStartColor), surface),
        overdueBarOnPage: ratio(parse(cs('.task-row.overdue').borderInlineStartColor), canvas),
        priorityBar: ratio(parse(cs('.priority-medium span').backgroundColor), surface),
        activeFilterEdge: ratio(edge('.filter-btn.active'), parse(cs('.status-filter').backgroundColor)),
        activeSortEdge: ratio(edge('[data-sort][aria-pressed="true"]'), parse(getComputedStyle(document.querySelector('[data-sort]').parentElement).backgroundColor)),
        progressFill: ratio(parse(cs('.progress-bar').backgroundColor), over(track, behind(document.querySelector('.stats')))),
        selectBorder: ratio(parse(cs('#filter-label').borderTopColor), canvas),
      };
    `));
    const low = Object.entries(r).filter(([, v]) => v < 3);
    check(`${theme}: list indicators >= 3:1 (selection, checkbox, overdue bar, priority, active filter and sort, progress, select border)`, low.length === 0, JSON.stringify(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, +v.toFixed(2)]))));

    await page.click('#btn-add');
    await page.click('[data-quick-date="tomorrow"]');
    await page.click('#btn-calendar');
    await page.mouse.move(5, 5);
    await settle(page);
    const m = await page.evaluate(new Function(COLOR_LIB + String.raw`
      const cs = (s, p) => getComputedStyle(document.querySelector(s), p);
      const surface = parse(cs('.modal').backgroundColor);
      const edge = s => parse(cs(s).boxShadow.match(/(rgb|color)\([^)]*\)/)[0]);
      return {
        pressedChip: ratio(parse(cs('.chip[aria-pressed="true"]').borderTopColor), surface),
        ampmEdge: ratio(edge('.ampm-btn[aria-pressed="true"]'), parse(cs('.ampm').backgroundColor)),
        calSelectedEdge: ratio(edge('.cal-day[aria-pressed="true"]'), surface),
        calToday: ratio(edge('.cal-day[aria-current="date"]'), surface),
        inputBorder: ratio(parse(cs('#input-name').borderTopColor), surface),
        inputBorderOnField: ratio(parse(cs('#input-name').borderTopColor), parse(cs('#input-name').backgroundColor)),
      };
    `));
    const lowM = Object.entries(m).filter(([, v]) => v < 3);
    check(`${theme}: dialog indicators >= 3:1 (quick chip, AM/PM, calendar day, today, field borders)`, lowM.length === 0, JSON.stringify(Object.fromEntries(Object.entries(m).map(([k, v]) => [k, +v.toFixed(2)]))));
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await settle(page);

    await page.click('#btn-menu');
    await settle(page);
    const toggle = async () => page.evaluate(new Function(COLOR_LIB + String.raw`
      const slider = document.querySelector('.pref-row:has(#pref-notifications) .toggle .toggle-slider');
      const surface = parse(getComputedStyle(document.querySelector('.aside')).backgroundColor);
      const track = parse(getComputedStyle(slider).backgroundColor);
      return { track: ratio(track, surface), knob: ratio(parse(getComputedStyle(slider, '::before').backgroundColor), track) };
    `));
    const off = await toggle();
    await page.evaluate(() => { const i = document.getElementById('pref-notifications'); i.checked = true; });
    await page.waitForTimeout(400);
    const on = await toggle();
    await page.evaluate(() => { document.getElementById('pref-notifications').checked = false; });
    check(`${theme}: toggle off and on >= 3:1 (track and knob)`, [off.track, off.knob, on.track, on.knob].every(v => v >= 3), JSON.stringify({ off, on }));
    await page.keyboard.press('Escape');
    await settle(page);

    // Focus rings: Tab through the page, the dialog and the menu
    const rings = [];
    const ringOf = () => page.evaluate(new Function(COLOR_LIB + String.raw`
      let el = document.activeElement;
      if (!el || el === document.body) return null;
      if (el.id === 'search-input') el = el.closest('.search-bar');
      if (el.matches('.toggle input')) el = el.nextElementSibling;
      // A card's name button rings the whole card
      if (el.matches('.task-name')) el = el.closest('.task-row');
      const c = getComputedStyle(el);
      const color = parse(c.outlineColor);
      const next = behind(el.parentElement) || parse(getComputedStyle(document.body).backgroundColor);
      return { id: el.id || el.className, style: c.outlineStyle, width: parseFloat(c.outlineWidth), ratio: color[3] === 0 ? 0 : ratio(color, next) };
    `));
    await page.click('#btn-search');
    await page.mouse.move(5, 890);
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press('Shift');
    for (let i = 0; i < 26; i++) { await page.keyboard.press('Tab'); await page.waitForTimeout(230); rings.push(await ringOf()); }
    await page.click('#btn-add');
    await page.keyboard.press('Shift');
    for (let i = 0; i < 20; i++) { await page.keyboard.press('Tab'); await page.waitForTimeout(230); rings.push(await ringOf()); }
    await page.keyboard.press('Escape');
    await page.click('#btn-menu');
    await page.keyboard.press('Shift');
    for (let i = 0; i < 9; i++) { await page.keyboard.press('Tab'); await page.waitForTimeout(230); rings.push(await ringOf()); }
    const stops = rings.filter(Boolean);
    const bad = stops.filter(x => x.style !== 'solid' || x.width < 2 || x.ratio < 3);
    check(`${theme}: focus ring >= 3:1 on ${stops.length} keyboard stops (page, dialog, menu)`, bad.length === 0 && stops.length > 30, JSON.stringify(bad.slice(0, 5)));
    await context.close();
  }
}

// ── 4. Every kind of element reacts to hover, focus and press ──
const SIG = sel => {
  const el = document.querySelector(sel);
  const pick = (e, p) => {
    if (!e) return '';
    const c = getComputedStyle(e, p);
    return [c.transform, c.boxShadow, c.backgroundColor, c.borderTopColor, c.color, c.outlineColor, c.outlineOffset, c.animationName, c.opacity, c.width].join('|');
  };
  return [pick(el), pick(el, '::after'), pick(el, '::before'), pick(el.querySelector('svg')), pick(el.querySelector('kbd')),
    pick(el.querySelector('.toggle-slider')), pick(el.closest('.search-bar'))].join('#');
};

async function react(page, sel, kind) {
  const target = page.locator(sel).first();
  await target.scrollIntoViewIfNeeded();
  await page.mouse.move(2, 2);
  await page.waitForTimeout(700);
  const rest = await page.evaluate(SIG, sel);
  const cursor = await page.$eval(sel, el => getComputedStyle(el).cursor);
  await target.hover();
  await page.waitForTimeout(650);
  const hover = await page.evaluate(SIG, sel);
  const out = { hover: hover !== rest };
  if (kind === 'static') {
    out.cursor = cursor !== 'pointer';
    return out;
  }
  // Press, then release over a plain title in the same panel: the click
  // goes to their common ancestor, which does nothing
  await page.mouse.down();
  await page.waitForTimeout(150);
  const press = await page.evaluate(SIG, sel);
  out.press = press !== hover;
  const release = await page.$eval(sel, el => el.closest('.calendar') ? '#cal-title' : el.closest('.modal') ? '#modal-title'
    : el.closest('.aside') ? '.aside-title' : el.closest('.toast') ? '#toast-message' : '.app-title');
  const spot = await page.locator(release).boundingBox();
  await page.mouse.move(spot.x + 2, spot.y + spot.height / 2);
  await page.mouse.up();
  await page.waitForTimeout(200);
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.waitForTimeout(400);
  const before = await page.evaluate(SIG, sel);
  await page.keyboard.press('Shift');
  // A card shows focus while its checkbox has it; the toggle through its input
  await page.evaluate(s => document.querySelector(s.endsWith('.toggle') ? s + ' input' : s.startsWith('.task-row') ? s + ' .task-checkbox' : s).focus(), sel);
  await page.waitForTimeout(300);
  const focus = await page.evaluate(SIG, sel);
  out.focus = focus !== before;
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  return out;
}

if (run('interact')) {
  const { context, page } = await setup({ viewport: { width: 1280, height: 1000 } });
  const report = [];
  const run1 = async (sel, kind = 'button') => {
    const r = await react(page, sel, kind);
    const ok = Object.values(r).every(Boolean);
    if (!ok) report.push(`${sel} ${JSON.stringify(r)}`);
    return ok;
  };
  await page.click('#btn-filter');
  await page.click('#btn-search');
  await page.fill('#search-input', 'a');
  const list = [
    ['#btn-add'], ['.task-more'], ['#btn-lang'], ['#btn-filter'], ['#btn-search'], ['#btn-menu'],
    ['.filter-btn[data-filter="active"]'], ['[data-sort="priority"]'], ['#filter-label'], ['#filter-priority'],
    ['.task-row:not(.selected):not(.overdue):not(.completed)'], ['.task-checkbox:not(:disabled):not(:checked)'],
    ['#search-input', 'input'], ['#btn-clear-search'], ['#btn-close-search'],
    ['.group-header', 'static'], ['.stats', 'static'], ['#btn-select'],
  ];
  let passed = 0;
  for (const [sel, kind] of list) passed += await run1(sel, kind);
  check(`list: ${passed}/${list.length} kinds react to hover, press and keyboard focus (cards and headers: hover only, normal cursor)`, passed === list.length, report.join(' | '));
  await page.evaluate(() => setSelectMode(false));

  report.length = 0;
  await page.click('#btn-add');
  await page.click('[data-quick-time="09:00"]');
  const modal = [
    ['#input-name', 'input'], ['#input-date', 'input'], ['#btn-calendar'], ['.chip[data-quick-date="tomorrow"]'],
    ['.ampm-btn[aria-pressed="false"]'], ['#input-label'], ['#btn-cancel'], ['#btn-save'], ['#btn-close-modal'],
    ['#deadline-warning', 'static'],
  ];
  passed = 0;
  for (const [sel, kind] of modal) passed += await run1(sel, kind);
  await page.click('#btn-calendar');
  for (const sel of ['.cal-day:not([aria-pressed="true"])', '#cal-next']) {
    const r = await react(page, sel, 'button');
    delete r.focus; // focus moves the calendar's roving tab stop; checked in the indicators step
    if (Object.values(r).every(Boolean)) passed++; else report.push(`${sel} ${JSON.stringify(r)}`);
  }
  check(`dialog: ${passed}/${modal.length + 2} kinds react (fields, buttons, chips, AM/PM, calendar days, info box)`, passed === modal.length + 2, report.join(' | '));
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  report.length = 0;
  await page.click('#btn-menu');
  const aside = [['.pref-row', 'static'], ['#pref-theme'], ['.pref-row:has(#pref-notifications) .toggle'], ['#btn-export'], ['#btn-restore'], ['#btn-close-aside'], ['.shortcut-row', 'static']];
  passed = 0;
  for (const [sel, kind] of aside) passed += await run1(sel, kind);
  check(`side menu: ${passed}/${aside.length} kinds react (rows, select, toggle, buttons)`, passed === aside.length, report.join(' | '));
  await page.keyboard.press('Escape');

  report.length = 0;
  await rowFor(page, 'Call the bank').locator('.task-more').click();
  passed = await run1('.task-menu-item[data-action="duplicate"]');
  await page.keyboard.press('Escape');
  check('card menu items react', passed === true, report.join(' | '));

  report.length = 0;
  await page.click('#btn-select');
  await page.waitForTimeout(350);
  const off = await page.evaluate(() => { const c = getComputedStyle(document.getElementById('btn-select-delete')); return { opacity: c.opacity, cursor: c.cursor }; });
  await rowFor(page, 'Call the bank').locator('.task-name').click();
  passed = await run1('#btn-select-complete') + await run1('#btn-select-cancel');
  check('select bar buttons react', passed === 2, report.join(' | '));

  report.length = 0;
  await page.click('#btn-select-delete');
  passed = await run1('#toast-action');
  check('toast button reacts', passed === true, report.join(' | '));
  await page.click('#toast-action');
  // Out of Select mode, search closed (already, if its button's own test closed it)
  await page.evaluate(() => { setSelectMode(false); document.getElementById('btn-close-search').click(); });

  const disabled = await page.evaluate(off => {
    const locked = document.querySelector('.task-checkbox:disabled:not(:checked)');
    const open = document.querySelector('.task-checkbox:not(:disabled)');
    return { ...off, lockedBg: getComputedStyle(locked).backgroundColor, openBg: getComputedStyle(open).backgroundColor, lockedCursor: getComputedStyle(locked).cursor };
  }, off);
  check('disabled states visible (dimmed buttons, locked checkbox looks different)', disabled.opacity === '0.45' && disabled.cursor === 'not-allowed' && disabled.lockedBg !== disabled.openBg && disabled.lockedCursor === 'not-allowed', JSON.stringify(disabled));

  await page.evaluate(() => { localStorage.setItem('tasks', '[]'); });
  await syncTasks(page);
  report.length = 0;
  passed = await run1('#empty-state', 'static');
  check('empty state reacts on hover with the normal cursor', passed === true, report.join(' | '));

  // Tap targets
  await page.evaluate(s => localStorage.setItem('tasks', JSON.stringify(s)), SEED);
  await syncTasks(page);
  await page.setViewportSize({ width: 375, height: 800 });
  await page.click('#btn-add');
  await page.click('#btn-calendar');
  await page.waitForTimeout(400);
  const small = await page.evaluate(() => [...document.querySelectorAll('button, select, input[type="text"], .task-checkbox, .toggle')]
    .filter(el => el.checkVisibility() && !el.closest('.calendar-grid thead'))
    .map(el => {
      // The whole card opens the task, so a card's name is measured as the card
      const r = (el.matches('.task-name') ? el.closest('.task-row') : el).getBoundingClientRect();
      // the checkbox's tap area is widened by ::after
      const extra = el.classList.contains('task-checkbox') ? 22 : 0;
      return { id: el.id || el.className, w: Math.round(r.width + extra), h: Math.round(r.height + extra) };
    })
    .filter(x => x.w < 44 || x.h < 44));
  check('375px: every visible button, field, checkbox and toggle is at least 44px', small.length === 0, JSON.stringify(small.slice(0, 6)));
  await context.close();
}

// ── 5. The background moves on its own, and stops ──
// Share of pixels that changed visibly; with mean: the average change per pixel
function diff(a, b, area, mean = false) {
  const A = PNG.sync.read(a), B = PNG.sync.read(b);
  let changed = 0, total = 0, sum = 0;
  for (let y = area.y; y < area.y + area.h; y++) {
    for (let x = area.x; x < area.x + area.w; x++) {
      const i = (y * A.width + x) * 4;
      const d = Math.max(Math.abs(A.data[i] - B.data[i]), Math.abs(A.data[i + 1] - B.data[i + 1]), Math.abs(A.data[i + 2] - B.data[i + 2]));
      if (d >= 6) changed++;
      sum += d;
      total++;
    }
  }
  return mean ? sum / total : changed / total;
}

// Content hidden, so only the background is compared
// (a constructed stylesheet: the page's policy allows no style elements)
const hideContent = page => page.evaluate(() => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync('.header > *, .stats, .main > * { visibility: hidden !important; }');
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
});

if (run('motion')) {
  for (const [theme, w, h] of [['light', 1280, 900], ['dark', 375, 800]]) {
    const { context, page } = await setup({ theme, viewport: { width: w, height: h }, clock: false });
    await hideContent(page);
    // The band from under the header to the bottom of its waves
    const band = await page.evaluate(() => {
      const head = document.querySelector('.header').getBoundingClientRect(), waves = document.querySelector('.waves').getBoundingClientRect();
      return { y: Math.round(head.bottom), h: Math.round(waves.bottom - head.bottom) };
    });
    const a = await page.screenshot();
    await page.waitForTimeout(3000);
    const b = await page.screenshot();
    const top = diff(a, b, { x: 0, y: band.y, w, h: band.h });
    const pageArea = diff(a, b, { x: 0, y: band.y + band.h, w, h: h - band.y - band.h });
    check(`${theme} ${w}px: background visibly moves within 3 s (top band ${(top * 100).toFixed(0)}% of pixels changed, page ${(pageArea * 100).toFixed(0)}%)`, top > 0.15 && pageArea > 0.15, '');
    const topMean = diff(a, b, { x: 0, y: band.y, w, h: band.h }, true);
    const pageMean = diff(a, b, { x: 0, y: band.y + band.h, w, h: h - band.y - band.h }, true);
    check(`${theme} ${w}px: the top band moves more than the page (average change ${topMean.toFixed(1)} vs ${pageMean.toFixed(1)} levels)`, topMean > pageMean);

    const kinds = await page.evaluate(() => {
      const anims = document.getAnimations().filter(a => a.effect.getComputedTiming().iterations === Infinity);
      const props = new Set();
      anims.forEach(a => a.effect.getKeyframes().forEach(k => Object.keys(k).forEach(p => props.add(p))));
      ['offset', 'easing', 'composite', 'computedOffset'].forEach(p => props.delete(p));
      const blurred = [...document.querySelectorAll('.backdrop *, .hero-art *, .waves *')].some(el => getComputedStyle(el).filter !== 'none');
      return { count: anims.length, props: [...props], blurred };
    });
    check(`${theme}: ${kinds.count} looping animations use only transform and opacity, no blur filters`, kinds.count >= 14 && kinds.props.every(p => ['transform', 'opacity'].includes(p)) && !kinds.blurred, JSON.stringify(kinds));

    // A hidden tab pauses everything
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForTimeout(300);
    const c = await page.screenshot();
    await page.waitForTimeout(2500);
    const d = await page.screenshot();
    const paused = await page.evaluate(() => document.getAnimations().filter(a => a.effect.getComputedTiming().iterations === Infinity).every(a => a.playState === 'paused'));
    check(`${theme}: hidden tab pauses the background`, paused && diff(c, d, { x: 0, y: 0, w, h }) === 0, String(diff(c, d, { x: 0, y: 0, w, h })));
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForTimeout(300);
    const e = await page.screenshot();
    await page.waitForTimeout(1500);
    const f = await page.screenshot();
    check(`${theme}: it moves again when the tab is back`, diff(e, f, { x: 0, y: 0, w, h }) > 0.05);
    await context.close();
  }

  const { context, page } = await setup({ clock: false, reducedMotion: 'reduce' });
  await hideContent(page);
  const a = await page.screenshot();
  await page.waitForTimeout(3000);
  const b = await page.screenshot();
  const still = diff(a, b, { x: 0, y: 0, w: 1280, h: 900 });
  const anims = await page.evaluate(() => document.getAnimations().length);
  check('reduced motion: background completely still, no animations at all', still === 0 && anims === 0, `${still} ${anims}`);
  await page.evaluate(() => { document.adoptedStyleSheets = []; });
  await page.click('#btn-select');
  await rowFor(page, 'Call the bank').locator('.task-name').click();
  await page.click('#btn-select-delete');
  const instant = await page.evaluate(() => ({ anims: document.getAnimations().length, toast: getComputedStyle(document.getElementById('toast')).opacity }));
  await page.click('#btn-menu');
  const menu = await page.evaluate(() => getComputedStyle(document.getElementById('aside-panel')).transform);
  check('reduced motion: delete, toast and menu change instantly', instant.anims === 0 && instant.toast === '1' && menu === 'none', JSON.stringify({ instant, menu }));
  await context.close();
}

// ── 6. Entrance animations: first load and new tasks only ──
if (run('entrance')) {
  const context = await browser.newContext({ viewport: { width: 375, height: 600 }, timezoneId: 'Europe/London' });
  await context.addInitScript(() => { try { if (localStorage.getItem('tour') === null) localStorage.setItem('tour', 'done'); } catch {} });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  // Records Web Animations calls, including the ones on the fading copies
  // in the closed shadow root, which document.getAnimations() cannot see
  await page.addInitScript(() => {
    const animate = Element.prototype.animate;
    window.__calls = [];
    Element.prototype.animate = function (frames, options) {
      const a = animate.call(this, frames, options);
      window.__calls.push({ id: options && options.id, el: this, a });
      return a;
    };
  });
  await page.clock.install({ time: NOW });
  await page.goto(BASE);
  await page.evaluate(s => { localStorage.clear(); localStorage.setItem('tasks', JSON.stringify(s)); localStorage.setItem('lang', 'en'); }, SEED);
  await page.reload();
  await page.waitForSelector('.task-row');
  const rising = () => page.evaluate(() => document.getAnimations().filter(a => a.animationName === 'rise-in').length);
  const firstLoad = await rising();
  const rows = await page.$$eval('.task-row, .group-header', els => els.length);
  check('first load: every card and group header rises in', firstLoad === rows, `${firstLoad} of ${rows}`);
  const staggered = await page.evaluate(() => [...document.querySelectorAll('.task-row')].map(r => parseFloat(getComputedStyle(r).animationDelay)));
  check('first load: staggered', staggered.every((d, i) => i === 0 || d > staggered[i - 1]), staggered.join(','));
  await settle(page);

  const none = async label => {
    await page.waitForTimeout(50);
    const n = await rising();
    const cls = await page.$$eval('.enter', els => els.length);
    check(`no entrance replay: ${label}`, n === 0 && cls === 0, `${n} animations, ${cls} .enter`);
    await settle(page);
  };
  await page.evaluate(() => window.scrollTo(0, 350));
  const marked = await page.evaluate(() => { const r = document.querySelector('.task-row'); r.__mark = 1; return r.dataset.id; });
  await page.clock.runFor(30000);
  await none('30 second refresh');
  check('30 second refresh keeps the rows themselves', await page.evaluate(id => document.querySelector(`[data-id="${id}"]`).__mark === 1, marked));
  // A task crossing its deadline (16:30) redraws the list
  const groupsBefore = await page.$$eval('.group-header', els => els.map(e => e.textContent).join());
  await page.clock.runFor(3 * 3600000);
  const groupsAfter = await page.$$eval('.group-header', els => els.map(e => e.textContent).join());
  check('the refresh after a deadline redraws the list', groupsBefore !== groupsAfter, `${groupsBefore} / ${groupsAfter}`);
  await none('refresh that moves a task to Overdue (list redrawn)');
  await page.evaluate(() => window.scrollTo(0, 350));
  await page.evaluate(() => document.getElementById('btn-select').click());
  await page.locator('.task-row').nth(2).locator('.task-name').click();
  await none('selecting a task');
  const keep = await page.evaluate(() => ({ y: window.scrollY, sel: [...document.querySelectorAll('.task-row.selected')].map(r => r.dataset.id) }));
  await page.click('#btn-filter');
  await page.click('.filter-btn[data-filter="active"]');
  await none('filtering by status');
  await page.click('.filter-btn[data-filter="all"]');
  await page.selectOption('#filter-priority', 'low');
  await page.selectOption('#filter-priority', 'all');
  await none('label/priority filters');
  await page.click('[data-sort="priority"]');
  await page.click('[data-sort="deadline"]');
  await none('sorting');
  await page.click('#btn-lang');
  await page.click('#btn-lang');
  await none('language switch');
  // A search that still shows the selected task (hidden ones leave the selection, as before)
  const selName = await page.$eval('.task-row.selected .task-name', el => el.textContent);
  await page.click('#btn-search');
  await page.fill('#search-input', selName.slice(0, 3));
  await page.fill('#search-input', '');
  await page.click('#btn-close-search');
  await none('search');
  const after = await page.evaluate(() => ({ y: window.scrollY, sel: [...document.querySelectorAll('.task-row.selected')].map(r => r.dataset.id) }));
  check('selection kept through filters, sort, language and search', JSON.stringify(after.sel) === JSON.stringify(keep.sel) && keep.sel.length === 1, JSON.stringify({ keep, after }));
  // Clicked from script, so Playwright does not scroll the chip into view first
  await page.evaluate(() => window.scrollTo(0, 300));
  // Kept at 300, or at the bottom when a filter makes the page shorter than that
  const scrolls = await page.evaluate(() => {
    const ys = [];
    const note = () => ys.push(window.scrollY === Math.min(300, document.documentElement.scrollHeight - window.innerHeight) ? 'ok' : window.scrollY);
    for (const f of ['active', 'all']) { document.querySelector(`.filter-btn[data-filter="${f}"]`).click(); note(); }
    document.querySelector('[data-sort="priority"]').click(); note();
    document.querySelector('[data-sort="deadline"]').click(); note();
    document.querySelectorAll('.task-row .task-name')[1].click(); note();
    document.querySelectorAll('.task-row .task-name')[1].click(); note();
    return ys;
  });
  check('scroll position kept when the list is redrawn (filter, sort, selection)', scrolls.every(y => y === 'ok'), scrolls.join(','));
  await page.evaluate(() => document.getElementById('btn-select-cancel').click());
  await rowFor(page, 'Book doctor appointment').locator('.task-checkbox').check();
  await page.waitForTimeout(50);
  const tick = await page.evaluate(() => ({ rise: document.getAnimations().filter(a => a.animationName === 'rise-in').length, pop: document.getAnimations().filter(a => a.animationName === 'pop').length }));
  check('ticking a box: the box pops, nothing rises in', tick.rise === 0 && tick.pop >= 1, JSON.stringify(tick));
  await settle(page);

  await page.click('#btn-add');
  await page.fill('#input-name', 'Brand new');
  await page.click('#btn-save');
  await page.waitForTimeout(50);
  const added = await page.evaluate(() => document.getAnimations().filter(a => a.animationName === 'rise-in').map(a => a.effect.target.textContent.includes('Brand new')));
  check('a new task (and only it) rises in', added.length === 1 && added[0], JSON.stringify(added));
  await settle(page);

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.setViewportSize({ width: 1000, height: 900 });
  const before = await page.$$eval('.task-row', els => els.length);
  await page.click('#btn-select');
  await page.locator('.task-row').nth(0).locator('.task-name').click();
  await page.locator('.task-row').nth(1).locator('.task-name').click();
  await page.click('#btn-select-delete');
  const del = await page.evaluate(() => ({
    rows: document.querySelectorAll('.task-row').length,
    names: document.querySelectorAll('.task-name').length,
    out: window.__calls.filter(c => c.id === 'row-out' && c.a.playState === 'running').length,
    slide: window.__calls.filter(c => !c.id && c.el.matches('.task-row, .group-header') && c.a.playState === 'running').length,
  }));
  check('deleting two tasks: they fade out at once, the rest slide up, and they are gone from the list straight away', del.rows === before - 2 && del.names === before - 2 && del.out === 2 && del.slide >= 1, JSON.stringify(del));
  await page.waitForTimeout(500);
  check('the fading copies are removed afterwards', await page.evaluate(() => window.__calls.filter(c => c.id === 'row-out').every(c => c.a.playState === 'finished' && !c.el.isConnected)));
  await page.click('#toast-action');
  await page.waitForTimeout(50);
  check('undo brings both back with the entrance animation', await rising() === 2);
  await context.close();
}

// ── 7. Sliding indicators move from the start side, mirrored in Arabic ──
if (run('slide')) {
  for (const lang of ['en', 'ar']) {
    const { context, page } = await setup({ lang, clock: false });
    await page.click('#btn-filter');
    await page.waitForTimeout(400);
    const pill = (group) => page.evaluate(g => {
      const el = document.querySelector(g);
      const tx = new DOMMatrix(getComputedStyle(el, '::before').transform).m41;
      const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
      const w = parseFloat(getComputedStyle(el, '::before').width);
      const rtl = document.documentElement.dir === 'rtl';
      const start = rtl ? r.right - parseFloat(cs.borderRightWidth) + tx : r.left + parseFloat(cs.borderLeftWidth) + tx;
      const left = rtl ? start - w : start;
      const a = el.querySelector('.active, [aria-pressed="true"]').getBoundingClientRect();
      return { tx, left, right: left + w, aLeft: a.left, aRight: a.right };
    }, group);
    const slide = async (group, from, to, label) => {
      await page.click(from);
      await page.waitForTimeout(500);
      const p0 = await pill(group);
      await page.click(to);
      await page.waitForTimeout(110);
      const mid = await pill(group);
      await page.waitForTimeout(500);
      const end = await pill(group);
      const sign = lang === 'ar' ? -1 : 1;
      const way = Math.sign(end.tx - p0.tx) === sign && (mid.tx - p0.tx) * sign > 0 && (end.tx - mid.tx) * sign > 0;
      const lands = Math.abs(end.left - end.aLeft) < 1.5 && Math.abs(end.right - end.aRight) < 1.5;
      check(`${lang}: ${label} pill slides ${lang === 'ar' ? 'left (mirrored)' : 'right'} through the middle and lands on the item`, way && lands, JSON.stringify({ p0: p0.tx, mid: mid.tx, end }));
    };
    await slide('.status-filter', '.filter-btn[data-filter="all"]', '.filter-btn[data-filter="completed"]', 'status filter');
    await slide('.sort-control .segmented', '[data-sort="deadline"]', '[data-sort="priority"]', 'sort');
    await page.click('#btn-add');
    await page.waitForTimeout(400);
    await slide('.ampm', '[data-period="AM"]', '[data-period="PM"]', 'AM/PM');
    await page.keyboard.press('Escape');
    // After a language switch the pill sits on the same item, on the mirrored side
    await page.click('#btn-lang');
    await page.waitForTimeout(600);
    const sw = await pill('.status-filter');
    check(`${lang}: after switching language the pill is on the active item`, Math.abs(sw.left - sw.aLeft) < 1.5 && Math.abs(sw.right - sw.aRight) < 1.5, JSON.stringify(sw));
    // Progress bar and shine also start from the start side
    const grow = await page.evaluate(() => {
      const bar = document.getElementById('progress-bar').getBoundingClientRect(), track = document.getElementById('progress').getBoundingClientRect();
      const rtl = document.documentElement.dir === 'rtl';
      return rtl ? Math.abs(bar.right - track.right) < 1 : Math.abs(bar.left - track.left) < 1;
    });
    check(`${lang === 'ar' ? 'en' : 'ar'} (switched): progress grows from the start side`, grow);
    await context.close();
  }
}

// ── 8. No layout shift ──
if (run('cls')) {
  for (const [lang, theme, w] of [['en', 'light', 375], ['ar', 'dark', 1280]]) {
    const context = await browser.newContext({ viewport: { width: w, height: 800 }, timezoneId: 'Europe/London' });
    await context.addInitScript(() => { try { if (localStorage.getItem('tour') === null) localStorage.setItem('tour', 'done'); } catch {} });
    const page = await context.newPage();
    await page.addInitScript(() => {
      window.__shifts = [];
      new PerformanceObserver(list => list.getEntries().forEach(e => { if (!e.hadRecentInput) window.__shifts.push(e.value); })).observe({ type: 'layout-shift', buffered: true });
    });
    await page.goto(BASE);
    await page.evaluate(([s, lang, theme]) => { localStorage.clear(); localStorage.setItem('tasks', JSON.stringify(s)); localStorage.setItem('lang', lang); localStorage.setItem('theme', theme); }, [SEED, lang, theme]);
    await page.reload();
    await page.waitForTimeout(3000);
    const load = await page.evaluate(() => window.__shifts.reduce((a, b) => a + b, 0));
    // Hover everything that reacts and compare layout positions (transforms aside)
    const layout = () => page.evaluate(() => [...document.querySelectorAll('.task-row, .group-header, .stats, .header, .list-toolbar')].map(e => `${e.offsetTop},${e.offsetLeft},${e.offsetWidth},${e.offsetHeight}`).join(';'));
    const base = await layout();
    for (const sel of ['#btn-add', '#btn-lang', '#btn-menu', '.task-row', '.task-checkbox', '.group-header', '.stats', '[data-sort="priority"]']) {
      await page.hover(sel, { force: true });
      await page.waitForTimeout(250);
    }
    await page.mouse.move(1, 790);
    await page.waitForTimeout(400);
    const hovered = await layout();
    const total = await page.evaluate(() => window.__shifts.reduce((a, b) => a + b, 0));
    check(`${lang} ${theme} ${w}px: no layout shift on load (CLS ${load.toFixed(4)}) or from hover effects`, load < 0.01 && total < 0.01 && hovered === base, `load ${load} total ${total}`);
    await context.close();
  }
}

// ── 9. Accent only on the agreed elements ──
if (run('accent')) {
  for (const theme of ['light', 'dark']) {
    const { context, page } = await setup({ theme });
    await page.click('#btn-select');
    await rowFor(page, 'Weekly team meeting').locator('.task-name').click();
    await page.click('#btn-filter');
    await page.click('#btn-add');
    await page.click('#btn-calendar');
    await page.mouse.move(2, 2);
    await settle(page);
    const found = await page.evaluate(() => {
      const yellow = c => /^rgb\(255, 212, 59\)$|^color\(srgb 1 0\.83\d* 0\.23\d*\)$/.test(c);
      const out = [];
      document.querySelectorAll('body *').forEach(el => {
        if (!el.checkVisibility() || el.closest('.backdrop, .hero-art, .waves')) return;
        const c = getComputedStyle(el);
        const props = ['backgroundColor', 'color', 'borderTopColor', 'outlineColor', 'fill', 'stroke'].filter(p => yellow(c[p]) && !(p === 'outlineColor' && c.outlineStyle === 'none'));
        if (props.length) out.push(`${el.id ? '#' + el.id : el.tagName.toLowerCase() + '.' + [...el.classList].join('.')}:${props.join('+')}`);
      });
      return out;
    });
    const allowed = /^(#btn-add|#btn-save|#progress-bar|#stats-percent|button\.seg-btn\.filter-btn\.active|button\.seg-btn:|button\.cal-day:)/;
    const extra = found.filter(f => !allowed.test(f) || (f.startsWith('button.seg-btn:') && !f.includes('backgroundColor')));
    // The sort item is the only pressed seg-btn outside AM/PM, which uses the main colour
    const sortOk = await page.evaluate(() => getComputedStyle(document.querySelector('[data-sort][aria-pressed="true"]')).backgroundColor);
    check(`${theme}: accent only on Add, Save, active filter and sort, progress and its number, selected calendar day`, extra.length === 0 && found.length >= 6, `${found.join(' ')} ${extra.length ? 'EXTRA ' + extra.join(' ') : ''} sort:${sortOk}`);
    const textOnLight = await page.evaluate(new Function(COLOR_LIB + String.raw`
      return [...document.querySelectorAll('body *')].filter(el => el.checkVisibility() && /^rgb\(255, 212, 59\)$/.test(getComputedStyle(el).color))
        .map(el => ({ id: el.id, bgLum: lum(behind(el)) }));
    `));
    check(`${theme}: yellow text only on the purple`, textOnLight.every(x => x.id === 'stats-percent' && x.bgLum < 0.1), JSON.stringify(textOnLight));
    const halo = await page.$eval('.task-row.selected', el => getComputedStyle(el).boxShadow);
    check(`${theme}: selected task has a main-colour outline and a yellow halo`, /255, 212, 59|srgb 1 0\.83/.test(halo), halo);
    await context.close();
  }
}

check('no console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
console.log(`\n${results.filter(r => r.startsWith('FAIL')).length} failed of ${results.length}`);
await browser.close();
