// Checks for the built-in guide: welcome card, existing-user toast, the
// tour (every step in both languages, both themes, phones and desktop),
// keyboard, focus, sample tasks, putting the page back, Help, reduced
// motion, contrast and tap targets.
// Run: node test9.mjs [all|welcome,offer,steps,flow,keys,restore,samples,help,motion,looks]
import { chromium } from './lib.mjs';
import { OUT } from './lib.mjs';
import { calm } from './lib.mjs';
import { tourInfo } from './lib.mjs';
import fs from 'fs';

const BASE = process.env.BASE || 'http://localhost:8765/TaskManager-app/';
const SHOTS = OUT + '/screenshots-tour';
fs.mkdirSync(SHOTS, { recursive: true });
const PARTS = (process.argv[2] || 'all').split(',');
const run = s => PARTS.includes('all') || PARTS.includes(s);
const results = [];
// Prints each result as it happens, so a crash never hides the ones before it
const printResult = line => { results.push(line); console.log(line); };
process.on('exit', code => { if (code) console.log(`CRASH  exit code ${code} after ${results.length} results`); });
const check = (name, ok, extra = '') => printResult(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra !== '' ? '  -> ' + extra : ''}`);
const errors = [];
// The tour's size comes from tour.js, so adding a step needs no edit here.
// This run has AI features off, so only the steps without ai: true (see test10)
const INFO = tourInfo();
const STEP_COUNT = INFO.noAi;
const FIRST = 'quickadd';
// The first-visit tour: the basics, ending with Show me everything
const BASICS = ['quickadd', 'open', 'complete', 'menu'];
const browser = await chromium.launch({ channel: 'chrome', headless: true });

const pad = n => String(n).padStart(2, '0');
const local = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const inMin = m => local(new Date(Date.now() + m * 60000));
// A user's own tasks, with an extra field that must survive untouched
const SEED = [
  { id: 'u1', name: 'Submit project report', datetime: inMin(60 * 3), label: 'university', priority: 'high', completed: false, note: 'keep me' },
  { id: 'u2', name: 'Call the bank', datetime: inMin(-90), label: 'personal', priority: 'low', completed: false },
  { id: 'u3', name: 'Weekly team meeting', datetime: inMin(60 * 30), label: 'work', priority: 'medium', completed: false },
  { id: 'u4', name: 'Buy a gift', datetime: inMin(60 * 2), label: 'gym', priority: 'medium', completed: true },
];
const LONG = Array.from({ length: 14 }, (_, i) => ({ id: `l${i}`, name: `Long list task ${i + 1}`, datetime: inMin(60 * (i + 2)), label: 'work', priority: 'low', completed: false }));

// tour: null leaves it unset (a first visit)
async function setup({ lang = 'en', theme = 'light', seed = [], tour = 'done', viewport = { width: 1000, height: 800 }, mobile = false, reducedMotion = 'no-preference', extra = {} } = {}) {
  const context = await browser.newContext({ viewport, reducedMotion, hasTouch: mobile, isMobile: mobile, timezoneId: 'Europe/London', locale: 'en-GB' });
  const page = await context.newPage();
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`); });
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => { errors.push('unexpected dialog: ' + d.message()); d.dismiss(); });
  const requests = [];
  page.on('request', r => requests.push(r.url()));
  await page.goto(BASE);
  await page.evaluate(([seed, lang, theme, tour, extra]) => {
    localStorage.clear();
    if (seed.length) localStorage.setItem('tasks', JSON.stringify(seed));
    localStorage.setItem('lang', lang);
    localStorage.setItem('theme', theme);
    if (tour) localStorage.setItem('tour', tour);
    Object.entries(extra).forEach(([k, v]) => localStorage.setItem(k, v));
  }, [seed, lang, theme, tour, extra]);
  requests.length = 0;
  await page.reload();
  await page.waitForSelector('#btn-add svg');
  await settle(page);
  return { context, page, requests };
}

// Waits for every finite animation and transition to end
const settle = page => page.evaluate(() => Promise.all(document.getAnimations()
  .filter(a => a.effect && a.effect.getComputedTiming().iterations !== Infinity)
  .map(a => a.finished.catch(() => {}))));

// Waits until the highlight and card stop moving
async function settleTour(page) {
  let last = '';
  for (let i = 0; i < 40; i++) {
    await settle(page);
    const now = await page.evaluate(() => new Promise(res => requestAnimationFrame(() => requestAnimationFrame(() => {
      const q = s => { const b = document.querySelector(s)?.getBoundingClientRect(); return b ? [b.left, b.top, b.width, b.height].map(Math.round).join() : ''; };
      res(`${q('.tour-spot')}|${q('.tour-card')}|${window.scrollY}`);
    }))));
    if (now === last) return;
    last = now;
  }
}

const active = (page, sel) => page.$eval(sel, el => el.classList.contains('active'));
const focused = page => page.evaluate(() => {
  const el = document.activeElement;
  return el ? (el.id || el.className || el.tagName) : '';
});
const inTourCard = page => page.evaluate(() => !!document.activeElement.closest('.tour-card'));
const stepId = page => page.evaluate(() => tourSteps[tourIndex].id);
const stored = page => page.evaluate(() => localStorage.getItem('tasks'));
const toastText = page => page.$eval('#toast', el => el.classList.contains('active') ? el.textContent.replace(/\s+/g, ' ').trim() : '');
const tr = (page, key, params) => page.evaluate(([k, p]) => t(k, p), [key, params || {}]);
const waitFor = async (fn, ms = 4000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await new Promise(r => setTimeout(r, 50)); } return v; };

// A first visit starts the basics; full goes on to Show me everything
async function startFromWelcome(page, samples = true, full = true) {
  await page.waitForSelector('#welcome-overlay.active');
  if (!samples) await page.click('.welcome-samples .toggle');
  await page.click('#btn-welcome-start');
  await page.waitForSelector('.tour-card');
  await settleTour(page);
  if (!full || !(await page.evaluate(() => tourBasics))) return;
  for (let i = 1; i < BASICS.length; i++) await page.click('.tour-next');
  await settleTour(page);
  await page.click('.tour-all');
  await settleTour(page);
}

async function startFromMenu(page) {
  await page.click('#btn-menu');
  await settle(page);
  await page.click('#btn-tour');
  await page.waitForSelector('.tour-card');
  await settleTour(page);
}

// Everything about where the current step points and where its card is
const MEASURE = () => {
  const r = el => { const b = el.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }; };
  const vw = document.documentElement.clientWidth, vh = innerHeight;
  const step = tourSteps[tourIndex];
  const found = step.target();
  const els = (Array.isArray(found) ? found : [found]).filter(el => el && el.isConnected && el.getBoundingClientRect().width);
  const box = tourBox(els);
  const card = r(document.querySelector('.tour-card'));
  const spot = r(document.querySelector('.tour-spot'));
  const next = r(document.querySelector('.tour-next'));
  const content = document.querySelector('.tour-content');
  const side = document.querySelector('.tour-card').dataset.side;
  const ar = r(document.querySelector('.tour-arrow'));
  const ac = { x: (ar.l + ar.r) / 2, y: (ar.t + ar.b) / 2 };
  const visible = els.length > 0 && els.every(el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
  const panel = els[0] && els[0].closest('.modal, .aside');
  const area = panel ? r(panel) : { l: 0, t: 0, r: vw, b: vh };
  const inArea = !!box && box.left >= Math.max(area.l, 0) - 1 && box.right <= Math.min(area.r, vw) + 1
    && box.top >= Math.max(area.t, 0) - 1 && box.bottom <= Math.min(area.b, vh) + 1;
  const covers = !!box && spot.l <= box.left + 1 && spot.t <= box.top + 1 && spot.r >= box.right - 1 && spot.b >= box.bottom - 1;
  const cardIn = card.l >= 0 && card.t >= 0 && card.r <= vw && card.b <= vh;
  const apart = card.r <= spot.l || card.l >= spot.r || card.b <= spot.t || card.t >= spot.b;
  const nextIn = next.t >= 0 && next.b <= vh && next.l >= 0 && next.r <= vw && next.h >= 44;
  const unsqueezed = content.scrollHeight <= content.clientHeight + 1;
  const arrowOk = !!box && (side === 'below' || side === 'above'
    // The arrow is a square turned 45 degrees: its box reaches about 9px into the card
    ? ac.x >= box.left - 2 && ac.x <= box.right + 2 && (side === 'below' ? ar.b <= card.t + 10 && ar.t < card.t : ar.t >= card.b - 10 && ar.b > card.b)
    : ac.y >= box.top - 2 && ac.y <= box.bottom + 2);
  const title = document.querySelector('.tour-title').textContent;
  const text = document.querySelector('.tour-text').textContent;
  const textOk = title === t(`guide.${step.id}.title`) && text.length > 20 && !/[{}]/.test(text);
  const header = document.querySelector('.header');
  const covered = !panel && !els[0].closest('.header') && getComputedStyle(header).position === 'sticky' && box.top < header.getBoundingClientRect().bottom;
  return { id: step.id, visible, inArea, covers, cardIn, apart, nextIn, unsqueezed, arrowOk, textOk, covered, side,
    box: box && [box.left, box.top, box.right, box.bottom].map(Math.round), card: [card.l, card.t, card.r, card.b].map(Math.round) };
};
const KEYS = ['visible', 'inArea', 'covers', 'cardIn', 'apart', 'nextIn', 'unsqueezed', 'arrowOk', 'textOk'];

// Walks the whole tour with Next, measuring and photographing every step
async function walk(page, label, { shots = true, useKeys = false } = {}) {
  const bad = [];
  const ids = [];
  for (let i = 0; i < STEP_COUNT; i++) {
    await settleTour(page);
    const m = await page.evaluate(MEASURE);
    ids.push(m.id);
    const fails = KEYS.filter(k => !m[k]).concat(m.covered ? ['covered'] : []);
    if (fails.length) bad.push(`${i + 1} ${m.id}: ${fails.join(',')} box=${m.box} card=${m.card} side=${m.side}`);
    if (shots) await page.screenshot({ path: `${SHOTS}/${label}-${pad(i + 1)}-${m.id}.png` });
    if (i < STEP_COUNT - 1) {
      if (useKeys) await page.keyboard.press(await page.evaluate(() => document.documentElement.dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight'));
      else await page.click('.tour-next');
    }
  }
  return { bad, ids };
}

// ── Welcome card on a first visit ──
if (run('welcome')) {
  const { context, page, requests } = await setup({ tour: null });
  check('welcome: card shows on a first visit with no tasks', await active(page, '#welcome-overlay'));
  check('welcome: it is a labelled modal dialog', await page.$eval('.welcome-dialog', el => el.getAttribute('role') === 'dialog' && el.getAttribute('aria-modal') === 'true'
    && document.getElementById(el.getAttribute('aria-labelledby')).textContent === t('welcome.title')));
  check('welcome: focus starts on Show me the basics', (await focused(page)) === 'btn-welcome-start' && (await page.textContent('#btn-welcome-start')) === 'Show me the basics');
  check('welcome: sample tasks are offered and on by default', await page.$eval('#welcome-samples', el => el.checked && el.getClientRects().length > 0));
  check('welcome: the tour code and styles are not loaded yet', !requests.some(u => /\/tour\.(js|css)$/.test(u)), requests.filter(u => u.includes('tour')).join(' '));
  check('welcome: the card text does not fade in (drawn with the first frame)', await page.$eval('.welcome-dialog', el => el.getAnimations().every(a => a.effect.getKeyframes().every(k => !('opacity' in k)))));
  // Tab stays inside
  const seen = new Set();
  for (let i = 0; i < 6; i++) { await page.keyboard.press('Tab'); seen.add(await page.evaluate(() => !!document.activeElement.closest('.welcome-dialog'))); }
  check('welcome: Tab stays inside the card', seen.size === 1 && seen.has(true));
  await page.keyboard.press('KeyN');
  check('welcome: N does not open the task dialog behind it', !(await active(page, '#modal-overlay')));
  await page.keyboard.press('Escape');
  await settle(page);
  check('welcome: Esc skips it', !(await active(page, '#welcome-overlay')));
  check('welcome: skip is remembered', (await page.evaluate(() => localStorage.getItem('tour'))) === 'skipped');
  check('welcome: skip says where the tour lives', (await toastText(page)) === await tr(page, 'tour.later'), await toastText(page));
  check('welcome: focus goes to the + button', (await focused(page)) === 'btn-add');
  await page.reload();
  await page.waitForSelector('#btn-add svg');
  await page.waitForTimeout(1800);
  check('welcome: not shown again after a skip', !(await active(page, '#welcome-overlay')) && (await toastText(page)) === '');

  // Skip button, and a click on the backdrop, in Arabic
  await page.evaluate(() => { localStorage.removeItem('tour'); localStorage.setItem('lang', 'ar'); });
  await page.reload();
  await page.waitForSelector('#welcome-overlay.active');
  check('welcome: Arabic title and buttons', (await page.textContent('#welcome-title')) === 'أهلًا بك في مدير المهام' && (await page.textContent('#btn-welcome-start')) === 'أرني الأساسيات' && (await page.textContent('#btn-welcome-skip')) === 'تخطي');
  await page.mouse.click(5, 5);
  await settle(page);
  check('welcome: a click on the backdrop skips too', !(await active(page, '#welcome-overlay')) && (await page.evaluate(() => localStorage.getItem('tour'))) === 'skipped');
  await page.evaluate(() => { localStorage.removeItem('tour'); localStorage.setItem('lang', 'en'); });
  await page.reload();
  await page.waitForSelector('#welcome-overlay.active');
  await page.click('#btn-welcome-skip');
  await settle(page);
  check('welcome: Skip button closes it and is remembered', !(await active(page, '#welcome-overlay')) && (await page.evaluate(() => localStorage.getItem('tour'))) === 'skipped');

  // No layout shift from the card
  await page.evaluate(() => localStorage.removeItem('tour'));
  await page.addInitScript(() => {
    window.__cls = 0;
    new PerformanceObserver(list => list.getEntries().forEach(e => { if (!e.hadRecentInput) window.__cls += e.value; })).observe({ type: 'layout-shift', buffered: true });
  });
  await page.reload();
  await page.waitForSelector('#welcome-overlay.active');
  await settle(page);
  check('welcome: no layout shift on a first visit', (await page.evaluate(() => window.__cls)) < 0.01, String(await page.evaluate(() => window.__cls)));
  await context.close();
}

// ── The 4-step basics tour on a first visit ──
if (run('basics')) {
  for (const lang of ['en', 'ar']) {
    const { context, page } = await setup({ lang, tour: null, viewport: { width: 375, height: 667 }, mobile: true });
    await startFromWelcome(page, true, false);
    check(`basics ${lang}: the welcome button starts the 4 basics steps`, JSON.stringify(await page.evaluate(() => tourSteps.map(x => x.id))) === JSON.stringify(BASICS));
    check(`basics ${lang}: step count says 4`, (await page.textContent('.tour-count')) === await tr(page, 'tour.step', { n: 1, total: 4 }), await page.textContent('.tour-count'));
    const bad = [];
    for (let i = 0; i < BASICS.length; i++) {
      await settleTour(page);
      const m = await page.evaluate(MEASURE);
      const fails = KEYS.filter(k => !m[k]);
      if (fails.length) bad.push(`${m.id}: ${fails.join(',')}`);
      const all = await page.isVisible('.tour-all');
      if (all !== (i === BASICS.length - 1)) bad.push(`${m.id}: Show me everything ${all ? 'shown' : 'missing'}`);
      if (i < BASICS.length - 1) await page.click('.tour-next');
    }
    check(`basics ${lang}: every step placed right, Show me everything only on the last`, bad.length === 0, bad.join(' | '));
    check(`basics ${lang}: Show me everything label`, (await page.textContent('.tour-all')).trim() === await tr(page, 'tour.all'));
    if (lang === 'en') {
      await page.click('.tour-next');
      await settle(page);
      check('basics: Finish ends it with a pointer to the full tour', (await page.$('.tour')) === null && (await toastText(page)) === await tr(page, 'tour.basicsDone'));
      check('basics: remembered as done, samples gone', (await page.evaluate(() => localStorage.getItem('tour'))) === 'done' && (await page.$$('.task-sample')).length === 0);
    } else {
      await page.click('.tour-all');
      await settleTour(page);
      check('basics ar: Show me everything starts the full tour at step 1', (await page.evaluate(() => tourSteps.length)) === STEP_COUNT && (await stepId(page)) === FIRST
        && (await page.textContent('.tour-count')) === await tr(page, 'tour.step', { n: 1, total: STEP_COUNT }) && (await focused(page)).includes('tour-next'));
      check('basics ar: Show me everything is hidden in the full tour', !(await page.isVisible('.tour-all')));
      await page.keyboard.press('Escape');
    }
    await context.close();
  }
}

// ── One-time offer for people who already have tasks ──
if (run('offer')) {
  const { context, page, requests } = await setup({ tour: null, seed: SEED });
  check('offer: no welcome card when there are tasks', !(await active(page, '#welcome-overlay')));
  const offered = await waitFor(async () => (await toastText(page)).includes(await tr(page, 'tour.offer')), 3000);
  check('offer: a toast offers the tour', offered, await toastText(page));
  check('offer: toast has a Show me button', (await page.textContent('#toast-action')) === 'Show me' && await page.isVisible('#toast-action'));
  check('offer: shown once (remembered as offered)', (await page.evaluate(() => localStorage.getItem('tour'))) === 'offered');
  check('offer: tour code and styles still not loaded', !requests.some(u => /\/tour\.(js|css)$/.test(u)));
  const before = await stored(page);
  await page.click('#toast-action');
  await page.waitForSelector('.tour-card');
  await settleTour(page);
  check('offer: the toast button starts the basics tour', (await stepId(page)) === FIRST && (await page.evaluate(() => tourSteps.length)) === BASICS.length);
  check('offer: no sample tasks when there are real ones', (await page.$$('.task-sample')).length === 0);
  for (let i = 0; i < BASICS.length; i++) await page.click('.tour-next');
  await settle(page);
  check('offer: tour ends after the last step', (await page.$('.tour')) === null && (await toastText(page)) === await tr(page, 'tour.basicsDone'));
  check('offer: tasks unchanged', (await stored(page)) === before);
  check('offer: focus lands on the + button', (await focused(page)) === 'btn-add');
  check('offer: finishing is remembered', (await page.evaluate(() => localStorage.getItem('tour'))) === 'done');
  await page.reload();
  await page.waitForSelector('.task-row');
  await page.waitForTimeout(2200);
  check('offer: not offered again', (await toastText(page)) === '' && !(await active(page, '#welcome-overlay')));

  // A message already on screen is not replaced; the offer waits for a later visit
  await page.evaluate(() => localStorage.removeItem('tour'));
  await page.reload();
  await page.waitForSelector('.task-row');
  await page.evaluate(() => showToast(() => 'busy'));
  await page.waitForTimeout(1900);
  check('offer: waits when another message is showing', (await toastText(page)) === 'busy' && (await page.evaluate(() => localStorage.getItem('tour'))) === null);
  await context.close();
}

// ── Every step, every size, both languages and themes ──
// "steps-en" and "steps-ar" run one language each (run.mjs runs them side by side);
// the shape check after the walks goes with steps-en
if (run('steps') || run('steps-en') || run('steps-ar')) {
  const SIZES = [['320', { width: 320, height: 568 }, true], ['375', { width: 375, height: 667 }, true], ['414', { width: 414, height: 896 }, true], ['desktop', { width: 1280, height: 800 }, false]];
  for (const lang of ['en', 'ar']) {
    if (!(run('steps') || run(`steps-${lang}`))) continue;
    for (const theme of ['light', 'dark']) {
      for (const [name, viewport, mobile] of SIZES) {
        const label = `${lang}-${theme}-${name}`;
        const { context, page } = await setup({ lang, theme, tour: null, viewport, mobile });
        await page.screenshot({ path: `${SHOTS}/${label}-00-welcome.png` });
        await startFromWelcome(page);
        const { bad, ids } = await walk(page, label);
        check(`steps ${label}: all ${STEP_COUNT} steps point at a visible element, card on screen beside it`, bad.length === 0 && ids.length === STEP_COUNT, bad.join(' | '));
        await page.click('.tour-next');
        await settle(page);
        check(`steps ${label}: finished cleanly, nothing saved`, (await page.$('.tour')) === null && (await stored(page)) === null && (await page.$$('.task-row')).length === 0);
        await context.close();
      }
    }
  }
  // The tour's shape, not its exact steps: ids are unique, quick add first, Help last,
  // and every step (also the AI ones) has its text in both languages and a Help topic
  if (run('steps') || run('steps-en')) {
    const { context, page } = await setup({ tour: 'done' });
    await page.click('#btn-menu');
    await settle(page);
    await page.click('#btn-tour');
    await page.waitForSelector('#welcome-overlay.active');
    await page.click('#btn-welcome-start');
    await page.waitForSelector('.tour-card');
    const shape = await page.evaluate(() => {
      const all = TOUR_STEPS.map(s => s.id);
      const ids = tourSteps.map(s => s.id);
      const missing = [];
      for (const lang of ['en', 'ar']) {
        for (const id of all) for (const part of ['title', 'text']) {
          const v = STRINGS[lang][`guide.${id}.${part}`];
          if (!v) missing.push(`${lang}:${id}.${part}`);
        }
        for (const tip of HELP_TIPS) if (!STRINGS[lang][`help.tip.${tip}`]) missing.push(`${lang}:tip.${tip}`);
      }
      return { unique: new Set(all).size === all.length, first: ids[0], last: ids[ids.length - 1], inFull: ids.every(id => all.includes(id)), missing };
    });
    check('steps: ids are unique, quick add first, Help last, every step has its text in both languages', shape.unique && shape.first === FIRST && shape.last === 'help' && shape.inFull && shape.missing.length === 0, JSON.stringify(shape));
    await context.close();
  }

  // The user's own tasks (no samples), and an empty list with samples turned down
  if (run('steps') || run('steps-ar')) for (const [label, seed, samples] of [['own-tasks-375', SEED, false], ['empty-no-samples-375', [], false]]) {
    const { context, page } = await setup({ seed, tour: 'done', viewport: { width: 375, height: 667 }, mobile: true });
    if (seed.length) await startFromMenu(page);
    else {
      await page.click('#btn-menu');
      await settle(page);
      await page.click('#btn-tour');
      await startFromWelcome(page, samples);
    }
    const { bad } = await walk(page, label);
    check(`steps ${label}: every step still points at something visible`, bad.length === 0, bad.join(' | '));
    await page.keyboard.press('Escape');
    await context.close();
  }
}

// ── Back, Next, Skip, Esc, Enter, restart ──
if (run('flow')) {
  const { context, page } = await setup({ tour: null });
  await startFromWelcome(page);
  check('flow: card shows the step count, title and text', (await page.textContent('.tour-count')) === `Step 1 of ${STEP_COUNT}`
    && (await page.textContent('.tour-title')) === 'Quick add' && (await page.textContent('.tour-text')).includes('press Enter'));
  check('flow: Back is disabled on the first step', await page.$eval('.tour-back', el => el.disabled));
  check('flow: Next has focus', (await focused(page)).includes('tour-next'));
  check('flow: card is a labelled modal dialog', await page.$eval('.tour-card', el => el.getAttribute('role') === 'dialog' && el.getAttribute('aria-modal') === 'true' && document.getElementById(el.getAttribute('aria-labelledby')).textContent === 'Quick add'));
  check('flow: step is announced', (await page.textContent('.tour-card [aria-live]')).startsWith(`Step 1 of ${STEP_COUNT}. Quick add.`));
  check('flow: Skip says what it skips', (await page.getAttribute('.tour-skip', 'aria-label')) === 'Skip the tour');
  await page.click('.tour-next');
  await settleTour(page);
  check('flow: Next goes on to Add task', (await stepId(page)) === 'add' && !(await active(page, '#modal-overlay')));
  await page.click('.tour-next');
  await settleTour(page);
  check('flow: Next opens the task dialog for the checklist step', (await stepId(page)) === 'checklist' && await active(page, '#modal-overlay'));
  await page.click('.tour-next');
  await settleTour(page);
  check('flow: Next goes on to the date step', (await stepId(page)) === 'date' && await active(page, '#modal-overlay'));
  check('flow: dialog field did not take focus', await inTourCard(page));
  await page.click('.tour-back');
  await settleTour(page);
  check('flow: Back returns to the checklist step with the dialog still open', (await stepId(page)) === 'checklist' && await active(page, '#modal-overlay'));
  await page.click('.tour-back');
  await settleTour(page);
  check('flow: Back returns and closes the dialog again', (await stepId(page)) === 'add' && !(await active(page, '#modal-overlay')));
  await page.click('.tour-back');
  await settleTour(page);
  check('flow: focus moves to Next when Back turns disabled', (await stepId(page)) === FIRST && (await focused(page)).includes('tour-next'));
  for (let i = 0; i < STEP_COUNT - 2; i++) await page.click('.tour-next');
  await settleTour(page);
  check('flow: second to last step opens the side menu', (await stepId(page)) === 'install' && await active(page, '#aside-overlay'));
  await page.click('.tour-next');
  await settleTour(page);
  check('flow: last step says Finish with a tick', (await page.textContent('.tour-next-text')) === 'Finish'
    && await page.$eval('.tour-next-done', el => !el.hasAttribute('hidden')) && await page.$eval('.tour-next-arrow', el => el.hasAttribute('hidden')));
  await page.click('.tour-next');
  await settle(page);
  check('flow: Finish ends the tour and closes the menu it opened', (await page.$('.tour')) === null && !(await active(page, '#aside-overlay')));
  check('flow: finish message', (await toastText(page)) === await tr(page, 'tour.finished'));
  check('flow: remembered as done', (await page.evaluate(() => localStorage.getItem('tour'))) === 'done');
  check('flow: page is usable again (nothing inert)', await page.evaluate(() => ![...document.body.children].some(el => el.inert)));

  // Restart from the menu with tasks: straight in, then Skip
  await page.evaluate(s => { localStorage.setItem('tasks', JSON.stringify(s)); }, SEED);
  await page.reload();
  await page.waitForSelector('.task-row');
  await startFromMenu(page);
  check('flow: restart from How to use goes straight to step 1 when there are tasks', (await stepId(page)) === FIRST);
  await page.click('.tour-next');
  await page.click('.tour-skip');
  await settle(page);
  check('flow: Skip ends it at any step', (await page.$('.tour')) === null && !(await active(page, '#modal-overlay')));
  check('flow: Skip puts the side menu back open, focus on How to use', await active(page, '#aside-overlay') && (await focused(page)) === 'btn-tour');
  check('flow: skip message', (await toastText(page)) === await tr(page, 'tour.later'));
  check('flow: a finished tour stays remembered as seen', ['done', 'skipped'].includes(await page.evaluate(() => localStorage.getItem('tour'))));

  // Restart with an empty list: the start card offers samples, its Skip returns to the menu
  await page.evaluate(() => localStorage.removeItem('tasks'));
  await page.reload();
  await page.waitForSelector('#empty-state');
  await page.click('#btn-menu');
  await settle(page);
  await page.click('#btn-tour');
  await page.waitForSelector('#welcome-overlay.active');
  check('flow: with no tasks, How to use opens the start card with samples', (await page.textContent('#welcome-title')) === 'Take the tour' && await page.isVisible('#welcome-samples-hint'));
  await page.keyboard.press('Escape');
  await settle(page);
  check('flow: Esc on the start card goes back to the menu', !(await active(page, '#welcome-overlay')) && await active(page, '#aside-overlay') && (await focused(page)) === 'btn-tour');
  check('flow: dismissing the start card keeps the tour remembered', (await page.evaluate(() => localStorage.getItem('tour'))) !== null);
  await context.close();
}

// ── Keyboard: arrows (mirrored in Arabic), Enter, Esc, Tab, app shortcuts off ──
if (run('keys')) {
  for (const lang of ['en', 'ar']) {
    const { context, page } = await setup({ lang, seed: SEED });
    await startFromMenu(page);
    const fwd = lang === 'ar' ? 'ArrowLeft' : 'ArrowRight';
    const back = lang === 'ar' ? 'ArrowRight' : 'ArrowLeft';
    await page.keyboard.press(fwd);
    await settleTour(page);
    check(`keys ${lang}: ${fwd} goes to the next step`, (await stepId(page)) === 'add');
    await page.keyboard.press(back);
    await settleTour(page);
    check(`keys ${lang}: ${back} goes back`, (await stepId(page)) === FIRST);
    await page.keyboard.press(back);
    check(`keys ${lang}: back on the first step stays`, (await stepId(page)) === FIRST);
    const nextIcon = await page.$eval('.tour-next-arrow', el => getComputedStyle(el).transform);
    check(`keys ${lang}: Next arrow points the reading way`, lang === 'ar' ? nextIcon.startsWith('matrix(-1') : nextIcon === 'none' || nextIcon.startsWith('matrix(1'), nextIcon);
    // Enter on Next presses it; Enter on Back presses Back
    await page.focus('.tour-next');
    await page.keyboard.press('Enter');
    await settleTour(page);
    check(`keys ${lang}: Enter on Next goes on`, (await stepId(page)) === 'add');
    await page.focus('.tour-back');
    await page.keyboard.press('Enter');
    await settleTour(page);
    check(`keys ${lang}: Enter on Back goes back`, (await stepId(page)) === FIRST);
    // Tab stays in the card
    const inside = [];
    for (let i = 0; i < 7; i++) { await page.keyboard.press('Tab'); inside.push(await inTourCard(page)); }
    for (let i = 0; i < 7; i++) { await page.keyboard.press('Shift+Tab'); inside.push(await inTourCard(page)); }
    check(`keys ${lang}: Tab and Shift+Tab stay in the card`, inside.every(Boolean), inside.join(','));
    await page.focus('.tour-next');
    // App shortcuts wait
    await page.keyboard.press('KeyN');
    check(`keys ${lang}: N does not open a new task during the tour`, (await stepId(page)) === FIRST && !(await active(page, '#modal-overlay')));
    // Esc inside the menu steps ends the tour, not the menu under it
    for (let i = 0; i < 60 && (await stepId(page)) !== 'notifications'; i++) { await page.keyboard.press(fwd); await settleTour(page); }
    check(`keys ${lang}: arrows reach the menu steps`, (await stepId(page)) === 'notifications' && await active(page, '#aside-overlay'));
    await page.keyboard.press('Escape');
    await settle(page);
    check(`keys ${lang}: Esc ends the tour`, (await page.$('.tour')) === null);
    check(`keys ${lang}: menu back the way it was (open, from How to use) and focus returned`, await active(page, '#aside-overlay') && (await focused(page)) === 'btn-tour');
    await page.keyboard.press('Escape');
    await settle(page);
    check(`keys ${lang}: app's own Esc works again afterwards`, !(await active(page, '#aside-overlay')));
    await page.keyboard.press('KeyN');
    check(`keys ${lang}: N works again afterwards`, await active(page, '#modal-overlay'));
    await page.keyboard.press('Escape');
    await context.close();
  }
}

// ── The page is put back: tasks, selection, filters, search, bars, scroll ──
if (run('restore')) {
  const { context, page } = await setup({ seed: [...SEED, ...LONG], tour: 'done' });
  // The user's own state: a selection, a status filter, a search, both bars open, scrolled down
  await page.click('#btn-filter');
  await page.click('.filter-btn[data-filter="active"]');
  await page.selectOption('#filter-priority', 'low');
  await page.click('#btn-search');
  await page.fill('#search-input', 'task');
  await settle(page);
  await page.click('#btn-select');
  await page.locator('.task-row', { hasText: 'Long list task 3' }).locator('.task-name').click();
  await page.evaluate(() => window.scrollTo(0, 400));
  await calm(page, 100);
  const before = await page.evaluate(() => ({
    tasks: localStorage.getItem('tasks'), scroll: Math.round(scrollY), selected: [...document.querySelectorAll('.task-row.selected')].map(r => r.dataset.id),
    names: [...document.querySelectorAll('.task-row .task-name')].map(n => n.textContent), filter: currentFilter, priority: document.getElementById('filter-priority').value,
    query: document.getElementById('search-input').value, filterBar: document.getElementById('filter-bar').classList.contains('active'),
    searchBar: document.getElementById('search-bar').classList.contains('active'), edit: selecting,
    indicator: document.querySelector('.status-filter').style.getPropertyValue('--seg-start'),
  }));
  await page.evaluate(() => startTour({ opener: document.getElementById('btn-search') }));
  await page.waitForSelector('.tour-card');
  await settleTour(page);
  const during = [];
  for (let i = 0; i < STEP_COUNT; i++) {
    const s = await page.evaluate(() => ({ id: tourSteps[tourIndex].id, tasks: localStorage.getItem('tasks'), rows: document.querySelectorAll('.task-row').length,
      selected: [...document.querySelectorAll('.task-row.selected')].map(r => r.dataset.id), enter: document.querySelectorAll('.task-row.enter').length, selecting }));
    during.push(s);
    await page.click('.tour-next');
    if (i < STEP_COUNT - 1) await settleTour(page);
  }
  check('restore: stored tasks never change during the tour', during.every(s => s.tasks === before.tasks));
  check('restore: list steps show every task (filters and search set aside)', during.filter(s => ['open', 'more', 'select', 'complete', 'overdue', 'groups'].includes(s.id)).every(s => s.rows === SEED.length + LONG.length),
    during.map(s => `${s.id}:${s.rows}`).join(' '));
  check('restore: the Select step shows Select mode with one task selected, other steps none',
    during.every(s => s.id === 'select' ? s.selecting && s.selected.length === 1 : !s.selecting && s.selected.length === 0), during.map(s => `${s.id}:${s.selecting}/${s.selected.length}`).join(' '));
  check('restore: no entrance animation replays during the tour', during.every(s => s.enter === 0));
  await settle(page);
  const after = await page.evaluate(() => ({
    tasks: localStorage.getItem('tasks'), scroll: Math.round(scrollY), selected: [...document.querySelectorAll('.task-row.selected')].map(r => r.dataset.id),
    names: [...document.querySelectorAll('.task-row .task-name')].map(n => n.textContent), filter: currentFilter, priority: document.getElementById('filter-priority').value,
    query: document.getElementById('search-input').value, filterBar: document.getElementById('filter-bar').classList.contains('active'),
    searchBar: document.getElementById('search-bar').classList.contains('active'), edit: selecting,
    indicator: document.querySelector('.status-filter').style.getPropertyValue('--seg-start'),
  }));
  check('restore: tasks identical afterwards', after.tasks === before.tasks);
  check('restore: Select mode and selection back', JSON.stringify(after.selected) === JSON.stringify(before.selected) && after.edit === true && before.edit === true, `${after.selected} vs ${before.selected}`);
  check('restore: status, priority and search text back', after.filter === before.filter && after.priority === before.priority && after.query === before.query && after.indicator === before.indicator);
  check('restore: same tasks listed as before', JSON.stringify(after.names) === JSON.stringify(before.names));
  check('restore: filter bar and search bar as they were', after.filterBar === before.filterBar && after.searchBar === before.searchBar);
  check('restore: scroll position back', Math.abs(after.scroll - before.scroll) <= 1, `${after.scroll} vs ${before.scroll}`);
  check('restore: side menu closed again', !(await active(page, '#aside-overlay')));
  check('restore: header sticky again', await page.$eval('.header', el => getComputedStyle(el).position === 'sticky'));
  check('restore: focus back on what had it', (await focused(page)) === 'btn-search');
  check('restore: no smart search download started', !(await page.evaluate(() => localStorage.getItem('smartSearch'))));

  // Edit dialog and side menu scroll positions are kept
  await page.evaluate(() => { document.querySelector('#modal-overlay .modal').scrollTop = 0; });
  await page.click('#btn-menu');
  await settle(page);
  // The row is scrolled into view first, as a click would, so the menu has a scroll position to keep
  await page.evaluate(() => { document.getElementById('aside-panel').scrollTop = 0; document.getElementById('btn-tour').scrollIntoView({ block: 'end' }); });
  const asideScroll = await page.evaluate(() => document.getElementById('aside-panel').scrollTop);
  await page.click('#btn-tour');
  await page.waitForSelector('.tour-card');
  await settleTour(page);
  for (let i = 0; i < 3; i++) { await page.click('.tour-next'); await settleTour(page); }
  await page.keyboard.press('Escape');
  await settle(page);
  const asideAfter = await page.evaluate(() => document.getElementById('aside-panel').scrollTop);
  check('restore: side menu scroll kept', asideScroll > 0 && Math.abs(asideAfter - asideScroll) <= 1, `${asideAfter} vs ${asideScroll}`);
  check('restore: task dialog opens at its top next time', await page.evaluate(() => { openModal(); const top = document.querySelector('#modal-overlay .modal').scrollTop; closeModal(); return top === 0; }));
  await context.close();
}

// ── Sample tasks ──
if (run('samples')) {
  const { context, page } = await setup({ tour: null });
  await startFromWelcome(page);
  const shown = await page.$$eval('.task-row', rows => rows.map(r => ({ name: r.querySelector('.task-name').textContent, tag: r.querySelector('.task-sample')?.textContent })));
  check('samples: four sample tasks appear', shown.length === 4, JSON.stringify(shown));
  check('samples: each is marked Sample', shown.every(s => s.tag === 'Sample'));
  check('samples: they cover overdue, today, upcoming and completed', JSON.stringify(await page.$$eval('.group-header', hs => hs.map(h => h.dataset.group))) === JSON.stringify(['overdue', 'today', 'upcoming', 'completed']));
  check('samples: nothing stored', (await stored(page)) === null);
  await page.evaluate(() => saveTasks());
  check('samples: never saved even if the list is saved during the tour', (await stored(page)) === '[]');
  // No reminder for a sample
  const notes = await page.evaluate(() => {
    const sent = [];
    const Real = window.Notification;
    window.Notification = class { constructor(title) { sent.push(title); } static permission = 'granted'; };
    localStorage.setItem('notifications', 'true');
    const sample = tasks.find(task => task.sample && !task.completed && !isOverdue(task));
    const saved = sample.datetime;
    sample.datetime = toDatetimeValue(new Date(Date.now() + 5 * 60000));
    checkNotifications();
    sample.datetime = saved;
    localStorage.removeItem('notifications');
    window.Notification = Real;
    return sent.length;
  });
  check('samples: no reminder is sent for a sample', notes === 0);
  // Switching language in another tab renames them
  await page.evaluate(() => { localStorage.setItem('lang', 'ar'); window.dispatchEvent(new StorageEvent('storage', { key: 'lang', newValue: 'ar' })); });
  await settleTour(page);
  check('samples: renamed when the language changes', (await page.$$eval('.task-row .task-sample', els => els.map(e => e.textContent))).every(x => x === 'مثال')
    && (await page.$$eval('.task-row .task-name', els => els.map(e => e.textContent))).includes('دفع فاتورة الهاتف'));
  check('samples: tour card follows the language switch', (await page.textContent('.tour-title')) === 'الإضافة السريعة' && (await page.textContent('.tour-count')) === `الخطوة 1 من ${STEP_COUNT}`);
  const m = await page.evaluate(MEASURE);
  check('samples: card still placed right after the switch', KEYS.every(k => m[k]), JSON.stringify(m));
  await page.evaluate(() => { localStorage.setItem('lang', 'en'); window.dispatchEvent(new StorageEvent('storage', { key: 'lang', newValue: 'en' })); });
  // A redraw (like the 30 s refresh) while pointing at a card
  for (let i = 0; i < 8; i++) await page.click('.tour-next');
  await settleTour(page);
  await page.evaluate(() => applyFilterAndSearch());
  await settleTour(page);
  const m2 = await page.evaluate(MEASURE);
  check('samples: list redraw keeps the highlight on the card', m2.id === 'open' && KEYS.every(k => m2[k]), JSON.stringify(m2));
  // One click removes them
  await page.click('.tour-skip');
  await settle(page);
  check('samples: Skip removes them in one click', (await page.$$('.task-row')).length === 0 && (await page.evaluate(() => tasks.length)) === 0);
  check('samples: empty message is back', await page.isVisible('#empty-state'));
  check('samples: still nothing stored', ['[]', null].includes(await stored(page)));
  // Reload in the middle of a tour: they never come back
  await page.evaluate(() => localStorage.removeItem('tour'));
  await page.reload();
  await startFromWelcome(page);
  await page.click('.tour-next');
  await page.reload();
  await page.waitForSelector('#btn-add svg');
  check('samples: gone after a reload mid-tour', (await page.$$('.task-sample')).length === 0 && ['[]', null].includes(await stored(page)));
  // Turned off on the welcome card
  await page.evaluate(() => localStorage.removeItem('tour'));
  await page.reload();
  await startFromWelcome(page, false);
  check('samples: none when turned off', (await page.$$('.task-row')).length === 0);
  await page.keyboard.press('Escape');
  await context.close();
}

// ── Help panel ──
if (run('help')) {
  const { context, page, requests } = await setup({ seed: SEED });
  await page.click('#btn-menu');
  await settle(page);
  check('help: menu has How to use, Help and tips and Install rows', (await page.$$eval('.menu-row .pref-label', els => els.map(e => e.textContent))).join('|').endsWith('How to use|Help and tips|Install on your phone'));
  await page.click('#btn-help');
  await page.waitForSelector('.help-overlay.active');
  await settle(page);
  check('help: loads tour.js and tour.css only now, once each', requests.filter(u => u.endsWith('/tour.js')).length === 1 && requests.filter(u => u.endsWith('/tour.css')).length === 1);
  check('help: a labelled modal dialog above the menu', await page.$eval('.help-dialog', el => el.getAttribute('role') === 'dialog' && el.getAttribute('aria-modal') === 'true') && await active(page, '#aside-overlay'));
  check('help: search box has focus (mouse)', (await focused(page)).includes('help-input'));
  const counts = await page.evaluate(() => ({ tips: document.querySelectorAll('.help-tips li').length, topics: document.querySelectorAll('.help-topic').length, keys: document.querySelectorAll('.help-key').length }));
  check('help: the tips, a topic per tour step and the shortcuts', counts.tips === INFO.tips && counts.topics === INFO.topics && counts.keys > 0, JSON.stringify({ counts, INFO }));
  check('help: the asked-for tips are there', (await page.textContent('.help-tips')).includes('Tap a task to open and edit it.') && (await page.textContent('.help-tips')).includes('Overdue tasks lock automatically.'));
  check('help: no unfilled {placeholders}', !/[{}]/.test(await page.textContent('.help-dialog')));
  await page.fill('.help-input', 'calendar');
  const visible = () => page.$$eval('.help-match', els => els.filter(e => !e.hidden && e.getClientRects().length).map(e => e.dataset.topic || e.textContent.trim().slice(0, 20)));
  check('help: search finds the date topic', (await visible()).includes('date'), (await visible()).join(','));
  check('help: clear button shows with text', await page.isVisible('.help-clear'));
  await page.fill('.help-input', 'zzzz');
  check('help: no-match note', await page.isVisible('.help-none') && (await page.textContent('.help-none')) === 'Nothing in Help matches your search.' && (await visible()).length === 0);
  await page.click('.help-clear');
  check('help: clear shows everything again and keeps focus in the box', (await visible()).length === counts.tips + counts.topics + counts.keys && (await focused(page)).includes('help-input') && !(await page.isVisible('.help-clear')));
  // Tab stays inside
  const inside = [];
  for (let i = 0; i < 40; i++) { await page.keyboard.press('Tab'); inside.push(await page.evaluate(() => !!document.activeElement.closest('.help-dialog'))); }
  check('help: Tab stays inside', inside.every(Boolean));
  await page.keyboard.press('Escape');
  await settle(page);
  check('help: Esc closes Help but not the menu', !(await active(page, '.help-overlay')) && await active(page, '#aside-overlay'));
  check('help: focus back on the Help row', (await focused(page)) === 'btn-help');
  // Arabic, with an Arabic search
  await page.selectOption('#pref-lang', 'ar');
  await settle(page);
  await page.click('#btn-help');
  await settle(page);
  check('help: Arabic title and tips', (await page.textContent('#help-title')) === 'المساعدة والنصائح' && (await page.textContent('.help-tips')).includes('المهام المتأخرة تُقفَل تلقائيًا.'));
  await page.fill('.help-input', 'التقويم');
  check('help: Arabic search finds the date topic', (await visible()).includes('date'));
  await page.fill('.help-input', 'الاسهم');
  check('help: Arabic search reads أ/ا alike', (await visible()).some(x => x.includes('الأسهم')), (await visible()).join(','));
  const keyOrder = await page.$$eval('.help-key:last-child kbd', els => els.map(e => e.textContent));
  check('help: tour keys in Arabic reading order (→ back, ← next)', keyOrder.join('') === '→←', keyOrder.join(''));
  await page.click('.help-close');
  await settle(page);
  // Install row opens Help at the install topic
  await page.click('#btn-install-help');
  await settle(page);
  const install = await page.$eval('[data-topic="install"]', el => {
    const b = el.getBoundingClientRect();
    const d = el.closest('.help-dialog').getBoundingClientRect();
    return { inView: b.top >= d.top && b.bottom <= d.bottom, flash: el.classList.contains('help-flash') };
  });
  check('help: Install row opens Help at the install steps, lit up', install.inView && install.flash, JSON.stringify(install));
  // Take the tour from Help
  await page.click('.help-tour');
  await page.waitForSelector('.tour-card');
  await settleTour(page);
  check('help: Take the full tour button starts it', (await page.evaluate(() => tourSteps.length)) === STEP_COUNT && (await stepId(page)) === FIRST && !(await active(page, '.help-overlay')));
  await page.keyboard.press('Escape');
  await settle(page);
  check('help: after that tour, back in the menu on the Install row', await active(page, '#aside-overlay') && (await focused(page)) === 'btn-install-help');
  // Touch screens: the close button gets focus, so no keyboard pops up
  await context.close();
  const phone = await setup({ seed: SEED, viewport: { width: 375, height: 667 }, mobile: true });
  await phone.page.tap('#btn-menu');
  await settle(phone.page);
  await phone.page.tap('#btn-help');
  await settle(phone.page);
  check('help: on a phone the close button has focus, not the search box', (await focused(phone.page)).includes('help-close'));
  const fits = await phone.page.$eval('.help-dialog', el => { const b = el.getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight && el.scrollWidth <= el.clientWidth; });
  check('help: fits a 375px phone without sideways scroll', fits);
  await phone.page.screenshot({ path: `${SHOTS}/help-en-375.png` });
  await phone.context.close();
}

// ── Reduced motion ──
if (run('motion')) {
  const { context, page } = await setup({ tour: null, reducedMotion: 'reduce', viewport: { width: 375, height: 667 }, mobile: true });
  await startFromWelcome(page);
  const still = await page.evaluate(() => ({
    spot: getComputedStyle(document.querySelector('.tour-spot')).transitionDuration,
    card: getComputedStyle(document.querySelector('.tour-card')).transitionDuration,
    ring: getComputedStyle(document.querySelector('.tour-spot'), '::after').animationName,
    running: document.getAnimations().filter(a => a.playState === 'running').length,
  }));
  check('motion: no movement with reduced motion (no glide, no ring, nothing running)', still.spot === '0s' && still.card === '0s' && still.ring === 'none' && still.running === 0, JSON.stringify(still));
  const { bad } = await walk(page, 'reduced-motion-375', { shots: false, useKeys: true });
  check('motion: every step still placed right', bad.length === 0, bad.join(' | '));
  await page.click('.tour-next');
  check('motion: the tour leaves at once', (await page.$('.tour')) === null);
  await context.close();

  const moving = await setup({ tour: null });
  await startFromWelcome(moving.page);
  const anim = await moving.page.evaluate(() => ({
    spot: getComputedStyle(document.querySelector('.tour-spot')).transitionDuration,
    ring: getComputedStyle(document.querySelector('.tour-spot'), '::after').animationName,
  }));
  check('motion: otherwise the highlight glides (350 ms) and its ring breathes', anim.spot.startsWith('0.35s') && anim.ring === 'spot-ring', JSON.stringify(anim));
  await moving.page.click('.tour-next');
  const swap = await moving.page.$eval('.tour-content', el => el.getAnimations().map(a => a.animationName).join());
  check('motion: a new step\'s text rises in', swap.includes('fade-rise'), swap);
  await moving.page.mouse.click(3, 790);
  const nudge = await moving.page.$eval('.tour-card', el => el.classList.contains('nudge'));
  check('motion: a tap on the dimmed page nudges the card and does nothing else', nudge && (await stepId(moving.page)) === 'add');
  await moving.context.close();
}

// ── Contrast and tap targets ──
if (run('looks')) {
  const CONTRAST = () => {
    const parse = c => { const n = c.match(/[\d.]+/g).map(Number); return c.startsWith('color(') ? [n[0] * 255, n[1] * 255, n[2] * 255, n[3] ?? 1] : [n[0], n[1], n[2], n[3] ?? 1]; };
    const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
    const over = (top, base) => [0, 1, 2].map(i => top[i] * top[3] + base[i] * (1 - top[3]));
    const behind = el => {
      const layers = [];
      for (let e = el; e && e !== document.body; e = e.parentElement) {
        const bg = parse(getComputedStyle(e).backgroundColor);
        if (bg[3] > 0) { layers.push(bg); if (bg[3] >= 1) break; }
      }
      if (!layers.length || layers[layers.length - 1][3] < 1) return null;
      let base = layers.pop();
      while (layers.length) base = [...over(layers.pop(), base), 1];
      return base;
    };
    const fails = [];
    let checked = 0;
    let min = 99;
    document.querySelectorAll('.tour-card, .welcome-dialog, .help-dialog, .menu-row, .task-sample').forEach(root => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const el = walker.currentNode.parentElement;
        const text = walker.currentNode.textContent.trim();
        if (!text || !el.checkVisibility() || el.closest('.sr-only, button:disabled')) continue;
        const cs = getComputedStyle(el);
        const bg = behind(el);
        if (!bg) continue;
        const color = parse(cs.color);
        const k = ratio(color[3] < 1 ? over(color, bg) : color, bg);
        const need = parseFloat(cs.fontSize) >= 24 || (parseFloat(cs.fontSize) >= 18.66 && Number(cs.fontWeight) >= 700) ? 3 : 4.5;
        checked++;
        min = Math.min(min, k);
        if (k < need) fails.push(`${el.className || el.tagName} "${text.slice(0, 20)}" ${k.toFixed(2)}`);
      }
    });
    return { fails, checked, min: Math.round(min * 100) / 100 };
  };
  const TARGETS = () => [...document.querySelectorAll('.tour-card button, .welcome-dialog button, .welcome-dialog .toggle, .help-dialog button:not([hidden]), .menu-row')]
    .filter(el => el.getClientRects().length)
    .map(el => { const b = el.getBoundingClientRect(); return { el: el.className || el.id, w: Math.round(b.width), h: Math.round(b.height) }; })
    .filter(x => x.w < 44 || x.h < 44);
  for (const theme of ['light', 'dark']) {
    for (const lang of ['en', 'ar']) {
      const { context, page } = await setup({ theme, lang, tour: null, viewport: { width: 375, height: 667 }, mobile: true });
      const welcome = await page.evaluate(CONTRAST);
      const small = await page.evaluate(TARGETS);
      await startFromWelcome(page);
      const card = [];
      for (let i = 0; i < STEP_COUNT; i++) {
        await settleTour(page);
        const c = await page.evaluate(CONTRAST);
        card.push(...c.fails.map(f => `${i + 1}: ${f}`));
        small.push(...await page.evaluate(TARGETS));
        if (i < STEP_COUNT - 1) await page.click('.tour-next');
      }
      await page.keyboard.press('Escape');
      await settle(page);
      await page.click('#btn-menu');
      await settle(page);
      const menu = await page.evaluate(CONTRAST);
      small.push(...await page.evaluate(TARGETS));
      await page.click('#btn-help');
      await settle(page);
      const help = await page.evaluate(CONTRAST);
      small.push(...await page.evaluate(TARGETS));
      await page.fill('.help-input', 'zzzz');
      const none = await page.evaluate(CONTRAST);
      check(`looks ${theme} ${lang}: welcome, tour card, menu rows, Help and sample tags meet AA`, [welcome, menu, help, none].every(c => !c.fails.length) && !card.length,
        [...welcome.fails, ...card, ...menu.fails, ...help.fails, ...none.fails].join(' | ') || `lowest ${Math.min(welcome.min, menu.min, help.min)}, ${welcome.checked + menu.checked + help.checked} texts`);
      check(`looks ${theme} ${lang}: every button is at least 44px`, small.length === 0, JSON.stringify(small.slice(0, 6)));
      await page.screenshot({ path: `${SHOTS}/help-${theme}-${lang}-375-nomatch.png` });
      await context.close();
    }
  }
  // Highlight ring stands out from the dimmed page in both themes (3:1)
  for (const theme of ['light', 'dark']) {
    const { context, page } = await setup({ theme, seed: SEED });
    await startFromMenu(page);
    const ringK = await page.evaluate(() => {
      const parse = c => { const n = c.match(/[\d.]+/g).map(Number); return c.startsWith('color(') ? [n[0] * 255, n[1] * 255, n[2] * 255, n[3] ?? 1] : [n[0], n[1], n[2], n[3] ?? 1]; };
      const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
      const shadow = getComputedStyle(document.querySelector('.tour-spot')).boxShadow;
      const [ring, scrim] = shadow.match(/(rgba?|color)\([^)]*\)/g).map(parse);
      const canvas = parse(getComputedStyle(document.body).backgroundColor);
      const dim = [0, 1, 2].map(i => scrim[i] * scrim[3] + canvas[i] * (1 - scrim[3]));
      const [x, y] = [lum(ring), lum(dim)].sort((a, b) => b - a);
      return (x + 0.05) / (y + 0.05);
    });
    check(`looks ${theme}: highlight ring reaches 3:1 against the dimmed page`, ringK >= 3, ringK.toFixed(2));
    await context.close();
  }
  // i18n: every guide string in both languages
  const { context, page } = await setup({});
  const missing = await page.evaluate(() => {
    const keys = lang => Object.keys(STRINGS[lang]).filter(k => /^(menu\.(help|tour|install)|welcome\.|tour\.|sample\.|guide\.|help\.)/.test(k));
    return { ar: keys('en').filter(k => !(k in STRINGS.ar)), en: keys('ar').filter(k => !(k in STRINGS.en)), count: keys('en').length };
  });
  check('looks: every guide string exists in English and Arabic', !missing.ar.length && !missing.en.length && missing.count > 80, JSON.stringify(missing));
  const precached = await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    for (let i = 0; i < 50; i++) {
      const keys = await caches.keys();
      const name = keys.find(k => k.startsWith('task-manager-v'));
      if (name) {
        const urls = (await (await caches.open(name)).keys()).map(r => r.url);
        if (urls.some(u => u.endsWith('/tour.js')) && urls.some(u => u.endsWith('/tour.css'))) return name;
      }
      await new Promise(r => setTimeout(r, 100));
    }
    return '';
  });
  check('looks: tour.js and tour.css are in the offline cache (new cache version)', Number(String(precached).split('-v')[1]) >= 15, precached);
  await context.close();
}

check('no console errors or warnings', errors.length === 0, errors.slice(0, 5).join(' | '));
console.log(`\n${results.filter(r => r.startsWith('FAIL')).length} failed of ${results.length}`);
await browser.close();
