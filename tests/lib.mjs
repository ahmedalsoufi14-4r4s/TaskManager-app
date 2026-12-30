// Helpers shared by the suites.
//
// Smart search normally runs a 138 MB model in semantic-worker.js. For all
// normal runs mockSmartModel() puts a small stand-in worker in its place: it
// reports download progress, fills the same cache entries, and turns text into
// 384-number vectors that are close for texts of one "concept" (taken from the
// test set: a search and the tasks it should find). Everything else in the app
// (prompt, progress, cancel, caches, stored vectors, scoring, results) is the
// real code. The real download runs only when asked for by name:
//   node run.mjs real-model

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// Where things are, whatever the machine: the repository root (with a final
// slash) and tests/out, which holds files the suites write and is not committed
const HERE = path.dirname(fileURLToPath(import.meta.url)).replaceAll('\\', '/');
export const REPO = path.resolve(HERE, '..').replaceAll('\\', '/') + '/';
export const OUT = HERE + '/out';
fs.mkdirSync(OUT, { recursive: true });

// What the tour and Help are made of, read from tour.js, so no suite needs to
// know a step count or a position: { all, noAi, ai, tips, topics }
export function tourInfo() {
  const src = fs.readFileSync(REPO + 'tour.js', 'utf8');
  const from = src.indexOf('const TOUR_STEPS = [');
  const block = src.slice(from, src.indexOf('\n];', from));
  const steps = [...block.matchAll(/^\s*\{ id: '(\w+)'([^\n]*)/gm)].map(m => ({ id: m[1], ai: /\bai: true/.test(m[2]) }));
  const tips = src.match(/const HELP_TIPS = \[([^\]]*)\]/)[1].match(/'\w+'/g).length;
  return {
    all: steps.length,
    noAi: steps.filter(s => !s.ai).length,
    ai: steps.filter(s => s.ai).length,
    tips,
    topics: steps.filter(s => s.id !== 'shortcuts' && s.id !== 'help').length,
  };
}

// Waits until the page has stopped moving: two frames drawn, no running
// transition or animation (the endless background ones do not count) and no
// scrolling. It ends
// as soon as that is true, and gives up after `cap` ms so a frozen clock never
// hangs a run. Use it instead of a fixed pause after a click or a key press.
export async function calm(page, cap = 1000) {
  const limit = Math.max(cap * 3, 1000);
  const done = page.evaluate(async limit => {
    const start = performance.now();
    const frame = () => new Promise(r => requestAnimationFrame(() => r()));
    await frame();
    await frame();
    while (performance.now() - start < limit) {
      const running = document.getAnimations().filter(a => a.playState === 'running' && a.effect && a.effect.getComputedTiming().iterations !== Infinity);
      if (!running.length) break;
      await Promise.race([Promise.all(running.map(a => a.finished.catch(() => {}))), new Promise(r => setTimeout(r, 100))]);
    }
    // Smooth scrolling (a focused field scrolled into view) is not an animation:
    // wait until the page and the open dialog stay where they are for 3 frames
    const spot = () => `${scrollY},${[...document.querySelectorAll('.modal')].map(m => m.scrollTop)}`;
    let last = spot(), still = 0;
    while (still < 3 && performance.now() - start < limit) {
      await frame();
      const now = spot();
      still = now === last ? still + 1 : 0;
      last = now;
    }
  }, limit).catch(() => {});
  await Promise.race([done, new Promise(r => setTimeout(r, limit + 200))]);
}

import { chromium as realChromium } from 'playwright-core';

// Screenshots saved to a file (page.screenshot({ path })) are only artifacts
// for people to look at, and they are a large part of a run. They are skipped
// unless SHOTS=1. A screenshot with no path (read back and measured) always runs.
const SHOTS_ON = process.env.SHOTS === '1';
function noShots(page) {
  if (SHOTS_ON || page.__noShots) return page;
  page.__noShots = true;
  const shoot = page.screenshot.bind(page);
  page.screenshot = (options = {}) => options.path ? Promise.resolve(Buffer.alloc(0)) : shoot(options);
  return page;
}
// The task form asks "Discard what you typed?" before closing with changes.
// Suites that are not about that answer Discard, so their Escape, Cancel and X
// still close the form as before. test21 sets KEEP_DISCARD_ASK=1 and tests the question.
function discardAsks(page) {
  if (process.env.KEEP_DISCARD_ASK === '1' || page.__discards) return page;
  page.__discards = true;
  const settle = () => page.evaluate(() => {
    const ask = document.getElementById('discard-ask');
    if (ask && !ask.hidden) document.getElementById('btn-discard').click();
  }).catch(() => {});
  const press = page.keyboard.press.bind(page.keyboard);
  page.keyboard.press = async (key, options) => { await press(key, options); if (key === 'Escape') await settle(); };
  const click = page.click.bind(page);
  page.click = async (selector, options) => {
    await click(selector, options);
    if (selector === '#btn-cancel' || selector === '#btn-close-modal') await settle();
  };
  return page;
}
const tidy = page => discardAsks(noShots(page));
function noShotsContext(context) {
  context.pages().forEach(tidy);
  context.on('page', tidy);
  const newPage = context.newPage.bind(context);
  context.newPage = async () => tidy(await newPage());
  return context;
}
// Use instead of the playwright-core import: the same launch calls
export const chromium = {
  async launch(options) {
    const browser = await realChromium.launch(options);
    const newContext = browser.newContext.bind(browser);
    // A UK browser unless a test sets its own locale (dates look the same in every locale)
    browser.newContext = async o => noShotsContext(await newContext({ locale: 'en-GB', ...o }));
    return browser;
  },
  async launchPersistentContext(dir, options) {
    return noShotsContext(await realChromium.launchPersistentContext(dir, options));
  },
};

// Real model: only test8-real.mjs sets this
export const REAL_MODEL = process.env.REAL_MODEL === '1';

// Installs the stand-in in a browser context (call before any page loads).
//   tasks, queries: the test set (semantic-testset.mjs)
//   extra: more concepts, [{ query: 'pool', texts: ['swimming lessons'] }]
// In the page, window.__mockModel can be changed before turning smart search on:
//   ms    how long a first download takes (default 150)
//   fail  a message: the download fails half way with it
//   hold  true: the download stops at 45% until window.__mockRelease() is called
export async function mockSmartModel(ctx, { tasks = [], queries = [], extra = [] } = {}) {
  // Each concept: a search and [task text, weight]. The tasks it should find
  // weigh most, the related ones less, so they come after.
  const name = id => tasks.find(t => t.id === id)?.name.toLowerCase();
  const concepts = [
    ...queries.filter(q => q.expected.length).map(q => ({
      query: q.q.toLowerCase(),
      texts: [...q.expected.map(id => [name(id), 3]), ...q.ok.map(id => [name(id), 1.5])].filter(([text]) => text),
    })),
    ...extra.map(c => ({ query: c.query.toLowerCase(), texts: c.texts.map(t => [t.toLowerCase(), 3]) })),
  ];
  // serve.mjs answers this file name from here
  fs.mkdirSync(HERE + '/out', { recursive: true });
  fs.writeFileSync(HERE + '/out/semantic-worker-mock.js', `(${workerMain})()`);
  await ctx.addInitScript(installMock, concepts);
}

// The stand-in worker, as text: the page's policy allows workers from its own files only,
// so the page loads it from a file name that the context answers with this code
function workerMain() {
  const DIM = 384;
  const FILES = ['onnx/model_quantized.onnx', 'tokenizer.json', 'config.json', 'tokenizer_config.json'];
  let cfg = {};
  let released = null;
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  function hash(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  // A concept becomes a few signed spikes (dimensions 2 and up)
  function addToken(v, key, weight) {
    let h = hash(key);
    for (let k = 0; k < 6; k++) {
      h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
      v[2 + (h % (DIM - 2))] += ((h >>> 9) & 1 ? 1 : -1) * weight;
    }
  }
  // Every text also sits at a point on a circle (dimensions 0 and 1). The
  // closeness of two unrelated texts is then bounded and never stands out
  // from the background texts, so only a shared concept makes a match.
  function embed(raw) {
    const text = raw.replace(/^(query|passage): /, '').toLowerCase().trim();
    const v = new Float32Array(DIM);
    const angle = hash('text:' + text) / 4294967296 * 2 * Math.PI;
    v[0] = Math.cos(angle);
    v[1] = Math.sin(angle);
    cfg.concepts.forEach((c, i) => {
      if (text === c.query) addToken(v, 'concept' + i, 3);
      else {
        const hit = c.texts.find(([t]) => text.startsWith(t));
        if (hit) addToken(v, 'concept' + i, hit[1]);
      }
    });
    const size = Math.hypot(...v) || 1;
    return v.map(x => x / size);
  }

  async function load(model) {
    const url = file => `https://huggingface.co/${model.id}/resolve/${model.revision}/${file}`;
    const cache = await caches.open('transformers-cache');
    const have = (await Promise.all(FILES.map(f => cache.match(url(f))))).every(Boolean);
    if (!have) {
      const steps = 10;
      for (let i = 1; i <= steps; i++) {
        await sleep(cfg.ms / steps);
        postMessage({ type: 'progress', loaded: cfg.bytes * i / steps });
        if (cfg.fail && i === 5) { postMessage({ type: 'error', message: cfg.fail }); return; }
        if (cfg.hold && i === 4) await new Promise(r => { released = r; });
      }
      await Promise.all(FILES.map(f => cache.put(url(f), new Response('mock model file'))));
    }
    postMessage({ type: 'ready' });
  }

  self.onmessage = ({ data }) => {
    if (data.type === 'mock-config') cfg = data.cfg;
    else if (data.type === 'mock-release') released && released();
    else if (data.type === 'load') load(data.model);
    else if (data.type === 'embed') {
      const vectors = data.texts.map(embed);
      postMessage({ type: 'vectors', id: data.id, vectors }, vectors.map(v => v.buffer));
    }
  };
}

// Runs in the page
function installMock(concepts) {
  if (window.__mockModel) return;
  window.__mockModel = { ms: 150, fail: '', hold: false };
  window.__mockWorkers = [];
  window.__mockRelease = () => window.__mockWorkers.forEach(w => w.postMessage({ type: 'mock-release' }));
  const RealWorker = window.Worker;

  window.Worker = function (url, options) {
    if (!/semantic-worker/.test(String(url))) return new RealWorker(url, options);
    const worker = new RealWorker('semantic-worker-mock.js');
    const bytes = typeof SMART_BYTES === 'number' ? SMART_BYTES : 135e6;
    worker.postMessage({ type: 'mock-config', cfg: { ...window.__mockModel, concepts, bytes } });
    window.__mockWorkers.push(worker);
    return worker;
  };
}
