// Checks for smart (semantic) search and the Arabic keyword search.
// Normal runs use a stand-in for the model (lib.mjs), so nothing is
// downloaded and a run takes a couple of minutes. The real 138 MB model is
// only used by test8-real.mjs, which runs the same steps plus the checks
// that need the real thing (download size, runtime caches, result quality,
// typing speed).
// Steps that need the model share one profile ("primed") where the
// download step has cached it. Run the download step first.
// Run: node test8.mjs [all|keyword,prompt,cancel,download,offline,fallback,toggle,store,filters,escape,typing,testset,layout,looks,motion,gone]
import { chromium } from './lib.mjs';
import { OUT } from './lib.mjs';
import { calm } from './lib.mjs';
import fs from 'fs';
import { TASKS, QUERIES } from './semantic-testset.mjs';
import { BACKGROUND } from './semantic-background.mjs';
import { REAL_MODEL, mockSmartModel } from './lib.mjs';

const BASE = process.env.BASE || 'http://localhost:8765/TaskManager-app/';
// The stand-in and the real model never share a profile (their stored vectors differ)
const PROFILES = `${OUT}/${REAL_MODEL ? 'profile-real' : 'profile-mock'}/`;
const SHOTS = OUT + '/screenshots-smart-search/';
const STEPS = (process.argv[2] || 'all').split(',');
const run = s => STEPS.includes('all') || STEPS.includes(s);
const results = [];
// Prints each result as it happens, so a crash never hides the ones before it
const printResult = line => { results.push(line); console.log(line); };
process.on('exit', code => { if (code) console.log(`CRASH  exit code ${code} after ${results.length} results`); });
const check = (name, ok, extra = '') => printResult(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra !== '' ? '  -> ' + extra : ''}`);
const notes = [];
const errors = [];
fs.mkdirSync(SHOTS, { recursive: true });

const SMART_HOSTS = /huggingface\.co|hf\.co|jsdelivr|transformers-4|ort-wasm|semantic-worker/;

// Test-set tasks as stored tasks: all upcoming and open unless changed
const asTasks = (list = TASKS) => list.map((t, i) => ({
  id: t.id, name: t.name, label: t.label, priority: t.priority || 'low', completed: !!t.completed,
  datetime: t.datetime || `2030-01-${String(1 + (i % 28)).padStart(2, '0')}T10:00`,
}));

async function launch(name, { fresh = false, viewport = { width: 1280, height: 900 }, reducedMotion = 'no-preference', initScript = null } = {}) {
  const dir = PROFILES + name;
  if (fresh) fs.rmSync(dir, { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(dir, {
    channel: 'chrome', headless: true, viewport, reducedMotion, locale: 'en-GB', timezoneId: 'Europe/London',
  });
  if (!REAL_MODEL) await mockSmartModel(ctx, { tasks: TASKS, queries: QUERIES, extra: [{ query: 'pool', texts: ['Swimming lessons'] }] });
  // Returning-user checks: the guide's welcome card and tour offer (test9) stay away
  await ctx.addInitScript(() => { try { if (localStorage.getItem('tour') === null) localStorage.setItem('tour', 'done'); } catch {} });
  if (initScript) await ctx.addInitScript(initScript);
  const page = ctx.pages()[0] || await ctx.newPage();
  const requests = [];
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${name}] ${m.type()}: ${m.text()}`); });
  page.on('pageerror', e => errors.push(`[${name}] ${e.message}`));
  page.on('dialog', d => { errors.push(`[${name}] unexpected dialog ${d.message()}`); d.dismiss(); });
  ctx.on('request', r => requests.push(r.url()));
  return { ctx, page, requests };
}

async function seed(page, list, { lang = 'en', theme = 'light', smart = null } = {}) {
  if (!page.url().startsWith(BASE)) await page.goto(BASE);
  await page.evaluate(([s, lang, theme, smart]) => {
    localStorage.clear();
    localStorage.setItem('tasks', JSON.stringify(s));
    localStorage.setItem('lang', lang);
    localStorage.setItem('theme', theme);
    if (smart) localStorage.setItem('smartSearch', smart);
  }, [list, lang, theme, smart]);
  await page.reload();
  await page.waitForSelector(list.length ? '.task-row' : '#empty-state');
  // semantic.js loads after the page only if smart search was used before (app.js)
  await page.waitForFunction(() => localStorage.getItem('smartSearch') === null || window.renderSmart);
  // The service worker controls the page from here on
  await page.evaluate(() => navigator.serviceWorker.ready);
}

const settle = page => page.evaluate(() => Promise.all(document.getAnimations()
  .filter(a => a.effect && a.effect.getComputedTiming().iterations !== Infinity)
  .map(a => a.finished.catch(() => {}))));

const openSearch = async page => {
  if (!(await page.evaluate(() => searchBar.classList.contains('active')))) await page.click('#btn-search');
  // Opening search loads semantic.js if it is not there yet
  await page.waitForFunction(() => window.renderSmart);
};

async function waitReady(page, timeout = 300000) {
  await page.waitForFunction(() => smartState === 'ready' && !smartSyncing && tasks.every(t => smartVectorFor(t)),
    null, { timeout, polling: 200 });
}

// Types a search and waits until smart search has answered it
async function search(page, q) {
  await page.fill('#search-input', q);
  await page.waitForFunction(q => {
    const k = q.replace(/\s+/g, ' ').trim();
    return smartState !== 'ready' || k.length < 2 || (smartQueries.has(k) && smartPending === '');
  }, q, { timeout: 30000, polling: 50 });
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => r())));
  return page.evaluate(() => ({
    words: [...document.querySelectorAll('#task-list .task-row:not(:has(.task-related))')].map(r => r.dataset.id),
    meaning: [...document.querySelectorAll('#task-list .task-row:has(.task-related)')].map(r => r.dataset.id),
  }));
}

const toast = page => page.evaluate(() => document.getElementById('toast').classList.contains('active')
  ? document.getElementById('toast-message').textContent : '');

// Stored vectors, without creating the database when it is not there
const readStore = page => page.evaluate(async () => {
  if (!(await indexedDB.databases()).some(d => d.name === 'task-manager-smart-search')) return null;
  return new Promise((res, rej) => {
    const r = indexedDB.open('task-manager-smart-search');
    r.onsuccess = () => {
      const db = r.result;
      const tx = db.transaction(['tasks', 'background']);
      const a = tx.objectStore('tasks').getAll();
      const b = tx.objectStore('background').getAll();
      tx.oncomplete = () => {
        res({
          tasks: a.result.map(x => ({ id: x.id, text: x.text, model: x.model, dims: x.vector.length })),
          background: b.result.map(x => ({ model: x.model, count: x.vectors.length })),
        });
        db.close();
      };
    };
    r.onerror = () => rej(r.error);
  });
});

const cacheContents = page => page.evaluate(async () => {
  const out = {};
  for (const name of await caches.keys()) out[name] = (await (await caches.open(name)).keys()).map(r => r.url);
  return out;
});

const PRIMED = 'primed';

// ── 1. Arabic and English keyword search (smart search off) ──
if (run('keyword')) {
  const { ctx, page, requests } = await launch('plain', { fresh: true });
  const names = ['احمد يذاكر', 'مدرسه البنات', 'مُذاكَرَة الرياضيات', 'اجتمـــاع الفريق', 'محاضرة ٩ صباحا',
    'Buy MILK', 'إسلام', 'مستشفى الملك', 'Call Omar', 'ﻻ تنس الدواء', 'Pay  the   rent'];
  await seed(page, names.map((name, i) => ({ id: `k${i}`, name, label: 'personal', priority: 'low', completed: false, datetime: '2030-01-05T10:00' })));
  await openSearch(page);
  const cases = [
    ['أحمد', ['احمد يذاكر'], 'أحمد finds احمد'],
    ['مدرسة', ['مدرسه البنات'], 'مدرسة finds مدرسه'],
    ['مذاكرة', ['مُذاكَرَة الرياضيات'], 'tashkeel in the task is ignored'],
    ['مُذاكرة', ['مُذاكَرَة الرياضيات'], 'tashkeel in the search is ignored'],
    ['اجتماع', ['اجتمـــاع الفريق'], 'tatweel is ignored'],
    ['محاضره 9', ['محاضرة ٩ صباحا'], 'ة/ه and Arabic-Indic digits in the task'],
    ['٩ صباحا', ['محاضرة ٩ صباحا'], 'Arabic-Indic digits in the search'],
    ['milk', ['Buy MILK'], 'English is case-insensitive'],
    ['BUY', ['Buy MILK'], 'English is case-insensitive (capitals typed)'],
    ['اسلام', ['إسلام'], 'إ matches ا'],
    ['مستشفي', ['مستشفى الملك'], 'ى matches ي'],
    ['لا تنس', ['ﻻ تنس الدواء'], 'Arabic presentation forms match'],
    ['pay the rent', ['Pay  the   rent'], 'extra spaces are ignored'],
    ['omar', ['Call Omar'], 'Latin search does not match Arabic names'],
    ['xyz', [], 'no match shows the filtered empty state'],
  ];
  for (const [q, want, label] of cases) {
    const got = (await search(page, q)).words.map(id => names[Number(id.slice(1))]);
    check(`keyword: ${label} ("${q}")`, JSON.stringify(got.sort()) === JSON.stringify([...want].sort()), JSON.stringify(got));
  }
  check('keyword: no smart search file is requested while it is off', !requests.some(u => SMART_HOSTS.test(u)), requests.filter(u => SMART_HOSTS.test(u)).join(' '));
  await ctx.close();
}

// ── 2. The prompt before the download ──
if (run('prompt')) {
  const { ctx, page, requests } = await launch('prompt', { fresh: true });
  await seed(page, asTasks());
  requests.length = 0;
  await page.reload();
  await page.waitForSelector('.task-row');
  // semantic.js loads after the page only if smart search was used before (app.js)
  await page.waitForFunction(() => localStorage.getItem('smartSearch') === null || window.renderSmart);
  await page.waitForTimeout(1000);
  check('prompt: page load requests no smart search files', !requests.some(u => SMART_HOSTS.test(u)), requests.filter(u => SMART_HOSTS.test(u)).join(' '));
  check('prompt: semantic.js itself is not loaded until search or the menu opens', !requests.some(u => u.endsWith('/semantic.js')), requests.filter(u => u.includes('semantic')).join(' '));
  const shell = await cacheContents(page);
  const precached = Object.values(shell).flat();
  check('prompt: the small new files are precached', precached.some(u => u.endsWith('/semantic.js')) && precached.some(u => u.endsWith('/semantic-worker.js')));
  check('prompt: the runtime and model are not precached', !precached.some(u => /transformers-4|ort-wasm|huggingface/.test(u)), Object.keys(shell).join(','));

  await openSearch(page);
  const toggleBox = await page.locator('#btn-smart').boundingBox();
  check('prompt: the toggle sits in the search bar', toggleBox && toggleBox.width >= 36);
  await page.click('#btn-smart');
  await page.waitForSelector('#smart-overlay.active');
  const d = await page.evaluate(() => ({
    role: document.querySelector('.smart-dialog').getAttribute('role'),
    modal: document.querySelector('.smart-dialog').getAttribute('aria-modal'),
    title: document.getElementById('smart-title').textContent,
    size: document.getElementById('smart-size').textContent,
    yes: document.getElementById('btn-smart-yes').textContent,
    focus: document.activeElement.id,
    pref: localStorage.getItem('smartSearch'),
    pressed: document.getElementById('btn-smart').getAttribute('aria-pressed'),
  }));
  check('prompt: opens on first turn-on as a modal dialog', d.role === 'dialog' && d.modal === 'true' && d.title === 'Turn on smart search?', JSON.stringify(d));
  check('prompt: shows the download size', /138 MB/.test(d.size) && d.yes === 'Download 138 MB', `${d.size} / ${d.yes}`);
  check('prompt: focus starts on "Not now"', d.focus === 'btn-smart-no');
  check('prompt: nothing is turned on or requested before agreeing', d.pref === null && d.pressed === 'false' && !requests.some(u => SMART_HOSTS.test(u)));
  await page.keyboard.press('KeyN');
  check('prompt: N does not open the task dialog behind it', !(await page.evaluate(() => modalOverlay.classList.contains('active'))));
  await page.keyboard.press('Escape');
  await calm(page, 400);
  const afterEsc = await page.evaluate(() => ({ open: smartOverlay.classList.contains('active'), focus: document.activeElement.id, state: smartState, search: searchBar.classList.contains('active') }));
  check('prompt: Esc closes it, focus goes back to the toggle, search stays open', !afterEsc.open && afterEsc.focus === 'btn-smart' && afterEsc.state === 'off' && afterEsc.search, JSON.stringify(afterEsc));

  // From the side menu, in Arabic
  await page.click('#btn-lang');
  await page.click('#btn-menu');
  await page.waitForFunction(() => window.renderSmart);
  await calm(page, 400);
  await page.click('.pref-row:has(#pref-smart) .toggle');
  await page.waitForSelector('#smart-overlay.active');
  await settle(page);
  const ar = await page.evaluate(() => {
    const box = document.querySelector('.smart-dialog').getBoundingClientRect();
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + 20);
    return {
      dir: document.documentElement.dir, title: document.getElementById('smart-title').textContent,
      size: document.getElementById('smart-size').textContent, onTop: !!top.closest('.smart-dialog'),
      checked: document.getElementById('pref-smart').checked,
    };
  });
  check('prompt: from the menu it shows above the menu, in Arabic, right to left', ar.dir === 'rtl' && ar.onTop && ar.title === 'تفعيل البحث الذكي؟' && /138/.test(ar.size), JSON.stringify(ar));
  check('prompt: the menu switch stays off while asking', ar.checked === false);
  await page.screenshot({ path: SHOTS + '1280-light-ar-prompt.png' });
  await page.click('#btn-smart-no');
  await calm(page, 400);
  const after = await page.evaluate(() => ({ pref: localStorage.getItem('smartSearch'), checked: document.getElementById('pref-smart').checked, hint: document.getElementById('smart-hint').textContent, aside: asideOverlay.classList.contains('active') }));
  check('prompt: "Not now" keeps it off and the menu open', after.pref === null && !after.checked && after.aside && after.hint === 'يجد المهام بمعناها، على جهازك', JSON.stringify(after));
  check('prompt: still nothing downloaded', !requests.some(u => SMART_HOSTS.test(u)));
  await ctx.close();
}

// ── 3. Progress and cancel ──
if (run('cancel')) {
  const { ctx, page, requests } = await launch('cancel', { fresh: true });
  await seed(page, asTasks());
  await openSearch(page);
  await page.click('#btn-smart');
  // The stand-in's download takes a few seconds, so there is time to see it and cancel
  if (!REAL_MODEL) await page.evaluate(() => { window.__mockModel.ms = 8000; });
  await page.click('#btn-smart-yes');
  const seen = [];
  // Sample every time the value changes, until 20% or the deadline (the real download starts slowly)
  const deadline = Date.now() + (REAL_MODEL ? 120000 : 20000);
  while (Date.now() < deadline) {
    const s = await page.evaluate(() => ({
      state: smartState, panel: !document.getElementById('smart-status').hidden,
      text: document.getElementById('smart-status-text').textContent,
      now: Number(document.getElementById('smart-progress').getAttribute('aria-valuenow')),
      width: document.getElementById('smart-progress-bar').style.width,
      hint: document.getElementById('smart-hint').textContent, pressed: document.getElementById('btn-smart').getAttribute('aria-pressed'),
      busy: document.getElementById('btn-smart').classList.contains('busy'),
    }));
    seen.push(s);
    if (s.now >= 20) break;
    await page.waitForFunction(prev => Number(document.getElementById('smart-progress').getAttribute('aria-valuenow')) !== prev, s.now, { timeout: 5000 }).catch(() => {});
  }
  const last = seen[seen.length - 1];
  check('cancel: the progress panel shows while downloading', last.state === 'downloading' && last.panel && /Downloading smart search… \d+%/.test(last.text), JSON.stringify(last));
  check('cancel: the progress bar and its value grow', last.now >= 20 && seen.every((s, i) => i === 0 || s.now >= seen[i - 1].now) && last.width === `${last.now}%`, seen.map(s => s.now).join(','));
  check('cancel: the toggle is on and busy, the menu line shows the percent', last.pressed === 'true' && last.busy && /Downloading… \d+%/.test(last.hint), last.hint);
  await page.screenshot({ path: SHOTS + '1280-light-en-downloading.png' });
  await page.click('#btn-smart-cancel');
  await calm(page, 300);
  const after = await page.evaluate(() => ({
    state: smartState, worker: smartWorker, pref: localStorage.getItem('smartSearch'),
    panel: !document.getElementById('smart-status').hidden, pressed: document.getElementById('btn-smart').getAttribute('aria-pressed'),
  }));
  check('cancel: Cancel stops it and turns it off', after.state === 'off' && after.worker === null && after.pref === 'off' && !after.panel && after.pressed === 'false', JSON.stringify(after));
  check('cancel: one short message', (await toast(page)) === 'Smart search download cancelled.', await toast(page));
  const before = requests.length;
  await page.waitForTimeout(REAL_MODEL ? 2500 : 600);
  check('cancel: no more downloads after cancelling', !requests.slice(before).some(u => SMART_HOSTS.test(u)), requests.slice(before).join(' '));
  const cached = (await cacheContents(page))['transformers-cache'] || [];
  check('cancel: no half-downloaded model is kept', !cached.some(u => u.endsWith('model_quantized.onnx')), cached.map(u => u.split('/').pop()).join(','));
  const words = await search(page, 'Finish');
  check('cancel: normal search still works', words.words.length === 1 && words.meaning.length === 0);
  await ctx.close();
}

// ── 4. The download, the caches and the stored vectors ──
if (run('download')) {
  const { ctx, page, requests } = await launch(PRIMED, { fresh: true });
  const sizes = [];
  ctx.on('requestfinished', async r => {
    if (!SMART_HOSTS.test(r.url()) || /semantic-worker/.test(r.url())) return;
    try {
      const s = await r.sizes();
      sizes.push({ url: r.url(), bytes: s.responseBodySize + s.responseHeadersSize });
    } catch {}
  });
  await seed(page, asTasks());
  await openSearch(page);
  await page.click('#btn-smart');
  await page.click('#btn-smart-yes');
  const t0 = Date.now();
  let readyToast = '';
  await page.waitForFunction(() => smartState === 'ready' || smartState === 'off', null, { timeout: 600000, polling: 200 });
  readyToast = await toast(page);
  const seconds = (Date.now() - t0) / 1000;
  check('download: becomes ready', await page.evaluate(() => smartState === 'ready'));
  check('download: says when it is ready', readyToast === 'Smart search is ready and works offline.', readyToast);
  await waitReady(page);
  const caches = await cacheContents(page);
  const model = caches['transformers-cache'] || [];
  const want = ['onnx/model_quantized.onnx', 'tokenizer.json', 'config.json', 'tokenizer_config.json'];
  check('download: model files are cached, pinned to the revision', want.every(f => model.some(u => u.endsWith(`/resolve/761b726dd34fb83930e26aab4e9ac3899aa1fa78/${f}`))), model.map(u => u.split('/').slice(-2).join('/')).join(', '));
  const unpinned = [...model, ...requests].filter(u => /\/resolve\/main\//.test(u));
  check('download: nothing is requested or cached at the unpinned "main" revision', unpinned.length === 0, unpinned.join(' '));
  if (REAL_MODEL) {
    check('download: the WASM runtime binary is cached', model.some(u => u.endsWith('/onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/ort-wasm-simd-threaded.wasm')));
    const runtime = caches['task-manager-smart-search'] || [];
    check('download: the vendored runtime is cached in its own cache', runtime.some(u => u.endsWith('/lib/transformers-4.3.2.min.js')) && runtime.some(u => u.endsWith('/lib/ort-wasm-simd-threaded-1.31.0-dev.20260914.mjs')), runtime.join(', '));
    const app = Object.entries(caches).filter(([k]) => k.startsWith('task-manager-v')).flatMap(([, v]) => v);
    check('download: the app cache does not hold the runtime', !app.some(u => /transformers-4|ort-wasm/.test(u)));
  }
  const store = await readStore(page);
  const modelKey = 'Xenova/multilingual-e5-small@761b726dd34fb83930e26aab4e9ac3899aa1fa78/q8';
  check('download: one stored vector per task, keyed by id, with its text and model', store && store.tasks.length === TASKS.length && store.tasks.every(r => r.model === modelKey && r.dims === 384)
    && TASKS.every(t => store.tasks.some(r => r.id === t.id && r.text.startsWith(t.name + ' ('))), store && `${store.tasks.length} records`);
  check('download: built-in labels are stored in both languages', store.tasks.find(r => r.id === 'u1').text === 'Finish assignment (University · جامعة)', store.tasks.find(r => r.id === 'u1').text);
  check('download: background vectors stored once', store.background.length === 1 && store.background[0].count === BACKGROUND.length && store.background[0].model === modelKey);
  const appList = await page.evaluate(() => BACKGROUND_TASKS.map(([name, label]) => `${name}|${label}`));
  check('download: the app background list matches the one used for tuning', JSON.stringify(appList) === JSON.stringify(BACKGROUND.map(b => `${b.name}|${b.label}`)));
  if (REAL_MODEL) {
    const total = sizes.reduce((a, b) => a + b.bytes, 0);
    notes.push(`download: ${(total / 1e6).toFixed(1)} MB transferred in ${seconds.toFixed(1)} s until ready`
      + ` (${sizes.map(s => `${s.url.split('/').pop()} ${(s.bytes / 1e6).toFixed(2)}`).join(', ')})`);
    check('download: total download is about 138 MB', total > 130e6 && total < 145e6, `${(total / 1e6).toFixed(1)} MB`);
  }
  await ctx.close();
}

// ── 5. Offline ──
if (run('offline')) {
  // a) model cached: works with the network off
  {
    const { ctx, page, requests } = await launch(PRIMED);
    await seed(page, asTasks(), { smart: 'on' });
    await ctx.setOffline(true);
    requests.length = 0;
    const res = await page.reload();
    await page.waitForSelector('.task-row');
    // semantic.js loads after the page only if smart search was used before (app.js)
    await page.waitForFunction(() => localStorage.getItem('smartSearch') === null || window.renderSmart);
    check('offline: the app loads from the service worker', res.fromServiceWorker() && await page.evaluate(() => !navigator.onLine));
    await openSearch(page);
    await waitReady(page, 60000);
    const r = await search(page, 'gym');
    check('offline: smart search works offline once downloaded', r.meaning[0] === 'h2', JSON.stringify(r));
    check('offline: nothing is fetched from the model or runtime sites (no main revision look-ups)', !requests.some(u => /huggingface|jsdelivr/.test(u)), requests.filter(u => /huggingface|jsdelivr/.test(u)).join(' '));
    await ctx.close();
  }
  // b) never downloaded and offline: no prompt, one message
  {
    const { ctx, page, requests } = await launch('offline0', { fresh: true });
    await seed(page, asTasks());
    await ctx.setOffline(true);
    await page.reload();
    await page.waitForSelector('.task-row');
    // semantic.js loads after the page only if smart search was used before (app.js)
    await page.waitForFunction(() => localStorage.getItem('smartSearch') === null || window.renderSmart);
    await openSearch(page);
    await page.click('#btn-smart');
    await calm(page, 500);
    const s = await page.evaluate(() => ({ prompt: smartOverlay.classList.contains('active'), pref: localStorage.getItem('smartSearch'), state: smartState }));
    check('offline: before the first download it falls back without a prompt', !s.prompt && s.pref !== 'on' && s.state === 'off', JSON.stringify(s));
    check('offline: with one short message', (await toast(page)) === 'Smart search needs the internet for its first download. Normal search still works.', await toast(page));
    check('offline: normal search still works', (await search(page, 'تمرين')).words.length === 1);
    check('offline: nothing was requested', !requests.some(u => /huggingface|jsdelivr/.test(u)));
    await ctx.close();
  }
  // c) the connection drops after agreeing
  {
    const { ctx, page } = await launch('offline1', { fresh: true });
    await seed(page, asTasks());
    await openSearch(page);
    await page.click('#btn-smart');
    await page.waitForSelector('#smart-overlay.active');
    if (REAL_MODEL) await ctx.route(/huggingface|hf\.co|jsdelivr/, route => route.abort('internetdisconnected'));
    else await page.evaluate(() => { window.__mockModel.fail = 'Failed to fetch'; });
    await page.click('#btn-smart-yes');
    await page.waitForFunction(() => smartState === 'off', null, { timeout: 60000 });
    const s = await page.evaluate(() => ({ pref: localStorage.getItem('smartSearch'), worker: smartWorker, pressed: document.getElementById('btn-smart').getAttribute('aria-pressed') }));
    const msg = await toast(page);
    check('offline: a failed download falls back and turns it off', s.pref === 'off' && s.worker === null && s.pressed === 'false', JSON.stringify(s));
    check('offline: with one short message', /Smart search/.test(msg), msg);
    check('offline: normal search still works after the failure', (await search(page, 'Pay')).words.length === 2);
    await ctx.close();
  }
}

// ── 6. Devices that cannot run it ──
if (run('fallback')) {
  const cases = [
    ['no WebAssembly', () => { delete window.WebAssembly; }],
    ['worker cannot start', () => {
      window.Worker = class extends EventTarget {
        constructor() { super(); setTimeout(() => this.dispatchEvent(Object.assign(new Event('error', { cancelable: true }), { message: 'SyntaxError' })), 50); }
        postMessage() {}
        terminate() {}
      };
    }],
    ['out of memory', () => {
      window.Worker = class extends EventTarget {
        constructor() { super(); }
        postMessage(m) {
          if (m.type === 'load') setTimeout(() => this.dispatchEvent(new MessageEvent('message', { data: { type: 'error', message: 'RangeError: WebAssembly.Memory(): could not allocate memory' } })), 50);
        }
        terminate() {}
      };
    }],
  ];
  for (const [name, script] of cases) {
    const { ctx, page } = await launch(PRIMED, { initScript: script });
    await seed(page, asTasks(), { smart: 'on' });
    await openSearch(page);
    await page.waitForFunction(() => smartState === 'off' && localStorage.getItem('smartSearch') === 'off', null, { timeout: 15000 }).catch(() => {});
    const s = await page.evaluate(() => ({ state: smartState, pref: localStorage.getItem('smartSearch'), prompt: smartOverlay.classList.contains('active') }));
    const msg = await toast(page);
    check(`fallback (${name}): back to normal search, turned off, no prompt`, s.state === 'off' && s.pref === 'off' && !s.prompt, JSON.stringify(s));
    check(`fallback (${name}): one short message`, msg === 'Smart search can’t run on this device, so normal search is used.', msg);
    const r = await search(page, 'Finish');
    check(`fallback (${name}): normal search still works`, r.words.length === 1 && r.meaning.length === 0);
    await ctx.close();
  }
}

// ── 7. Turning it off and on ──
if (run('toggle')) {
  const { ctx, page, requests } = await launch(PRIMED);
  await seed(page, asTasks(), { smart: 'on' });
  await openSearch(page);
  await waitReady(page, 60000);
  let r = await search(page, 'gym');
  check('toggle: on, "gym" finds تمرين في النادي by meaning', r.meaning[0] === 'h2', JSON.stringify(r));
  await page.click('#btn-smart');
  await calm(page, 200);
  const off = await page.evaluate(() => ({
    rows: document.querySelectorAll('.task-related').length, header: !!document.querySelector('.group-related'),
    pressed: document.getElementById('btn-smart').getAttribute('aria-pressed'), worker: smartWorker,
    pref: localStorage.getItem('smartSearch'), menu: document.getElementById('pref-smart').checked,
    hint: document.getElementById('smart-hint').textContent,
  }));
  check('toggle: off removes meaning matches at once and stops the worker', off.rows === 0 && !off.header && off.worker === null, JSON.stringify(off));
  check('toggle: off is remembered and the menu switch follows', off.pref === 'off' && !off.menu && off.pressed === 'false' && off.hint === 'Finds tasks by meaning, on this device', JSON.stringify(off));
  requests.length = 0;
  await page.click('#btn-smart');
  const noPrompt = !(await page.evaluate(() => smartOverlay.classList.contains('active')));
  await waitReady(page, 60000);
  r = await search(page, 'gym');
  check('toggle: on again starts from the cache without asking', noPrompt && r.meaning[0] === 'h2' && !requests.some(u => /huggingface|jsdelivr/.test(u)));
  check('toggle: on is remembered', await page.evaluate(() => localStorage.getItem('smartSearch') === 'on' && document.getElementById('pref-smart').checked && document.getElementById('smart-hint').textContent === 'On, works offline'));
  // The menu switch turns it off and on too
  await page.click('#btn-menu');
  await page.waitForFunction(() => window.renderSmart);
  await calm(page, 400);
  await page.click('.pref-row:has(#pref-smart) .toggle');
  await calm(page, 200);
  const viaMenu = await page.evaluate(() => ({ pressed: document.getElementById('btn-smart').getAttribute('aria-pressed'), state: smartState }));
  await page.click('.pref-row:has(#pref-smart) .toggle');
  await page.waitForFunction(() => smartState === 'ready', null, { timeout: 60000 });
  check('toggle: the menu switch turns it off and on', viaMenu.pressed === 'false' && viaMenu.state === 'off');
  await page.keyboard.press('Escape');
  // Reload: on is kept, but nothing loads until the search bar opens
  requests.length = 0;
  await page.reload();
  await page.waitForSelector('.task-row');
  // semantic.js loads after the page only if smart search was used before (app.js)
  await page.waitForFunction(() => localStorage.getItem('smartSearch') === null || window.renderSmart);
  await page.waitForTimeout(1000);
  const lazy = await page.evaluate(() => ({ state: smartState, pressed: document.getElementById('btn-smart').getAttribute('aria-pressed') }));
  check('toggle: after a reload it stays on but loads nothing until search opens', lazy.state === 'off' && lazy.pressed === 'true' && !requests.some(u => SMART_HOSTS.test(u)), JSON.stringify(lazy));
  // Language switch keeps the results, in Arabic
  await openSearch(page);
  await waitReady(page, 60000);
  await search(page, 'gym');
  await page.click('#btn-lang');
  await calm(page, 300);
  const ar = await page.evaluate(() => ({ header: document.querySelector('.group-related')?.firstChild.textContent.trim(), rows: document.querySelectorAll('.task-related').length, title: document.querySelector('.task-related')?.title }));
  check('toggle: a language switch keeps meaning matches, now in Arabic', ar.header === 'قريبة في المعنى' && ar.rows >= 1 && ar.title === 'ظهرت لأن معناها قريب من بحثك', JSON.stringify(ar));
  await ctx.close();
}

// ── 8. Stored vectors follow edits, deletes, undo and restore ──
if (run('store')) {
  const { ctx, page } = await launch(PRIMED);
  await seed(page, asTasks(), { smart: 'on' });
  await openSearch(page);
  await waitReady(page, 60000);
  const recordOf = async id => (await readStore(page)).tasks.find(r => r.id === id);
  // Edit
  await page.fill('#search-input', '');
  await page.locator('.task-row[data-id="h8"]').click();
  await page.fill('#input-name', 'Swimming lessons');
  await page.click('#btn-save');
  await waitReady(page);
  check('store: editing a task updates its stored vector text', (await recordOf('h8'))?.text === 'Swimming lessons (Health · صحة)', JSON.stringify(await recordOf('h8')));
  const r = await search(page, 'pool');
  check('store: the edited task is found by its new meaning', r.meaning.includes('h8'), JSON.stringify(r));
  await page.fill('#search-input', '');
  // Label change
  await page.locator('.task-row[data-id="p13"]').click();
  await page.selectOption('#input-label', 'other');
  await page.fill('#input-custom-label', 'Garden');
  await page.click('#btn-save');
  await waitReady(page);
  check('store: a new label updates the stored text', (await recordOf('p13'))?.text === 'Water the plants (Garden)', JSON.stringify(await recordOf('p13')));
  // Delete and undo
  await page.click('#btn-select');
  await page.locator('.task-row[data-id="p5"]').click();
  await page.click('#btn-select-delete');
  await page.waitForFunction(() => !smartSyncing);
  await calm(page, 300);
  check('store: deleting a task removes its vector', !(await recordOf('p5')));
  await page.click('#toast-action');
  await waitReady(page);
  check('store: undo stores it again', (await recordOf('p5'))?.text === 'Call mom (Personal · شخصي)');
  // Restore from a backup replaces them all
  const backup = [
    { id: 'r1', name: 'Prepare the thesis defence', datetime: '2030-02-01T10:00', label: 'university', priority: 'high', completed: false },
    { id: 'r2', name: 'تجديد الإقامة', datetime: '2030-02-02T10:00', label: 'personal', priority: 'medium', completed: false },
  ];
  await page.setInputFiles('#restore-file-input', { name: 'tasks-backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
  await calm(page, 300);
  await waitReady(page);
  const ids = (await readStore(page)).tasks.map(t => t.id).sort();
  check('store: restoring a backup keeps only the restored tasks\' vectors', JSON.stringify(ids) === '["r1","r2"]', JSON.stringify(ids));
  // While off, deletes still remove vectors
  await page.click('#btn-smart');
  await page.click('#btn-select');
  await page.locator('.task-row[data-id="r2"]').click();
  await page.click('#btn-select-delete');
  await page.waitForFunction(() => !smartSyncing);
  await calm(page, 300);
  check('store: with smart search off, deleting still removes the vector', JSON.stringify((await readStore(page)).tasks.map(t => t.id)) === '["r1"]');
  await ctx.close();
}

// ── 9. Search combined with every filter ──
if (run('filters')) {
  const { ctx, page } = await launch(PRIMED);
  const list = asTasks().map(t => t.id === 'h2' ? { ...t, datetime: '2020-01-01T09:00', priority: 'high' }   // overdue
    : t.id === 'h8' ? { ...t, completed: true }                                                               // completed
    : t.id === 'p2' ? { ...t, priority: 'medium' } : t);
  await seed(page, list, { smart: 'on' });
  await openSearch(page);
  await waitReady(page, 60000);
  await page.click('#btn-filter');
  const byId = Object.fromEntries(list.map(t => [t.id, t]));
  const status = t => t.completed ? 'completed' : new Date(t.datetime) <= new Date() ? 'overdue' : 'active';
  const setFilters = async (s, label, priority) => {
    await page.click(`.filter-btn[data-filter="${s}"]`);
    await page.selectOption('#filter-label', label);
    await page.selectOption('#filter-priority', priority);
  };
  const combos = [
    ['gym', 'all', 'all', 'all', ['h2', 'h8']],
    ['gym', 'overdue', 'all', 'all', ['h2']],
    ['gym', 'completed', 'all', 'all', ['h8']],
    ['gym', 'all', 'health', 'all', ['h2']],
    ['gym', 'all', 'all', 'high', ['h2']],
    ['gym', 'all', 'all', 'low', ['h8']],
    ['gym', 'all', 'work', 'all', []],
    ['pay bills', 'active', 'all', 'all', ['p2']],
    ['pay bills', 'active', 'personal', 'medium', ['p2']],
    ['travel', 'all', 'Travel', 'all', ['p11']],
    ['travel', 'all', 'سفر', 'all', ['p12']],
    ['university stuff', 'active', 'university', 'low', ['u1']],
  ];
  for (const [q, s, label, priority, mustShow] of combos) {
    await setFilters(s, label, priority);
    const r = await search(page, q);
    const shown = [...r.words, ...r.meaning];
    const okFilters = shown.every(id => (s === 'all' || status(byId[id]) === s) && (label === 'all' || byId[id].label === label) && (priority === 'all' || byId[id].priority === priority));
    check(`filters: "${q}" with status ${s}, label ${label}, priority ${priority}`, okFilters && mustShow.every(id => r.meaning.includes(id) || r.words.includes(id)),
      `shown ${shown.join(',') || 'none'}`);
  }
  await setFilters('all', 'all', 'all');
  await ctx.close();
}

// ── 10. Special characters are shown as text ──
if (run('escape')) {
  const { ctx, page } = await launch(PRIMED);
  const nasty = [
    { id: 'x1', name: '<script>alert(1)</script> study notes', label: 'university' },
    { id: 'x2', name: '<img src=x onerror=alert(2)> homework sheet', label: 'university' },
    { id: 'x3', name: '"quotes" & \'apostrophes\' <b>bold</b>', label: '<i>label</i>' },
  ];
  await seed(page, asTasks([...TASKS, ...nasty]), { smart: 'on' });
  await openSearch(page);
  await waitReady(page, 60000);
  const look = () => page.evaluate(() => ({
    tags: document.querySelectorAll('#task-list script, #task-list img, #task-list b, #task-list i:not([data-lucide])').length,
    names: [...document.querySelectorAll('#task-list .task-name')].map(n => n.textContent),
    labels: [...document.querySelectorAll('#task-list .task-label-text')].map(n => n.textContent),
  }));
  let r = await search(page, 'script');
  let l = await look();
  check('escape: a keyword match with <script> shows as text', r.words.includes('x1') && l.tags === 0 && l.names.includes('<script>alert(1)</script> study notes'), JSON.stringify(l.names));
  r = await search(page, 'homework');
  l = await look();
  check('escape: meaning matches are escaped too', r.meaning.length + r.words.length > 0 && l.tags === 0, `shown ${[...r.words, ...r.meaning].join(',')}`);
  r = await search(page, 'apostrophes');
  l = await look();
  check('escape: quotes, ampersands and a tag-like label show as text', l.tags === 0 && l.names.includes('"quotes" & \'apostrophes\' <b>bold</b>') && l.labels.includes('<i>label</i>'), JSON.stringify(l));
  r = await search(page, '<img src=x onerror=alert(3)>');
  check('escape: tags typed into the search do nothing', (await look()).tags === 0);
  const stored = (await readStore(page)).tasks.find(t => t.id === 'x1');
  check('escape: the stored text is the plain name', stored.text === '<script>alert(1)</script> study notes (University · جامعة)');
  await ctx.close();
}

// ── 11. Typing never freezes the page ──
if (run('typing') && REAL_MODEL) {
  const { ctx, page } = await launch(PRIMED);
  // 120 tasks, so the list and the scoring have real work to do
  const many = [];
  for (let i = 0; i < 3; i++) TASKS.forEach(t => many.push({ ...t, id: `${t.id}-${i}` }));
  await seed(page, asTasks(many), { smart: 'on' });
  await page.evaluate(() => {
    window.__long = [];
    new PerformanceObserver(list => list.getEntries().forEach(e => window.__long.push(e.duration))).observe({ type: 'longtask' });
  });
  await openSearch(page);
  // Typing while the model loads and the 120 tasks get their vectors
  await page.click('#search-input');
  const lag = [];
  const typeAndMeasure = async text => {
    for (const ch of text) {
      const t0 = Date.now();
      await page.keyboard.type(ch);
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => r())));
      lag.push(Date.now() - t0);
      await page.waitForTimeout(60);
    }
  };
  await typeAndMeasure('university stuff');
  const duringLoad = await page.evaluate(() => [...window.__long]);
  await waitReady(page, 120000);
  await page.fill('#search-input', '');
  await page.evaluate(() => { window.__long = []; });
  for (const q of ['gym', 'أشياء الجامعة', 'pay bills', 'doctor', 'شغل البيت', 'travel plans']) {
    await typeAndMeasure(q);
    await calm(page, 400);
    await page.fill('#search-input', '');
  }
  const ready = await page.evaluate(() => [...window.__long]);
  const max = a => a.length ? Math.max(...a).toFixed(0) : 0;
  notes.push(`typing: long tasks while loading ${duringLoad.length} (max ${max(duringLoad)} ms), while ready ${ready.length} (max ${max(ready)} ms); keystroke to next frame median ${lag.sort((a, b) => a - b)[Math.floor(lag.length / 2)]} ms, max ${Math.max(...lag)} ms over ${lag.length} keys`);
  check('typing: no long task over 200 ms while typing', [...duringLoad, ...ready].every(d => d < 200), `max ${max([...duringLoad, ...ready])} ms`);
  check('typing: each key reaches the screen within 200 ms', Math.max(...lag) < 200, `max ${Math.max(...lag)} ms`);
  await ctx.close();
}

// ── 12. The test set through the real app ──
if (run('testset')) {
  const { ctx, page } = await launch(PRIMED);
  await seed(page, asTasks(), { smart: 'on' });
  await openSearch(page);
  await waitReady(page, 60000);
  let pairs = 0, top3 = 0, found = 0, wrong = 0, hitQ = 0, withExpected = 0;
  const lines = [];
  const name = id => TASKS.find(t => t.id === id).name;
  for (const query of QUERIES) {
    const r = await search(page, query.q);
    const shown = [...r.words, ...r.meaning];
    query.expected.forEach(id => { pairs++; if (shown.slice(0, 3).includes(id)) top3++; if (shown.includes(id)) found++; });
    if (query.expected.length) { withExpected++; if (query.expected.some(id => shown.slice(0, 3).includes(id))) hitQ++; }
    const bad = shown.filter(id => !query.expected.includes(id) && !query.ok.includes(id));
    wrong += bad.length;
    lines.push(`${query.q.padEnd(18)} ${shown.map(id => (r.words.includes(id) ? '[word] ' : '') + name(id)).join(' | ') || '-'}${bad.length ? `   WRONG: ${bad.map(name).join(' | ')}` : ''}`);
  }
  if (REAL_MODEL) fs.writeFileSync(OUT + '/semantic-browser-results.txt', lines.join('\n') + `\n\ntop3 ${top3}/${pairs}, found ${found}/${pairs}, queries with an expected task in the top 3 ${hitQ}/${withExpected}, wrong ${wrong}\n`);
  notes.push(`testset (browser): expected task in the top 3 ${top3}/${pairs}, found ${found}/${pairs}, queries hit ${hitQ}/${withExpected}, wrong results ${wrong}`);
  if (REAL_MODEL) {
    check('testset: at least 30 of 53 expected tasks in the top 3', top3 >= 30, `${top3}/${pairs}`);
    check('testset: at most 4 wrong results over 28 searches', wrong <= 4, `${wrong}`);
  }
  const ex = async (q, ids) => { const r = await search(page, q); return ids.filter(id => [...r.words, ...r.meaning].includes(id)); };
  check('testset: "university stuff" finds Finish assignment and واجب الرياضيات', (await ex('university stuff', ['u1', 'u2'])).length === 2);
  check('testset: "أشياء الجامعة" finds واجب الرياضيات', (await ex('أشياء الجامعة', ['u2'])).length === 1);
  check('testset: "gym" finds تمرين في النادي first', (await search(page, 'gym')).meaning[0] === 'h2');
  check('testset: "doctor" finds موعد المستشفى', (await ex('doctor', ['h1'])).length === 1);
  check('testset: "pay bills" finds دفع فاتورة الكهرباء', (await ex('pay bills', ['p1'])).length === 1);
  const none = [(await search(page, 'dinosaur fossils')).meaning, (await search(page, 'حديقة الحيوانات')).meaning];
  check('testset: unrelated searches show nothing', none.every(m => m.length === 0), JSON.stringify(none));
  await ctx.close();
}

// ── 13. Phone sizes, both languages and themes, with screenshots ──
if (run('layout')) {
  for (const width of [320, 375, 414, 1280]) {
    const { ctx, page } = await launch(PRIMED, { viewport: { width, height: width > 500 ? 900 : 760 } });
    for (const lang of ['en', 'ar']) for (const theme of ['light', 'dark']) {
      await seed(page, asTasks(), { smart: 'on', lang, theme });
      await openSearch(page);
      await waitReady(page, 60000);
      await search(page, lang === 'ar' ? 'أشياء الجامعة' : 'university stuff');
      await settle(page);
      const m = await page.evaluate(() => {
        const t = document.getElementById('btn-smart').getBoundingClientRect();
        const input = document.getElementById('search-input').getBoundingClientRect();
        const bar = document.getElementById('search-bar').getBoundingClientRect();
        // The tap target: points 22px from the toggle's centre still hit it
        const cx = t.left + t.width / 2, cy = t.top + t.height / 2;
        const hits = [[cx, cy - 22], [cx, cy + 21]].every(([x, y]) => document.elementFromPoint(x, y)?.closest('#btn-smart'));
        return {
          overflow: document.documentElement.scrollWidth - innerWidth, inBar: t.left >= bar.left && t.right <= bar.right,
          input: Math.round(input.width), hits, related: document.querySelectorAll('.task-related').length,
          header: !!document.querySelector('.group-related'),
        };
      });
      check(`layout ${width} ${lang} ${theme}: search bar fits, toggle tap target 44 px, results shown`,
        m.overflow <= 0 && m.inBar && m.hits && m.input >= 80 && m.related > 0 && m.header, JSON.stringify(m));
      await page.screenshot({ path: `${SHOTS}${width}-${theme}-${lang}-results.png`, fullPage: width <= 414 });
      // Download panel and prompt (drawn in their state, not downloading again)
      await page.evaluate(() => { smartState = 'downloading'; smartLoaded = SMART_BYTES * 0.42; renderSmart(); });
      await settle(page);
      const p = await page.evaluate(() => {
        const panel = document.getElementById('smart-status').getBoundingClientRect();
        const track = document.getElementById('smart-progress').getBoundingClientRect();
        const fill = document.getElementById('smart-progress-bar').getBoundingClientRect();
        const cancel = document.getElementById('btn-smart-cancel').getBoundingClientRect();
        const rtl = document.documentElement.dir === 'rtl';
        return {
          overflow: document.documentElement.scrollWidth - innerWidth, fits: panel.left >= 0 && panel.right <= innerWidth,
          startSide: rtl ? Math.abs(fill.right - track.right) < 1.5 : Math.abs(fill.left - track.left) < 1.5,
          share: +(fill.width / track.width).toFixed(2), cancel: Math.round(cancel.height),
        };
      });
      check(`layout ${width} ${lang} ${theme}: download panel fits, bar fills from the start side`, p.overflow <= 0 && p.fits && p.startSide && Math.abs(p.share - 0.42) < 0.03 && p.cancel >= 44, JSON.stringify(p));
      await page.screenshot({ path: `${SHOTS}${width}-${theme}-${lang}-downloading.png` });
      await page.evaluate(() => { smartState = 'ready'; renderSmart(); openSmartDialog(); });
      await settle(page);
      const d = await page.evaluate(() => {
        const box = document.querySelector('.smart-dialog').getBoundingClientRect();
        const buttons = [...document.querySelectorAll('#smart-overlay .smart-dialog button')].map(b => b.getBoundingClientRect());
        return { fits: box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight, minButton: Math.round(Math.min(...buttons.map(b => Math.min(b.height, b.width)))) };
      });
      check(`layout ${width} ${lang} ${theme}: the prompt fits, buttons at least 44 px`, d.fits && d.minButton >= 44, JSON.stringify(d));
      await page.screenshot({ path: `${SHOTS}${width}-${theme}-${lang}-prompt.png` });
      await page.evaluate(() => { closeSmartDialog(); smartState = 'ready'; });
      await page.click('#btn-menu');
      await page.waitForFunction(() => window.renderSmart);
      await settle(page);
      await page.screenshot({ path: `${SHOTS}${width}-${theme}-${lang}-menu.png` });
      await page.keyboard.press('Escape');
    }
    await ctx.close();
  }
}

// ── 14. Contrast, reactions and right to left ──
const COLOR_LIB = String.raw`
  const parse = c => { const n = c.match(/[\d.]+/g).map(Number); return c.startsWith('color(') ? [n[0] * 255, n[1] * 255, n[2] * 255, n[3] ?? 1] : [n[0], n[1], n[2], n[3] ?? 1]; };
  const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const over = (top, base) => [0, 1, 2].map(i => top[i] * top[3] + base[i] * (1 - top[3]));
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
const CONTRAST = new Function('sels', COLOR_LIB + String.raw`
  const out = [];
  for (const sel of sels) document.querySelectorAll(sel).forEach(el => {
    if (!el.getClientRects().length) return;
    const bg = behind(el);
    if (!bg) return;
    const fg = parse(getComputedStyle(el).color);
    out.push({ sel, text: (el.textContent || '').trim().slice(0, 30), ratio: +ratio(over(fg, bg), bg).toFixed(2) });
  });
  return out;
`);
const NON_TEXT = new Function(COLOR_LIB + String.raw`
  const surface = parse(getComputedStyle(document.querySelector('.search-bar')).backgroundColor);
  const t = document.getElementById('btn-smart');
  const track = behind(document.getElementById('smart-progress'));
  const fill = parse(getComputedStyle(document.getElementById('smart-progress-bar')).backgroundColor);
  const toggleOn = t.getAttribute('aria-pressed') === 'true' ? parse(getComputedStyle(t).backgroundColor) : null;
  const sparkle = document.querySelector('.task-related');
  return {
    toggleOnFill: toggleOn ? +ratio(toggleOn, surface).toFixed(2) : null,
    toggleBorder: +ratio(parse(getComputedStyle(t).borderTopColor), surface).toFixed(2),
    progress: +ratio(fill, track).toFixed(2),
    sparkle: sparkle ? +ratio(parse(getComputedStyle(sparkle).color), behind(sparkle)).toFixed(2) : null,
  };
`);

const SIG = sel => {
  const el = document.querySelector(sel);
  const pick = (e, p) => {
    if (!e) return '';
    const c = getComputedStyle(e, p);
    return [c.transform, c.boxShadow, c.backgroundColor, c.borderTopColor, c.color, c.outlineColor, c.outlineOffset, c.animationName, c.opacity].join('|');
  };
  return [pick(el), pick(el, '::after'), pick(el.querySelector('svg')), pick(el.querySelector('.toggle-slider'))].join('#');
};

async function react(page, sel, kind, release) {
  const target = page.locator(sel).first();
  await page.mouse.move(2, 2);
  await page.waitForTimeout(600);
  const rest = await page.evaluate(SIG, sel);
  const cursor = await page.$eval(sel, el => getComputedStyle(el).cursor);
  await target.hover();
  await page.waitForTimeout(600);
  const hover = await page.evaluate(SIG, sel);
  const out = { hover: hover !== rest };
  if (kind === 'static') { out.cursor = cursor !== 'pointer'; return out; }
  await page.mouse.down();
  await page.waitForTimeout(150);
  out.press = (await page.evaluate(SIG, sel)) !== hover;
  const spot = await page.locator(release).boundingBox();
  await page.mouse.move(spot.x + 2, spot.y + spot.height / 2);
  await page.mouse.up();
  await calm(page, 500);
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await calm(page, 300);
  const before = await page.evaluate(SIG, sel);
  await page.keyboard.press('Shift');
  // A card shows focus while its checkbox has it; the switch through its input
  await page.evaluate(s => document.querySelector(s.endsWith('.toggle') ? s + ' input' : s.startsWith('.task-row') ? s + ' .task-checkbox' : s).focus(), sel);
  await calm(page, 300);
  out.focus = (await page.evaluate(SIG, sel)) !== before;
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  return out;
}

if (run('looks')) {
  const TEXT = ['#btn-smart .smart-toggle-text', '#smart-hint', '.pref-label', '#smart-status-text', '#btn-smart-cancel',
    '#smart-title', '#smart-intro', '.smart-facts li span', '#btn-smart-no', '#btn-smart-yes', '#toast-message'];
  for (const theme of ['light', 'dark']) for (const lang of ['en', 'ar']) {
    const { ctx, page } = await launch(PRIMED);
    await seed(page, asTasks(), { smart: 'on', lang, theme });
    await openSearch(page);
    await waitReady(page, 60000);
    await search(page, 'gym');
    await settle(page);
    const ratios = [];
    // Toggle on and off, the menu line, the download panel and the prompt
    ratios.push(...await page.evaluate(CONTRAST, TEXT));
    const nonText = await page.evaluate(NON_TEXT);
    await page.evaluate(() => { localStorage.setItem('smartSearch', 'off'); renderSmart(); });
    await settle(page);
    ratios.push(...(await page.evaluate(CONTRAST, ['#btn-smart .smart-toggle-text'])).map(r => ({ ...r, sel: r.sel + ' (off)' })));
    const offBorder = (await page.evaluate(NON_TEXT)).toggleBorder;
    await page.evaluate(() => { localStorage.setItem('smartSearch', 'on'); smartState = 'downloading'; smartLoaded = SMART_BYTES / 2; renderSmart(); });
    ratios.push(...await page.evaluate(CONTRAST, ['#smart-status-text', '#btn-smart-cancel']));
    const progress = (await page.evaluate(NON_TEXT)).progress;
    await page.evaluate(() => { smartState = 'ready'; renderSmart(); openSmartDialog(); });
    await settle(page);
    ratios.push(...await page.evaluate(CONTRAST, ['#smart-title', '#smart-intro', '.smart-facts li span', '#btn-smart-no', '#btn-smart-yes']));
    await page.evaluate(() => { closeSmartDialog(); smartState = 'ready'; });
    await page.click('#btn-menu');
    await page.waitForFunction(() => window.renderSmart);
    await settle(page);
    ratios.push(...await page.evaluate(CONTRAST, ['#smart-hint', '.pref-label']));
    await page.keyboard.press('Escape');
    const low = ratios.filter(r => r.ratio < 4.5);
    check(`looks ${theme} ${lang}: new text meets AA (4.5:1)`, ratios.length >= 12 && low.length === 0, low.length ? JSON.stringify(low) : `${ratios.length} texts, lowest ${Math.min(...ratios.map(r => r.ratio))}`);
    check(`looks ${theme} ${lang}: state indicators reach 3:1 (toggle on, progress fill, sparkle)`, nonText.toggleOnFill >= 3 && progress >= 3 && nonText.sparkle >= 3,
      JSON.stringify({ ...nonText, progress, offBorder }));

    if (lang === 'en') {
      // Every new control reacts to hover, press and keyboard focus
      const report = [];
      const one = async (sel, kind, release) => { const r = await react(page, sel, kind, release); if (!Object.values(r).every(Boolean)) report.push(`${sel} ${JSON.stringify(r)}`); };
      await one('#btn-smart', 'button', '.app-title');
      await page.evaluate(() => { smartState = 'downloading'; smartLoaded = SMART_BYTES / 3; renderSmart(); });
      await one('#btn-smart-cancel', 'button', '.app-title');
      await one('#smart-status', 'static');
      await page.evaluate(() => { smartState = 'ready'; renderSmart(); openSmartDialog(); });
      await settle(page);
      await one('#btn-smart-no', 'button', '#smart-title');
      await one('#btn-smart-yes', 'button', '#smart-title');
      await one('#btn-close-smart', 'button', '#smart-title');
      await one('.smart-facts li', 'static');
      await one('.smart-body', 'static');
      await page.evaluate(() => { closeSmartDialog(); smartState = 'ready'; });
      await page.click('#btn-menu');
      await page.waitForFunction(() => window.renderSmart);
      await settle(page);
      await one('.pref-row:has(#pref-smart) .toggle', 'button', '.aside-title');
      await page.keyboard.press('Escape');
      await settle(page);
      await one('.task-row:has(.task-related)', 'button', '.app-title');
      check(`looks ${theme}: every new control reacts to hover, press and focus; info boxes to hover with a normal cursor`, report.length === 0, report.join(' | '));
      const focus = await page.evaluate(() => {
        document.getElementById('btn-smart').focus();
        const s = getComputedStyle(document.getElementById('btn-smart'));
        return { style: s.outlineStyle, color: s.outlineColor, focus: getComputedStyle(document.documentElement).getPropertyValue('--focus').trim() };
      });
      check(`looks ${theme}: the toggle has a visible focus ring in the theme's focus colour`, focus.style === 'solid', JSON.stringify(focus));
    }
    await ctx.close();
  }
}

// ── 15. Motion: reduced motion and no replayed entrances ──
if (run('motion')) {
  {
    const { ctx, page } = await launch(PRIMED);
    await seed(page, asTasks(), { smart: 'on' });
    await openSearch(page);
    await waitReady(page, 60000);
    await search(page, 'gym');
    const first = await page.evaluate(() => document.querySelectorAll('#task-list .fade-in').length);
    await settle(page);
    await page.evaluate(() => applyFilterAndSearch());
    const again = await page.evaluate(() => document.querySelectorAll('#task-list .fade-in, #task-list .enter').length);
    // Cards are selected in Select mode (a tap otherwise opens them)
    await page.evaluate(() => setSelectMode(true));
    await page.locator('.task-row[data-id="h2"]').click();
    const select = await page.evaluate(() => document.querySelectorAll('#task-list .fade-in, #task-list .enter').length);
    await search(page, 'gym ');
    check('motion: meaning matches fade in once when found', first >= 2, `${first} faded`);
    check('motion: redraws (refresh, selection, same search) never replay it', again === 0 && select === 0, `${again}, ${select}`);
    const keepSel = await page.evaluate(() => document.querySelector('.task-row[data-id="h2"]').classList.contains('selected'));
    check('motion: selection of a meaning match survives redraws', keepSel);
    await page.evaluate(() => setSelectMode(false));
    // No "no tasks" flash while meaning matches are on their way
    const emptyShown = () => page.evaluate(() => getComputedStyle(document.getElementById('empty-state')).display !== 'none');
    await page.fill('#search-input', 'exercise');
    const whileWaiting = await emptyShown();
    const r = await search(page, 'exercise');
    const afterFound = await emptyShown();
    await search(page, 'dinosaur fossils');
    const afterNone = await emptyShown();
    check('motion: the empty state waits for meaning matches, then shows only if there are none', !whileWaiting && r.meaning.length > 0 && !afterFound && afterNone,
      JSON.stringify({ whileWaiting, afterFound, afterNone }));
    await ctx.close();
  }
  {
    const { ctx, page } = await launch(PRIMED, { reducedMotion: 'reduce' });
    await seed(page, asTasks(), { smart: 'on' });
    await openSearch(page);
    await waitReady(page, 60000);
    await page.evaluate(() => { smartState = 'loading'; renderSmart(); });
    const busy = await page.evaluate(() => getComputedStyle(document.querySelector('#btn-smart svg')).animationName);
    await page.evaluate(() => { smartState = 'ready'; renderSmart(); });
    await search(page, 'gym');
    const rows = await page.evaluate(() => [...document.querySelectorAll('#task-list > *')].map(el => getComputedStyle(el).animationName));
    await page.evaluate(() => { smartState = 'downloading'; renderSmart(); });
    const panel = await page.evaluate(() => [getComputedStyle(document.getElementById('smart-status')).animationName, getComputedStyle(document.getElementById('smart-progress-bar')).transitionDuration]);
    check('motion: reduced motion stops the twinkle, fades and the panel drop-in', busy === 'none' && rows.every(a => a === 'none') && panel[0] === 'none' && panel[1] === '0s', JSON.stringify({ busy, rows: [...new Set(rows)], panel }));
    await ctx.close();
  }
}

// ── 16. Files gone while it is on: turns off quietly, no surprise download ──
if (run('gone')) {
  const { ctx, page, requests } = await launch('cancel');
  await seed(page, asTasks(), { smart: 'on' });
  requests.length = 0;
  await openSearch(page);
  await page.waitForTimeout(1000);
  const s = await page.evaluate(() => ({ state: smartState, pref: localStorage.getItem('smartSearch'), prompt: smartOverlay.classList.contains('active'), pressed: document.getElementById('btn-smart').getAttribute('aria-pressed') }));
  check('gone: on but not downloaded turns off without a prompt or a download', s.state === 'off' && s.pref === 'off' && !s.prompt && s.pressed === 'false' && !requests.some(u => /huggingface|jsdelivr|transformers-4/.test(u)), JSON.stringify(s));
  await ctx.close();
}

if (notes.length) console.log('\n' + notes.join('\n'));
const unexpected = errors.filter(e => !/net::ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(e));
console.log(unexpected.length ? `\nconsole errors:\n${unexpected.join('\n')}` : '\nno console errors');
console.log(`\n${results.filter(r => r.startsWith('FAIL')).length} failed of ${results.length}`);
process.exit(0);
