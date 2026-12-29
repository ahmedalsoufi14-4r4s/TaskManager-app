// Checks for the AI features (ai.js, ai.css) with a mocked Worker: the
// opt-in setting and lazy loading, quick add (voice, offline, failures),
// label and priority suggestions, Plan my day, the tour and Help, and
// layout, motion, contrast and tap targets.
// Run: node test10.mjs [all|setting,quick,voice,suggest,plan,guide,looks,shots]
import { chromium } from './lib.mjs';
import { OUT } from './lib.mjs';
import { calm } from './lib.mjs';
import { tourInfo } from './lib.mjs';
import fs from 'fs';

const BASE = process.env.BASE || 'http://localhost:8765/TaskManager-app/';
const AI_URL = 'https://task-manager-ai.ahmedalsoufi14.workers.dev';
const SHOTS = OUT + '/screenshots-ai';
fs.mkdirSync(SHOTS, { recursive: true });
const PARTS = (process.argv[2] || 'all').split(',');
const run = s => PARTS.includes('all') || PARTS.includes(s);
const results = [];
// Prints each result as it happens, so a crash never hides the ones before it
const printResult = line => { results.push(line); console.log(line); };
process.on('exit', code => { if (code) console.log(`CRASH  exit code ${code} after ${results.length} results`); });
const check = (name, ok, extra = '') => printResult(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra !== '' ? '  -> ' + extra : ''}`);
const errors = [];
// A fake microphone (a beep), allowed without asking, so MediaRecorder makes real audio
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const wait = ms => new Promise(r => setTimeout(r, ms));

const pad = n => String(n).padStart(2, '0');
const local = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const inMin = m => local(new Date(Date.now() + m * 60000));
// Later today, but never past 23:58
const todayIn = m => {
  const d = new Date(Date.now() + m * 60000);
  const end = new Date(); end.setHours(23, 58, 0, 0);
  return local(d > end ? end : d);
};
const dayAt = (days, time) => { const d = new Date(); d.setDate(d.getDate() + days); return `${local(d).slice(0, 10)}T${time}`; };

// Overdue, two later today (one with a custom label), tomorrow, and done
const SEED = [
  { id: 'a1', name: 'Submit lab report', datetime: todayIn(60), label: 'university', priority: 'high', completed: false },
  { id: 'a2', name: 'Reply to the client', datetime: inMin(-180), label: 'work', priority: 'medium', completed: false },
  { id: 'a3', name: 'موعد النادي', datetime: todayIn(120), label: 'Gym', priority: 'low', completed: false },
  { id: 'a4', name: 'Water the plants', datetime: dayAt(1, '10:00'), label: 'personal', priority: 'low', completed: false },
  { id: 'a5', name: 'Already done', datetime: todayIn(30), label: 'health', priority: 'low', completed: true },
];

const PARSE_OK = { name: 'Gym', date: dayAt(1, '').slice(0, 10), time: '19:00', label: 'health', priority: null };
const PLAN_OK = { plan: [
  { task: 3, reason: 'Short and due later, fits after the urgent ones.' },
  { task: 1, reason: 'Overdue by three hours and a client is waiting.' },
  { task: 2, reason: 'High priority and due within the hour.' },
] };

async function setup({ theme = 'light', lang = 'en', ai = 'on', seed = SEED, viewport = { width: 1280, height: 900 }, mobile = false,
  reducedMotion = 'no-preference', speech = true, brave = false } = {}) {
  const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, reducedMotion, locale: 'en-GB', timezoneId: TZ });
  const calls = [];
  const files = [];
  const mock = { parse: { body: PARSE_OK }, suggest: { body: { label: 'university', priority: 'high' } }, plan: { body: PLAN_OK },
    transcribe: { body: { text: 'gym tomorrow 7pm' } }, delay: 0 };
  await context.route(AI_URL + '/**', async route => {
    const request = route.request();
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'POST' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const url = new URL(request.url());
    const path = url.pathname.slice(1);
    let body = null;
    if (path !== 'transcribe') try { body = JSON.parse(request.postData()); } catch {}
    calls.push({ path, body, at: Date.now(), type: request.headers()['content-type'], lang: url.searchParams.get('lang'), size: (request.postDataBuffer() || []).length });
    if (mock.abort && path === 'transcribe') return route.abort();
    const answer = typeof mock[path] === 'function' ? mock[path](body) : mock[path];
    if (mock.delay) await wait(mock.delay);
    await route.fulfill({ status: answer.status || 200, headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(answer.body) }).catch(() => {});
  });
  await context.addInitScript(([theme, lang, ai, seed]) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.clear();
    localStorage.setItem('tasks', JSON.stringify(seed));
    localStorage.setItem('lang', lang);
    localStorage.setItem('theme', theme);
    localStorage.setItem('tour', 'done');
    if (ai) localStorage.setItem('ai', ai);
  }, [theme, lang, ai, seed]);
  if (brave) await context.addInitScript(() => Object.defineProperty(navigator, 'brave', { value: { isBrave: () => Promise.resolve(true) } }));
  // A stand-in for the browser's speech recognition, driven by window.__speech
  await context.addInitScript((speech) => {
    if (!speech) {
      delete window.SpeechRecognition;
      delete window.webkitSpeechRecognition;
      return;
    }
    class FakeRecognition {
      start() {
        window.__speechLang = this.lang;
        window.__speechStarts = (window.__speechStarts || 0) + 1;
        const s = window.__speech || {};
        setTimeout(() => {
          if (s.error) { this.onerror?.({ error: s.error }); this.onend?.(); return; }
          if (s.text) this.onresult?.({ results: [Object.assign([{ transcript: s.text }], { isFinal: true })] });
          if (!s.hold) this.onend?.();
        }, 60);
      }
      stop() { setTimeout(() => this.onend?.(), 10); }
      abort() { this.onerror?.({ error: 'aborted' }); this.onend?.(); }
    }
    window.SpeechRecognition = FakeRecognition;
    window.webkitSpeechRecognition = FakeRecognition;
  }, speech);
  const page = await context.newPage();
  // Chrome logs the mocked 4xx and 5xx answers itself; those are expected
  page.on('console', m => { if (m.type() === 'error' && !(m.location().url || '').startsWith(AI_URL)) errors.push(`${m.text()}`); });
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => files.push(r.url()));
  await page.goto(BASE);
  await page.waitForSelector(seed.length ? '.task-row' : '#empty-state');
  if (ai === 'on') await page.waitForFunction(() => typeof aiModalOpened === 'function');
  return { context, page, calls, mock, files };
}

const storedTasks = page => page.evaluate(() => localStorage.getItem('tasks'));
const modalOpen = page => page.$eval('#modal-overlay', el => el.classList.contains('active'));
const form = page => page.evaluate(() => ({
  name: inputName.value,
  date: (parseDateText(inputDate.value) || {}).date || null,
  time: (parseTime(inputTime.value) || {}).time || null,
  label: inputLabel.value,
  priority: inputPriority.value,
  custom: getComputedStyle(customLabelGroup).display,
  note: document.querySelector('.ai-note')?.hidden ? null : document.querySelector('.ai-note')?.textContent.trim(),
}));
const settle = page => page.evaluate(() => Promise.all(document.getAnimations()
  .filter(a => a.effect && a.effect.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))));
// More options with words in the bar: the answer fills the form (Enter
// adds the task at once, see test13.mjs)
const quickAddText = async (page, text) => {
  await page.fill('#ai-quick-input', text);
  await page.click('#btn-quick-more');
};
const visible = (page, sel) => page.$eval(sel, el => el.checkVisibility()).catch(() => false);
const toastText = page => page.evaluate(() => document.getElementById('toast').classList.contains('active') ? document.getElementById('toast-message').textContent : '');

// ── Setting: off by default, nothing loaded or sent; on loads ai.js ──
if (run('setting')) {
  const { context, page, calls, files } = await setup({ ai: null });
  check('setting: AI features are off by default', await page.evaluate(() => localStorage.getItem('ai')) === null && !(await page.isChecked('#pref-ai')));
  check('setting: off, ai.js and ai.css are not loaded', !files.some(f => /\/ai\.(js|css)/.test(f)) && await page.evaluate(() => typeof aiModalOpened === 'undefined'));
  check('setting: off, the quick add bar shows without the mic or Plan my day', await visible(page, '#ai-quick') && !(await visible(page, '#btn-ai-mic')) && !(await visible(page, '#btn-ai-plan')));
  await page.click('#btn-add');
  await page.type('#input-name', 'Finish the essay', { delay: 20 });
  await wait(1200);
  check('setting: off, typing a name sends nothing and shows no suggestion row', calls.length === 0 && !(await page.$('#ai-suggest')));
  await page.keyboard.press('Escape');
  await page.click('#btn-menu');
  const hint = await page.textContent('#ai-hint');
  check('setting: the menu says that typed text goes to Claude and recordings to Cloudflare (EN)',
    hint === 'Quick add, suggestions and Plan my day send the text you type to Claude, Anthropic’s AI, to process it. When your browser can’t turn speech into text itself, your voice recording is sent to Cloudflare to turn it into text.', hint);
  check('setting: the switch is labelled and described by that sentence', await page.$eval('#pref-ai', el => el.labels[0].textContent === 'AI features' && el.getAttribute('aria-describedby') === 'ai-hint'));
  await page.evaluate(() => setLanguage('ar'));
  const hintAr = await page.textContent('#ai-hint');
  check('setting: the same sentence in Arabic', hintAr === 'ترسل الإضافة السريعة والاقتراحات وخطة اليوم النص الذي تكتبه إلى كلود، الذكاء الاصطناعي من أنثروبيك، لمعالجته. وإذا لم يستطع متصفحك تحويل الكلام إلى نص بنفسه، يُرسَل تسجيل صوتك إلى كلاودفلير لتحويله إلى نص.', hintAr);
  await page.evaluate(() => setLanguage('en'));

  await page.click('label.toggle:has(#pref-ai)');
  await page.waitForFunction(() => typeof aiModalOpened === 'function');
  check('setting: turning it on loads ai.js and ai.css once', files.filter(f => /\/ai\.js/.test(f)).length === 1 && files.filter(f => /\/ai\.css/.test(f)).length === 1);
  check('setting: turning it on is remembered', await page.evaluate(() => localStorage.getItem('ai') === 'on' && document.documentElement.classList.contains('ai-on')));
  await page.click('#btn-close-aside');
  check('setting: on, the quick add bar and Plan my day show', await visible(page, '#ai-quick') && await visible(page, '#btn-ai-plan'));
  check('setting: turning it on sends nothing by itself', calls.length === 0);

  // On from the first paint: nothing moves when ai.js arrives
  await context.addInitScript(() => {
    window.__shift = 0;
    new PerformanceObserver(list => list.getEntries().forEach(e => { if (!e.hadRecentInput) window.__shift += e.value; })).observe({ type: 'layout-shift', buffered: true });
    document.addEventListener('DOMContentLoaded', () => {
      window.__early = { bar: getComputedStyle(document.getElementById('ai-quick')).display, html: document.documentElement.className, list: document.getElementById('task-list').offsetTop };
    });
  });
  await page.reload();
  await page.waitForFunction(() => typeof aiModalOpened === 'function');
  await wait(1500);
  const early = await page.evaluate(() => window.__early);
  check('setting: after a reload the bar is laid out before any script runs', early.bar === 'flex' && /ai-on/.test(early.html), JSON.stringify(early));
  check('setting: no layout shift while the AI code loads', await page.evaluate(() => window.__shift) < 0.01
    && early.list === await page.$eval('#task-list', el => el.offsetTop), `${await page.evaluate(() => window.__shift)} list ${early.list}`);

  await page.click('#btn-menu');
  await page.click('label.toggle:has(#pref-ai)');
  await page.click('#btn-close-aside');
  check('setting: turning it off hides the mic and the plan button, the bar stays', await visible(page, '#ai-quick') && !(await visible(page, '#btn-ai-mic')) && !(await visible(page, '#btn-ai-plan')) && await page.evaluate(() => localStorage.getItem('ai')) === 'off');
  await page.click('#btn-add');
  await page.type('#input-name', 'Another task here', { delay: 20 });
  await wait(1200);
  check('setting: turned off, the form shows no suggestions and sends nothing', !(await visible(page, '#ai-suggest')) && calls.length === 0);
  await page.keyboard.press('Escape');
  await context.close();
}

// ── Quick add ──
if (run('quick')) {
  const { context, page, calls, mock } = await setup();
  const before = await storedTasks(page);
  check('quick: the arrow is disabled while the bar is empty', await page.$eval('#btn-ai-go', el => el.disabled));
  await page.press('#ai-quick-input', 'Enter');
  check('quick: Enter on an empty bar sends nothing', calls.length === 0 && !(await modalOpen(page)));

  await quickAddText(page, 'gym tomorrow 7pm');
  await page.waitForFunction(() => document.getElementById('modal-overlay').classList.contains('active'));
  const sent = calls[0] && calls[0].body;
  const nowLocal = inMin(0);
  check('quick: sends the text, the time now, the time zone and the language', calls.length === 1 && calls[0].path === 'parse'
    && sent.text === 'gym tomorrow 7pm' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(sent.now) && Math.abs(Date.parse(sent.now) - Date.parse(nowLocal)) < 120000
    && sent.tz === TZ && sent.lang === 'en' && Object.keys(sent).sort().join() === 'lang,now,text,tz', JSON.stringify(sent));
  let f = await form(page);
  check('quick: the add form opens filled in for review', f.name === 'Gym' && f.date === PARSE_OK.date && f.time === '19:00' && f.label === 'health' && f.priority === 'low', JSON.stringify(f));
  check('quick: a note says it was filled in from your words', f.note === 'Filled in from your words. Check it, then save.', f.note);
  check('quick: the form title is Add task and the name has focus', await page.textContent('#modal-title') === 'Add Task' && await page.evaluate(() => document.activeElement === inputName));
  check('quick: nothing is saved by itself', await storedTasks(page) === before);
  check('quick: the bar is cleared', await page.inputValue('#ai-quick-input') === '');
  check('quick: filled fields get a fading ring', await page.$eval('#input-label', el => el.classList.contains('ai-filled')));
  await page.click('#btn-save');
  const saved = JSON.parse(await storedTasks(page));
  const added = saved.find(task => !SEED.some(s => s.id === task.id));
  check('quick: Save stores the task in the usual format', saved.length === SEED.length + 1 && added
    && Object.keys(added).join() === 'id,name,datetime,label,priority,completed,reminder' && added.datetime === `${PARSE_OK.date}T19:00` && added.completed === false, JSON.stringify(added));

  // A time with no day: today if still ahead, else tomorrow
  const later = todayIn(90).slice(11);
  mock.parse = { body: { name: 'Call mom', date: null, time: later, label: 'personal', priority: null } };
  await quickAddText(page, 'call mom at ' + later);
  await page.waitForFunction(() => document.getElementById('modal-overlay').classList.contains('active'));
  f = await form(page);
  check('quick: a time still ahead today lands today', f.date === inMin(0).slice(0, 10) || later === '23:58', JSON.stringify(f));
  await page.keyboard.press('Escape');
  await calm(page, 300);
  check('quick: closing the form puts focus back on More options', await page.evaluate(() => document.activeElement.id) === 'btn-quick-more');
  const earlier = inMin(-60).slice(11);
  mock.parse = { body: { name: 'Pills', date: null, time: earlier, label: 'health', priority: null } };
  await quickAddText(page, 'pills at ' + earlier);
  await page.waitForFunction(() => document.getElementById('modal-overlay').classList.contains('active'));
  f = await form(page);
  check('quick: a time already gone today lands tomorrow', f.date === dayAt(1, '').slice(0, 10) || inMin(-60).slice(0, 10) !== inMin(0).slice(0, 10), JSON.stringify(f));
  await page.keyboard.press('Escape');

  // A day with no time keeps the form's own time
  mock.parse = { body: { name: 'Study', date: dayAt(3, '').slice(0, 10), time: null, label: 'university', priority: 'medium' } };
  await quickAddText(page, 'study in 3 days medium priority');
  await page.waitForFunction(() => document.getElementById('modal-overlay').classList.contains('active'));
  f = await form(page);
  const defaultTime = await page.evaluate(() => defaultDeadline().slice(11));
  check('quick: a day with no time keeps the usual time', f.date === dayAt(3, '').slice(0, 10) && f.time === defaultTime && f.priority === 'medium', JSON.stringify(f));
  await page.keyboard.press('Escape');

  // Busy: one request, the field stays usable
  mock.delay = 900;
  mock.parse = { body: PARSE_OK };
  const count = calls.length;
  await quickAddText(page, 'gym tomorrow 7pm');
  await calm(page, 150);
  const busy = await page.evaluate(() => ({ cls: document.getElementById('ai-quick').classList.contains('busy'), aria: document.getElementById('ai-quick').getAttribute('aria-busy'),
    status: document.getElementById('ai-quick-status').textContent, editable: !document.getElementById('ai-quick-input').disabled }));
  await page.press('#ai-quick-input', 'Enter');
  await page.click('#btn-ai-go');
  await page.click('#btn-quick-more');
  check('quick: while reading, the bar shows it is busy and stays editable', busy.cls && busy.aria === 'true' && busy.status === 'Reading your task…' && busy.editable, JSON.stringify(busy));
  await page.waitForFunction(() => document.getElementById('modal-overlay').classList.contains('active'));
  check('quick: Enter, the arrow and More options while busy do not send it again', calls.length === count + 1);
  await page.keyboard.press('Escape');
  mock.delay = 0;

  // Failures: the words become the name, with a note saying why
  const failures = [
    [{ status: 502, body: { error: 'upstream' } }, 'Couldn’t read that just now, so your words went into the name.'],
    [{ status: 429, body: { error: 'rate_limited', retryAfter: 30 } }, 'Too many requests right now, so your words went into the name.'],
    [{ status: 429, body: { error: 'daily_limit', retryAfter: 3000 } }, 'AI features reached today’s limit, so your words went into the name.'],
    [{ status: 200, body: null }, 'Couldn’t read that just now, so your words went into the name.'],
  ];
  for (const [answer, note] of failures) {
    mock.parse = answer;
    await quickAddText(page, 'renew passport soon');
    await page.waitForFunction(() => document.getElementById('modal-overlay').classList.contains('active'));
    f = await form(page);
    check(`quick: a ${answer.status} ${answer.body ? answer.body.error : 'empty'} answer opens the form with the words as the name`, f.name === 'renew passport soon' && f.note === note, JSON.stringify(f));
    await page.keyboard.press('Escape');
  }
  const savedCount = JSON.parse(await storedTasks(page)).length;
  check('quick: none of those saved anything', savedCount === SEED.length + 1);

  // Offline: no request, the words become the name
  const sentBefore = calls.length;
  await context.setOffline(true);
  await quickAddText(page, 'buy bread offline');
  await page.waitForFunction(() => document.getElementById('modal-overlay').classList.contains('active'));
  f = await form(page);
  check('quick: offline sends nothing and puts the words in the name', calls.length === sentBefore && f.name === 'buy bread offline' && f.note === 'You’re offline, so your words went into the name.', JSON.stringify(f));
  await page.click('#btn-save');
  check('quick: offline, the task can still be saved', JSON.parse(await storedTasks(page)).some(task => task.name === 'buy bread offline'));
  await context.setOffline(false);

  // Arabic
  await page.evaluate(() => setLanguage('ar'));
  mock.parse = { body: { name: 'سلّم تقرير الجامعة', date: dayAt(1, '').slice(0, 10), time: '15:00', label: 'university', priority: 'high' } };
  await quickAddText(page, 'سلّم تقرير الجامعة بكرة الساعة 3 العصر أولوية عالية');
  await page.waitForFunction(() => document.getElementById('modal-overlay').classList.contains('active'));
  f = await form(page);
  const last = calls[calls.length - 1].body;
  check('quick: Arabic sends lang ar and fills the form', last.lang === 'ar' && f.name === 'سلّم تقرير الجامعة' && f.time === '15:00' && f.label === 'university' && f.priority === 'high' && f.custom === 'none', JSON.stringify(f));
  check('quick: the note is in Arabic', f.note === 'عُبّئ النموذج من كلامك. راجعه ثم احفظ.', f.note);
  check('quick: the bar is right to left in Arabic', await page.$eval('#ai-quick', el => getComputedStyle(el).direction === 'rtl'));
  await page.keyboard.press('Escape');

  // A label of its own: Other with the custom label filled in, saved as written
  mock.parse = { body: { name: 'مباراة برشلونة', date: dayAt(1, '').slice(0, 10), time: '21:00', label: 'other', customLabel: 'رياضة', priority: 'low' } };
  await quickAddText(page, 'ذكرني بمباراة برشلونة بكرة الساعة 9 بالليل');
  await page.waitForFunction(() => document.getElementById('modal-overlay').classList.contains('active'));
  f = await form(page);
  const customValue = await page.inputValue('#input-custom-label');
  check('quick: a custom label picks Other and fills the custom label', f.label === 'other' && f.custom === 'flex' && customValue === 'رياضة' && f.priority === 'low', JSON.stringify({ ...f, customValue }));
  await page.click('#btn-save');
  check('quick: the task is saved with the custom label', JSON.parse(await storedTasks(page)).some(task => task.name === 'مباراة برشلونة' && task.label === 'رياضة'));
  check('quick: maxlength keeps the text within the Worker limit', await page.$eval('#ai-quick-input', el => el.maxLength === 300));
  await context.close();
}

// ── Voice ──
if (run('voice')) {
  const micState = page => page.evaluate(() => {
    const mic = document.getElementById('btn-ai-mic');
    return { pressed: mic.getAttribute('aria-pressed'), label: mic.getAttribute('aria-label'), disabled: mic.disabled,
      placeholder: document.getElementById('ai-quick-input').placeholder, value: document.getElementById('ai-quick-input').value,
      lang: window.__speechLang, starts: window.__speechStarts || 0,
      rec: document.getElementById('ai-rec').checkVisibility(), time: document.getElementById('ai-rec').textContent,
      stopIcon: !!mic.querySelector('.lucide-square')?.checkVisibility(), micIcon: !!mic.querySelector('.lucide-mic')?.checkVisibility(),
      status: document.getElementById('ai-quick-status').textContent };
  });
  // What it heard is added at once, as Enter would: the toast says so
  const formOpen = page => page.waitForFunction(() => document.getElementById('toast').classList.contains('active')
    && /^(Task added|أُضيفت المهمة)/.test(document.getElementById('toast-message').textContent));
  const lastName = page => page.evaluate(() => { const list = JSON.parse(localStorage.getItem('tasks')); return list[list.length - 1].name; });
  const doneToast = page => page.evaluate(() => hideToast());
  const transcribes = calls => calls.filter(c => c.path === 'transcribe');
  const recording = page => page.waitForFunction(() => !!document.getElementById('ai-rec').checkVisibility());
  // Records for a moment, then taps stop
  const record = async (page, ms = 1200) => {
    await page.click('#btn-ai-mic');
    await recording(page);
    await wait(ms);
    await page.click('#btn-ai-mic');
  };
  const ISO = c => `⁨${c}⁩`;

  // Browser speech recognition (Chrome, Edge, phones)
  const { context, page, calls, mock } = await setup();
  check('voice: the mic shows where speech recognition exists', await visible(page, '#btn-ai-mic'));
  await page.evaluate(() => { window.__speech = { text: 'gym tomorrow 7pm', hold: true }; });
  await page.click('#btn-ai-mic');
  await wait(150);
  const listening = await micState(page);
  check('voice: listening shows on the mic and in the bar, in English', listening.pressed === 'true' && listening.label === 'Stop listening' && listening.placeholder === 'Listening…' && listening.lang === 'en-US', JSON.stringify(listening));
  check('voice: listening turns the mic into a stop button, no recording timer', listening.stopIcon && !listening.micIcon && !listening.rec, JSON.stringify(listening));
  check('voice: what it hears shows in the bar', listening.value === 'gym tomorrow 7pm');
  await page.click('#btn-ai-mic');
  await formOpen(page);
  check('voice: stopping sends what it heard and adds the task', calls.length === 1 && calls[0].body.text === 'gym tomorrow 7pm' && await lastName(page) === 'Gym' && !(await modalOpen(page)));
  const idle = await micState(page);
  check('voice: the mic is back to idle', idle.pressed === 'false' && idle.label === 'Say a task' && idle.micIcon && !idle.stopIcon, JSON.stringify(idle));
  await doneToast(page);

  await page.evaluate(() => { setLanguage('ar'); window.__speech = { text: 'سلّم تقرير الجامعة بكرة' }; });
  await page.click('#btn-ai-mic');
  await formOpen(page);
  check('voice: in Arabic it listens in Arabic and sends when the speaker stops', await page.evaluate(() => window.__speechLang) === 'ar-SA' && calls.length === 2 && calls[1].body.text === 'سلّم تقرير الجامعة بكرة' && calls[1].body.lang === 'ar');
  await doneToast(page);
  await page.evaluate(() => setLanguage('en'));

  for (const [error, text] of [
    ['not-allowed', `The microphone is blocked (error: ${ISO('not-allowed')}). Tap the lock or site settings icon next to the web address, allow Microphone, then try again.`],
    ['no-speech', `Didn’t catch that (error: ${ISO('no-speech')}). Try again and speak once the mic is on.`],
    ['audio-capture', `No microphone was found (error: ${ISO('audio-capture')}). Connect one or check your sound settings, then try again.`],
    ['bad-grammar', `Voice input didn’t work (error: ${ISO('bad-grammar')}). You can type instead.`]]) {
    await page.evaluate((error) => { window.__speech = { error }; }, error);
    await page.click('#btn-ai-mic');
    await calm(page, 300);
    check(`voice: a ${error} error says so with its code and sends nothing`, await toastText(page) === text && calls.length === 2, await toastText(page));
  }
  await page.evaluate(() => setLanguage('ar'));
  await page.evaluate(() => { window.__speech = { error: 'not-allowed' }; });
  await page.click('#btn-ai-mic');
  await calm(page, 300);
  check('voice: the blocked message is in Arabic with the code', await toastText(page) === `الميكروفون محظور (رمز الخطأ: ${ISO('not-allowed')}). اضغط أيقونة القفل أو إعدادات الموقع بجانب عنوان الصفحة، واسمح بالميكروفون، ثم حاول مرة أخرى.`, await toastText(page));
  await page.evaluate(() => { setLanguage('en'); hideToast(); });

  // A network failure (Brave's blocked Google service) switches to recording
  mock.transcribe = { body: { text: 'water the plants tonight' } };
  await page.evaluate(() => { window.__speech = { error: 'network' }; });
  const startsBefore = await page.evaluate(() => window.__speechStarts);
  await page.click('#btn-ai-mic');
  await recording(page);
  check('voice: a network error switches to recording on its own, no error shown', await toastText(page) === '' && (await micState(page)).label === 'Stop recording');
  await wait(1200);
  await page.click('#btn-ai-mic');
  await formOpen(page);
  check('voice: the recording goes to /transcribe and its text to /parse', transcribes(calls).length === 1 && calls.at(-1).path === 'parse' && calls.at(-1).body.text === 'water the plants tonight', JSON.stringify(calls.slice(-2).map(c => c.path)));
  await doneToast(page);
  await record(page);
  await formOpen(page);
  check('voice: after the switch it records straight away for the rest of the visit', await page.evaluate(() => window.__speechStarts) === startsBefore + 1 && transcribes(calls).length === 2);
  await doneToast(page);
  await context.close();

  for (const error of ['service-not-allowed', 'language-not-supported']) {
    const s = await setup();
    await s.page.evaluate((error) => { window.__speech = { error }; }, error);
    await s.page.click('#btn-ai-mic');
    await recording(s.page);
    await wait(1200);
    await s.page.click('#btn-ai-mic');
    await formOpen(s.page);
    check(`voice: a ${error} error also switches to recording`, transcribes(s.calls).length === 1 && !/error/.test(await toastText(s.page)));
    await s.context.close();
  }

  // Brave: records from the start, never tries the browser's recognition
  const b = await setup({ brave: true });
  b.mock.delay = 500;
  await b.page.click('#btn-ai-mic');
  await recording(b.page);
  await wait(1300);
  const rec = await micState(b.page);
  check('voice: in Brave the mic records instead of using speech recognition', rec.starts === 0 && rec.pressed === 'true' && rec.label === 'Stop recording', JSON.stringify(rec));
  check('voice: recording shows a timer, a stop button and a hint', rec.rec && /^0:0[1-2]$/.test(rec.time) && rec.stopIcon && !rec.micIcon && rec.placeholder === 'Recording… tap stop' && rec.status === 'Recording', JSON.stringify(rec));
  await b.page.click('#btn-ai-mic');
  await wait(200);
  const busy = await micState(b.page);
  check('voice: while the text comes back the bar says so and the mic is disabled', busy.disabled && !busy.rec && busy.placeholder === 'Turning your voice into text…' && busy.status === 'Turning your voice into text…' && await b.page.$eval('#ai-quick', el => el.classList.contains('busy')), JSON.stringify(busy));
  await formOpen(b.page);
  const sentAudio = transcribes(b.calls)[0];
  check('voice: real webm audio is sent with its type and the app language', sentAudio && sentAudio.type === 'audio/webm' && sentAudio.lang === 'en' && sentAudio.size > 1024 && sentAudio.size < 640 * 1024, JSON.stringify(sentAudio));
  check('voice: its text adds the task through /parse', b.calls.at(-1).path === 'parse' && b.calls.at(-1).body.text === 'gym tomorrow 7pm' && await lastName(b.page) === 'Gym');
  const after = await micState(b.page);
  check('voice: the mic is idle again', after.pressed === 'false' && !after.disabled && after.label === 'Say a task', JSON.stringify(after));
  await doneToast(b.page);
  b.mock.delay = 0;

  await b.page.evaluate(() => setLanguage('ar'));
  b.mock.transcribe = { body: { text: 'سلّم تقرير الجامعة بكرة' } };
  await record(b.page);
  await formOpen(b.page);
  check('voice: in Arabic the recording is sent with lang=ar and the text in Arabic', transcribes(b.calls).at(-1).lang === 'ar' && b.calls.at(-1).body.text === 'سلّم تقرير الجامعة بكرة' && b.calls.at(-1).body.lang === 'ar');
  await doneToast(b.page);
  await b.page.evaluate(() => setLanguage('en'));

  // Worker and network failures, each with its code
  const parses = () => b.calls.filter(c => c.path === 'parse').length;
  for (const [name, setMock, text] of [
    ['rate limit', m => { m.transcribe = { status: 429, body: { error: 'rate_limited' } }; }, `Too many voice requests (error: ${ISO('rate_limited')}). Try again in a minute.`],
    ['daily limit', m => { m.transcribe = { status: 429, body: { error: 'daily_limit' } }; }, `Voice input reached today’s limit (error: ${ISO('daily_limit')}). Try again tomorrow, or type instead.`],
    ['upstream failure', m => { m.transcribe = { status: 502, body: { error: 'upstream' } }; }, `Voice input didn’t work (error: ${ISO('upstream')}). You can type instead.`],
    ['too long answer', m => { m.transcribe = { status: 413, body: { error: 'too_long' } }; }, `That recording was too long (error: ${ISO('too_long')}). Keep it under 30 seconds.`],
    ['non-JSON answer', m => { m.transcribe = { status: 500, body: undefined }; }, `Voice input didn’t work (error: ${ISO('http_500')}). You can type instead.`],
    ['empty text', m => { m.transcribe = { body: { text: '  ' } }; }, `Didn’t catch that (error: ${ISO('no-speech')}). Try again and speak once the mic is on.`],
    ['network failure', m => { m.abort = true; }, `Voice input didn’t work (error: ${ISO('fetch_failed')}). You can type instead.`],
  ]) {
    setMock(b.mock);
    const before = parses();
    await record(b.page, 1100);
    await b.page.waitForFunction(() => document.getElementById('toast').classList.contains('active'));
    check(`voice: a ${name} says so with its code and sends nothing on`, await toastText(b.page) === text && parses() === before && !(await modalOpen(b.page)), await toastText(b.page));
    b.mock.abort = false;
    await b.page.evaluate(() => hideToast());
  }
  b.mock.transcribe = { body: { text: 'gym tomorrow 7pm' } };

  // Microphone access failures
  for (const [name, message] of [['NotAllowedError', 'The microphone is blocked'], ['NotFoundError', 'No microphone was found'], ['NotReadableError', 'Another app is using the microphone']]) {
    await b.page.evaluate((name) => {
      window.__realGum = window.__realGum || navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied', name));
    }, name);
    const before = transcribes(b.calls).length;
    await b.page.click('#btn-ai-mic');
    await calm(b.page, 300);
    check(`voice: ${name} from the microphone says so with its code`, (await toastText(b.page)).startsWith(`${message} (error: ${ISO(name)})`) && transcribes(b.calls).length === before && (await micState(b.page)).pressed === 'false', await toastText(b.page));
  }
  await b.page.evaluate(() => { navigator.mediaDevices.getUserMedia = window.__realGum; hideToast(); });

  // Stops by itself at 30 s
  await b.page.click('#btn-ai-mic');
  await recording(b.page);
  await wait(1000);
  await b.page.evaluate(() => { recordStart -= 30000; });
  await formOpen(b.page);
  check('voice: recording stops by itself at 30 seconds and sends', b.calls.at(-1).path === 'parse');
  await doneToast(b.page);

  // Turning AI features off while recording drops the recording
  const before = transcribes(b.calls).length;
  await b.page.click('#btn-ai-mic');
  await recording(b.page);
  await wait(800);
  await b.page.evaluate(() => document.getElementById('pref-ai').click());
  await calm(b.page, 500);
  check('voice: turning AI features off while recording sends nothing', transcribes(b.calls).length === before && !(await b.page.evaluate(() => document.getElementById('ai-rec').checkVisibility())));
  await b.context.close();

  // No speech recognition at all (Firefox): the mic shows and records
  const plain = await setup({ speech: false });
  check('voice: without speech recognition the mic still shows', await visible(plain.page, '#btn-ai-mic') && await visible(plain.page, '#ai-quick'));
  await record(plain.page);
  await formOpen(plain.page);
  check('voice: there it records and adds the task', transcribes(plain.calls).length === 1 && await lastName(plain.page) === 'Gym');
  await doneToast(plain.page);
  await quickAddText(plain.page, 'gym tomorrow 7pm');
  await plain.page.waitForFunction(() => document.getElementById('modal-overlay').classList.contains('active'));
  check('voice: typing still fills the form there', (await form(plain.page)).name === 'Gym');
  await plain.context.close();
}

// ── Suggestions ──
if (run('suggest')) {
  const { context, page, calls, mock } = await setup();
  const suggests = () => calls.filter(c => c.path === 'suggest');
  const chipText = () => page.evaluate(() => { const c = document.querySelector('.ai-suggest-chip'); return c && !c.hidden ? c.querySelector('.ai-suggest-text').textContent : null; });
  await page.click('#btn-add');
  check('suggest: a new task shows the suggestion row with a hint', await visible(page, '#ai-suggest') && await page.textContent('.ai-suggest-idle') === 'A label and priority suggestion shows here as you type.');
  await page.type('#input-name', 'Finish calculus homework', { delay: 40 });
  check('suggest: nothing is sent while typing', suggests().length === 0);
  await page.waitForFunction(() => !document.querySelector('.ai-suggest-chip').hidden, null, { timeout: 4000 }).catch(() => {});
  check('suggest: after a pause one request is sent with the name and language', suggests().length === 1 && suggests()[0].body.name === 'Finish calculus homework' && suggests()[0].body.lang === 'en'
    && Object.keys(suggests()[0].body).sort().join() === 'lang,name', JSON.stringify(suggests().map(c => c.body)));
  check('suggest: the suggestion reads "University · High"', await chipText() === 'University · High', await chipText());
  check('suggest: the chip names what it does for screen readers', await page.$eval('.ai-suggest-chip', el => el.getAttribute('aria-label')) === 'Use the suggestion: University · High');
  const rowHeight = await page.$eval('#ai-suggest', el => el.getBoundingClientRect().height);
  check('suggest: label and priority are not changed until tapped', (await form(page)).priority === 'low');
  await page.click('.ai-suggest-chip');
  let f = await form(page);
  check('suggest: one tap uses it', f.label === 'university' && f.priority === 'high' && await chipText() === null, JSON.stringify(f));
  check('suggest: the row keeps its height, so nothing moves', Math.abs(rowHeight - await page.$eval('#ai-suggest', el => el.getBoundingClientRect().height)) < 1);
  await page.keyboard.press('Escape');

  // Cached: the same name is not sent again, also after a reload
  await page.click('#btn-add');
  await page.type('#input-name', 'finish  calculus homework', { delay: 10 });
  await page.waitForFunction(() => !document.querySelector('.ai-suggest-chip').hidden, null, { timeout: 4000 }).catch(() => {});
  check('suggest: the same name (any case or spacing) comes from the cache', suggests().length === 1 && await chipText() === 'University · High');
  await page.keyboard.press('Escape');
  await page.reload();
  await page.waitForFunction(() => typeof aiModalOpened === 'function');
  await page.click('#btn-add');
  await page.type('#input-name', 'Finish calculus homework', { delay: 10 });
  await wait(1300);
  check('suggest: the cache survives a reload', suggests().length === 1 && await chipText() === 'University · High');
  await page.keyboard.press('Escape');

  // Your own choice stays
  mock.suggest = { body: { label: 'health', priority: 'high' } };
  await page.click('#btn-add');
  await page.selectOption('#input-priority', 'medium');
  await page.type('#input-name', 'Dentist visit', { delay: 20 });
  await page.waitForFunction(() => !document.querySelector('.ai-suggest-chip').hidden, null, { timeout: 4000 }).catch(() => {});
  check('suggest: a priority you picked is left out of the suggestion', await chipText() === 'Health', await chipText());
  await page.click('.ai-suggest-chip');
  f = await form(page);
  check('suggest: using it changes only the label', f.label === 'health' && f.priority === 'medium', JSON.stringify(f));
  await page.fill('#input-name', '');
  await page.type('#input-name', 'Dentist visit again', { delay: 10 });
  await wait(1300);
  check('suggest: with both picked, nothing more is sent', suggests().length === 2);
  await page.keyboard.press('Escape');

  // Nothing to change, too short, offline, stale, editing
  mock.suggest = { body: { label: 'university', priority: 'low' } };
  await page.click('#btn-add');
  await page.type('#input-name', 'Read chapter two', { delay: 10 });
  await wait(1300);
  check('suggest: an answer equal to the form shows nothing', suggests().length === 3 && await chipText() === null);
  await page.fill('#input-name', 'ab');
  await page.dispatchEvent('#input-name', 'input');
  await wait(1100);
  check('suggest: names under 3 characters are not sent', suggests().length === 3);
  await context.setOffline(true);
  await page.fill('#input-name', 'Offline name here');
  await page.dispatchEvent('#input-name', 'input');
  await wait(1100);
  check('suggest: offline nothing is sent', suggests().length === 3);
  await context.setOffline(false);
  mock.delay = 700;
  mock.suggest = { body: { label: 'work', priority: 'high' } };
  await page.fill('#input-name', 'Prepare the slides');
  await page.dispatchEvent('#input-name', 'input');
  await wait(950);
  const loading = await page.textContent('.ai-suggest-idle');
  await page.type('#input-name', ' now', { delay: 10 });
  await calm(page, 500);
  check('suggest: while asking, the hint says so', loading === 'Looking for a suggestion…', loading);
  check('suggest: an answer for a name that changed meanwhile is not shown', await chipText() === null);
  mock.delay = 0;
  await page.keyboard.press('Escape');
  await wait(1200);

  await page.click('.task-row[data-id="a4"]');
  const sentBefore = suggests().length;
  await page.type('#input-name', ' soon', { delay: 10 });
  await wait(1300);
  check('suggest: editing a task shows no suggestions and sends nothing', !(await visible(page, '#ai-suggest')) && suggests().length === sentBefore);
  await page.keyboard.press('Escape');

  await page.evaluate(() => setLanguage('ar'));
  mock.suggest = { body: { label: 'university', priority: 'high' } };
  await page.click('#btn-add');
  await page.type('#input-name', 'تسليم مشروع التخرج', { delay: 20 });
  await page.waitForFunction(() => !document.querySelector('.ai-suggest-chip').hidden, null, { timeout: 4000 }).catch(() => {});
  check('suggest: in Arabic it reads "جامعة · عالية"', await chipText() === 'جامعة · عالية' && suggests()[suggests().length - 1].body.lang === 'ar', await chipText());
  await page.keyboard.press('Escape');

  // A label of its own shows by name and fills Other with it
  mock.suggest = { body: { label: 'other', customLabel: 'رياضة', priority: 'low' } };
  await page.click('#btn-add');
  await page.selectOption('#input-priority', 'medium');
  await page.type('#input-name', 'مباراة برشلونة', { delay: 20 });
  await page.waitForFunction(() => !document.querySelector('.ai-suggest-chip').hidden, null, { timeout: 4000 }).catch(() => {});
  check('suggest: a custom label shows by its name', await chipText() === 'رياضة', await chipText());
  await page.click('.ai-suggest-chip');
  f = await form(page);
  const customSuggest = await page.inputValue('#input-custom-label');
  check('suggest: using it picks Other with the custom label', f.label === 'other' && f.custom === 'flex' && customSuggest === 'رياضة' && f.priority === 'medium', JSON.stringify({ ...f, customSuggest }));
  check('suggest: nothing was saved', JSON.parse(await storedTasks(page)).length === SEED.length);
  await context.close();
}

// ── Plan my day ──
if (run('plan')) {
  const { context, page, calls, mock } = await setup();
  const plans = () => calls.filter(c => c.path === 'plan');
  const before = await storedTasks(page);
  await page.click('#btn-search');
  await page.click('#btn-ai-plan');
  await page.waitForSelector('.ai-plan-item');
  const body = plans()[0].body;
  check('plan: sends only today\'s and overdue open tasks, by deadline', body.tasks.map(t => t.name).join('|') === 'Reply to the client|Submit lab report|موعد النادي', body.tasks.map(t => t.name).join('|'));
  check('plan: each task is only name, deadline, label and priority', body.tasks.every(t => Object.keys(t).sort().join() === 'deadline,label,name,priority')
    && body.tasks[2].label === 'Gym' && body.tasks[0].deadline === SEED[1].datetime, JSON.stringify(body.tasks[2]));
  check('plan: with the time now, time zone and language', Object.keys(body).sort().join() === 'lang,now,tasks,tz' && body.lang === 'en' && body.tz === TZ);
  const shown = await page.$$eval('.ai-plan-item', items => items.map(el => ({ num: el.querySelector('.ai-plan-num').textContent, name: el.querySelector('.ai-plan-name').textContent,
    reason: el.querySelector('.ai-plan-reason')?.textContent, overdue: el.classList.contains('overdue') })));
  check('plan: shows the steps in the order given, numbered, with reasons', shown.map(s => s.name).join('|') === 'موعد النادي|Reply to the client|Submit lab report'
    && shown.map(s => s.num).join() === '1,2,3' && shown[1].reason === PLAN_OK.plan[1].reason, JSON.stringify(shown));
  check('plan: the overdue task has the overdue mark', shown[1].overdue && !shown[0].overdue);
  check('plan: the dialog has focus and a title', await page.evaluate(() => document.activeElement.id) === 'btn-close-plan' && await page.textContent('#ai-plan-title') === 'Your plan for today');
  check('plan: your tasks are unchanged', await storedTasks(page) === before);
  await page.keyboard.press('KeyN');
  check('plan: N does not open a new task over it', !(await modalOpen(page)));
  await page.keyboard.press('Escape');
  await calm(page, 400);
  check('plan: Esc closes it, focus goes back, and the search bar stays open', !(await visible(page, '#ai-plan-overlay')) && await page.evaluate(() => document.activeElement.id) === 'btn-ai-plan'
    && await page.$eval('#search-bar', el => el.classList.contains('active')));

  await page.click('#btn-ai-plan');
  await page.waitForSelector('.ai-plan-item');
  check('plan: reopening soon with the same tasks reuses the plan', plans().length === 1);
  check('plan: a reused plan does not rise in again', await page.$$eval('.ai-plan-item', items => items.every(el => !el.classList.contains('enter'))));
  mock.delay = 800;
  await page.click('#btn-plan-again');
  await calm(page, 150);
  const loading = await page.evaluate(() => ({ text: document.querySelector('.ai-plan-status')?.textContent, busy: document.getElementById('ai-plan-body').getAttribute('aria-busy'),
    again: document.getElementById('btn-plan-again').disabled, skeletons: document.querySelectorAll('.ai-plan-skeleton').length }));
  check('plan: Plan again asks again and shows it is working', plans().length === 2 && loading.text === 'Planning your day…' && loading.busy === 'true' && loading.again && loading.skeletons === 3, JSON.stringify(loading));
  await page.waitForSelector('.ai-plan-item');
  mock.delay = 0;
  check('plan: a new plan rises in', await page.$$eval('.ai-plan-item', items => items.every(el => el.classList.contains('enter'))));
  await page.evaluate(() => setLanguage('ar'));
  const ar = await page.evaluate(() => ({ title: document.getElementById('ai-plan-title').textContent, again: document.getElementById('btn-plan-again').textContent,
    reason: document.querySelector('.ai-plan-reason').textContent, enter: document.querySelectorAll('.ai-plan-item.enter').length, num: document.querySelector('.ai-plan-num').textContent }));
  check('plan: a language switch redraws the labels without replaying the entrance', ar.title === 'خطة يومك' && ar.again === 'خطّط من جديد' && ar.reason === PLAN_OK.plan[0].reason && ar.enter === 0, JSON.stringify(ar));
  await page.click('#btn-plan-again');
  await page.waitForSelector('.ai-plan-item');
  check('plan: in Arabic it asks for Arabic reasons', plans()[plans().length - 1].body.lang === 'ar');
  await page.evaluate(() => setLanguage('en'));

  mock.plan = { status: 502, body: { error: 'upstream' } };
  await page.click('#btn-plan-again');
  await page.waitForSelector('.ai-plan-message');
  check('plan: a failure says so and offers Plan again', await page.textContent('.ai-plan-message p') === 'Something went wrong. Try again.' && !(await page.$eval('#btn-plan-again', el => el.disabled || el.hidden)));
  mock.plan = { status: 429, body: { error: 'daily_limit' } };
  await page.click('#btn-plan-again');
  await page.waitForFunction(() => document.querySelector('.ai-plan-message p')?.textContent.includes('limit'));
  check('plan: the daily limit says try tomorrow', await page.textContent('.ai-plan-message p') === 'AI features reached today’s limit. Try again tomorrow.');
  mock.plan = { body: PLAN_OK };
  const sent = plans().length;
  await context.setOffline(true);
  await page.click('#btn-plan-again');
  await page.waitForFunction(() => document.querySelector('.ai-plan-message p')?.textContent.includes('internet'));
  check('plan: offline sends nothing and says it needs the internet', plans().length === sent && await page.textContent('.ai-plan-message p') === 'AI features need the internet. Everything else works offline.');
  await context.setOffline(false);
  await page.click('#btn-plan-done');
  await calm(page, 300);

  await page.evaluate(() => { localStorage.setItem('ai', 'on'); });
  await page.click('#btn-ai-plan');
  await page.waitForSelector('.ai-plan-item');
  await page.evaluate(() => setAi(false));
  await calm(page, 400);
  check('plan: turning AI features off closes the plan', !(await visible(page, '#ai-plan-overlay')));
  check('plan: no task was changed at any point', await storedTasks(page) === before);
  await context.close();

  // Nothing due today: no request
  const empty = await setup({ seed: [SEED[3], SEED[4]] });
  await empty.page.click('#btn-ai-plan');
  await empty.page.waitForSelector('.ai-plan-message');
  check('plan: with nothing due today it says so without asking', empty.calls.length === 0 && await empty.page.textContent('.ai-plan-message p') === 'Nothing is due today and nothing is overdue. Enjoy your day.'
    && await empty.page.$eval('#btn-plan-again', el => el.hidden));
  await empty.context.close();

  // More than 25: the 25 due soonest
  const many = Array.from({ length: 30 }, (_, i) => ({ id: `m${i}`, name: `Task ${i}`, datetime: inMin(-30 - i), label: 'work', priority: 'low', completed: false }));
  const big = await setup({ seed: many });
  big.mock.plan = body => ({ body: { plan: body.tasks.map((_, i) => ({ task: i + 1, reason: 'Next.' })) } });
  await big.page.click('#btn-ai-plan');
  await big.page.waitForSelector('.ai-plan-item');
  check('plan: at most 25 tasks are sent, the earliest first, and it says so', big.calls[0].body.tasks.length === 25 && big.calls[0].body.tasks[0].name === 'Task 29'
    && await big.page.textContent('.ai-plan-more') === 'The 25 tasks due soonest are planned.');
  await big.context.close();
}

// ── Tour and Help ──
if (run('guide')) {
  const walk = async (page) => {
    await page.evaluate(() => startTour({}));
    await page.waitForSelector('.tour-card');
    const total = Number((await page.textContent('.tour-count')).match(/of (\d+)/)[1]);
    const steps = [];
    for (let i = 0; i < total; i++) {
      steps.push({ title: await page.textContent('.tour-title'), modal: await modalOpen(page), suggest: await visible(page, '#ai-suggest') });
      if (i < total - 1) { await page.click('.tour-next'); await wait(60); }
    }
    await page.keyboard.press('Escape');
    await calm(page, 400);
    return { total, steps };
  };
  const on = await setup();
  const tourOn = await walk(on.page);
  const titles = tourOn.steps.map(s => s.title);
  const INFO = tourInfo();
  check('guide: with AI on the tour has the AI steps too', tourOn.total === INFO.all, `${tourOn.total} of ${INFO.all}`);
  check('guide: it shows quick add, suggestions, Plan my day and the setting', ['Quick add', 'Label and priority suggestions', 'Plan my day', 'AI features'].every(t => titles.includes(t)), titles.join(', '));
  const sug = tourOn.steps.find(s => s.title === 'Label and priority suggestions');
  check('guide: the suggestions step opens the form with the suggestion row', sug && sug.modal && sug.suggest);
  check('guide: the tour sent nothing to the Worker', on.calls.length === 0);
  await on.context.close();

  const off = await setup({ ai: null });
  const tourOff = await walk(off.page);
  const offTitles = tourOff.steps.map(s => s.title);
  check('guide: with AI off the tour has 28 steps, quick add and only the setting step for AI', tourOff.total === INFO.noAi && offTitles.includes('AI features') && offTitles.includes('Quick add') && !offTitles.includes('Plan my day'), offTitles.join(', '));
  await off.page.evaluate(() => openHelpPanel(null));
  await off.page.waitForSelector('.help-topic');
  const help = await off.page.$$eval('.help-topic', items => items.map(el => [el.dataset.topic, el.querySelector('.help-topic-text').textContent]));
  const topics = Object.fromEntries(help);
  check('guide: Help explains all four AI topics, even with AI off', ['quickadd', 'suggest', 'plan', 'ai', 'reminder'].every(id => topics[id] && topics[id].length > 60), Object.keys(topics).join(','));
  check('guide: Help says the text goes to Claude', topics.ai.includes('sent to Claude to process it') && topics.plan.includes('Only their names, deadlines, labels and priorities are sent'));
  await off.page.evaluate(() => setLanguage('ar'));
  const helpAr = Object.fromEntries(await off.page.$$eval('.help-topic', items => items.map(el => [el.dataset.topic, el.querySelector('.help-topic-text').textContent])));
  check('guide: Help in Arabic has the AI topics', helpAr.quickadd.startsWith('اكتب مهمة هنا') && helpAr.ai.includes('لمعالجته'));
  check('guide: the Arabic reminders sentence is the new one', helpAr.notifications.includes('والتطبيق مغلق') && !helpAr.notifications.includes('لعدم وجود خادم'), helpAr.notifications);
  await off.page.keyboard.press('Escape');
  await calm(off.page, 300);
  check('guide: the Arabic menu hint for reminders is the new sentence', await off.page.textContent('#notif-hint') === 'تصل التذكيرات حتى والتطبيق مغلق. لا يُحفظ على الخادم إلا مواعيدها وعنوان الإشعارات الخاص بمتصفحك. على الحاسوب يجب أن يكون المتصفح قيد التشغيل لتصل التذكيرات، أما التطبيق نفسه فيمكن إغلاقه.');
  await off.context.close();
}

// ── Looks: contrast, tap targets, phones, RTL, motion ──
const CONTRAST = (selectors) => {
  const parse = c => { const n = c.match(/[\d.]+/g).map(Number); return c.startsWith('color(') ? [n[0] * 255, n[1] * 255, n[2] * 255, n[3] ?? 1] : [n[0], n[1], n[2], n[3] ?? 1]; };
  const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const over = (top, base) => [0, 1, 2].map(i => top[i] * top[3] + base[i] * (1 - top[3]));
  const behind = el => {
    const layers = [];
    for (let e = el; e; e = e.parentElement) {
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
  document.querySelectorAll(selectors).forEach(root => {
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
  // Placeholders are not text nodes: muted on the field's background
  document.querySelectorAll('#ai-quick-input').forEach(input => {
    const k = ratio(parse(getComputedStyle(input, '::placeholder').color), behind(input));
    checked++;
    min = Math.min(min, k);
    if (k < 4.5) fails.push(`placeholder ${k.toFixed(2)}`);
  });
  return { fails, checked, min: Math.round(min * 100) / 100 };
};
const SMALL = (selectors) => [...document.querySelectorAll(selectors)].filter(el => el.getClientRects().length)
  .map(el => { const b = el.getBoundingClientRect(); return { el: el.id || el.className, w: Math.round(b.width), h: Math.round(b.height) }; })
  .filter(x => x.w < 44 || x.h < 44);
const TARGETS = '#btn-ai-mic, #btn-ai-go, #ai-quick-input, #btn-ai-plan, .ai-suggest-chip, #btn-close-plan, #btn-plan-again, #btn-plan-done, label.toggle:has(#pref-ai)';

if (run('looks')) {
  for (const theme of ['light', 'dark']) {
    for (const lang of ['en', 'ar']) {
      const tag = `${theme}/${lang}`;
      const { context, page, mock } = await setup({ theme, lang, viewport: { width: 375, height: 740 }, mobile: true });
      const overflow = await page.evaluate(() => document.scrollingElement.scrollWidth - innerWidth);
      check(`looks ${tag}: no sideways scroll on a phone`, overflow <= 0, overflow);
      const main = await page.evaluate(CONTRAST, '#ai-quick, #btn-ai-plan');
      await page.click('#btn-add');
      mock.suggest = { body: { label: 'health', priority: 'high' } };
      await page.type('#input-name', lang === 'ar' ? 'موعد طبيب الأسنان' : 'Dentist appointment', { delay: 10 });
      await page.waitForFunction(() => !document.querySelector('.ai-suggest-chip').hidden, null, { timeout: 4000 }).catch(() => {});
      await settle(page);
      const formLooks = await page.evaluate(CONTRAST, '#ai-suggest');
      const formSmall = await page.evaluate(SMALL, TARGETS);
      await page.keyboard.press('Escape');
      await quickAddText(page, 'gym tomorrow 7pm');
      await page.waitForFunction(() => document.getElementById('modal-overlay').classList.contains('active'));
      await settle(page);
      const note = await page.evaluate(CONTRAST, '.ai-note');
      await page.keyboard.press('Escape');
      await page.click('#btn-ai-plan');
      await page.waitForSelector('.ai-plan-item');
      await settle(page);
      const plan = await page.evaluate(CONTRAST, '.ai-plan-dialog');
      const planSmall = await page.evaluate(SMALL, TARGETS);
      const all = [main, formLooks, note, plan];
      const fails = all.flatMap(r => r.fails);
      check(`looks ${tag}: all AI text meets AA`, fails.length === 0 && all.every(r => r.checked > 0), fails.join('; ') || `min ${Math.min(...all.map(r => r.min))}, ${all.map(r => r.checked).join('+')} texts`);
      const small = [...formSmall, ...planSmall];
      check(`looks ${tag}: AI tap targets are at least 44 px`, small.length === 0, JSON.stringify(small));
      const planOverflow = await page.$eval('.ai-plan-dialog', el => el.scrollWidth - el.clientWidth);
      check(`looks ${tag}: the plan fits the phone width`, planOverflow <= 0, planOverflow);
      if (lang === 'ar') {
        await page.fill('#ai-quick-input', 'x');
        const rtl = await page.evaluate(() => ({ bar: getComputedStyle(document.querySelector('.ai-plan-item.overdue')).borderRightWidth,
          arrow: getComputedStyle(document.querySelector('#btn-ai-go svg')).transform }));
        check(`looks ${tag}: the overdue bar is on the right and the arrow points left`, rtl.bar === '4px' && rtl.arrow.startsWith('matrix(-1'), JSON.stringify(rtl));
      }
      await page.keyboard.press('Escape');
      await calm(page, 300);
      await page.focus('#ai-quick-input');
      await calm(page, 300);
      const ring = await page.evaluate(() => ({ outline: getComputedStyle(document.getElementById('ai-quick')).outlineColor,
        focus: getComputedStyle(document.documentElement).getPropertyValue('--focus').trim() }));
      const expected = theme === 'dark' ? 'rgb(255, 212, 59)' : 'rgb(46, 31, 107)';
      check(`looks ${tag}: the quick add focus ring is the ${theme === 'dark' ? 'yellow' : 'main'} colour`, ring.outline === expected, JSON.stringify(ring));
      await context.close();
    }
  }

  // Hover and press reactions
  const { context, page } = await setup();
  await page.hover('#btn-ai-plan');
  await calm(page, 300);
  check('looks: Plan my day lifts on hover', await page.$eval('#btn-ai-plan', el => getComputedStyle(el).transform).then(t => /matrix\(1, 0, 0, 1, 0, -2\)/.test(t)));
  await page.click('#btn-ai-plan');
  await page.waitForSelector('.ai-plan-item');
  await settle(page);
  await page.hover('.ai-plan-item');
  await calm(page, 300);
  check('looks: plan steps lift a little on hover and are not clickable', await page.$eval('.ai-plan-item', el => getComputedStyle(el).transform !== 'none' && getComputedStyle(el).cursor !== 'pointer'));
  check('looks: plan numbers use the main colour with white text', await page.$eval('.ai-plan-num', el => getComputedStyle(el).backgroundColor === 'rgb(46, 31, 107)' && getComputedStyle(el).color === 'rgb(255, 255, 255)'));
  check('looks: the AI parts never use the yellow accent', await page.evaluate(() => [...document.querySelectorAll('#ai-quick, #ai-quick *, #btn-ai-plan, #btn-ai-plan *, .ai-plan-dialog, .ai-plan-dialog *')]
    .every(el => ![getComputedStyle(el).backgroundColor, getComputedStyle(el).color, getComputedStyle(el).borderColor].includes('rgb(255, 212, 59)'))));
  await context.close();

  // Reduced motion: no movement, states still show
  const still = await setup({ reducedMotion: 'reduce' });
  await still.page.evaluate(() => { window.__speech = { text: 'hello', hold: true }; });
  await still.page.click('#btn-ai-mic');
  await wait(150);
  const motion = await still.page.evaluate(() => ({
    anims: document.getAnimations().filter(a => a.effect && a.effect.target && a.effect.target.closest && a.effect.target.closest('#ai-quick, #btn-ai-plan')).length,
    mic: getComputedStyle(document.getElementById('btn-ai-mic')).backgroundColor,
  }));
  check('looks: with reduced motion nothing in the AI parts moves', motion.anims === 0, JSON.stringify(motion));
  check('looks: with reduced motion listening still shows as a filled mic', motion.mic === 'rgb(46, 31, 107)', motion.mic);
  await still.page.click('#btn-ai-mic');
  await still.page.waitForFunction(() => /^(Task added|أُضيفت المهمة)/.test(document.getElementById('toast-message').textContent));
  await still.page.evaluate(() => hideToast());
  await still.page.click('#btn-ai-plan');
  await still.page.waitForSelector('.ai-plan-item');
  check('looks: with reduced motion the plan appears at once', await still.page.evaluate(() => document.getAnimations().length === 0));
  await still.context.close();
}

// ── Screenshots (saved, a few looked at) ──
if (run('shots')) {
  const phoneEn = await setup({ viewport: { width: 390, height: 844 }, mobile: true });
  await settle(phoneEn.page);
  await phoneEn.page.screenshot({ path: `${SHOTS}/phone-en-light-main.png` });
  await phoneEn.page.click('#btn-add');
  await phoneEn.page.type('#input-name', 'Finish calculus homework', { delay: 10 });
  await phoneEn.page.waitForFunction(() => !document.querySelector('.ai-suggest-chip').hidden, null, { timeout: 4000 }).catch(() => {});
  await settle(phoneEn.page);
  await phoneEn.page.screenshot({ path: `${SHOTS}/phone-en-light-suggest.png` });
  await phoneEn.context.close();

  const phoneAr = await setup({ theme: 'dark', lang: 'ar', viewport: { width: 390, height: 844 }, mobile: true });
  phoneAr.mock.plan = { body: { plan: [
    { task: 1, reason: 'فات موعدها بثلاث ساعات، والعميل ينتظر الرد.' },
    { task: 2, reason: 'أولوية عالية وموعدها خلال ساعة.' },
    { task: 3, reason: 'أولويتها منخفضة وموعدها آخر اليوم.' },
  ] } };
  await settle(phoneAr.page);
  await phoneAr.page.screenshot({ path: `${SHOTS}/phone-ar-dark-main.png` });
  await phoneAr.page.click('#btn-ai-plan');
  await phoneAr.page.waitForSelector('.ai-plan-item');
  await settle(phoneAr.page);
  await phoneAr.page.screenshot({ path: `${SHOTS}/phone-ar-dark-plan.png` });
  await phoneAr.context.close();

  const desk = await setup({ viewport: { width: 1280, height: 900 } });
  await quickAddText(desk.page, 'gym tomorrow 7pm');
  await desk.page.waitForFunction(() => document.getElementById('modal-overlay').classList.contains('active'));
  await settle(desk.page);
  await desk.page.screenshot({ path: `${SHOTS}/desktop-en-light-quickadd.png` });
  await desk.page.keyboard.press('Escape');
  await desk.page.click('#btn-menu');
  await settle(desk.page);
  await desk.page.screenshot({ path: `${SHOTS}/desktop-en-light-menu.png` });
  await desk.context.close();

  const deskAr = await setup({ lang: 'ar', viewport: { width: 1280, height: 900 } });
  await deskAr.page.click('#btn-add');
  await deskAr.page.type('#input-name', 'تسليم مشروع التخرج', { delay: 10 });
  await deskAr.page.waitForFunction(() => !document.querySelector('.ai-suggest-chip').hidden, null, { timeout: 4000 }).catch(() => {});
  await settle(deskAr.page);
  await deskAr.page.screenshot({ path: `${SHOTS}/desktop-ar-light-suggest.png` });
  await deskAr.context.close();
  check('shots: saved', true, SHOTS);
}

check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
await browser.close();
const failed = results.filter(r => r.startsWith('FAIL')).length;
console.log(`\n${failed} failed of ${results.length}`);
process.exit(failed ? 1 : 0);
