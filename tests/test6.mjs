import { chromium } from './lib.mjs';
import { calm } from './lib.mjs';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const BASE = process.env.BASE || 'http://localhost:8765/TaskManager-app/';
// What a change in another tab sends the page (it replaced the Reload button)
const syncTasks = page => page.evaluate(() => window.dispatchEvent(new StorageEvent('storage', { key: 'tasks', newValue: localStorage.getItem('tasks') })));
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out');
fs.mkdirSync(OUT, { recursive: true });
const STEPS = (process.argv[2] || 'all').split(',');
const run = s => STEPS.includes('all') || STEPS.includes(s);
const results = [];
// Prints each result as it happens, so a crash never hides the ones before it
const printResult = line => { results.push(line); console.log(line); };
process.on('exit', code => { if (code) console.log(`CRASH  exit code ${code} after ${results.length} results`); });
const check = (name, ok, extra = '') => printResult(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra !== '' ? '  -> ' + extra : ''}`);
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const errors = [];
const SAT = '2026-10-17T14:20:00+01:00';
const browser = await chromium.launch({ channel: 'chrome', headless: true });

const SEED = [
  { id: '1760000000000', name: 'تسليم تقرير المشروع', datetime: '2026-10-17T09:00', label: 'university', priority: 'high', completed: false },
  { id: '2', name: 'Weekly team meeting', datetime: '2026-10-17T16:30', label: 'work', priority: 'medium', completed: false },
  { id: '3', name: 'مراجعة Chapter 3 من كتاب الإحصاء', datetime: '2026-10-18T10:00', label: 'رياضة', priority: 'low', completed: false },
  { id: '4', name: 'حجز موعد الطبيب', datetime: '2026-10-20T11:15', label: 'health', priority: 'low', completed: false },
  { id: '5', name: 'شراء هدية', datetime: '2026-10-17T10:00', label: 'personal', priority: 'medium', completed: true },
  { id: '6', name: 'Gym', datetime: '2026-10-25T07:00', label: 'side hustle', priority: 'high', completed: false },
];
const USER_TEXTS = [...SEED.map(x => x.name), 'رياضة', 'side hustle', 'Side Hustle', 'Gym', 'abc'];

async function setup({ lang = 'ar', locale = 'en-GB', time = SAT, timezoneId = 'Europe/London', seed = SEED, viewport = { width: 1000, height: 900 }, store = {}, notify = false, saveLang = true } = {}) {
  const context = await browser.newContext({ timezoneId, locale, viewport, acceptDownloads: true });
  await context.addInitScript(() => { try { if (localStorage.getItem('tour') === null) localStorage.setItem('tour', 'done'); } catch {} });
  const page = await context.newPage();
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => { errors.push('dialog: ' + d.message()); d.dismiss(); });
  if (notify) {
    await page.addInitScript(() => {
      window.__notes = [];
      window.Notification = class {
        constructor(title, opts) { window.__notes.push({ title, ...opts }); }
        static permission = 'granted';
        static requestPermission() { return Promise.resolve('granted'); }
      };
    });
  }
  if (time) await page.clock.install({ time });
  await page.goto(BASE);
  await page.evaluate(([s, extra, lang, saveLang]) => {
    localStorage.clear();
    localStorage.setItem('tasks', JSON.stringify(s));
    if (saveLang) localStorage.setItem('lang', lang);
    Object.entries(extra).forEach(([k, v]) => localStorage.setItem(k, v));
  }, [seed, store, lang, saveLang]);
  await page.reload();
  await page.waitForSelector(seed.length ? '.task-row' : '#empty-state');
  return { context, page };
}

// Reports text in the wrong language: Latin letters in Arabic mode, Arabic
// letters in English mode. User text, key caps and elements marked with
// the other language (the language switches) are left out.
const scan = (page, lang, userTexts = USER_TEXTS) => page.evaluate(([lang, userTexts]) => {
  const bad = lang === 'ar' ? /[A-Za-z]/ : /[؀-ۿ]/;
  const strip = s => { let out = s.replace(/\(N\)/g, ''); for (const u of [...userTexts].sort((a, b) => b.length - a.length)) if (u) out = out.split(u).join(''); return out; };
  const foreign = el => { const holder = el.closest('[lang]'); return holder && holder !== document.documentElement && holder.getAttribute('lang') !== lang; };
  const skip = el => !el || el.closest('script, style, kbd') || foreign(el);
  const found = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (skip(node.parentElement)) continue;
    const text = strip(node.textContent).trim();
    if (text && bad.test(text)) found.push(`text "${text}" in ${node.parentElement.tagName.toLowerCase()}#${node.parentElement.id}`);
  }
  document.querySelectorAll('*').forEach(el => {
    if (skip(el)) return;
    for (const attr of ['title', 'placeholder', 'aria-label', 'abbr', 'alt']) {
      const v = el.getAttribute(attr);
      if (v && bad.test(strip(v))) found.push(`${attr} "${v}" on ${el.tagName.toLowerCase()}#${el.id}`);
    }
    if (['input-date', 'input-time'].includes(el.id) && bad.test(strip(el.value))) found.push(`value "${el.value}" #${el.id}`);
  });
  if (bad.test(document.title)) found.push(`document.title "${document.title}"`);
  return found;
}, [lang, userTexts]);

const toastText = page => page.$eval('#toast', el => el.classList.contains('active') ? el.textContent.replace(/\s+/g, ' ').trim() : '');
const fields = page => page.evaluate(() => ({
  date: document.getElementById('input-date').value,
  time: document.getElementById('input-time').value,
  period: [...document.querySelectorAll('.ampm-btn[aria-pressed="true"]')].map(b => b.dataset.period).join(),
  summary: document.getElementById('deadline-summary').textContent,
  error: document.getElementById('deadline-error').hidden ? '' : document.getElementById('deadline-error').textContent,
}));
const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('tasks')));
const rowFor = (page, name) => page.locator('.task-row', { hasText: name });
const groupsOf = page => page.$$eval('.group-header', els => els.map(e => e.firstChild.textContent.trim()));
// Sort control: the old <select> or the newer buttons
const sortTexts = page => page.$('#sort-select').then(s => s
  ? page.$$eval('#sort-select option', os => os.map(o => o.textContent))
  : page.$$eval('[data-sort]', bs => bs.map(b => b.textContent.trim())));
const setSort = async (page, v) => { if (await page.$('#sort-select')) await page.selectOption('#sort-select', v); else await page.click(`[data-sort="${v}"]`); };
// The page colour token: --canvas after the restyle, --bg before
const PAGE_VAR = "getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim() || getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()";

if (run('scan')) {
  for (const lang of ['ar', 'en']) {
    const { context, page } = await setup({ lang, notify: true, store: { notifications: 'true' } });
    const all = [];
    const add = async label => (await scan(page, lang)).forEach(f => all.push(`[${label}] ${f}`));
    await add('list');
    await page.click('#btn-filter');
    await page.click('#btn-search');
    await page.fill('#search-input', 'zzz');
    await add('empty filtered');
    await page.click('#btn-close-search');
    await page.click('#btn-select');
    await rowFor(page, 'Gym').locator('.task-name').click();
    await rowFor(page, 'Weekly team meeting').locator('.task-name').click();
    await add('two selected');
    await page.click('#btn-select-delete');
    await add('delete toast');
    await page.click('#toast-action');
    await rowFor(page, 'Gym').locator('.task-more').click();
    await add('card menu');
    await page.keyboard.press('Escape');
    await rowFor(page, 'Gym').locator('.task-name').click();
    await add('edit modal');
    await page.fill('#input-date', '31/02/2026');
    await page.click('#btn-save');
    await add('date error');
    await page.fill('#input-date', '17/10/2026');
    await page.fill('#input-time', '9');
    await page.click('[data-period="AM"]');
    await page.click('#btn-calendar');
    await add('past warning and calendar');
    await page.keyboard.press('Escape');
    await page.fill('#input-time', 'abc');
    await page.click('#btn-save');
    await add('time error');
    await page.selectOption('#input-label', 'other');
    await add('custom label field');
    await page.keyboard.press('Escape');
    await page.click('#btn-menu');
    await add('side menu');
    await page.click('#btn-notif-settings');
    await add('notification help toast');
    await page.setInputFiles('#restore-file-input', { name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{bad') });
    await page.waitForFunction(() => document.getElementById('toast').classList.contains('active'));
    await add('invalid backup toast');
    await page.setInputFiles('#restore-file-input', { name: 'ok.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(SEED)) });
    await page.waitForFunction(() => !document.getElementById('aside-overlay').classList.contains('active'));
    await add('restore toast');
    await page.evaluate(() => { localStorage.setItem('tasks', '[]'); });
    await syncTasks(page);
    await add('empty list');
    await page.evaluate(s => localStorage.setItem('tasks', JSON.stringify(s)), SEED);
    await syncTasks(page);
    await page.click('#btn-menu');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btn-export')]);
    const reportText = fs.readFileSync(await dl.path(), 'utf8');
    let stripped = reportText;
    for (const u of [...USER_TEXTS].sort((a, b) => b.length - a.length)) stripped = stripped.split(u).join('');
    const badRe = lang === 'ar' ? /[A-Za-z]/ : /[؀-ۿ]/;
    stripped.split('\n').forEach(line => { if (badRe.test(line)) all.push(`[export] "${line}"`); });
    await page.click('#btn-close-aside');
    await page.evaluate(() => {
      const d = new Date(Date.now() + 10 * 60000); const p = n => String(n).padStart(2, '0');
      const tk = JSON.parse(localStorage.getItem('tasks'));
      tk.push({ id: 'soon', name: 'Soon', datetime: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`, label: 'work', priority: 'low', completed: false });
      localStorage.setItem('tasks', JSON.stringify(tk));
    });
    await syncTasks(page);
    await page.clock.runFor(30000);
    const notes = await page.evaluate(() => window.__notes);
    // The title is the task's own name, so only the body is the app's text
    notes.forEach(n => { const s = n.body; if (badRe.test(s)) all.push(`[notification] "${s}"`); });
    check(`${lang}: no text left in the other language (${lang === 'ar' ? 'Latin' : 'Arabic'} letters)`, all.length === 0, all.slice(0, 12).join(' | '));
    check(`${lang}: notification sent`, notes.length === 1, JSON.stringify(notes));
    await context.close();
  }
}

if (run('basics')) {
  const { context, page } = await setup({ lang: 'ar' });
  const fontRequests = [];
  page.on('request', r => { if (/\.woff2|fonts\.g/.test(r.url())) fontRequests.push(r.url().split('/').slice(-2).join('/')); });
  await page.reload();
  await page.waitForSelector('.task-row');
  const html = await page.evaluate(() => ({ lang: document.documentElement.lang, dir: document.documentElement.dir, title: document.title }));
  check('html lang/dir and title in Arabic', html.lang === 'ar' && html.dir === 'rtl' && html.title === 'أول بأول: مهام وتذكيرات', JSON.stringify(html));
  const header = await page.evaluate(() => ({
    btn: document.getElementById('btn-lang').textContent, btnLang: document.getElementById('btn-lang').lang,
    btnLabel: document.getElementById('btn-lang').getAttribute('aria-label'),
    add: document.getElementById('btn-add').title, addText: document.getElementById('btn-add').textContent.trim(),
    select: document.getElementById('btn-select').textContent.trim(),
    filters: [...document.querySelectorAll('.filter-btn')].map(b => b.textContent),
    sort: document.querySelector('.sort-control span').textContent,
    stats: document.getElementById('stats-text').textContent,
  }));
  check('header and toolbar in Arabic', header.btn === 'English' && header.btnLang === 'en' && header.btnLabel === 'التبديل إلى الإنجليزية' && header.add === 'إضافة مهمة (N)' && header.addText === 'إضافة مهمة' && header.select === 'تحديد' && eq(header.filters, ['الكل', 'النشطة', 'المتأخرة', 'المكتملة']) && header.sort === 'ترتيب حسب' && header.stats === 'تم إنجاز 1 من 3 اليوم', JSON.stringify(header));
  check('group headers in Arabic', eq(await groupsOf(page), ['المتأخرة', 'اليوم', 'القادمة', 'المكتملة']), (await groupsOf(page)).join(','));
  const row = await rowFor(page, 'Weekly team meeting').evaluate(el => ({
    date: el.querySelector('.task-date').textContent, tip: el.querySelector('.task-date').title,
    rel: el.querySelector('.task-relative').textContent, label: el.querySelector('.task-label').textContent.trim(),
    nameDir: getComputedStyle(el.querySelector('.task-name')).direction, prio: el.querySelector('.task-priority').title,
    box: el.querySelector('.task-checkbox').getAttribute('aria-label'),
  }));
  check('row date, tooltip, relative, label, priority in Arabic', row.date === '17 أكتوبر 2026، 4:30 م' && row.tip === 'السبت، 17 أكتوبر 2026 الساعة 4:30 م' && row.rel === 'بعد ساعتين' && row.label === 'عمل' && row.prio === 'أولوية متوسطة' && row.box === 'تحديد «Weekly team meeting» كمكتملة', JSON.stringify(row));
  check('English name keeps left-to-right inside Arabic page', row.nameDir === 'ltr');
  check('Arabic name is right-to-left', (await rowFor(page, 'حجز موعد').locator('.task-name').evaluate(el => getComputedStyle(el).direction)) === 'rtl');
  check('custom label shown as typed', (await rowFor(page, 'مراجعة').locator('.task-label').textContent()).trim() === 'رياضة');
  const overdue = await rowFor(page, 'تسليم').evaluate(el => ({ rel: el.querySelector('.task-relative').textContent, locked: el.querySelector('.task-checkbox').title }));
  check('overdue relative and lock tooltip', overdue.rel === 'متأخرة منذ 5 ساعات' && overdue.locked === 'انتهى الموعد، المهمة مقفلة', JSON.stringify(overdue));
  check('completed ago text', (await rowFor(page, 'شراء').locator('.task-relative').textContent()) === 'منذ 4 ساعات');

  const typo = await page.evaluate(async () => {
    await document.fonts.ready;
    const cs = el => getComputedStyle(document.querySelector(el));
    return {
      lineHeight: cs('body').lineHeight, groupTransform: cs('.group-header').textTransform, groupSpacing: cs('.group-header').letterSpacing,
      cairo: [...document.fonts].filter(f => f.family.replace(/"/g, '') === 'Cairo').map(f => f.status),
      inter: [...document.fonts].filter(f => f.family.replace(/"/g, '') === 'Inter').map(f => f.status),
      google: performance.getEntriesByType('resource').some(e => /fonts\.(googleapis|gstatic)/.test(e.name)),
    };
  });
  check('Arabic typography: line height, no uppercase or letter spacing', typo.lineHeight === '25.6px' && typo.groupTransform === 'none' && (typo.groupSpacing === 'normal' || typo.groupSpacing === '0px'), JSON.stringify(typo));
  check('local Cairo and Inter loaded, no Google Fonts', typo.cairo.includes('loaded') && typo.inter.includes('loaded') && !typo.google && fontRequests.includes('fonts/cairo-arabic.woff2') && fontRequests.includes('fonts/inter-latin.woff2') && fontRequests.every(u => u.startsWith('fonts/')), JSON.stringify({ ...typo, fontRequests }));
  await context.close();

  const en = await setup({ lang: 'en' });
  const enTypo = await en.page.evaluate(() => ({ dir: document.documentElement.dir, transform: getComputedStyle(document.querySelector('.group-header')).textTransform, btn: document.getElementById('btn-lang').textContent, btnLang: document.getElementById('btn-lang').lang }));
  check('English: ltr, uppercase group headers, button shows العربية', enTypo.dir === 'ltr' && enTypo.transform === 'uppercase' && enTypo.btn === 'العربية' && enTypo.btnLang === 'ar', JSON.stringify(enTypo));
  await en.context.close();
}

if (run('detect')) {
  for (const [locale, saved, expect] of [['ar-SA', null, 'ar'], ['ar', null, 'ar'], ['en-US', null, 'en'], ['fr-FR', null, 'en'], ['ar-SA', 'en', 'en'], ['en-GB', 'ar', 'ar']]) {
    const { context, page } = await setup({ lang: saved, locale, saveLang: !!saved });
    const lang = await page.evaluate(() => document.documentElement.lang);
    check(`browser ${locale}, saved ${saved}: ${expect}`, lang === expect, lang);
    await context.close();
  }
  const { context, page } = await setup({ lang: 'en' });
  await page.click('#btn-lang');
  check('switch saves the choice', (await page.evaluate(() => localStorage.getItem('lang'))) === 'ar');
  await page.reload();
  await page.waitForSelector('.task-row');
  check('reload keeps Arabic', (await page.evaluate(() => document.documentElement.dir)) === 'rtl' && (await page.textContent('.app-title')) === 'أول بأول');
  await page.click('#btn-menu');
  await page.selectOption('#pref-lang', 'en');
  check('menu language row switches and menu stays open', (await page.evaluate(() => document.documentElement.lang)) === 'en' && await page.$eval('#aside-overlay', el => el.classList.contains('active')) && (await page.textContent('.aside-title')) === 'Menu');
  check('menu select shows each language in its own script', eq(await page.$$eval('#pref-lang option', os => os.map(o => `${o.value}:${o.textContent}:${o.lang}`)), ['en:English:en', 'ar:العربية:ar']));
  await context.close();
}

if (run('plurals')) {
  const rel = page => page.evaluate(() => {
    const at = ms => { const d = new Date(Date.now() + ms); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
    const out = {};
    const M = 60000, H = 3600000, D = 86400000;
    for (const n of [1, 2, 3, 10, 11]) out[`+${n}min`] = formatRelative({ datetime: at(n * M + 20000), completed: false });
    for (const n of [1, 2, 3, 10, 11]) out[`+${n}h`] = formatRelative({ datetime: at(n * H + 20000), completed: false });
    for (const n of [1, 2, 3, 10, 11, 100]) out[`+${n}d`] = formatRelative({ datetime: at(n * D + 20000), completed: false });
    for (const n of [1, 2, 3, 11]) out[`-${n}d`] = formatRelative({ datetime: at(-n * D), completed: false });
    out['-3h done'] = formatRelative({ datetime: at(-3 * H), completed: true });
    out['<1min late'] = formatRelative({ datetime: at(0), completed: false });
    return out;
  });
  const soon = page => page.evaluate(() => { const d = new Date(Date.now() + 60000); const p = n => String(n).padStart(2, '0'); return formatRelative({ datetime: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`, completed: false }); });
  const AR = {
    '+1min': 'بعد دقيقة', '+2min': 'بعد دقيقتين', '+3min': 'بعد 3 دقائق', '+10min': 'بعد 10 دقائق', '+11min': 'بعد 11 دقيقة',
    '+1h': 'بعد ساعة', '+2h': 'بعد ساعتين', '+3h': 'بعد 3 ساعات', '+10h': 'بعد 10 ساعات', '+11h': 'بعد 11 ساعة',
    '+1d': 'بعد يوم', '+2d': 'بعد يومين', '+3d': 'بعد 3 أيام', '+10d': 'بعد 10 أيام', '+11d': 'بعد 11 يومًا', '+100d': 'بعد 100 يوم',
    '-1d': 'متأخرة منذ يوم', '-2d': 'متأخرة منذ يومين', '-3d': 'متأخرة منذ 3 أيام', '-11d': 'متأخرة منذ 11 يومًا',
    '-3h done': 'منذ 3 ساعات', '<1min late': 'متأخرة منذ أقل من دقيقة', '<1min soon': 'بعد أقل من دقيقة',
  };
  const EN = {
    '+1min': 'in 1 min', '+2min': 'in 2 min', '+3min': 'in 3 min', '+10min': 'in 10 min', '+11min': 'in 11 min',
    '+1h': 'in 1 h', '+2h': 'in 2 h', '+3h': 'in 3 h', '+10h': 'in 10 h', '+11h': 'in 11 h',
    '+1d': 'in 1 day', '+2d': 'in 2 days', '+3d': 'in 3 days', '+10d': 'in 10 days', '+11d': 'in 11 days', '+100d': 'in 100 days',
    '-1d': 'overdue by 1 day', '-2d': 'overdue by 2 days', '-3d': 'overdue by 3 days', '-11d': 'overdue by 11 days',
    '-3h done': '3 h ago', '<1min late': 'overdue by <1 min', '<1min soon': 'in <1 min',
  };
  for (const [lang, expect] of [['ar', AR], ['en', EN]]) {
    const { context, page } = await setup({ lang, seed: [] });
    const got = await rel(page);
    await page.clock.runFor(45000);
    got['<1min soon'] = await soon(page);
    const wrong = Object.keys(expect).filter(k => got[k] !== expect[k]).map(k => `${k}: ${got[k]}`);
    check(`${lang}: relative time plurals (1, 2, 3, 10, 11, 100)`, wrong.length === 0, wrong.join(' | '));
    await context.close();
  }

  const many = Array.from({ length: 100 }, (_, i) => ({ id: `m${i}`, name: `Task ${i}`, datetime: '2030-01-01T10:00', label: 'work', priority: 'low', completed: false }));
  for (const [lang, toasts, titles] of [
    ['ar', ['تم حذف مهمة واحدة', 'تم حذف مهمتين', 'تم حذف 3 مهام', 'تم حذف 10 مهام', 'تم حذف 11 مهمة', 'تم حذف 100 مهمة'],
      ['مهمة واحدة محددة', 'مهمتان محددتان', '3 مهام محددة', '10 مهام محددة', '11 مهمة محددة', '100 مهمة محددة']],
    ['en', ['1 task deleted', '2 tasks deleted', '3 tasks deleted', '10 tasks deleted', '11 tasks deleted', '100 tasks deleted'],
      ['1 selected', '2 selected', '3 selected', '10 selected', '11 selected', '100 selected']],
  ]) {
    const { context, page } = await setup({ lang, seed: many });
    const wrong = [];
    for (const [i, n] of [1, 2, 3, 10, 11, 100].entries()) {
      await page.evaluate(n => { setSelectMode(true); selectedIds = new Set(tasks.slice(0, n).map(x => x.id)); applyFilterAndSearch(); }, n);
      const title = await page.textContent('#select-count');
      await page.click('#btn-select-delete');
      const text = await toastText(page);
      const undo = lang === 'ar' ? 'تراجع' : 'Undo';
      if (text !== `${toasts[i]} ${undo}`) wrong.push(`toast ${n}: ${text}`);
      if (title !== titles[i]) wrong.push(`title ${n}: ${title}`);
      await page.click('#toast-action');
      if ((await stored(page)).length !== 100) wrong.push(`undo ${n}`);
    }
    check(`${lang}: delete toast and selected count plurals`, wrong.length === 0, wrong.join(' | '));
    const restoreWrong = [];
    for (const [n, expect] of (lang === 'ar'
      ? [[1, 'تمت استعادة مهمة واحدة بنجاح.'], [2, 'تمت استعادة مهمتين بنجاح.'], [3, 'تمت استعادة 3 مهام بنجاح.'], [11, 'تمت استعادة 11 مهمة بنجاح.'], [100, 'تمت استعادة 100 مهمة بنجاح.']]
      : [[1, 'Restored 1 task successfully.'], [2, 'Restored 2 tasks successfully.'], [11, 'Restored 11 tasks successfully.']])) {
      await page.click('#btn-menu');
      await page.setInputFiles('#restore-file-input', { name: 'r.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(many.slice(0, n))) });
      await page.waitForFunction(n => document.querySelectorAll('.task-row').length === n, n);
      const text = await toastText(page);
      if (text !== expect) restoreWrong.push(`${n}: ${text}`);
    }
    check(`${lang}: restore toast plurals`, restoreWrong.length === 0, restoreWrong.join(' | '));
    await context.close();
  }
}

if (run('flow')) {
  const { context, page } = await setup({ lang: 'ar' });
  await page.click('#btn-add');
  check('add modal title', (await page.textContent('#modal-title')) === 'إضافة مهمة');
  let f = await fields(page);
  check('default deadline in Arabic', f.date === '17/10/2026' && f.time === '3:00 م' && f.period === 'PM' && f.summary === 'الموعد: السبت 17 أكتوبر 2026، 3:00 م · بعد 40 دقيقة · التذكير 2:45 م', JSON.stringify(f));
  await page.fill('#input-name', 'اجتماع المشرف');
  await page.fill('#input-date', '');
  await page.focus('#input-date');
  await page.keyboard.type('١٩١٠٢٠٢٦');
  check('Arabic-Indic digits typed with auto slashes', (await page.inputValue('#input-date')) === '19/10/2026', await page.inputValue('#input-date'));
  await page.fill('#input-time', '');
  await page.focus('#input-time');
  await page.keyboard.type('٢:٣٠ م');
  await page.focus('#input-name');
  f = await fields(page);
  check('Arabic-Indic time with م tidies to 2:30 + PM button', f.time === '2:30 م' && f.period === 'PM' && f.summary.startsWith('الموعد: الاثنين 19 أكتوبر 2026، 2:30 م'), JSON.stringify(f));
  await page.selectOption('#input-label', 'work');
  await page.selectOption('#input-priority', 'high');
  await page.click('#btn-save');
  let s = await stored(page);
  const added = s[s.length - 1];
  check('stored format and English ids', added.datetime === '2026-10-19T14:30' && added.label === 'work' && added.priority === 'high', JSON.stringify(added));
  check('new row shows Arabic date', (await rowFor(page, 'اجتماع المشرف').locator('.task-date').textContent()) === '19 أكتوبر 2026، 2:30 م');

  await page.click('#btn-add');
  const times = [];
  for (const [typed, before, shown, period, value] of [
    ['٩ص', 'PM', '9:00', 'AM', '09:00'], ['9 ص', 'PM', '9:00', 'AM', '09:00'], ['2:30م', 'AM', '2:30', 'PM', '14:30'],
    ['11:59 م', 'AM', '11:59', 'PM', '23:59'], ['12 ص', 'PM', '12:00', 'AM', '00:00'], ['12 م', 'AM', '12:00', 'PM', '12:00'],
    ['١٢:٣٠ ص', 'PM', '12:30', 'AM', '00:30'], ['2،30 م', 'AM', '2:30', 'PM', '14:30'], ['۳:۱۵ م', 'AM', '3:15', 'PM', '15:15'],
    ['5', 'PM', '5:00', 'PM', '17:00'], ['14:30', 'AM', '2:30', 'PM', '14:30'], ['2:30 pm', 'AM', '2:30', 'PM', '14:30'],
    ['9 صباحًا', 'PM', '9:00', 'AM', '09:00'], ['9 مساءً', 'AM', '9:00', 'PM', '21:00'],
  ]) {
    await page.fill('#input-time', '');
    await page.click(`[data-period="${before}"]`);
    await page.focus('#input-time');
    await page.keyboard.type(typed);
    await page.focus('#input-name');
    const r = await fields(page);
    const v = await page.evaluate(() => parseTime(document.getElementById('input-time').value).time);
    if (r.time.replace(/ [صم]$/, '') !== shown || r.period !== period || v !== value) times.push(`${typed}: ${r.time} ${r.period} ${v}`);
  }
  check('Arabic time typing (ص/م, Arabic and Persian digits, Arabic comma, 12 AM/PM)', times.length === 0, times.join(' | '));
  const dates = [];
  for (const [typed, expect] of [['١/٢/٢٠٢٦', '01/02/2026'], ['29/02/2028', '29/02/2028'], ['٠١٠٢٢٠٢٦', '01/02/2026']]) {
    await page.fill('#input-date', '');
    await page.focus('#input-date');
    await page.keyboard.type(typed);
    await page.focus('#input-name');
    const v = await page.inputValue('#input-date');
    if (v !== expect) dates.push(`${typed}: ${v}`);
  }
  check('Arabic-Indic dates tidy to DD/MM/YYYY', dates.length === 0, dates.join(' | '));
  for (const [typed, msg] of [['31/02/2026', 'يجب أن يكون اليوم بين 01 و28 في فبراير 2026'], ['15/13/2026', 'يجب أن يكون الشهر بين 01 و12'], ['1/2/26', 'اكتب التاريخ بصيغة يوم/شهر/سنة'], ['17/10/1899', 'يجب أن تكون السنة 1900 أو بعدها']]) {
    await page.fill('#input-name', 'x');
    await page.fill('#input-date', typed);
    await page.click('#btn-save');
    const r = await fields(page);
    if (r.error !== msg) check(`Arabic date error for ${typed}`, false, r.error);
  }
  check('Arabic date errors', true);
  await page.fill('#input-date', '17/10/2026');
  await page.fill('#input-time', 'abc');
  await page.click('#btn-save');
  check('Arabic time error', (await fields(page)).error === 'اكتب الوقت مثل 2:30 م', (await fields(page)).error);
  await page.fill('#input-time', '9');
  await page.click('[data-period="AM"]');
  const warn = await page.evaluate(() => ({ shown: !document.getElementById('deadline-warning').hidden, text: document.getElementById('deadline-warning').textContent }));
  check('past warning in Arabic', warn.shown && warn.text === 'هذا الوقت مضى، لذا ستصبح المهمة متأخرة فور حفظها.', JSON.stringify(warn));
  const chips = await page.$$eval('.chip:not(.repeat-day)', els => els.map(e => [e.textContent, e.title]));
  check('quick buttons in Arabic', eq(chips.map(c => c[0]), ['اليوم', 'غدًا', 'بعد أسبوع', 'بلا موعد', '9:00 ص', '12:00 م', '5:00 م', '11:59 م']) && chips[2][1] === 'السبت، 24 أكتوبر 2026', JSON.stringify(chips));
  check('AM/PM buttons read ص and م', eq(await page.$$eval('.ampm-btn', els => els.map(e => e.textContent)), ['ص', 'م']));
  await page.keyboard.press('Escape');

  await rowFor(page, 'اجتماع المشرف').locator('.task-name').click();
  f = await fields(page);
  check('edit shows the same date and time back', (await page.textContent('#modal-title')) === 'تعديل المهمة' && f.date === '19/10/2026' && f.time === '2:30 م' && f.period === 'PM', JSON.stringify(f));
  await page.click('[data-period="AM"]');
  await page.click('#btn-save');
  check('edit via ص saves 02:30', (await stored(page)).find(x => x.name === 'اجتماع المشرف').datetime === '2026-10-19T02:30');
  await page.click('#btn-select');
  await rowFor(page, 'اجتماع المشرف').locator('.task-name').click();
  await page.click('#btn-select-delete');
  check('Arabic delete toast', (await toastText(page)) === 'تم حذف مهمة واحدة تراجع', await toastText(page));
  await page.click('#toast-action');
  check('undo restores it', (await stored(page)).some(x => x.name === 'اجتماع المشرف'));

  await page.click('#btn-filter');
  await page.click('.filter-btn[data-filter="overdue"]');
  check('overdue filter', eq(await groupsOf(page), ['المتأخرة']));
  await page.click('.filter-btn[data-filter="all"]');
  const labelOptions = await page.$$eval('#filter-label option', os => os.map(o => o.textContent));
  check('label filter options: translated built-ins, custom as typed', labelOptions[0] === 'كل التصنيفات' && labelOptions.includes('جامعة') && labelOptions.includes('رياضة') && labelOptions.includes('Side Hustle') && labelOptions.includes('عمل'), labelOptions.join(','));
  await page.selectOption('#filter-label', 'work');
  check('label filter by stored id', (await page.$$eval('.task-name', els => els.map(e => e.textContent))).every(n => ['Weekly team meeting', 'اجتماع المشرف'].includes(n)));
  await page.selectOption('#filter-label', 'all');
  await page.selectOption('#filter-priority', 'high');
  const highNames = await page.$$eval('.task-row .task-name', els => els.map(e => e.textContent).sort());
  check('priority filter', eq(highNames, ['Gym', 'اجتماع المشرف', 'تسليم تقرير المشروع'].sort()), highNames.join(','));
  await page.selectOption('#filter-priority', 'all');
  await page.click('#btn-search');
  await page.fill('#search-input', 'مراجعة');
  check('Arabic search', eq(await page.$$eval('.task-row .task-name', els => els.map(e => e.textContent)), ['مراجعة Chapter 3 من كتاب الإحصاء']));
  await page.fill('#search-input', 'chapter');
  check('English word inside Arabic name found', (await page.$$('.task-row')).length === 1);
  await page.keyboard.press('Escape');
  await setSort(page, 'priority');
  check('sort options in Arabic', eq(await sortTexts(page), ['الموعد', 'الأولوية']));
  await setSort(page, 'deadline');
  await rowFor(page, 'Weekly team meeting').locator('.task-checkbox').check();
  check('stats in Arabic after completing', (await page.textContent('#stats-text')) === 'تم إنجاز 2 من 3 اليوم', await page.textContent('#stats-text'));

  await page.locator('body').click({ position: { x: 500, y: 880 } });
  await page.evaluate(() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ى', code: 'KeyN', bubbles: true, cancelable: true })));
  check('N on an Arabic keyboard (key ى, code KeyN) opens the modal', await page.$eval('#modal-overlay', el => el.classList.contains('active')));
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ى', code: 'KeyN', ctrlKey: true, bubbles: true, cancelable: true })));
  check('Ctrl with the same key does not', !(await page.$eval('#modal-overlay', el => el.classList.contains('active'))));
  await page.evaluate(() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', code: 'KeyB', bubbles: true, cancelable: true })));
  check('a different physical key that types n does not', !(await page.$eval('#modal-overlay', el => el.classList.contains('active'))));
  await page.keyboard.press('KeyN');
  await page.fill('#input-name', 'بالإدخال');
  await page.focus('#input-name');
  const before = (await stored(page)).length;
  await page.keyboard.press('Enter');
  check('Enter saves in Arabic', (await stored(page)).length === before + 1);
  await page.click('#btn-menu');
  const shortcuts = await page.$$eval('.shortcut-row', rows => rows.map(r => r.textContent.replace(/\s+/g, ' ').trim()));
  check('shortcut list in Arabic', eq(shortcuts, ['N مهمة جديدة', 'Enter حفظ المهمة', 'Esc إغلاق النافذة أو القائمة أو البحث', 'S بدء وضع التحديد أو إنهاؤه', 'Delete حذف المهام المحددة أو التي عليها التركيز', 'Alt + ←→↑↓ نقل مهمة في التقويم']), shortcuts.join(' | '));
  await page.keyboard.press('Escape');

  await page.click('#btn-add');
  await page.click('#btn-calendar');
  await calm(page, 300);
  const cal = await page.evaluate(() => ({
    title: document.getElementById('cal-title').textContent,
    head: [...document.querySelectorAll('.calendar-grid th')].map(x => x.textContent).join(' '),
    abbr: document.querySelector('.calendar-grid th').getAttribute('abbr'),
    blanks: [...document.querySelectorAll('#cal-body tr:first-child td')].filter(td => !td.children.length).length,
    label: document.querySelector('[data-date="2026-10-17"]').getAttribute('aria-label'),
    prevFlip: getComputedStyle(document.querySelector('#cal-prev svg')).transform,
    prevX: document.getElementById('cal-prev').getBoundingClientRect().left, nextX: document.getElementById('cal-next').getBoundingClientRect().left,
    sunX: document.querySelector('.calendar-grid th').getBoundingClientRect().left, satX: document.querySelector('.calendar-grid th:last-child').getBoundingClientRect().left,
  }));
  check('calendar: Arabic month, Sunday first on the right', cal.title === 'أكتوبر 2026' && cal.head === 'ح ن ث ر خ ج س' && cal.abbr === 'الأحد' && cal.blanks === 4 && cal.sunX > cal.satX, JSON.stringify(cal));
  check('calendar: day label, previous arrow on the right and mirrored', cal.label === 'السبت، 17 أكتوبر 2026' && cal.prevX > cal.nextX && cal.prevFlip.startsWith('matrix(-1'), JSON.stringify(cal));
  const keys = [];
  for (const [k, expect] of [['ArrowLeft', '2026-10-18'], ['ArrowRight', '2026-10-17'], ['ArrowDown', '2026-10-24'], ['Home', '2026-10-18'], ['End', '2026-10-24'], ['PageDown', '2026-11-24']]) {
    await page.keyboard.press(k);
    const d = await page.evaluate(() => document.activeElement.dataset.date);
    if (d !== expect) keys.push(`${k}: ${d}`);
  }
  check('calendar keys mirrored in right-to-left (left = next day), Home = Sunday, End = Saturday', keys.length === 0, keys.join(' | '));
  await page.keyboard.press('Enter');
  check('picking a day from the Arabic calendar', (await page.inputValue('#input-date')) === '24/11/2026');
  await page.keyboard.press('Escape');

  await page.click('#btn-menu');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btn-export')]);
  const bytes = fs.readFileSync(await dl.path());
  const text = bytes.toString('utf8');
  check('export file name in Arabic', dl.suggestedFilename() === 'تقرير-أول-بأول.txt', dl.suggestedFilename());
  check('export is UTF-8 with BOM', bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF);
  const lines = text.replace(/^﻿/, '').split('\n').map(l => l.replace(/^‏/, ''));
  check('export lines start with a right-to-left mark', text.replace(/^﻿/, '').split('\n').filter(Boolean).every(l => l.startsWith('‏')));
  check('export header in Arabic', lines[0] === 'أول بأول — تقرير المهام' && lines[1] === 'تاريخ الإنشاء: 17 أكتوبر 2026، 2:20 م' && /^الإجمالي: 8 \| النشطة: \d+ \| المتأخرة: \d+ \| المكتملة: \d+$/.test(lines[2]), lines.slice(0, 3).join(' / '));
  const start = lines.findIndex(l => l.endsWith('Weekly team meeting'));
  const block = lines.slice(start, start + 5);
  check('export task block in Arabic, name as typed', eq(block, ['[2] Weekly team meeting', '    التاريخ:  17 أكتوبر 2026، 4:30 م', '    التصنيف:  عمل', '    الأولوية: متوسطة', '    الحالة:   مكتملة']), block.join(' / '));
  check('export custom label as typed', text.includes('التصنيف:  side hustle') && text.includes('التصنيف:  رياضة'));

  const [bk] = await Promise.all([page.waitForEvent('download'), page.click('#btn-backup')]);
  const backupAr = fs.readFileSync(await bk.path(), 'utf8');
  check('backup keeps English ids and stored format', bk.suggestedFilename() === 'awwal-backup.json' && JSON.parse(backupAr).every(x => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(x.datetime)) && JSON.parse(backupAr).find(x => x.id === '2').label === 'work');
  await page.selectOption('#pref-lang', 'en');
  const [bk2] = await Promise.all([page.waitForEvent('download'), page.click('#btn-backup')]);
  check('backup identical in both languages', fs.readFileSync(await bk2.path(), 'utf8') === backupAr);
  await page.selectOption('#pref-lang', 'ar');
  await page.setInputFiles('#restore-file-input', await bk.path());
  await page.waitForFunction(() => !document.getElementById('aside-overlay').classList.contains('active'));
  check('restore of that backup', eq((await stored(page)).map(x => x.id), JSON.parse(backupAr).map(x => x.id)));
  await context.close();
}

if (run('notify')) {
  for (const [lang, title, body] of [['ar', 'اجتماع', 'موعدها بعد 10 دقائق · 17 أكتوبر 2026، 2:30 م'], ['en', 'اجتماع', 'Due in 10 minutes · 17 Oct 2026, 2:30 PM']]) {
    const seed = [{ id: '1760000000000', name: 'اجتماع', datetime: '2026-10-17T14:30', label: 'work', priority: 'low', completed: false }];
    const { context, page } = await setup({ lang, seed, notify: true, store: { notifications: 'true' } });
    await page.clock.runFor(30000);
    const notes = await page.evaluate(() => window.__notes);
    check(`${lang}: notification title, body, lang and dir`, notes.length === 1 && notes[0].title === title && notes[0].body === body && notes[0].lang === lang && notes[0].dir === (lang === 'ar' ? 'rtl' : 'ltr'), JSON.stringify(notes));
    await context.close();
  }
}

if (run('switch')) {
  const { context, page } = await setup({ lang: 'en' });
  await page.click('#btn-filter');
  await page.click('.filter-btn[data-filter="active"]');
  await page.selectOption('#filter-priority', 'high');
  await page.click('#btn-search');
  await page.fill('#search-input', 'Gym');
  await page.click('#btn-select');
  await rowFor(page, 'Gym').locator('.task-name').click();
  await page.click('#btn-lang');
  const st = await page.evaluate(() => ({
    dir: document.documentElement.dir, selected: [...document.querySelectorAll('.task-row.selected .task-name')].map(e => e.textContent),
    filter: document.querySelector('.filter-btn.active').dataset.filter, filterText: document.querySelector('.filter-btn.active').textContent,
    priority: document.getElementById('filter-priority').value, search: document.getElementById('search-input').value,
    searchOpen: document.getElementById('search-bar').classList.contains('active'), count: document.getElementById('select-count').textContent,
    focus: document.activeElement.id,
  }));
  check('switch keeps selection, filters, search; buttons translated', st.dir === 'rtl' && eq(st.selected, ['Gym']) && st.filter === 'active' && st.filterText === 'النشطة' && st.priority === 'high' && st.search === 'Gym' && st.searchOpen && st.count === 'مهمة واحدة محددة' && st.focus === 'btn-lang', JSON.stringify(st));
  await page.click('#btn-lang');
  check('switch back keeps it too', eq(await page.$$eval('.task-row.selected .task-name', els => els.map(e => e.textContent)), ['Gym']) && (await page.inputValue('#search-input')) === 'Gym');
  await page.click('#btn-close-search');
  await page.click('.filter-btn[data-filter="all"]');
  await page.selectOption('#filter-priority', 'all');

  await page.click('#btn-select-delete');
  check('English toast first', (await toastText(page)) === '1 task deleted Undo');
  await page.click('#btn-lang');
  check('toast switches language while showing', (await toastText(page)) === 'تم حذف مهمة واحدة تراجع', await toastText(page));
  await page.click('#toast-action');
  check('undo still works after the switch', (await stored(page)).some(x => x.name === 'Gym'));
  await page.click('#btn-lang');

  const other = await context.newPage();
  await other.goto(BASE);
  await page.bringToFront();
  await page.click('#btn-add');
  await page.fill('#input-name', 'Half filled – نصف');
  await page.selectOption('#input-label', 'other');
  await page.fill('#input-custom-label', 'my label');
  await page.fill('#input-date', '20/10/2026');
  await page.fill('#input-time', '4:15 PM');
  await page.focus('#input-name');
  await page.fill('#input-date', '31/02/2026');
  await page.click('#btn-save');
  check('English error before switch', (await fields(page)).error === 'Day must be between 01 and 28 for February 2026');
  await other.evaluate(() => localStorage.setItem('lang', 'ar'));
  await page.waitForFunction(() => document.documentElement.lang === 'ar');
  const m = await page.evaluate(() => ({
    open: document.getElementById('modal-overlay').classList.contains('active'),
    title: document.getElementById('modal-title').textContent,
    name: document.getElementById('input-name').value, custom: document.getElementById('input-custom-label').value,
    label: document.getElementById('input-label').value, date: document.getElementById('input-date').value,
    time: document.getElementById('input-time').value, error: document.getElementById('deadline-error').textContent,
    period: document.querySelector('.ampm-btn[aria-pressed="true"]').dataset.period,
  }));
  check('modal stays open with everything typed, texts and error translated', m.open && m.title === 'إضافة مهمة' && m.name === 'Half filled – نصف' && m.custom === 'my label' && m.label === 'other' && m.date === '31/02/2026' && m.time === '4:15 م' && m.period === 'PM' && m.error === 'يجب أن يكون اليوم بين 01 و28 في فبراير 2026', JSON.stringify(m));
  await page.fill('#input-date', '20/10/2026');
  await page.click('#btn-save');
  const saved = (await stored(page)).find(x => x.name === 'Half filled – نصف');
  check('saving after the switch keeps the time (4:15 PM)', saved && saved.datetime === '2026-10-20T16:15' && saved.label === 'my label', JSON.stringify(saved));

  await page.click('#btn-add');
  await page.click('#btn-calendar');
  await page.keyboard.press('ArrowLeft');
  const focusedBefore = await page.evaluate(() => document.activeElement.dataset.date);
  await other.evaluate(() => localStorage.setItem('lang', 'en'));
  await page.waitForFunction(() => document.documentElement.lang === 'en');
  const c = await page.evaluate(() => ({
    open: !document.getElementById('calendar').hidden, title: document.getElementById('cal-title').textContent,
    head: [...document.querySelectorAll('.calendar-grid th')].map(x => x.textContent).join(' '), focus: document.activeElement.dataset.date,
  }));
  check('open calendar redrawn in English, Monday first, same focused day', c.open && c.title === 'October 2026' && c.head === 'Mo Tu We Th Fr Sa Su' && c.focus === focusedBefore && focusedBefore === '2026-10-18', JSON.stringify({ ...c, focusedBefore }));
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  await page.click('#btn-menu');
  await page.selectOption('#pref-lang', 'ar');
  await calm(page, 500);
  const asideBox = await page.evaluate(() => { const r = document.getElementById('aside-panel').getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), w: innerWidth, open: document.getElementById('aside-overlay').classList.contains('active') }; });
  check('menu stays open and moves to the left side', asideBox.open && asideBox.left === 0, JSON.stringify(asideBox));
  await page.reload();
  await page.waitForSelector('.task-row');
  check('language remembered after reload', (await page.evaluate(() => document.documentElement.lang)) === 'ar');
  await context.close();
}

if (run('names')) {
  const long = [
    { id: 'a', name: 'مهمة طويلة جدًا '.repeat(12).trim(), datetime: '2026-10-20T10:00', label: 'work', priority: 'low', completed: false },
    { id: 'b', name: 'A very long English task name that keeps going and going '.repeat(4).trim(), datetime: '2026-10-21T10:00', label: 'work', priority: 'low', completed: false },
    { id: 'c', name: 'Meeting مع العميل about the Q4 plan', datetime: '2026-10-22T10:00', label: 'work', priority: 'low', completed: false },
    { id: 'd', name: '<script>window.__xss = 1</script>', datetime: '2026-10-23T10:00', label: '<img src=x onerror="window.__xss2=1">', priority: 'low', completed: false },
  ];
  for (const lang of ['ar', 'en']) {
    for (const width of [1000, 320]) {
      const { context, page } = await setup({ lang, seed: long, viewport: { width, height: 800 } });
      await page.waitForTimeout(800);
      const r = await page.evaluate(() => {
        const rows = [...document.querySelectorAll('.task-row')];
        const nameOf = id => rows.find(x => x.dataset.id === id).querySelector('.task-name');
        return {
          xss: window.__xss === undefined && window.__xss2 === undefined,
          scriptText: nameOf('d').textContent, labelText: rows.find(x => x.dataset.id === 'd').querySelector('.task-label').textContent.trim(),
          arDir: getComputedStyle(nameOf('a')).direction, enDir: getComputedStyle(nameOf('b')).direction, mixedDir: getComputedStyle(nameOf('c')).direction,
          arEllipsis: nameOf('a').scrollWidth > nameOf('a').clientWidth && getComputedStyle(nameOf('a')).textOverflow === 'ellipsis',
          enEllipsis: nameOf('b').scrollWidth > nameOf('b').clientWidth && getComputedStyle(nameOf('b')).textOverflow === 'ellipsis',
          wrapped: getComputedStyle(nameOf('a')).whiteSpace,
          overflow: document.documentElement.scrollWidth > innerWidth,
          rowsInside: rows.every(x => x.getBoundingClientRect().right <= innerWidth + 0.5 && x.getBoundingClientRect().left >= -0.5),
        };
      });
      const truncation = width === 1000 ? r.arEllipsis && r.enEllipsis : r.wrapped === 'normal';
      check(`${lang} ${width}px: escaping, name directions, truncation or wrapping, no overflow`, r.xss && r.scriptText === '<script>window.__xss = 1</script>' && r.labelText === '<img src=x onerror="window.__xss2=1">' && r.arDir === 'rtl' && r.enDir === 'ltr' && r.mixedDir === 'ltr' && truncation && !r.overflow && r.rowsInside, JSON.stringify(r));
      await context.close();
    }
  }
}

if (run('layout')) {
  for (const lang of ['ar', 'en']) {
    const { context, page } = await setup({ lang });
    await page.click('#btn-filter');
    await page.waitForTimeout(800);
    const g = await page.evaluate(() => {
      const box = sel => document.querySelector(sel).getBoundingClientRect();
      const W = innerWidth;
      const row = document.querySelector('.task-row.overdue');
      const cs = getComputedStyle(row);
      const firstRow = document.querySelector('.task-row');
      return {
        addRight: box('#btn-add').left > W / 2, menuLeft: box('#btn-menu').right < W / 2,
        checkboxLeft: firstRow.querySelector('.task-checkbox').getBoundingClientRect().left < firstRow.querySelector('.task-name').getBoundingClientRect().left,
        barRight: parseFloat(cs.borderRightWidth) >= 4 && parseFloat(cs.borderLeftWidth) <= 1, barLeft: parseFloat(cs.borderLeftWidth) >= 4 && parseFloat(cs.borderRightWidth) <= 1,
        progressFromRight: Math.abs(box('.progress-bar').right - box('.progress').right) < 1, progressFromLeft: Math.abs(box('.progress-bar').left - box('.progress').left) < 1,
        progressWidth: box('.progress-bar').width,
        sortLeft: box('.sort-control').left < W / 2, statsRight: box('.stats').right > W / 2,
        groupRight: box('.group-header').right > box('.task-row').right - 30,
        filterFirstRight: box('.filter-btn[data-filter="all"]').left > box('.filter-btn[data-filter="completed"]').left,
      };
    });
    if (lang === 'ar') {
      check('ar: header groups mirrored, checkbox left, overdue bar right', g.addRight && g.menuLeft && g.checkboxLeft && g.barRight, JSON.stringify(g));
      check('ar: progress fills from the right, stats right, sort left, filters start on the right', g.progressFromRight && g.progressWidth > 0 && g.statsRight && g.sortLeft && g.groupRight && g.filterFirstRight, JSON.stringify(g));
    } else {
      check('en: header normal, checkbox right, overdue bar left, progress from left', !g.addRight && !g.menuLeft && !g.checkboxLeft && g.barLeft && g.progressFromLeft && g.progressWidth > 0 && !g.filterFirstRight, JSON.stringify(g));
    }
    await page.click('#btn-add');
    await page.click('#btn-calendar');
    await calm(page, 400);
    const mg = await page.evaluate(() => {
      const box = sel => document.querySelector(sel).getBoundingClientRect();
      return {
        dateRightOfTime: box('#input-date').left > box('#input-time').left,
        calendarBtnLeftOfDate: box('#btn-calendar').left < box('#input-date').left,
        calAlignedRight: Math.abs(box('#calendar').right - box('#date-wrap').right) < 1,
        calAlignedLeft: Math.abs(box('#calendar').left - box('#date-wrap').left) < 1,
        amRightOfPm: box('[data-period="AM"]').left > box('[data-period="PM"]').left,
        ampmLeftOfTime: box('.ampm').left < box('#input-time').left,
        saveLeftOfCancel: box('#btn-save').left < box('#btn-cancel').left,
        closeLeft: box('#btn-close-modal').left < box('#modal-title').left,
        dateFieldDir: getComputedStyle(document.getElementById('input-date')).direction,
        dateAlign: getComputedStyle(document.getElementById('input-date')).textAlign,
        labelAlignRight: box('label[for="input-name"]').right > box('#input-name').right - 20,
      };
    });
    if (lang === 'ar') {
      check('ar modal: date right of time, calendar button and ص/م at the end, ص first', mg.dateRightOfTime && mg.calendarBtnLeftOfDate && mg.calAlignedRight && mg.amRightOfPm && mg.ampmLeftOfTime && mg.saveLeftOfCancel && mg.closeLeft && mg.labelAlignRight, JSON.stringify(mg));
      check('ar modal: date field left-to-right inside, aligned right', mg.dateFieldDir === 'ltr' && mg.dateAlign === 'right', JSON.stringify(mg));
    } else {
      check('en modal: normal order', !mg.dateRightOfTime && !mg.calendarBtnLeftOfDate && mg.calAlignedLeft && !mg.amRightOfPm && !mg.saveLeftOfCancel && mg.dateAlign !== 'right', JSON.stringify(mg));
    }
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await calm(page, 300);
    await page.click('#btn-menu');
    await calm(page, 500);
    const sg = await page.evaluate(() => {
      const box = sel => document.querySelector(sel).getBoundingClientRect();
      const knob = getComputedStyle(document.querySelector('.pref-row:has(#pref-notifications) .toggle .toggle-slider'), '::before');
      return { left: Math.round(box('#aside-panel').left), right: Math.round(box('#aside-panel').right), w: innerWidth, knobLeft: knob.left, knobRight: knob.right };
    });
    if (lang === 'ar') check('ar: menu on the left, toggle knob starts on the right', sg.left === 0 && sg.knobRight === '3px', JSON.stringify(sg));
    else check('en: menu on the right, toggle knob starts on the left', sg.right === sg.w && sg.knobLeft === '3px', JSON.stringify(sg));
    await page.click('#btn-notif-settings');
    await calm(page, 500);
    const toast = await page.evaluate(() => { const r = document.getElementById('toast').getBoundingClientRect(); return Math.round(r.left + r.width / 2 - innerWidth / 2); });
    check(`${lang}: toast centred`, Math.abs(toast) <= 1, String(toast));
    await context.close();
  }
}

if (run('phones')) {
  for (const lang of ['ar', 'en']) {
    for (const theme of ['light', 'dark']) {
      for (const [w, h] of [[320, 640], [375, 740], [414, 896], [1000, 900]]) {
        const { context, page } = await setup({ lang, viewport: { width: w, height: h }, store: { theme } });
        await page.click('#btn-filter');
        await page.waitForTimeout(800);
        const head = await page.evaluate(() => {
          const box = sel => document.querySelector(sel).getBoundingClientRect();
          const title = document.createRange(); title.selectNodeContents(document.querySelector('.app-title'));
          const tt = title.getBoundingClientRect(), l = box('#btn-lang');
          const icons = [...document.querySelectorAll('.header .icon-btn')].map(b => Math.round(b.getBoundingClientRect().top));
          return {
            overflow: document.documentElement.scrollWidth > innerWidth,
            langOverlapsTitle: !(l.right <= tt.left || l.left >= tt.right) && !(l.bottom <= tt.top || l.top >= tt.bottom),
            iconRows: new Set(icons).size,
          };
        });
        await page.click('#btn-add');
        await page.fill('#input-name', lang === 'ar' ? 'مهمة للتجربة' : 'Test task');
        await page.click('[data-quick-time="09:00"]');
        const modal = await page.evaluate(() => {
          const mm = document.querySelector('.modal');
          return { overflow: mm.scrollWidth > mm.clientWidth || document.documentElement.scrollWidth > innerWidth };
        });
        await page.click('#btn-calendar');
        // Measure once the pop-in (a slide-up sheet on phones) has finished, not mid-animation
        await page.waitForFunction(() => { const c = document.getElementById('calendar'); return !c.hidden && c.getAnimations().every(a => a.playState === 'finished'); });
        const cal = await page.evaluate(() => { const r = document.getElementById('calendar').getBoundingClientRect(); return r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5; });
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');
        await calm(page, 300);
        await page.click('#btn-menu');
        await calm(page, 400);
        const menu = await page.evaluate(() => document.querySelector('.aside').scrollWidth <= document.querySelector('.aside').clientWidth);
        check(`${lang}-${theme}-${w}: no overflow, header fits, calendar on screen`, !head.overflow && !head.langOverlapsTitle && head.iconRows === 1 && !modal.overflow && cal && menu, JSON.stringify({ head, modal, cal, menu }));
        await context.close();
      }
      const { context, page } = await setup({ lang, store: { theme } });
      await page.click('#btn-filter');
      await page.waitForTimeout(800);
      const contrast = await page.evaluate(pageVarExpr => {
        const lum = c => { const [r, g, b] = (c.startsWith('color(') ? c.match(/[\d.]+/g).slice(0, 3).map(v => v * 255) : c.match(/[\d.]+/g).slice(0, 3).map(Number)).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return +((x + 0.05) / (y + 0.05)).toFixed(2); };
        const pg = eval(pageVarExpr);
        const pageRgb = `rgb(${parseInt(pg.slice(1, 3), 16)}, ${parseInt(pg.slice(3, 5), 16)}, ${parseInt(pg.slice(5, 7), 16)})`;
        const parse = c => { const n = c.match(/[\d.]+/g).map(Number); return c.startsWith('color(') ? [n[0] * 255, n[1] * 255, n[2] * 255, n[3] ?? 1] : n; };
        // Blends see-through backgrounds down to the first solid one
        const under = el => {
          const layers = [];
          for (let e = el; e; e = e.parentElement) {
            const [r, g, b, a = 1] = parse(getComputedStyle(e).backgroundColor);
            if (a === 0) continue;
            layers.push([r, g, b, a]);
            if (a === 1) break;
          }
          let [r, g, b] = layers.length && layers[layers.length - 1][3] === 1 ? layers.pop() : parse(pageRgb);
          for (const [lr, lg, lb, la] of layers.reverse()) { r = lr * la + r * (1 - la); g = lg * la + g * (1 - la); b = lb * la + b * (1 - la); }
          return `rgb(${r}, ${g}, ${b})`;
        };
        const header = getComputedStyle(document.querySelector('.header')).backgroundColor;
        const surface = getComputedStyle(document.querySelector('.task-row')).backgroundColor;
        const c = el => getComputedStyle(document.querySelector(el)).color;
        return {
          langBtn: ratio(c('#btn-lang'), header), title: ratio(c('.app-title'), header),
          group: ratio(c('.group-header'), pageRgb), stats: ratio(c('.stats-text'), under(document.querySelector('.stats-text'))),
          filter: ratio(c('.filter-btn:not(.active)'), under(document.querySelector('.filter-btn:not(.active)'))),
          name: ratio(c('.task-name'), surface), date: ratio(c('.task-date'), surface),
        };
      }, PAGE_VAR);
      const low = Object.entries(contrast).filter(([k, v]) => v < (k === 'title' ? 3 : 4.5));
      check(`${lang} ${theme}: contrast (title is large text, 3:1)`, low.length === 0, JSON.stringify(contrast));
      await context.close();
    }
  }
}

if (run('offline')) {
  const context = await browser.newContext({ viewport: { width: 1000, height: 900 } });
  await context.addInitScript(() => { try { if (localStorage.getItem('tour') === null) localStorage.setItem('tour', 'done'); } catch {} });
  const page = await context.newPage();
  const offErrors = [];
  page.on('console', m => { if (m.type() === 'error') offErrors.push(m.text()); });
  page.on('pageerror', e => offErrors.push(e.message));
  await page.goto(BASE);
  await page.evaluate(() => { localStorage.setItem('lang', 'ar'); localStorage.setItem('tasks', JSON.stringify([{ id: '1', name: 'مهمة بلا إنترنت', datetime: '2030-01-01T10:00', label: 'work', priority: 'low', completed: false }])); });
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await page.evaluate(async () => { for (let i = 0; i < 50; i++) { const keys = await caches.keys(); if (keys.length) { const c = await caches.open(keys[0]); const urls = (await c.keys()).map(r => r.url); if (urls.some(u => u.endsWith('cairo-arabic.woff2'))) return; } await new Promise(r => setTimeout(r, 100)); } });
  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector('.task-row');
  const r = await page.evaluate(async () => {
    await document.fonts.ready;
    return {
      dir: document.documentElement.dir, title: document.title,
      cairo: [...document.fonts].filter(f => f.family.replace(/"/g, '') === 'Cairo').map(f => f.status),
      date: document.querySelector('.task-date').textContent,
      icons: document.querySelectorAll('svg.lucide').length,
    };
  });
  check('offline in Arabic: UI, local Cairo font from the cache, icons', r.dir === 'rtl' && r.title === 'أول بأول: مهام وتذكيرات' && r.cairo.includes('loaded') && r.date === '1 يناير 2030، 10:00 ص' && r.icons >= 7, JSON.stringify(r));
  await page.click('#btn-lang');
  check('offline switch to English works', (await page.textContent('.app-title')) === 'Awwal');
  check('offline: no console errors', offErrors.length === 0, offErrors.join(' | '));
  await context.close();
}

if (run('fixes')) {
  for (const [lang, expect] of [['ar', '17/10/2026'], ['en', 'DD/MM/YYYY']]) {
    const { context, page } = await setup({ lang });
    await page.click('#btn-add');
    await page.fill('#input-date', '');
    const ph = await page.evaluate(() => {
      const input = document.getElementById('input-date');
      const div = document.createElement('div');
      div.dir = getComputedStyle(input).direction;
      div.style.cssText = 'position:absolute;top:0;left:0;font-size:30px;white-space:nowrap';
      div.textContent = input.placeholder;
      document.body.appendChild(div);
      const r = document.createRange(); r.setStart(div.firstChild, 0); r.setEnd(div.firstChild, 2);
      const first = r.getBoundingClientRect().left;
      r.setStart(div.firstChild, input.placeholder.length - 2); r.setEnd(div.firstChild, input.placeholder.length);
      const last = r.getBoundingClientRect().left;
      div.remove();
      return { text: input.placeholder, dayFirstOnLeft: first < last };
    });
    check(`${lang}: date placeholder ${expect}, day on the left`, ph.text === expect && ph.dayFirstOnLeft, JSON.stringify(ph));
    await page.evaluate(l => setLanguage(l), lang === 'ar' ? 'en' : 'ar');
    const switched = await page.getAttribute('#input-date', 'placeholder');
    check(`${lang}: placeholder follows a language switch`, switched === (lang === 'ar' ? 'DD/MM/YYYY' : '17/10/2026'), switched);
    await context.close();
  }
  const { context, page } = await setup({ lang: 'ar', time: '2026-03-28T12:00:00+01:00', timezoneId: 'Europe/Berlin', seed: [] });
  await page.click('#btn-add');
  await page.click('[data-quick-date="tomorrow"]');
  await page.fill('#input-time', '2:30');
  await page.click('[data-period="AM"]');
  const summary = await page.textContent('#deadline-summary');
  check('Arabic clock-change note', summary.endsWith(' (بسبب تغيير التوقيت، سيُحفظ الوقت 3:30 ص بدلًا من 2:30 ص)'), summary);
  await page.fill('#input-date', '30/03/2026');
  const monday = await page.textContent('#deadline-summary');
  await page.click('#btn-calendar');
  const calText = await page.evaluate(() => [...document.querySelectorAll('[abbr], [aria-label], [title]')].map(e => [e.getAttribute('abbr'), e.getAttribute('aria-label'), e.getAttribute('title')].join(' ')).join(' ') + document.body.innerText);
  check('Monday is الاثنين in preview, calendar and tooltips', monday.startsWith('الموعد: الاثنين 30 مارس 2026') && calText.includes('الاثنين') && !calText.includes('الإثنين'), monday);
  await context.close();
  const st = await setup({ lang: 'ar' });
  check('progress line wording', (await st.page.textContent('#stats-text')) === 'تم إنجاز 1 من 3 اليوم', await st.page.textContent('#stats-text'));
  await st.context.close();
}

check('no console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
console.log(`\n${results.filter(r => r.startsWith('FAIL')).length} failed of ${results.length}`);
await browser.close();
