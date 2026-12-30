// Release checks for version 1.0: the new name, the Content Security Policy
// (no feature blocked), the privacy page and About, the form's discard
// question, message timing, date order, shortcuts and the manifest, the
// per-IP daily cap, and small layout fixes (stats link, phone Options label,
// space under the empty state).
// Run: node test21.mjs [names,...]   or   node run.mjs test21
// This suite tests the discard question, so lib.mjs must not answer it
process.env.KEEP_DISCARD_ASK = '1';
const { chromium, calm, REPO, OUT } = await import('./lib.mjs');
import fs from 'fs';
import { pathToFileURL } from 'url';

const BASE = process.env.BASE || 'http://localhost:8765/TaskManager-app/';
const AI_URL = 'https://task-manager-ai.ahmedalsoufi14.workers.dev';
const ONLY = process.argv[2] ? process.argv[2].split(',') : null;
const run = name => !ONLY || ONLY.includes(name);
const results = [];
const check = (name, ok, extra = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && extra !== '' ? '  -> ' + String(extra).slice(0, 400) : ''}`);
};
process.on('exit', code => { if (code) console.log(`CRASH  exit code ${code} after ${results.length} results`); });

const NOW = '2027-01-20T10:00:00+03:00';
const task = (id, name, datetime, more = {}) => ({ id, name, datetime, label: 'work', priority: 'medium', completed: false, reminder: 15, ...more });
const SEED = () => [
  task('a', 'Write report', '2027-01-20T15:00'),
  task('b', 'Buy milk', '2027-01-22T09:30', { label: 'personal', priority: 'low' }),
  task('c', 'Pay rent', '2027-01-18T09:00', { priority: 'high' }),
];
const PHONE = { viewport: { width: 390, height: 844 }, mobile: true };

const browser = await chromium.launch({ channel: 'chrome', headless: true });

async function open({ seed = SEED(), lang = 'en', theme = 'light', locale = 'en-GB', store = {}, viewport = { width: 1280, height: 900 }, mobile = false, route = null, clock = false, url = BASE } = {}) {
  const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, locale, timezoneId: 'Asia/Riyadh', acceptDownloads: true });
  const errors = [];
  if (!clock) await context.clock.setFixedTime(new Date(NOW));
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
  // Every Content Security Policy violation the page reports
  await context.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', e => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`), true);
  });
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
      await r.fulfill({ status: answer.status || 200, headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(answer.body) }).catch(() => {});
    });
  }
  const page = await context.newPage();
  if (clock) await page.clock.install({ time: new Date(NOW) });
  page.on('console', m => { if (m.type() === 'error' && !(m.location().url || '').startsWith(AI_URL) && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(url);
  if (url === BASE) {
    await page.waitForSelector(seed.length ? '.task-row' : '#empty-state');
    await page.waitForSelector('#btn-add svg');
  }
  return { context, page, errors, calls };
}

const until = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: 8000 }).then(() => true, () => false);
const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('tasks')));
const modalOpen = page => page.$eval('#modal-overlay', el => el.classList.contains('active'));
const csp = page => page.evaluate(() => window.__csp);
const toastText = page => page.evaluate(() => document.getElementById('toast').classList.contains('active') ? document.getElementById('toast-message').textContent : '');
async function openMenu(page) {
  await page.click('#btn-menu');
  await page.waitForSelector('#aside-overlay.active');
  await calm(page, 300);
}

// ── The new name ──
if (run('names')) {
  const files = ['i18n.js', 'index.html', 'manifest.webmanifest', 'privacy.html', 'README.md'];
  const old = /Task Manager|TASK MANAGER|مدير المهام/;
  // The About text names the old name once on purpose ("Task Manager is now Awwal")
  const noAbout = f => fs.readFileSync(REPO + f, 'utf8').split('\n').filter(l => !l.includes('about.new1')).join('\n');
  const hits = files.filter(f => old.test(noAbout(f)));
  check('no visible text says Task Manager or مدير المهام', hits.length === 0, hits.join(', '));
  for (const [lang, name, page320] of [['en', 'Awwal', true], ['ar', 'أول بأول', true]]) {
    const { context, page, errors } = await open({ lang, viewport: { width: 320, height: 640 }, mobile: true });
    const h = await page.evaluate(() => {
      const title = document.querySelector('.app-title');
      const box = title.getBoundingClientRect();
      const line = parseFloat(getComputedStyle(title).lineHeight) || 24;
      return { text: title.textContent, lines: Math.round(box.height / line), docTitle: document.title, wide: document.documentElement.scrollWidth <= innerWidth,
        small: [...document.querySelectorAll('.header .icon-btn')].filter(b => b.checkVisibility() && (b.getBoundingClientRect().width < 43.5 || b.getBoundingClientRect().height < 43.5)).length };
    });
    check(`${lang}: header says ${name}, on one line at 320 px, buttons stay 44 px, no sideways scroll`, h.text === name && h.lines <= 1 && h.wide && h.small === 0, JSON.stringify(h));
    check(`${lang}: page title is the store title`, h.docTitle === (lang === 'en' ? 'Awwal: Tasks & Reminders' : 'أول بأول: مهام وتذكيرات'), h.docTitle);
    check(`${lang}: no console errors`, errors.length === 0, errors.join('|'));
    await context.close();
  }
  const html = fs.readFileSync(REPO + 'index.html', 'utf8');
  check('link preview tags use the new name and tagline', /og:title" content="Awwal: Tasks &amp; Reminders"/.test(html) && /og:description" content="Stay on top of it, one task at a time\./.test(html) && /twitter:title" content="Awwal/.test(html));
  const report = await (async () => {
    const { context, page } = await open({ lang: 'en' });
    const [dl] = await Promise.all([page.waitForEvent('download'), (async () => { await openMenu(page); await page.click('#btn-export'); })()]);
    const text = fs.readFileSync(await dl.path(), 'utf8');
    const [bk] = await Promise.all([page.waitForEvent('download'), page.click('#btn-backup')]);
    const out = { file: dl.suggestedFilename(), first: text.replace('﻿', '').split('\n')[0], backup: bk.suggestedFilename() };
    await context.close();
    return out;
  })();
  check('export report and backup files carry the new name', report.file === 'awwal-report.txt' && /^AWWAL/.test(report.first) && report.backup === 'awwal-backup.json', JSON.stringify(report));
  // An old backup file (any name) still restores
  const { context, page } = await open({ seed: [] });
  await openMenu(page);
  await page.setInputFiles('#restore-file-input', { name: 'tasks-backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(SEED())) });
  check('an old tasks-backup.json still restores', await until(page, () => JSON.parse(localStorage.getItem('tasks')).length === 3));
  const keys = await page.evaluate(() => Object.keys(localStorage));
  check('storage keys keep their names', keys.includes('tasks') && keys.includes('lang') && keys.includes('theme'));
  await context.close();
}

// ── Content Security Policy ──
if (run('csp')) {
  const html = fs.readFileSync(REPO + 'index.html', 'utf8');
  const policy = html.match(/Content-Security-Policy" content="([^"]+)"/)?.[1] || '';
  check('the page has a strict policy: scripts only from this site, no inline script or eval', /script-src 'self'(;|$)/.test(policy) && !/unsafe-eval/.test(policy) && !/script-src[^;]*unsafe-inline/.test(policy) && /object-src 'none'/.test(policy) && /base-uri 'none'/.test(policy), policy);
  check('there is no inline script and no inline event handler', !/<script(?![^>]*\ssrc=)[^>]*>/.test(html) && !/\son[a-z]+="/.test(html));
  // Use as many features as possible, then ask for violations
  const { context, page, errors } = await open({ lang: 'en', route: (path) => path === 'parse'
    ? { body: { name: 'Call Sam', date: null, time: null, label: 'personal', priority: 'low', reminder: null, repeat: null } }
    : { status: 500, body: { error: 'failed' } }, store: { ai: 'on' } });
  await page.waitForSelector('html.ai-on');
  await page.fill('#ai-quick-input', 'Call Sam');
  await page.press('#ai-quick-input', 'Enter');
  await page.click('.seg-btn[data-view="month"], [data-view="month"]');
  await calm(page, 500);
  await page.click('[data-view="week"]');
  await calm(page, 500);
  await page.click('[data-view="list"]');
  await page.click('#btn-stats-card');
  await page.waitForSelector('.stats-overlay.active');
  await calm(page, 600);
  await page.keyboard.press('Escape');
  await calm(page, 300);
  await openMenu(page);
  await page.click('#btn-about');
  await page.waitForSelector('#about-overlay.active');
  await page.click('#btn-about-done');
  await page.click('#btn-sync');
  await page.waitForSelector('.sync-overlay.active');
  await calm(page, 400);
  await page.keyboard.press('Escape');
  await page.click('#btn-help');
  await page.waitForSelector('.help-overlay.active, #help-overlay.active, .tour-help', { timeout: 8000 }).catch(() => {});
  await calm(page, 600);
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.getElementById('btn-close-aside')?.click());
  await page.click('#btn-add');
  await page.waitForSelector('#modal-overlay.active');
  await page.click('#btn-calendar');
  await calm(page, 400);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.click('#btn-lang');
  await calm(page, 400);
  await page.click('#btn-lang');
  await calm(page, 300);
  const found = await csp(page);
  check('no Content Security Policy violation while using the main features', found.length === 0, found.join(' | '));
  check('no console errors across the features', errors.length === 0, errors.join('|'));
  const frame = await page.evaluate(() => document.documentElement.hidden);
  check('the page is visible when not framed', frame === false);
  await context.close();
  // Framed (here by another page, which runs the same code path as another site): hidden
  const ctx2 = await browser.newContext({ locale: 'en-GB' });
  const outer = await ctx2.newPage();
  // A bare page on the same address (no policy of its own), made up here
  await outer.route(BASE + '__frame', r => r.fulfill({ contentType: 'text/html', body: '<!DOCTYPE html><title>frame</title>' }));
  await outer.goto(BASE + '__frame');
  const inner = await outer.evaluate(url => new Promise(resolve => {
    const frame = document.createElement('iframe');
    frame.width = 800; frame.height = 600;
    frame.addEventListener('load', () => resolve(frame.contentDocument ? frame.contentDocument.documentElement.hidden : 'no document'));
    frame.src = url;
    document.body.append(frame);
  }), BASE);
  check('a page framed by another site hides itself', inner === true, inner);
  await ctx2.close();
}

// ── Privacy policy page and About ──
if (run('privacy')) {
  for (const [lang, query] of [['en', '?lang=en'], ['ar', '?lang=ar']]) {
    const { context, page, errors } = await open({ lang, url: BASE + 'privacy.html' + query, seed: [] });
    await calm(page, 300);
    const p = await page.evaluate(() => ({
      dir: document.documentElement.dir, lang: document.documentElement.lang,
      enShown: !document.getElementById('doc-en').hidden, arShown: !document.getElementById('doc-ar').hidden,
      text: document.querySelector('.legal-doc:not([hidden])').textContent,
      h1: document.querySelector('.legal-doc:not([hidden]) h1').textContent,
      wide: document.documentElement.scrollWidth <= innerWidth,
      issues: [...document.querySelectorAll('.legal-doc:not([hidden]) a')].some(a => a.href === 'https://github.com/ahmedalsoufi14-4r4s/TaskManager-app/issues'),
      back: document.querySelector('.legal-back').getAttribute('href'),
    }));
    check(`${lang}: privacy page shows its own language and direction`, p.lang === lang && p.dir === (lang === 'ar' ? 'rtl' : 'ltr') && p.enShown === (lang === 'en') && p.arShown === (lang === 'ar'), JSON.stringify(p));
    const topics = lang === 'en'
      ? ['AI features', 'Voice input', 'Sync between devices', 'Reminders while the app is closed', 'Smart search', 'Anthropic', 'Cloudflare', 'GitHub Issues', 'the browser must be running for reminders to arrive; the app itself can be closed']
      : ['ميزات الذكاء الاصطناعي', 'الإدخال الصوتي', 'المزامنة', 'التذكيرات والتطبيق مغلق', 'البحث الذكي', 'Anthropic', 'Cloudflare', 'GitHub Issues', 'يجب أن يكون المتصفح قيد التشغيل لتصل التذكيرات'];
    const missing = topics.filter(x => !p.text.includes(x));
    check(`${lang}: it covers local storage, AI, voice, sync, reminders, smart search and the browser note`, missing.length === 0, missing.join(' | '));
    check(`${lang}: contact is GitHub Issues, back link goes to the app, no sideways scroll`, p.issues && p.back === './' && p.wide);
    check(`${lang}: no console errors and no policy violations`, errors.length === 0 && (await csp(page)).length === 0, errors.join('|') + (await csp(page)).join('|'));
    await page.click('#legal-lang');
    const sw = await page.evaluate(() => ({ lang: document.documentElement.lang, dir: document.documentElement.dir }));
    check(`${lang}: the language button switches the page`, sw.lang === (lang === 'en' ? 'ar' : 'en') && sw.dir === (lang === 'en' ? 'rtl' : 'ltr'), JSON.stringify(sw));
    await context.close();
  }
  // Follows the app's saved language
  const saved = await open({ lang: 'ar', url: BASE + 'privacy.html', seed: [] });
  check('the page follows the language saved by the app', await saved.page.evaluate(() => document.documentElement.lang) === 'ar');
  await saved.context.close();
  // Dark theme and phone
  const dark = await open({ lang: 'en', theme: 'dark', url: BASE + 'privacy.html?lang=en', seed: [], ...PHONE });
  const d = await dark.page.evaluate(() => ({ theme: document.documentElement.dataset.theme, wide: document.documentElement.scrollWidth <= innerWidth,
    bg: getComputedStyle(document.body).backgroundColor, small: [...document.querySelectorAll('button, a.legal-back, a.legal-brand')].filter(el => el.getBoundingClientRect().height < 43.5).length }));
  check('privacy page: dark theme, fits a phone, 44 px controls', d.theme === 'dark' && d.wide && d.bg === 'rgb(16, 13, 28)' && d.small === 0, JSON.stringify(d));
  await dark.context.close();

  // From the menu
  const { context, page } = await open({ lang: 'en' });
  await openMenu(page);
  const link = await page.evaluate(() => { const a = document.getElementById('link-privacy'); return { href: a.getAttribute('href'), target: a.target, rel: a.rel, h: a.getBoundingClientRect().height }; });
  check('the menu links to the privacy policy in a new page', link.href === 'privacy.html' && link.target === '_blank' && /noopener/.test(link.rel) && link.h >= 44, JSON.stringify(link));
  const readme = fs.readFileSync(REPO + 'README.md', 'utf8');
  check('the README links to the privacy policy', /privacy\.html/.test(readme));
  // About
  await page.click('#btn-about');
  await page.waitForSelector('#about-overlay.active');
  await calm(page, 300);
  const a = await page.evaluate(() => ({
    version: document.getElementById('about-version').textContent, name: document.querySelector('.about-name').textContent,
    focus: document.activeElement.id, links: [...document.querySelectorAll('.about-link')].map(x => x.getAttribute('href') + ' ' + x.target),
    news: document.querySelectorAll('.about-new li').length, fits: document.querySelector('.about-dialog').getBoundingClientRect().bottom <= innerHeight + 1,
  }));
  check('About shows version 1.0.0, what is new, privacy and report links', a.version === 'Version 1.0.0' && a.name === 'Awwal' && a.news >= 3
    && a.links.some(l => l.startsWith('privacy.html _blank')) && a.links.some(l => l.includes('github.com/ahmedalsoufi14-4r4s/TaskManager-app/issues/new')) && a.fits, JSON.stringify(a));
  check('About puts focus inside and Escape closes it, returning focus to its row', a.focus === 'btn-about-done'
    && await (async () => { await page.keyboard.press('Escape'); await calm(page, 300); return page.evaluate(() => !document.getElementById('about-overlay').classList.contains('active') && document.activeElement.id === 'btn-about' && document.getElementById('aside-overlay').classList.contains('active')); })());
  const changelog = fs.existsSync(REPO + 'CHANGELOG.md') ? fs.readFileSync(REPO + 'CHANGELOG.md', 'utf8') : '';
  check('the version in About matches the changelog', /## \[?1\.0\.0\]?/.test(changelog));
  await page.selectOption('#pref-lang', 'ar');
  await calm(page, 300);
  await page.click('#btn-about');
  await page.waitForSelector('#about-overlay.active');
  check('About in Arabic', await page.evaluate(() => document.getElementById('about-version').textContent === 'الإصدار 1.0.0' && document.querySelector('.about-name').textContent === 'أول بأول'));
  await context.close();

  // The notification sentence in the hint and in Help, both languages
  for (const lang of ['en', 'ar']) {
    const { context, page } = await open({ lang });
    await openMenu(page);
    const hint = await page.evaluate(() => document.getElementById('notif-hint')?.textContent || document.querySelector('[data-i18n="menu.notificationsHint"]')?.textContent || '');
    const want = lang === 'en' ? 'the browser must be running for reminders to arrive; the app itself can be closed' : 'يجب أن يكون المتصفح قيد التشغيل لتصل التذكيرات';
    check(`${lang}: the notifications hint says the browser must be running on a computer`, hint.includes(want), hint.slice(0, 200));
    const strings = await page.evaluate(() => ({ guide: t('guide.notifications.text'), tip: t('help.tip.reminders') }));
    check(`${lang}: Help says it too`, strings.guide.includes(want) && strings.tip.includes(want));
    await context.close();
  }
}

// ── The form: discard question, "added" message ──
if (run('form')) {
  const { context, page, errors } = await open({});
  await page.click('#btn-add');
  await page.waitForSelector('#modal-overlay.active');
  await page.click('#btn-cancel');
  check('closing a form with no changes needs no question', !(await modalOpen(page)));
  await page.click('#btn-add');
  await page.waitForSelector('#modal-overlay.active');
  await page.fill('#input-name', 'Draft task');
  await page.click('#btn-cancel');
  const ask = await page.evaluate(() => ({ shown: !document.getElementById('discard-ask').hidden, focus: document.activeElement.id, open: document.getElementById('modal-overlay').classList.contains('active'), name: document.getElementById('input-name').value }));
  check('Cancel with typed text asks before discarding, and keeps what was typed', ask.shown && ask.open && ask.name === 'Draft task' && ask.focus === 'btn-keep-editing', JSON.stringify(ask));
  await page.click('#btn-keep-editing');
  check('Keep editing goes back to the name field', await page.evaluate(() => document.getElementById('discard-ask').hidden && document.activeElement.id === 'input-name'));
  await page.keyboard.press('Escape');
  check('Escape asks too, and a second Escape goes back to the form', await page.evaluate(() => !document.getElementById('discard-ask').hidden));
  await page.keyboard.press('Escape');
  check('the second Escape keeps the form', await page.evaluate(() => document.getElementById('discard-ask').hidden) && await modalOpen(page));
  await page.click('#btn-close-modal');
  check('the X asks as well', await page.evaluate(() => !document.getElementById('discard-ask').hidden));
  await page.click('#btn-discard');
  await calm(page, 300);
  check('Discard closes the form and saves nothing', !(await modalOpen(page)) && (await stored(page)).length === 3);
  await page.click('#btn-add');
  await page.waitForSelector('#modal-overlay.active');
  check('a reopened form starts without the question', await page.evaluate(() => document.getElementById('discard-ask').hidden && document.getElementById('input-name').value === ''));
  // Saving from the form says "Task added", with Undo and Edit
  await page.fill('#input-name', 'From the form');
  await page.click('#btn-save');
  await calm(page, 300);
  const t1 = await page.evaluate(() => ({ text: document.getElementById('toast').classList.contains('active') ? document.getElementById('toast-message').textContent : '',
    undo: !document.getElementById('toast-action').hidden, edit: !document.getElementById('toast-action-2').hidden }));
  check('saving a new task from the form shows "Task added" with Undo and Edit', /^Task added/.test(t1.text) && t1.undo && t1.edit, JSON.stringify(t1));
  await page.click('#toast-action');
  await calm(page, 500);
  check('Undo removes the task again', !(await stored(page)).some(x => x.name === 'From the form'));
  // Editing does not say "added"
  await page.click('.task-row[data-id="a"] .task-name');
  await page.waitForSelector('#modal-overlay.active');
  await page.fill('#input-name', 'Write the report');
  await page.click('#btn-save');
  await calm(page, 300);
  check('editing a task does not say "Task added"', !/^Task added/.test(await toastText(page)));
  // Time field: an impossible time is flagged on leaving the field
  await page.click('#btn-add');
  await page.waitForSelector('#modal-overlay.active');
  await page.fill('#input-time', '25:00');
  await page.press('#input-time', 'Tab');
  const bad = await page.evaluate(() => ({ err: document.getElementById('deadline-error').textContent, shown: !document.getElementById('deadline-error').hidden, invalid: document.getElementById('input-time').classList.contains('invalid') }));
  check('25:00 is flagged as soon as the field is left', bad.shown && bad.invalid && /time like/i.test(bad.err), JSON.stringify(bad));
  await page.fill('#input-time', '8pm');
  await page.press('#input-time', 'Tab');
  const good = await page.inputValue('#input-time');
  check('a clear time is tidied to "8:00 PM"', good === '8:00 PM', good);
  check('no console errors in the form', errors.length === 0, errors.join('|'));
  await context.close();
  // Arabic shows the period too, as English does
  const ar = await open({ lang: 'ar', seed: [] });
  await ar.page.click('#btn-add');
  await ar.page.waitForSelector('#modal-overlay.active');
  await ar.page.fill('#input-time', '8.30pm');
  await ar.page.press('#input-time', 'Tab');
  const arTime = await ar.page.inputValue('#input-time');
  check('Arabic: the time field shows the period like English (8:30 م)', arTime === '8:30 م', arTime);
  await ar.context.close();
}

// ── Messages wait while you read them ──
if (run('toast')) {
  const { context, page } = await open({ clock: true });
  const show = (withUndo) => page.evaluate(w => showToast(() => 'Message', w ? 'toast.undo' : null, w ? () => {} : null), withUndo);
  const active = () => page.evaluate(() => document.getElementById('toast').classList.contains('active'));
  await show(false);
  await page.clock.runFor(5000);
  const plain5 = await active();
  await page.clock.runFor(1500);
  check('a message with no action lasts about 6 s', plain5 && !(await active()));
  await show(true);
  await page.clock.runFor(8000);
  const undo8 = await active();
  await page.clock.runFor(3000);
  check('a message with Undo lasts longer (about 10 s)', undo8 && !(await active()));
  await show(true);
  const box = await page.locator('#toast').boundingBox();
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  await page.clock.runFor(30000);
  const hovered = await active();
  await page.mouse.move(2, 2);
  await page.clock.runFor(9000);
  const left = await active();
  await page.clock.runFor(2000);
  check('it waits while the pointer is over it, then goes after the pointer leaves', hovered && left && !(await active()));
  await show(true);
  await page.focus('#toast-action');
  await page.clock.runFor(30000);
  const focused = await active();
  await page.evaluate(() => document.activeElement.blur());
  await page.clock.runFor(11000);
  check('it waits while a button in it has focus', focused && !(await active()));
  await context.close();
}

// ── Date order ──
if (run('dates')) {
  // Always day first: a US browser reads and shows dates like a UK one
  for (const [locale, lang, order, ph] of [['en-GB', 'en', 'dmy', 'DD/MM/YYYY'], ['en-US', 'en', 'dmy', 'DD/MM/YYYY'], ['en-US', 'ar', 'dmy', null], ['ar-SA', 'ar', 'dmy', null]]) {
    const { context, page } = await open({ locale, lang, seed: [] });
    await page.click('#btn-add');
    await page.waitForSelector('#modal-overlay.active');
    await page.fill('#input-date', '03/04/2027');
    await page.fill('#input-time', '9am');
    await page.press('#input-time', 'Tab');
    const r = await page.evaluate(() => ({ ph: document.getElementById('input-date').placeholder, parsed: parseDateText(document.getElementById('input-date').value).date,
      label: document.querySelector('label[for="input-date"]')?.textContent || '' }));
    const want = order === 'mdy' ? '2027-03-04' : '2027-04-03';
    check(`${locale} ${lang}: 03/04/2027 is read ${order === 'mdy' ? 'month first (4 March)' : 'day first (3 April)'}`, r.parsed === want && (ph === null || r.ph === ph), JSON.stringify(r));
    // Saved and shown back in the same order
    await page.fill('#input-name', 'Order check');
    await page.click('#btn-save');
    await calm(page, 300);
    const t0 = (await stored(page))[0];
    await page.click('.task-row .task-name');
    await page.waitForSelector('#modal-overlay.active');
    const again = await page.inputValue('#input-date');
    check(`${locale} ${lang}: the stored date is ${want} and the form shows it back as typed`, t0.datetime.startsWith(want) && again === '03/04/2027', `${t0.datetime} ${again}`);
    await context.close();
  }
}

// ── Shortcuts and the manifest ──
if (run('manifest')) {
  const m = JSON.parse(fs.readFileSync(REPO + 'manifest.webmanifest', 'utf8'));
  check('manifest: name, short name, id and start URL', /Awwal/.test(m.name) && /أول بأول/.test(m.name) && m.short_name === 'Awwal' && m.id === './' && m.start_url === './' && m.scope === './', JSON.stringify([m.name, m.short_name, m.id]));
  check('manifest: description with the tagline, categories, display', /Stay on top of it, one task at a time/.test(m.description) && /خلّص مهامك أول بأول/.test(m.description) && m.categories.includes('productivity') && m.display === 'standalone');
  const sizeOf = f => { const b = fs.readFileSync(REPO + f); return b.toString('ascii', 12, 16) === 'IHDR' ? [b.readUInt32BE(16), b.readUInt32BE(20)] : null; };
  const iconBad = m.icons.filter(i => { const s = sizeOf(i.src); return !s || `${s[0]}x${s[1]}` !== i.sizes; });
  check('manifest: icons exist at their stated sizes, any and maskable', iconBad.length === 0 && m.icons.some(i => i.purpose === 'maskable' && i.sizes === '512x512') && m.icons.some(i => i.purpose === 'any' && i.sizes === '512x512'), JSON.stringify(iconBad));
  // Maskable: the picture must stay inside the central 80% circle, the rest being plain background
  const pngjs = (await import('pngjs')).PNG;
  const png = pngjs.sync.read(fs.readFileSync(REPO + 'icons/icon-maskable-512.png'));
  const px = (x, y) => { const i = (png.width * y + x) * 4; return [png.data[i], png.data[i + 1], png.data[i + 2], png.data[i + 3]]; };
  const white = []; // the white card of the icon
  for (let y = 0; y < 512; y += 2) for (let x = 0; x < 512; x += 2) { const p = px(x, y); if (p[0] > 245 && p[1] > 245 && p[2] > 245) white.push([x, y]); }
  const far = Math.max(...white.map(([x, y]) => Math.hypot(x - 256, y - 256)));
  check('manifest: the maskable icon is opaque and its card sits inside the safe circle', px(0, 0)[3] === 255 && px(511, 511)[3] === 255 && far <= 512 * 0.4, `farthest ${far.toFixed(0)} of ${512 * 0.4}`);
  const shotBad = m.screenshots.filter(s => { const z = fs.existsSync(REPO + s.src) ? sizeOf(s.src) : null; return !z || `${z[0]}x${z[1]}` !== s.sizes; });
  check('manifest: desktop and phone screenshots exist at their stated sizes', shotBad.length === 0 && m.screenshots.some(s => s.form_factor === 'wide') && m.screenshots.some(s => s.form_factor === 'narrow'), JSON.stringify(shotBad.map(s => s.src)));
  check('manifest: shortcuts New task and Calendar', m.shortcuts.length === 2 && m.shortcuts[0].name === 'New task' && m.shortcuts[1].name === 'Calendar');
  const sw = fs.readFileSync(REPO + 'sw.js', 'utf8');
  const shell = ['boot.js', 'privacy.html', 'legal.css', 'legal.js', 'icons/icon-maskable-192.png', 'icons/icon-maskable-512.png'].filter(f => !sw.includes(`'${f}'`));
  check('the new files are in the service worker app shell', shell.length === 0, shell.join(','));
  // The shortcuts do what they say
  for (const [name, check1] of [['new', async p => until(p, () => document.getElementById('modal-overlay').classList.contains('active'))],
    ['calendar', async p => until(p, () => document.querySelector('[data-view="month"]').getAttribute('aria-pressed') === 'true')]]) {
    const { context, page } = await open({ url: BASE + '?shortcut=' + name });
    check(`shortcut ?shortcut=${name} opens the right place and cleans the address`, await check1(page) && !/shortcut/.test(await page.evaluate(() => location.search)));
    await context.close();
  }
}

// ── The daily cap for each IP ──
if (run('limits')) {
  // The guard's code, run here with a stand-in for the Durable Object base class
  let src = fs.readFileSync(REPO + 'worker/src/guard.js', 'utf8');
  src = src.replace("import { DurableObject } from 'cloudflare:workers';", 'class DurableObject { constructor(ctx) { this.ctx = ctx; } }');
  const file = OUT + '/guard-under-test.mjs';
  fs.writeFileSync(file, src);
  const { Guard } = await import(pathToFileURL(file).href + '?' + Date.now());
  const store = new Map();
  const ctx = { storage: {
    get: async k => store.get(k),
    put: async (k, v) => { store.set(k, v); },
    delete: async keys => { [keys].flat().forEach(k => store.delete(k)); },
    list: async ({ prefix, end, limit }) => new Map([...store].filter(([k]) => k.startsWith(prefix) && (!end || k < end)).slice(0, limit)),
  } };
  const guard = new Guard(ctx, {});
  const A = '1.2.3.4', B = '5.6.7.8';
  let last;
  for (let i = 0; i < 5; i++) last = await guard.take(A, 100, 1000, 'usage', 5);
  check('an IP can use its own daily share', last.ok === true);
  const over = await guard.take(A, 100, 1000, 'usage', 5);
  check('past its share, that IP gets ip_daily_limit with a time to wait', over.ok === false && over.error === 'ip_daily_limit' && over.retryAfter > 0 && over.retryAfter <= 86400, JSON.stringify(over));
  const other = await guard.take(B, 100, 1000, 'usage', 5);
  check('another IP is not affected', other.ok === true);
  const voice = await guard.take(A, 100, 1000, 'transcribe', 5);
  check('voice counts apart from Claude for the same IP', voice.ok === true);
  const total = await guard.take('9.9.9.9', 100, 6, 'usage', 5);
  check('the daily cap for everyone still applies (daily_limit)', total.ok === false && total.error === 'daily_limit', JSON.stringify(total));
  const noCap = await guard.take('7.7.7.7', 100, 1000, 'usage', 0);
  check('a limit of 0 or missing means no per-IP cap here (the Worker passes a default, never 0)', noCap.ok === true);
  // Yesterday's per-IP counts are removed on a new day
  [...store.keys()].filter(k => k.startsWith('ip:usage:')).forEach(k => store.set(k.replace(/\d{4}-\d{2}-\d{2}/, '2020-01-01'), store.get(k)) && store.delete(k));
  store.set('usage', { day: '2020-01-01', count: 3 });
  const fresh = await guard.take(A, 100, 1000, 'usage', 5);
  const leftover = [...store.keys()].filter(k => k.startsWith('ip:usage:2020'));
  check('a new day starts fresh and old per-IP counts are deleted', fresh.ok === true && leftover.length === 0, leftover.join(','));
  const index = fs.readFileSync(REPO + 'worker/src/index.js', 'utf8');
  const toml = fs.readFileSync(REPO + 'worker/wrangler.toml', 'utf8');
  check('the Worker passes a per-IP daily cap on both Claude and voice routes, with settings and a safe default', /DAILY_PER_IP\) \|\| 40/.test(index) && /TRANSCRIBE_PER_IP\) \|\| 20/.test(index) && /DAILY_PER_IP = "40"/.test(toml) && /TRANSCRIBE_PER_IP = "20"/.test(toml));

  // What the person sees, in both languages
  for (const lang of ['en', 'ar']) {
    const { context, page } = await open({ lang, store: { ai: 'on' }, route: path => ({ status: 429, body: { error: 'ip_daily_limit', retryAfter: 3600 } }) });
    await page.waitForSelector('html.ai-on');
    await page.fill('#ai-quick-input', 'Call Sam tomorrow');
    await page.click('#btn-quick-more');
    await page.waitForSelector('#modal-overlay.active');
    await until(page, () => !document.querySelector('.ai-note')?.hidden);
    await calm(page, 400);
    const note = await page.evaluate(() => ({ text: t('ai.noteIpDaily'), shown: document.querySelector('.ai-note')?.textContent || '', name: document.getElementById('input-name').value }));
    check(`${lang}: the form still opens with the words and says the person's own share is used up`, note.shown === note.text && note.name.includes('Sam'), JSON.stringify(note).slice(0, 300));
    const texts = await page.evaluate(() => ['ai.ipDailyLimit', 'ai.noteIpDaily', 'ai.micIpDaily'].map(k => t(k, { code: 'ip_daily_limit' })));
    const friendly = lang === 'en' ? texts.every(x => /share/.test(x)) && [0, 2].every(i => /tomorrow/i.test(texts[i]))
      : texts.every(x => /حصتك/.test(x)) && [0, 2].every(i => /غدًا/.test(texts[i]));
    check(`${lang}: the three messages are friendly, say "your share" and when it comes back`, friendly, texts.join(' | '));
    await context.close();
  }
}

// ── Small layout fixes ──
if (run('layout')) {
  const { context, page } = await open({ lang: 'en', seed: [], viewport: { width: 320, height: 640 }, mobile: true });
  const l = await page.evaluate(() => {
    const r = el => el.getBoundingClientRect();
    const more = document.getElementById('btn-quick-more');
    const short = document.querySelector('.quick-more-short');
    const add = document.getElementById('btn-add');
    const empty = document.getElementById('empty-state');
    const help = document.getElementById('btn-empty-help');
    return { moreW: r(more).width, moreH: r(more).height, shortVisible: short.checkVisibility() && r(short).width > 0, shortText: short.textContent,
      inputW: r(document.getElementById('ai-quick-input')).width, wide: document.documentElement.scrollWidth <= innerWidth,
      helpVisible: help.checkVisibility(), helpH: r(help).height, emptyBottomGap: Math.round(r(empty).bottom + parseFloat(getComputedStyle(empty).marginBottom) - r(add).top) };
  });
  check('phone: Options has a short label under its icon and the bar still fits at 320 px', l.shortVisible && l.shortText === 'Options' && l.moreW >= 43.9 && l.moreH >= 43.9 && l.inputW >= 100 && l.wide, JSON.stringify(l));
  check('phone: the empty state has a Help button of 44 px', l.helpVisible && l.helpH >= 44, JSON.stringify(l));
  await page.evaluate(() => document.getElementById('btn-empty-help').scrollIntoView({ block: 'end' }));
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  const clear = await page.evaluate(() => {
    const a = document.getElementById('btn-add').getBoundingClientRect(), h = document.getElementById('btn-empty-help').getBoundingClientRect();
    return !(h.right > a.left && h.left < a.right && h.bottom > a.top && h.top < a.bottom);
  });
  check('phone: scrolled to the end, the round Add button does not cover the Help button', clear);
  const gap = await page.evaluate(() => { const e = document.getElementById('empty-state').getBoundingClientRect(); return document.getElementById('btn-add').getBoundingClientRect().top - e.bottom; });
  check('phone: scrolled to the end, the empty state ends above the round Add button', gap >= 0, gap);
  await page.click('#btn-empty-help');
  check('the empty state Help button opens Help', await until(page, () => document.querySelector('.help-overlay.active, #help-overlay.active, [class*="help"].active') !== null));
  await context.close();

  for (const lang of ['en', 'ar']) {
    const d = await open({ lang });
    const s = await d.page.evaluate(() => {
      const link = document.querySelector('.stats-link');
      const card = document.querySelector('.stats').getBoundingClientRect();
      const r = link.getBoundingClientRect();
      return { text: link.textContent.trim(), visible: link.checkVisibility(), inside: r.top >= card.top && r.bottom <= card.bottom, arrow: !!link.querySelector('.stats-arrow') };
    });
    check(`${lang}: the progress card says it opens statistics`, s.visible && s.inside && s.arrow && s.text === (lang === 'en' ? 'See your stats' : 'إحصائياتك'), JSON.stringify(s));
    await d.page.click('#btn-stats-card');
    check(`${lang}: and tapping it does`, await until(d.page, () => !!document.querySelector('.stats-overlay.active')));
    await d.context.close();
  }
}

await browser.close();
const failed = results.filter(ok => !ok).length;
console.log(`\n${failed} failed of ${results.length}`);
process.exit(failed ? 1 : 0);
