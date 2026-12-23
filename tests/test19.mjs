// Tooltips (tips.js): every control has a tip in both languages, hover and
// keyboard focus, long press on a phone, Help mode, the Show tips switch,
// screen edges, right to left, contrast and reduced motion.
// Run: node test19.mjs [all|coverage,hover,focus,touch,help,switch,edges,rtl,looks]
import { chromium } from './lib.mjs';
import { calm } from './lib.mjs';

const BASE = process.env.BASE || 'http://localhost:8765/TaskManager-app/';
const PARTS = (process.argv[2] || 'all').split(',');
const run = s => PARTS.includes('all') || PARTS.includes(s);
const results = [];
const printResult = line => { results.push(line); console.log(line); };
process.on('exit', code => { if (code) console.log(`CRASH  exit code ${code} after ${results.length} results`); });
const check = (name, ok, extra = '') => printResult(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra !== '' ? '  -> ' + extra : ''}`);
const errors = [];
const browser = await chromium.launch({ channel: 'chrome', headless: true });

// Wednesday 20 January 2027, 10:00 in Riyadh
const NOW = '2027-01-20T10:00:00+03:00';
const PHONE = { viewport: { width: 390, height: 844 }, mobile: true };
const AI_URL = 'https://task-manager-ai.ahmedalsoufi14.workers.dev';
const task = (id, name, datetime, more = {}) => ({
  id, name, datetime, label: 'work', priority: 'medium', completed: false, reminder: 30, ...more,
});
const SEED = () => [
  task('a', 'Groceries', '2027-01-25T12:00', { checklist: [{ text: 'Milk', done: true }, { text: 'Eggs', done: false }] }),
  task('b', 'Weekly review', '2027-01-26T12:00', { repeat: { every: 1, unit: 'week' }, priority: 'high' }),
  task('c', 'Old overdue', '2027-01-10T08:00'),
  task('d', 'No date', ''),
];

async function open({ lang = 'en', theme = 'light', store = {}, seed = SEED(), viewport = { width: 1280, height: 900 }, mobile = false, reduced = false, fresh = false } = {}) {
  const context = await browser.newContext({
    viewport, isMobile: mobile, hasTouch: mobile, locale: 'en-GB', timezoneId: 'Asia/Riyadh',
    reducedMotion: reduced ? 'reduce' : 'no-preference',
  });
  await context.clock.setFixedTime(new Date(NOW));
  await context.addInitScript(([seed, lang, theme, store, fresh]) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.clear();
    localStorage.setItem('backupCheck', String(Date.now()));
    if (fresh) return;
    localStorage.setItem('tasks', JSON.stringify(seed));
    localStorage.setItem('lang', lang);
    localStorage.setItem('theme', theme);
    localStorage.setItem('tour', 'done');
    Object.entries(store).forEach(([k, v]) => localStorage.setItem(k, v));
  }, [seed, lang, theme, store, fresh]);
  await context.route(AI_URL + '/**', r => r.abort());
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::/.test(m.text())) errors.push(m.text()); });
  await page.goto(BASE);
  await page.waitForSelector(fresh || !seed.length ? '#btn-add' : '.task-row');
  await page.waitForSelector('#btn-add svg');
  await page.waitForFunction(() => typeof window.tipFor === 'function');
  return { context, page };
}

const tipShown = page => page.$eval('#tip', el => el.classList.contains('show')).catch(() => false);
const waitTip = (page, on = true) => page.waitForFunction(on => document.getElementById('tip').classList.contains('show') === on, on, { timeout: 4000 }).then(() => true, () => false);
const tipInfo = page => page.evaluate(() => {
  const tip = document.getElementById('tip');
  const rect = tip.getBoundingClientRect();
  const key = tip.querySelector('.tip-key');
  return {
    name: tip.querySelector('.tip-name').textContent, text: tip.querySelector('.tip-text').textContent,
    key: key.hidden ? '' : key.textContent, rect: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
    vw: document.documentElement.clientWidth, vh: document.documentElement.clientHeight, side: tip.dataset.side,
    target: document.querySelector('.tip-target')?.id || document.querySelector('.tip-target')?.className || '',
  };
});
const helpOn = page => page.evaluate(() => document.body.classList.contains('help-mode'));
const modalOpen = page => page.$eval('#modal-overlay', el => el.classList.contains('active'));
const asideOpen = page => page.$eval('#aside-overlay', el => el.classList.contains('active'));
const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('tasks')));
const center = async (page, selector) => {
  await page.locator(selector).first().scrollIntoViewIfNeeded();
  const box = await page.locator(selector).first().boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

// A touch held on an element, with real touch events
async function touchHold(page, selector, ms = 700) {
  const cdp = await page.context().newCDPSession(page);
  const { x, y } = await center(page, selector);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await new Promise(r => setTimeout(r, ms));
  return async () => { await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await cdp.detach(); };
}
async function touchTap(page, selector) {
  const end = await touchHold(page, selector, 40);
  await end();
}

// Interactive elements that have no tip, or one without text in this language
const uncovered = page => page.evaluate(() => {
  const bad = [];
  const selector = 'button, input, select, textarea, a[href], [role=button], [role=menuitem], [role=tab], summary, [tabindex]:not([tabindex="-1"])';
  for (const el of document.querySelectorAll(selector)) {
    if (el.type === 'hidden' || el.type === 'file' || !el.checkVisibility() || el.closest('[inert]')) continue;
    const name = el.id ? '#' + el.id : el.tagName.toLowerCase() + '.' + [...el.classList].join('.');
    const tip = window.tipFor(el, true);
    if (!tip) bad.push(name + ' has no tip');
    else if (!tip.has) bad.push(name + ' has no text for ' + tip.id);
    else if (!tip.name) bad.push(name + ' has no name');
  }
  return bad;
});

const closeAll = async page => {
  for (let i = 0; i < 4; i++) { await page.keyboard.press('Escape'); await calm(page, 300); }
};

// ── Coverage ──
async function coverage(lang) {
  const { context, page } = await open({ lang, store: { ai: 'on', tour: 'done' } });
  const L = lang.toUpperCase();
  const states = [];
  const record = async name => states.push([name, await uncovered(page)]);

  await record('list');
  await page.click('#btn-search'); await calm(page, 300);
  await record('search open');
  await page.click('#btn-close-search'); await calm(page, 300);
  await page.click('#btn-filter'); await calm(page, 300);
  await record('filters open');
  await page.click('#btn-filter'); await calm(page, 300);
  await page.click('#btn-select'); await calm(page, 300);
  await record('select mode');
  await page.click('#btn-select-cancel'); await calm(page, 300);
  await page.click('.task-row[data-id="a"] .task-sub'); await calm(page, 300);
  await record('checklist open');
  await page.click('.task-row[data-id="a"] .task-more'); await calm(page, 300);
  await record('card menu');
  await page.keyboard.press('Escape'); await calm(page, 300);
  // The form, with every optional part shown
  await page.click('#btn-add'); await page.waitForSelector('#modal-overlay.active'); await calm(page, 300);
  await page.selectOption('#input-label', 'other').catch(() => {});
  await page.fill('#input-checklist', 'one'); await page.click('#btn-checklist-add');
  await page.fill('#input-date', '25/01/2027'); await page.fill('#input-time', '5:30');
  await record('form');
  await page.selectOption('#input-repeat', { index: 1 }).catch(() => {}); await calm(page, 300);
  await record('form with repeat');
  await page.click('#btn-calendar'); await calm(page, 300);
  await record('form calendar');
  await page.keyboard.press('Escape'); await closeAll(page);
  await page.click('.task-row[data-id="a"] .task-name'); await page.waitForSelector('#modal-overlay.active'); await calm(page, 300);
  await record('edit form');
  await closeAll(page);
  await page.click('#btn-menu'); await page.waitForSelector('#aside-overlay.active'); await calm(page, 300);
  await record('menu');
  await page.click('#btn-help'); await page.waitForSelector('.help-input', { timeout: 8000 }).catch(() => {}); await calm(page, 400);
  await record('help panel');
  await closeAll(page);
  await page.click('#btn-menu'); await calm(page, 300);
  await page.click('#btn-stats'); await page.waitForSelector('.stats-close', { timeout: 8000 }).catch(() => {}); await calm(page, 400);
  await record('statistics');
  await closeAll(page);
  await page.click('#btn-menu'); await calm(page, 300);
  await page.click('#btn-sync'); await page.waitForSelector('.sync-close', { timeout: 8000 }).catch(() => {}); await calm(page, 400);
  await record('sync');
  await page.click('[data-action="join"]').catch(() => {}); await calm(page, 300);
  await record('sync join');
  await closeAll(page);
  await page.click('[data-view="week"]'); await page.waitForSelector('.cv-task', { timeout: 5000 }).catch(() => {}); await calm(page, 400);
  await record('week');
  await page.click('[data-view="month"]'); await calm(page, 400);
  await record('month');
  await page.click('[data-view="list"]'); await calm(page, 300);
  await page.click('.task-row[data-id="d"] .task-checkbox'); await page.waitForSelector('#toast.active'); await calm(page, 300);
  await record('message with undo');

  for (const [name, bad] of states) check(`${L} every control has a tip: ${name}`, bad.length === 0, bad.slice(0, 6).join('; '));
  await context.close();
}

// A welcome card on a first visit
async function welcome() {
  const { context, page } = await open({ fresh: true });
  await page.waitForSelector('#welcome-overlay.active', { timeout: 8000 });
  const bad = await uncovered(page);
  check('welcome card: every control has a tip', bad.length === 0, bad.join('; '));
  const line = await page.$eval('.welcome-tips', el => el.textContent.trim());
  const expected = await page.evaluate(() => STRINGS.en['welcome.tips']);
  check('welcome card says to hover or long-press', line === expected && /long-press/.test(line), line);
  await context.close();
}

// Texts: one set in each language, same keys
async function texts() {
  const { context, page } = await open();
  const gap = await page.evaluate(() => {
    const keys = lang => Object.keys(STRINGS[lang]).filter(k => k.startsWith('tip.') || k.startsWith('tips.'));
    const en = keys('en'), ar = keys('ar');
    const empty = [...en.map(k => ['en', k]), ...ar.map(k => ['ar', k])].filter(([l, k]) => !String(STRINGS[l][k]).trim());
    return { missingAr: en.filter(k => !ar.includes(k)), missingEn: ar.filter(k => !en.includes(k)), empty, count: en.length,
      long: en.filter(k => !k.endsWith('.n') && STRINGS.en[k].length > 110), help: STRINGS.en['help.tip.tips'] && STRINGS.ar['help.tip.tips'] };
  });
  check('tip texts: same keys in English and Arabic', !gap.missingAr.length && !gap.missingEn.length && gap.count > 100, `${gap.missingAr} ${gap.missingEn}`);
  check('tip texts: none empty, each one short', !gap.empty.length && !gap.long.length, `${gap.empty} ${gap.long}`);
  check('Help panel has a tip about tips', await (async () => {
    await page.click('#btn-menu'); await calm(page, 300);
    await page.click('#btn-help'); await page.waitForSelector('.help-tips', { timeout: 8000 });
    return page.$eval('.help-tips', el => /long-press/.test(el.textContent));
  })());
  await context.close();
}

if (run('coverage')) {
  await Promise.all([coverage('en'), coverage('ar'), welcome(), texts()]);
}

// ── Hover ──
if (run('hover')) {
  const { context, page } = await open();
  await page.hover('#btn-add');
  check('hover: no tip at once', !(await tipShown(page)));
  check('hover: tip shows after a moment', await waitTip(page));
  const info = await tipInfo(page);
  check('hover: name, one sentence and the shortcut', info.name === 'Add task' && info.text.length > 10 && info.key === 'N', JSON.stringify(info));
  check('hover: it points at its control', info.target === 'btn-add', info.target);
  const described = await page.$eval('#btn-add', el => el.getAttribute('aria-describedby'));
  check('hover: aria-describedby points at the tip', /\btip\b/.test(described || ''), String(described));
  check('hover: the tip is a tooltip with the same text', await page.$eval('#tip', el => el.getAttribute('role') === 'tooltip' && el.id === 'tip'));
  check('hover: no browser title tooltip', await page.$eval('#btn-add', el => !el.hasAttribute('title')));
  await page.mouse.move(5, 400);
  check('leaving hides it', await waitTip(page, false));
  const after = await page.$eval('#btn-add', el => el.getAttribute('aria-describedby'));
  check('leaving removes aria-describedby', after === null, String(after));

  await page.hover('#btn-menu'); await waitTip(page);
  await page.keyboard.press('Escape');
  check('Esc hides it', await waitTip(page, false));
  check('Esc did not open or close anything else', !(await asideOpen(page)));

  await page.evaluate(() => { document.body.style.minHeight = '3000px'; });
  await page.hover('#btn-lang'); await waitTip(page);
  await page.mouse.wheel(0, 300);
  check('scrolling hides it', await waitTip(page, false));
  await page.mouse.wheel(0, -300);

  // Pressing the control: no tip comes back until the pointer leaves
  await page.hover('#btn-select'); await waitTip(page);
  await page.mouse.down(); await page.mouse.up();
  check('a click hides it', await waitTip(page, false));
  await closeAll(page);
  await page.mouse.move(5, 400);

  // A field, a chip, a card button and a switch
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.click('#btn-filter'); await calm(page, 400);
  await page.mouse.move(5, 400);
  const samples = [['#ai-quick-input', 'Quick add'], ['.filter-btn[data-filter="overdue"]', ''], ['.task-row[data-id="a"] .task-more', 'More'], ['[data-view="week"]', 'Week']];
  for (const [selector, name] of samples) {
    await page.hover(selector);
    const ok = await waitTip(page);
    const i = await tipInfo(page);
    check(`hover on ${selector} shows a tip`, ok && i.text.length > 5 && (!name || i.name === name), `${i.name} / ${i.text}`);
    await page.mouse.move(5, 400); await waitTip(page, false);
  }
  await page.click('#btn-menu'); await page.waitForSelector('#aside-overlay.active'); await calm(page, 400);
  await page.hover('label.toggle:has(#pref-tips)'); await waitTip(page);
  const toggle = await tipInfo(page);
  check('a switch shows the tip of its setting', toggle.name === 'Show tips' && toggle.target.includes('toggle'), JSON.stringify([toggle.name, toggle.target]));
  await page.mouse.move(5, 400); await waitTip(page, false);
  await page.hover('label[for="pref-theme"]'); await waitTip(page);
  check('a label shows the tip of its field', (await tipInfo(page)).text.length > 5);
  await context.close();
}

// ── Keyboard focus ──
if (run('focus')) {
  const { context, page } = await open();
  await page.focus('#ai-quick-input');
  await page.keyboard.press('Tab');
  const focused = await page.evaluate(() => document.activeElement.id || document.activeElement.className);
  check('focus: Tab shows the tip of the focused control', await waitTip(page), focused);
  const expected = await page.evaluate(() => window.tipFor(document.activeElement).name);
  check('focus: it is the focused control’s tip', (await tipInfo(page)).name === expected, expected);
  await page.keyboard.press('Escape');
  check('focus: Esc hides it', await waitTip(page, false));
  await page.keyboard.press('Tab');
  await waitTip(page);
  await closeAll(page);
  // Focus moved by the app itself (the form opening) does not pop a tip up
  await page.click('#btn-add'); await page.waitForSelector('#modal-overlay.active'); await calm(page, 500);
  check('focus: a dialog moving focus shows no tip', !(await tipShown(page)));
  await context.close();
}

// ── Phone: long press ──
if (run('touch')) {
  const { context, page } = await open({ ...PHONE });
  check('phone: no tip on a plain tap', await (async () => {
    await touchTap(page, '#btn-filter'); await calm(page, 300);
    return !(await tipShown(page));
  })());

  let end = await touchHold(page, '#btn-menu', 700);
  check('phone: long press shows the tip', await waitTip(page));
  check('phone: it is the menu’s tip', (await tipInfo(page)).target === 'btn-menu');
  await end(); await calm(page, 300);
  check('phone: letting go does not open the menu', !(await asideOpen(page)));
  check('phone: the tip stays until a tap elsewhere', await tipShown(page));
  await touchTap(page, '.app-title');
  check('phone: a tap elsewhere closes it', await waitTip(page, false));

  await touchTap(page, '#btn-menu'); await page.waitForSelector('#aside-overlay.active'); await calm(page, 400);
  check('phone: a short tap still opens the menu', await asideOpen(page));
  // A switch: held, not changed
  const before = await page.$eval('#pref-tips', el => el.checked);
  end = await touchHold(page, 'label.toggle:has(#pref-tips)', 700);
  check('phone: long press on a switch shows its tip', await waitTip(page));
  await end(); await calm(page, 300);
  check('phone: the switch did not change', (await page.$eval('#pref-tips', el => el.checked)) === before);
  await touchTap(page, '.aside-title'); await waitTip(page, false);
  await touchTap(page, '#btn-close-aside'); await calm(page, 400);

  // A field and a chip
  end = await touchHold(page, '#ai-quick-input', 700);
  check('phone: long press on a field shows its tip', await waitTip(page));
  await end(); await calm(page, 300);
  await touchTap(page, '.app-title'); await waitTip(page, false);
  end = await touchHold(page, '.filter-btn[data-filter="overdue"]', 700);
  await waitTip(page);
  await end(); await calm(page, 300);
  check('phone: long press on a chip does not select it', await page.$eval('.filter-btn[data-filter="all"]', el => el.classList.contains('active')));
  await touchTap(page, '.app-title'); await waitTip(page, false);

  // A card: long press still starts Select mode
  end = await touchHold(page, '.task-row[data-id="d"] .task-name', 700);
  await end(); await calm(page, 400);
  check('phone: long press on a card still starts Select mode', await page.$eval('#task-list', el => el.classList.contains('selecting')));
  check('phone: and shows no tip', !(await tipShown(page)));
  await touchTap(page, '#btn-select-cancel'); await calm(page, 400);

  // The card's ... button does take a tip
  end = await touchHold(page, '.task-row[data-id="a"] .task-more', 700);
  check('phone: long press on a card’s … button shows its tip', await waitTip(page));
  await end(); await calm(page, 300);
  check('phone: and does not open its menu', await page.$eval('#task-menu', el => el.hidden));
  await touchTap(page, '.app-title'); await waitTip(page, false);

  // The calendar keeps its long press for dragging
  await touchTap(page, '[data-view="week"]'); await page.waitForSelector('.cv-task', { timeout: 5000 }); await calm(page, 500);
  end = await touchHold(page, '.cv-task', 700);
  check('phone: long press on a calendar task shows no tip', !(await tipShown(page)));
  await end(); await calm(page, 400);
  await closeAll(page);
  await context.close();
}

// ── Help mode ──
if (run('help')) {
  const { context, page } = await open({ ...PHONE });
  check('help: the ? button is in the header', await page.$eval('#btn-help-mode', el => el.checkVisibility() && el.getAttribute('aria-pressed') === 'false'));
  await touchTap(page, '#btn-help-mode'); await calm(page, 300);
  check('help: Help mode turns on', await helpOn(page));
  const barText = await page.$eval('#helpbar', el => el.checkVisibility() ? el.textContent.replace(/\s+/g, ' ').trim() : '');
  check('help: the bar says what to do and has Done', /Tap anything to learn what it does/.test(barText) && /Done/.test(barText), barText);
  check('help: the ? button shows it is on', await page.$eval('#btn-help-mode', el => el.getAttribute('aria-pressed') === 'true'));

  await touchTap(page, '#btn-menu'); await calm(page, 400);
  check('help: tapping the menu button shows its tip, not the menu', (await tipShown(page)) && !(await asideOpen(page)) && (await tipInfo(page)).target === 'btn-menu');
  await touchTap(page, '#btn-search'); await calm(page, 300);
  check('help: the next tap shows the next tip', (await tipInfo(page)).target === 'btn-search' && !(await page.$eval('#search-bar', el => el.classList.contains('active')).catch(() => false)));

  // Cards and what is on them
  await touchTap(page, '.task-row[data-id="a"] .task-name'); await calm(page, 300);
  const nameTip = await tipInfo(page);
  check('help: tapping a card’s name shows its tip, not the form', nameTip.name === 'Open task' && !(await modalOpen(page)), nameTip.name);
  const checkbox = await page.$eval('.task-row[data-id="a"] .task-checkbox', el => el.checked);
  await touchTap(page, '.task-row[data-id="a"] .task-checkbox'); await calm(page, 300);
  check('help: tapping a checkbox shows its tip and does not tick it', (await tipInfo(page)).name === 'Done'
    && (await page.$eval('.task-row[data-id="a"] .task-checkbox', el => el.checked)) === checkbox && !(await stored(page)).find(x => x.id === 'a').completed);
  await touchTap(page, '.task-row[data-id="c"] .task-label'); await calm(page, 300);
  { const i = await tipInfo(page); check('help: tapping a label on a card explains labels', i.name === 'Label', JSON.stringify([i.name, i.target, await tipShown(page)])); }
  await touchTap(page, '.task-row[data-id="c"] .task-priority'); await calm(page, 300);
  check('help: tapping the priority bars explains them', (await tipInfo(page)).name === 'Priority');
  await touchTap(page, '.group-header'); await calm(page, 300);
  check('help: tapping a group header explains groups', (await tipInfo(page)).name === 'Group');

  // A field does not take focus or open a keyboard
  await touchTap(page, '#ai-quick-input'); await calm(page, 300);
  check('help: tapping a field shows its tip and does not focus it', (await tipInfo(page)).name === 'Quick add'
    && await page.evaluate(() => document.activeElement.id !== 'ai-quick-input'));
  // Space tells nothing; a tap on plain space closes the tip
  await touchTap(page, '.app-title'); await calm(page, 300);
  check('help: a tap on plain space hides the tip', !(await tipShown(page)));
  // Keys do not run shortcuts
  await page.keyboard.press('n'); await calm(page, 300);
  check('help: shortcuts do not run in Help mode', !(await modalOpen(page)));

  await touchTap(page, '#btn-add'); await calm(page, 300);
  check('help: Add task shows its tip and does not open the form', (await tipInfo(page)).name === 'Add task' && !(await modalOpen(page)));
  await touchTap(page, '#btn-help-done'); await calm(page, 400);
  check('help: Done turns it off and hides the bar', !(await helpOn(page)) && await page.$eval('#helpbar', el => el.hidden));
  check('help: and the tip is gone', !(await tipShown(page)));
  await touchTap(page, '#btn-menu'); await page.waitForSelector('#aside-overlay.active'); await calm(page, 400);
  check('help: with it off, the menu opens again', await asideOpen(page));

  // From the menu itself: the ? in its header
  await touchTap(page, '#aside-panel .help-toggle'); await calm(page, 300);
  check('help: the menu has its own ? button', await helpOn(page));
  await touchTap(page, '#btn-backup'); await calm(page, 300);
  const rowTip = await tipInfo(page);
  check('help: tapping a menu row shows its tip, no download', rowTip.text.length > 5 && (await asideOpen(page)), rowTip.name);
  await touchTap(page, '#pref-tips'); await calm(page, 300);
  const tipsAfter = await page.evaluate(() => localStorage.getItem('tips'));
  check('help: tapping a switch shows its tip and does not flip it', tipsAfter === null && (await tipInfo(page)).name === 'Show tips', String(tipsAfter));
  await page.keyboard.press('Escape'); await calm(page, 300);
  check('help: Esc turns Help mode off first', !(await helpOn(page)) && await asideOpen(page));
  await page.keyboard.press('Escape'); await calm(page, 400);
  check('help: then Esc closes the menu as usual', !(await asideOpen(page)));

  // From the form
  await touchTap(page, '#btn-add'); await page.waitForSelector('#modal-overlay.active'); await calm(page, 500);
  await touchTap(page, '#modal-overlay .help-toggle'); await calm(page, 300);
  check('help: the form has its own ? button', await helpOn(page));
  await touchTap(page, '#input-date'); await calm(page, 300);
  check('help: a field in the form shows its tip', (await tipInfo(page)).name === 'Deadline date');
  await touchTap(page, '#btn-save'); await calm(page, 300);
  check('help: Save shows its tip and does not save', (await tipInfo(page)).name === 'Save task' && (await modalOpen(page)) && (await stored(page)).length === 4);
  const bar = await page.$eval('#helpbar', el => el.getBoundingClientRect().top);
  const save = await page.$eval('#btn-save', el => el.getBoundingClientRect().bottom);
  check('help: the bar does not cover Save', save <= bar, `${save} ${bar}`);
  await touchTap(page, '#btn-help-done'); await calm(page, 300);
  await closeAll(page);

  // Tapping an overlay does not close it while learning
  await touchTap(page, '#btn-add'); await page.waitForSelector('#modal-overlay.active'); await calm(page, 400);
  await touchTap(page, '#modal-overlay .help-toggle'); await calm(page, 200);
  await page.mouse.click(4, 4); await calm(page, 300);
  check('help: tapping outside a dialog does not close it', await modalOpen(page));
  await touchTap(page, '#btn-help-done'); await closeAll(page);
  await context.close();
}

// ── The Show tips switch ──
if (run('switch')) {
  const { context, page } = await open();
  await page.click('#btn-menu'); await page.waitForSelector('#aside-overlay.active'); await calm(page, 400);
  check('switch: Show tips is on by default', await page.$eval('#pref-tips', el => el.checked));
  check('switch: it has a name and a hint', await page.$eval('label[for="pref-tips"]', el => el.textContent.trim() === 'Show tips')
    && await page.$eval('#tips-hint', el => el.textContent.trim().length > 10));
  await page.click('label.toggle:has(#pref-tips)'); await calm(page, 300);
  check('switch: turning it off is saved', (await page.evaluate(() => localStorage.getItem('tips'))) === 'off');
  await closeAll(page);
  await page.hover('#btn-add');
  await page.waitForTimeout(900);
  check('switch: off, hover shows nothing', !(await tipShown(page)));
  check('switch: off, the browser’s own title is back', await page.$eval('#btn-add', el => !!el.getAttribute('title')));
  await page.mouse.move(5, 400);
  await page.keyboard.press('Tab'); await page.waitForTimeout(700);
  check('switch: off, focus shows nothing', !(await tipShown(page)));
  await page.click('#btn-help-mode'); await calm(page, 300);
  await page.click('#btn-add'); await calm(page, 300);
  check('switch: off, Help mode still works', (await helpOn(page)) && (await tipInfo(page)).name === 'Add task' && !(await modalOpen(page)));
  await page.click('#btn-help-done'); await calm(page, 300);
  await page.reload(); await page.waitForSelector('.task-row'); await page.waitForFunction(() => typeof window.tipFor === 'function');
  await page.click('#btn-menu'); await page.waitForSelector('#aside-overlay.active'); await calm(page, 400);
  check('switch: it stays off after a reload', !(await page.$eval('#pref-tips', el => el.checked)));
  await page.click('label.toggle:has(#pref-tips)'); await calm(page, 300);
  await closeAll(page);
  await page.hover('#btn-add');
  check('switch: on again, hover shows a tip', await waitTip(page));
  await context.close();
}

// ── Screen edges ──
if (run('edges')) {
  for (const [lang, viewport, mobile] of [['en', { width: 1280, height: 900 }, false], ['ar', { width: 1280, height: 900 }, false], ['en', { width: 320, height: 640 }, true], ['ar', { width: 360, height: 700 }, true]]) {
    const { context, page } = await open({ lang, viewport, mobile });
    const L = `${lang.toUpperCase()} ${viewport.width}px`;
    // The far corners: header end, header start, add button, the bottom corner on a phone, the last card
    const targets = ['#btn-menu', '#btn-lang', '#btn-search', '#btn-add', '#btn-stats-card', '#ai-quick-input', '.task-row:last-child .task-more', '#btn-select'];
    const bad = [];
    // A phone has no hover: Help mode and a tap show the tip
    if (mobile) await page.evaluate(() => document.getElementById('btn-help-mode').click());
    for (const selector of targets) {
      if (!(await page.$eval(selector, el => el.checkVisibility()).catch(() => false))) continue;
      await page.evaluate(selector => document.querySelector(selector).scrollIntoView({ block: 'center' }), selector);
      await calm(page, 300);
      const c = await center(page, selector);
      await page.mouse.move(c.x, c.y);
      if (mobile) await page.mouse.click(c.x, c.y);
      await waitTip(page);
      const i = await tipInfo(page);
      const inside = i.rect.left >= 0 && i.rect.right <= i.vw && i.rect.top >= 0 && i.rect.bottom <= i.vh;
      if (!i.name || !inside) bad.push(`${selector} ${JSON.stringify(i.rect)} in ${i.vw}x${i.vh}`);
      await page.mouse.move(c.x, 2); await page.keyboard.press('Shift');
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.mouse.move(2, 2);
      await waitTip(page, false).then(() => {});
      if (await tipShown(page)) await page.mouse.click(c.x, Math.max(2, c.y - 200));
    }
    if (mobile) await page.evaluate(() => document.getElementById('btn-help-done').click());
    check(`edges ${L}: the tip stays on screen for every corner`, bad.length === 0, bad.join('; '));
    await context.close();
  }
}

// ── Right to left ──
if (run('rtl')) {
  const { context, page } = await open({ lang: 'ar' });
  await page.hover('#btn-add');
  check('rtl: tip shows', await waitTip(page));
  const i = await tipInfo(page);
  const arabic = await page.evaluate(() => STRINGS.ar['tip.add']);
  check('rtl: it is in Arabic', i.text === arabic && i.name === 'إضافة مهمة', JSON.stringify([i.name, i.text]));
  const layout = await page.evaluate(() => {
    const tip = document.getElementById('tip');
    const name = tip.querySelector('.tip-name').getBoundingClientRect();
    const key = tip.querySelector('.tip-key').getBoundingClientRect();
    return { dir: getComputedStyle(tip).direction, nameLeft: name.left, keyLeft: key.left, align: getComputedStyle(tip.querySelector('.tip-text')).textAlign };
  });
  check('rtl: it reads right to left, name first and the key at the end', layout.dir === 'rtl' && layout.nameLeft > layout.keyLeft, JSON.stringify(layout));
  check('rtl: the key stays left to right', await page.$eval('.tip-key', el => getComputedStyle(el).direction === 'ltr'));
  await page.mouse.move(5, 400); await waitTip(page, false);
  // Header corner: the menu button is on the left in Arabic
  await page.hover('#btn-menu'); await waitTip(page);
  const edge = await tipInfo(page);
  check('rtl: a tip at the start corner stays on screen', edge.rect.left >= 0 && edge.rect.right <= edge.vw, JSON.stringify(edge.rect));
  // The arrow follows the control
  const arrow = await page.evaluate(() => {
    const a = document.querySelector('.tip-arrow').getBoundingClientRect();
    const b = document.getElementById('btn-menu').getBoundingClientRect();
    return Math.abs((a.left + a.width / 2) - (b.left + b.width / 2));
  });
  check('rtl: the arrow points at the control', arrow < 20, String(arrow));
  await context.close();
}

// ── Looks: contrast in both themes, reduced motion ──
if (run('looks')) {
  for (const theme of ['light', 'dark']) {
    const { context, page } = await open({ theme });
    await page.hover('#btn-add'); await waitTip(page);
    await calm(page, 400);
    const ratio = await page.evaluate(() => {
      const ctx = document.createElement('canvas').getContext('2d');
      const rgb = value => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = '#000'; ctx.fillStyle = value; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3); };
      const lum = ([r, g, b]) => { const f = c => (c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
      const tip = document.getElementById('tip');
      const pairs = [['.tip-name', tip], ['.tip-text', tip], ['.tip-key', tip]].map(([sel, bgEl]) => {
        const el = tip.querySelector(sel);
        const a = lum(rgb(getComputedStyle(el).color)), b = lum(rgb(getComputedStyle(bgEl).backgroundColor));
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      });
      return Math.min(...pairs);
    });
    check(`looks ${theme}: tip text has AA contrast`, ratio >= 4.5, ratio.toFixed(2));
    const faint = await page.$eval('#tip', el => getComputedStyle(el).opacity);
    check(`looks ${theme}: the text is fully opaque`, faint === '1', faint);
    await context.close();
  }
  const { context, page } = await open({ reduced: true });
  await page.hover('#btn-add'); await waitTip(page);
  const motion = await page.$eval('#tip', el => ({ t: getComputedStyle(el).transitionDuration, tr: getComputedStyle(el).transform }));
  check('looks: reduced motion, no movement or transition', /^0s(, 0s)*$/.test(motion.t) && (motion.tr === 'none' || /^matrix\(1, 0, 0, 1, 0, 0\)$/.test(motion.tr)), JSON.stringify(motion));
  await page.click('#btn-help-mode'); await calm(page, 300);
  check('looks: reduced motion, the bar has no animation', await page.$eval('#helpbar', el => getComputedStyle(el).animationName === 'none'));
  await context.close();
}

// Narrow phones: the title stays on one line and the header buttons stay 44 px
if (run('looks')) {
  for (const lang of ['en', 'ar']) for (const width of [360, 320]) {
    const { context, page } = await open({ lang, viewport: { width, height: 800 }, mobile: true });
    await calm(page, 300);
    const r = await page.evaluate(() => {
      const t = document.querySelector('.app-title'), rg = document.createRange();
      rg.selectNodeContents(t);
      const lines = new Set([...rg.getClientRects()].map(x => Math.round(x.top))).size;
      const small = [...document.querySelectorAll('.header .header-btn, .header .lang-btn')].filter(b => { const q = b.getBoundingClientRect(); return q.width < 43.5 || q.height < 43.5; }).length;
      return { lines, small, fits: rg.getBoundingClientRect().width <= t.getBoundingClientRect().width + 1, wide: document.documentElement.scrollWidth > innerWidth };
    });
    check(`looks: ${lang} ${width}px, title on one line, buttons 44px, no sideways scroll`, r.lines === 1 && r.small === 0 && r.fits && !r.wide, JSON.stringify(r));
    await context.close();
  }
}

// Help mode never moves or resizes anything: same place and size for every visible control
if (run('help')) {
  const grab = page => page.evaluate(() => {
    const sel = 'button, a[href], input, select, textarea, [role=button], [role=switch], .chip, .toggle, .task-card, .quick-add, .search-box';
    return [...document.querySelectorAll(sel)].filter(el => el.checkVisibility() && !el.closest('#helpbar')).map((el, i) => {
      const q = el.getBoundingClientRect();
      return { i, id: el.id || el.className || el.tagName, x: q.x, y: q.y, w: q.width, h: q.height };
    });
  });
  for (const lang of ['en', 'ar']) for (const theme of ['light', 'dark']) for (const [size, vp, mobile] of [['desktop', { width: 1280, height: 900 }, false], ['phone', { width: 390, height: 844 }, true]]) {
    const { context, page } = await open({ lang, theme, viewport: vp, mobile });
    await calm(page, 300);
    const before = await grab(page);
    await page.click('#btn-help-mode'); await calm(page, 400);
    const on = await helpOn(page);
    const after = await grab(page);
    const moved = before.filter((b, k) => !after[k] || Math.abs(b.x - after[k].x) > 0.5 || Math.abs(b.y - after[k].y) > 0.5 || Math.abs(b.w - after[k].w) > 0.5 || Math.abs(b.h - after[k].h) > 0.5).map(b => b.id);
    check(`help: ${lang} ${theme} ${size}, nothing moves or resizes (${before.length} controls)`, on && before.length > 10 && before.length === after.length && moved.length === 0, moved.slice(0, 4).join(' | '));
    await context.close();
  }
}

check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
const failed = results.filter(r => r.startsWith('FAIL')).length;
console.log(`\n${failed} failed of ${results.length}`);
process.exit(failed ? 1 : 0);
