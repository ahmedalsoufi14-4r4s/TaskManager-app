import { OUT } from './lib.mjs';
// Quick end-to-end look at smart search: nothing loads on page load, the
// prompt, the download, then a few searches
import { chromium } from 'playwright-core';
import { TASKS } from './semantic-testset.mjs';

const BASE = process.env.BASE || 'http://localhost:8765/TaskManager-app/';
const PROFILE = process.env.PROFILE || OUT + '/profile-smoke';
const ctx = await chromium.launchPersistentContext(PROFILE, { channel: 'chrome', headless: true, viewport: { width: 1280, height: 900 } });
await ctx.addInitScript(() => { try { if (localStorage.getItem('tour') === null) localStorage.setItem('tour', 'done'); } catch {} });
const page = await ctx.newPage();
const errors = [];
const requests = [];
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`); else if (m.type() === 'info') console.log('info:', m.text()); });
page.on('pageerror', e => errors.push(e.message));
const bodies = [];
ctx.on('request', r => { requests.push(r.url()); if (r.postData()) bodies.push(r.postData()); });
await page.goto(BASE);
const seed = TASKS.map((t, i) => ({ id: t.id, name: t.name, label: t.label, priority: 'low', completed: false, datetime: `2030-01-${String(1 + (i % 28)).padStart(2, '0')}T10:00` }));
await page.evaluate(s => { localStorage.clear(); localStorage.setItem('tasks', JSON.stringify(s)); localStorage.setItem('lang', 'en'); }, seed);
requests.length = 0;
await page.reload();
await page.waitForSelector('.task-row');
await page.waitForTimeout(1500);
const heavy = requests.filter(u => /transformers|ort-wasm|huggingface|jsdelivr|semantic-worker/.test(u));
console.log('requests on load:', requests.length, 'smart-related:', heavy.length ? heavy : 'none');
console.log('semantic.js loaded on page load:', requests.some(u => u.endsWith('/semantic.js')));

await page.click('#btn-search');
// Opening search loads semantic.js
await page.waitForFunction(() => window.renderSmart);
console.log('cached already?', await page.evaluate(() => smartCached()));
await page.click('#btn-smart');
await page.waitForTimeout(400);
const dialog = await page.evaluate(() => ({
  open: document.getElementById('smart-overlay').classList.contains('active'),
  size: document.getElementById('smart-size').textContent,
  button: document.getElementById('btn-smart-yes').textContent,
  focus: document.activeElement.id,
}));
console.log('dialog:', JSON.stringify(dialog));
if (dialog.open) await page.click('#btn-smart-yes');
const t0 = Date.now();
let last = '';
while (Date.now() - t0 < 300000) {
  const s = await page.evaluate(() => ({ state: smartState, status: document.getElementById('smart-status').hidden ? '' : document.getElementById('smart-status-text').textContent, hint: document.getElementById('smart-hint').textContent }));
  const line = `${s.state} | ${s.status} | ${s.hint}`;
  if (line !== last) { console.log(((Date.now() - t0) / 1000).toFixed(1) + 's', line); last = line; }
  if (s.state === 'ready' || s.state === 'off') break;
  await page.waitForTimeout(500);
}
for (const q of ['gym', 'university stuff', 'أشياء الجامعة', 'doctor', 'pay bills', 'dinosaur fossils']) {
  await page.fill('#search-input', q);
  await page.waitForTimeout(900);
  const res = await page.evaluate(() => [...document.querySelectorAll('#task-list > *')].map(el => el.matches('.group-header') ? `[${el.firstChild.textContent.trim()}]` : (el.querySelector('.task-related') ? '~ ' : '') + el.querySelector('.task-name').textContent));
  console.log(q.padEnd(18), res.join(' | '));
}
// Task text must never leave the device: list outside hosts and look for task or search text in any request
const outside = [...new Set(requests.filter(u => !u.startsWith(new URL(BASE).origin) && !u.startsWith('data:') && !u.startsWith('blob:')).map(u => new URL(u).host))];
const texts = [...TASKS.map(t => t.name), 'university stuff', 'أشياء الجامعة', 'pay bills'];
const leaked = texts.filter(x => requests.some(u => { try { return decodeURIComponent(u).includes(x); } catch { return u.includes(x); } }) || bodies.some(b => b.includes(x)));
console.log('outside hosts:', outside.join(', ') || 'none', '| requests with a body:', bodies.length, '| task or search text in requests:', leaked.length ? leaked : 'none');
console.log('errors:', errors.length ? errors : 'none');
await ctx.close();
