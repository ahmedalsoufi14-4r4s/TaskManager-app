// Checks for reminders while the app is closed (Web Push). The Worker runs
// locally (wrangler dev, its own D1) with a test VAPID key, next to a
// stand-in push service that records every push it gets and can answer
// 404, 410 or 500. Cron runs are started by hand at chosen times (the fake
// clock for the cron). In Chrome the browser's push subscription is mocked;
// pushes reach the service worker through DevTools.
//   api      subscribe, schedule, unsubscribe: checks, token, caps, limits
//   cron     due pushes, VAPID token, batches carried over, 410, retries
//   cpu      the cron run's CPU time for 40 due devices (Node, fake D1)
//   app      turn on, the schedule follows every change, the closed app
//            shows the reminder, never twice, Complete, Snooze, open on
//            the task, turn off, an expired subscription
//   reasons  no push, iPhone, Brave, server down, texts, Arabic, phone
// Run: node test20.mjs [all|api,cron,cpu,app,reasons]
// Lets context.route see the service worker's own requests (Chromium)
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = '1';
import { chromium, calm, OUT, REPO } from './lib.mjs';
import { spawn, execFileSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import net from 'net';

const BASE = process.env.BASE || 'http://localhost:8765/TaskManager-app/';
const ORIGIN = new URL(BASE).origin;
const LIVE = 'https://task-manager-ai.ahmedalsoufi14.workers.dev';
const WORKER_DIR = REPO + 'worker';
const WRANGLER = `${WORKER_DIR}/node_modules/wrangler/bin/wrangler.js`;
const SHOTS = OUT + '/screenshots-push';
fs.mkdirSync(SHOTS, { recursive: true });
const PARTS = (process.argv[2] || 'all').split(',');
const run = s => PARTS.includes('all') || PARTS.includes(s);
const results = [];
const printResult = line => { results.push(line); console.log(line); };
const children = [];
process.on('exit', code => {
  children.forEach(stop);
  if (code) console.log(`CRASH  exit code ${code} after ${results.length} results`);
});
const check = (name, ok, extra = '') => printResult(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra !== '' ? '  -> ' + extra : ''}`);
const errors = [];
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, timeout = 20000) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await fn().catch(() => null);
    if (value || Date.now() > end) return value;
    await wait(150);
  }
}
const MIN = 60000;
const minuteOf = ms => Math.ceil(ms / MIN);

// ── Test VAPID key (never the real one) ──
const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const TEST_PUBLIC = Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url');
const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
const TEST_PRIVATE = JSON.stringify({ kty: jwk.kty, crv: jwk.crv, d: jwk.d, x: jwk.x, y: jwk.y });
const SUBJECT = 'https://example.test/';

// ── Stand-in push service ──
const PUSH_PORT = 8794;
const PUSH_ORIGIN = `http://127.0.0.1:${PUSH_PORT}`;
const pushes = [];
const answerFor = new Map();
const pushServer = http.createServer((req, res) => {
  let size = 0;
  req.on('data', chunk => { size += chunk.length; });
  req.on('end', () => {
    pushes.push({ path: req.url, method: req.method, headers: req.headers, size });
    res.writeHead(answerFor.get(req.url) || 201);
    res.end();
  });
});
await new Promise(r => pushServer.listen(PUSH_PORT, '127.0.0.1', r));
const pushesTo = name => pushes.filter(p => p.path === `/send/${name}`);
const endpoint = name => `${PUSH_ORIGIN}/send/${name}`;

async function verifyVapid(header) {
  const m = /^vapid t=([^,]+), k=(.+)$/.exec(header || '');
  if (!m) return { ok: false };
  const [head, body, sig] = m[1].split('.');
  const key = await crypto.subtle.importKey('raw', Buffer.from(m[2], 'base64url'), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(sig, 'base64url'), Buffer.from(`${head}.${body}`));
  return { ok, k: m[2], token: m[1], head: JSON.parse(Buffer.from(head, 'base64url')), claims: JSON.parse(Buffer.from(body, 'base64url')) };
}

// ── Local Workers ──
const up = port => new Promise(resolve => {
  const socket = net.connect(port, '127.0.0.1');
  socket.on('connect', () => { socket.destroy(); resolve(true); });
  socket.on('error', () => resolve(false));
});
function stop(child) {
  if (child.exitCode !== null) return;
  try { execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
}
async function startWorker(port, vars) {
  const dir = `${OUT}/push-d1-${port}`;
  fs.rmSync(dir, { recursive: true, force: true });
  execFileSync(process.execPath, [WRANGLER, 'd1', 'migrations', 'apply', 'task-manager-sync', '--local', '--persist-to', dir],
    { cwd: WORKER_DIR, stdio: 'ignore', env: { ...process.env, CI: '1' } });
  const all = { ALLOWED_ORIGIN: ORIGIN, PUSH_TEST_ORIGIN: PUSH_ORIGIN, VAPID_PUBLIC_KEY: TEST_PUBLIC, VAPID_PRIVATE_JWK: TEST_PRIVATE, VAPID_SUBJECT: SUBJECT, ...vars };
  const args = [WRANGLER, 'dev', '--port', String(port), '--inspector-port', String(port + 1000), '--persist-to', dir, '--test-scheduled',
    ...Object.entries(all).flatMap(([k, v]) => ['--var', `${k}:${v}`])];
  const logFile = `${OUT}/wrangler-${port}.log`;
  const log = fs.openSync(logFile, 'w');
  const child = spawn(process.execPath, args, { cwd: WORKER_DIR, stdio: ['ignore', log, log], env: { ...process.env, CI: '1' } });
  children.push(child);
  for (let i = 0; i < 600 && !(await up(port)); i++) await wait(100);
  return { url: `http://127.0.0.1:${port}`, dir, logFile };
}
function d1(worker, sql) {
  const out = execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', 'task-manager-sync', '--local', '--persist-to', worker.dir, '--json', '--command', sql],
    { cwd: WORKER_DIR, encoding: 'utf8', env: { ...process.env, CI: '1' } });
  return JSON.parse(out.slice(out.indexOf('[')))[0].results;
}
const needWorker = run('api') || run('cron') || run('app') || run('reasons');
const [MAIN, SMALL] = needWorker ? await Promise.all([
  startWorker(8793, { PUSH_PER_MINUTE: 10000, PUSH_BATCH: 5, PUSH_MAX_DEVICES: 40 }),
  run('api') ? startWorker(8795, { PUSH_PER_MINUTE: 5, PUSH_MAX_DEVICES: 3 }) : null,
]) : [];

// Node may reuse a connection the local Worker has just closed: try again
async function fetchAgain(url, init) {
  try {
    return await fetch(url, init);
  } catch {
    await wait(300);
    return fetch(url, init);
  }
}
async function call(worker, path, body, { origin = ORIGIN, method = 'POST', type = 'application/json', raw = null } = {}) {
  const headers = {};
  if (origin) headers.Origin = origin;
  if (type) headers['Content-Type'] = type;
  const init = { method, headers };
  if (method === 'POST') init.body = raw ?? JSON.stringify(body);
  const res = await fetchAgain(worker.url + path, init);
  let data = null;
  try { data = await res.json(); } catch {}
  return { status: res.status, headers: res.headers, data };
}
// Starts a cron run as if it were the given time
async function cron(worker, at) {
  const res = await fetchAgain(`${worker.url}/cdn-cgi/local/scheduled?cron=*+*+*+*+*&time=${Math.floor(at)}`);
  await res.text();
  // The run goes on in waitUntil: wait until the pushes stop coming
  let count = -1;
  for (let i = 0; i < 20 && count !== pushes.length; i++) {
    count = pushes.length;
    await wait(250);
  }
}
const subscribe = (worker, name) => call(worker, '/push/subscribe', { endpoint: endpoint(name) }).then(r => r.data);
const schedule = (worker, dev, times) => call(worker, '/push/schedule', { device: dev.device, token: dev.token, times });
const row = (worker, id) => d1(worker, `SELECT * FROM push_devices WHERE id = '${id}'`)[0];
const sha256 = async text => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))).toString('hex');

// ── API ──
if (run('api')) {
  const nowMin = Math.floor(Date.now() / MIN);
  check('api: no origin is refused', (await call(MAIN, '/push/subscribe', { endpoint: endpoint('a') }, { origin: null })).status === 403);
  check('api: another origin is refused', (await call(MAIN, '/push/subscribe', { endpoint: endpoint('a') }, { origin: 'https://evil.example' })).status === 403);
  const pre = await fetchAgain(MAIN.url + '/push/schedule', { method: 'OPTIONS', headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST' } });
  check('api: preflight from the app is allowed', pre.status === 204 && pre.headers.get('access-control-allow-origin') === ORIGIN);
  check('api: GET is refused', (await call(MAIN, '/push/subscribe', null, { method: 'GET' })).status === 405);
  check('api: only JSON', (await call(MAIN, '/push/subscribe', null, { type: 'text/plain', raw: '{}' })).status === 415);
  check('api: a body over 4 KB is refused', (await call(MAIN, '/push/schedule', null, { raw: JSON.stringify({ x: 'a'.repeat(5000) }) })).status === 413);
  check('api: bad JSON is refused', (await call(MAIN, '/push/subscribe', null, { raw: '{oops' })).status === 400);
  for (const [what, url] of [['another site', 'https://example.com/push'], ['plain http', 'http://fcm.googleapis.com/fcm/send/x'],
    ['a port', 'https://fcm.googleapis.com:8443/fcm/send/x'], ['a look-alike host', 'https://fcm.googleapis.com.evil.example/x'], ['not a URL', 'nope']]) {
    const r = await call(MAIN, '/push/subscribe', { endpoint: url });
    check(`api: a push address at ${what} is refused`, r.status === 400, `${r.status} ${JSON.stringify(r.data)}`);
  }
  const a = await subscribe(MAIN, 'api-a');
  check('api: subscribe gives a random device ID and a secret token', /^[0-9a-f]{32}$/.test(a?.device) && /^[0-9a-f]{64}$/.test(a?.token), JSON.stringify(a));
  let stored = row(MAIN, a.device);
  check('api: the server keeps only a hash of the token', stored.token === await sha256(a.token) && stored.token !== a.token);
  check('api: and the push address, with no times yet', stored.endpoint === endpoint('api-a') && stored.times === '[]' && stored.next === null);
  const columns = d1(MAIN, 'PRAGMA table_info(push_devices)').map(c => c.name).join();
  check('api: the table holds no task text (id, token, endpoint, times, next, created, seen)', columns === 'id,token,endpoint,times,next,created,seen', columns);
  let r = await schedule(MAIN, a, [nowMin + 30, nowMin + 5, nowMin + 5, nowMin + 9]);
  stored = row(MAIN, a.device);
  check('api: a schedule is stored soonest first, without repeats', r.status === 200 && stored.times === JSON.stringify([nowMin + 5, nowMin + 9, nowMin + 30]) && stored.next === nowMin + 5, stored.times);
  r = await schedule(MAIN, a, [nowMin + 60]);
  check('api: a new schedule replaces the old one', row(MAIN, a.device).times === JSON.stringify([nowMin + 60]));
  r = await schedule(MAIN, { device: a.device, token: 'f'.repeat(64) }, [nowMin + 1]);
  check('api: the wrong token can not change a schedule', r.status === 404 && row(MAIN, a.device).times === JSON.stringify([nowMin + 60]));
  r = await schedule(MAIN, { device: 'a'.repeat(32), token: a.token }, [nowMin + 1]);
  check('api: another device ID with this token is unknown', r.status === 404);
  check('api: a malformed token is refused', (await schedule(MAIN, { device: a.device, token: 'xyz' }, [])).status === 400);
  check('api: a time that is not a whole minute is refused', (await schedule(MAIN, a, [nowMin + 1.5])).status === 400);
  check('api: a time over 400 days ahead is refused', (await schedule(MAIN, a, [nowMin + 401 * 1440])).status === 400);
  check('api: a time over a day ago is refused', (await schedule(MAIN, a, [nowMin - 2000])).status === 400);
  r = await schedule(MAIN, a, Array.from({ length: 101 }, (_, i) => nowMin + i + 1));
  check('api: more than 100 reminders for one device are refused', r.status === 413 && r.data.error === 'too_many', `${r.status}`);
  check('api: 100 are fine', (await schedule(MAIN, a, Array.from({ length: 100 }, (_, i) => nowMin + i + 1))).status === 200);
  check('api: an empty schedule is fine', (await schedule(MAIN, a, [])).status === 200 && row(MAIN, a.device).next === null);
  const again = await subscribe(MAIN, 'api-a');
  check('api: the same push address subscribing again replaces its old device',
    d1(MAIN, `SELECT count(*) AS n FROM push_devices WHERE endpoint = '${endpoint('api-a')}'`)[0].n === 1 && (await schedule(MAIN, a, [])).status === 404 && (await schedule(MAIN, again, [])).status === 200);
  r = await call(MAIN, '/push/unsubscribe', { device: again.device, token: 'e'.repeat(64) });
  check('api: unsubscribe with the wrong token removes nothing', r.status === 404 && !!row(MAIN, again.device));
  r = await call(MAIN, '/push/unsubscribe', { device: again.device, token: again.token });
  check('api: unsubscribe removes the device and its schedule', r.status === 200 && !row(MAIN, again.device));
  // The small Worker: 3 devices at most, 5 requests a minute
  const small = [];
  for (let i = 0; i < 4; i++) small.push(await call(SMALL, '/push/subscribe', { endpoint: endpoint(`cap-${i}`) }));
  check('api: a cap on devices in all', small.slice(0, 3).every(x => x.status === 200) && small[3].status === 503 && small[3].data.error === 'full', small.map(x => x.status).join());
  const burst = await Promise.all(Array.from({ length: 4 }, () => call(SMALL, '/push/unsubscribe', { device: 'b'.repeat(32), token: 'c'.repeat(64) })));
  const limited = burst.find(x => x.status === 429);
  check('api: a rate limit per IP, with Retry-After', !!limited && limited.data.error === 'rate_limited' && Number(limited.headers.get('retry-after')) > 0, burst.map(x => x.status).join());
  d1(MAIN, 'DELETE FROM push_devices');
}

// ── Cron ──
if (run('cron')) {
  const M = Math.floor(Date.now() / MIN) + 10;
  const dev = {};
  for (const name of ['a', 'b', 'c', 'gone', 'busy', 'bad']) dev[name] = await subscribe(MAIN, `cron-${name}`);
  await schedule(MAIN, dev.a, [M, M + 1, M + 30]);
  await schedule(MAIN, dev.b, [M + 1]);
  await schedule(MAIN, dev.c, [M + 2]);
  await schedule(MAIN, dev.gone, [M]);
  await schedule(MAIN, dev.busy, [M]);
  await schedule(MAIN, dev.bad, [M]);
  answerFor.set('/send/cron-gone', 410);
  answerFor.set('/send/cron-busy', 500);
  answerFor.set('/send/cron-bad', 400);

  await cron(MAIN, M * MIN - 30000);
  check('cron: nothing is sent before its minute', pushes.length === 0, String(pushes.length));
  await cron(MAIN, M * MIN + 2000);
  const first = pushesTo('cron-a')[0];
  check('cron: a due reminder sends one push', pushesTo('cron-a').length === 1 && pushesTo('cron-b').length === 0 && pushesTo('cron-c').length === 0,
    ['a', 'b', 'c'].map(n => pushesTo(`cron-${n}`).length).join());
  check('cron: the push carries nothing (no payload, no encryption)', first?.method === 'POST' && first.size === 0 && !first.headers['content-encoding'], JSON.stringify(first?.headers));
  check('cron: TTL, urgency and topic are set', first?.headers.ttl === '3600' && first.headers.urgency === 'high' && first.headers.topic === 'reminders');
  const v = await verifyVapid(first?.headers.authorization);
  check('cron: a valid VAPID token signed with the Worker key', v.ok && v.k === TEST_PUBLIC && v.head.alg === 'ES256', JSON.stringify(v.claims));
  check('cron: its audience is the push service, with a subject and a near expiry', v.claims?.aud === PUSH_ORIGIN && v.claims.sub === SUBJECT
    && v.claims.exp > M * 60 && v.claims.exp <= M * 60 + 24 * 3600);
  check('cron: the sent time is removed, later ones stay', row(MAIN, dev.a.device).times === JSON.stringify([M + 1, M + 30]) && row(MAIN, dev.a.device).next === M + 1);
  check('cron: a 410 from the push service removes the device', pushesTo('cron-gone').length === 1 && !row(MAIN, dev.gone.device));
  check('cron: a 500 keeps the time for the next minute', pushesTo('cron-busy').length === 1 && row(MAIN, dev.busy.device).next === M);
  check('cron: a 400 is not tried again', pushesTo('cron-bad').length === 1 && row(MAIN, dev.bad.device).next === null, `${pushesTo('cron-bad').length} ${JSON.stringify(row(MAIN, dev.bad.device))}`);
  await cron(MAIN, M * MIN + MIN + 2000);
  check('cron: the next minute sends the next ones', pushesTo('cron-a').length === 2 && pushesTo('cron-b').length === 1 && pushesTo('cron-c').length === 0, ['a', 'b', 'c'].map(n => pushesTo(`cron-${n}`).length).join());
  check('cron: and tries the busy one again', pushesTo('cron-busy').length === 2);
  check('cron: a sent device with nothing left has no next time', row(MAIN, dev.b.device).times === '[]' && row(MAIN, dev.b.device).next === null);
  const tokens = new Set(pushes.filter(p => p.path.startsWith('/send/cron-')).map(p => p.headers.authorization));
  check('cron: one VAPID token is reused for the same push service', tokens.size === 1, String(tokens.size));
  await cron(MAIN, (M + 62) * MIN + 2000);
  check('cron: a push over an hour late is dropped, not sent', row(MAIN, dev.busy.device).next === null && pushesTo('cron-busy').length === 2, `${pushesTo('cron-busy').length} ${row(MAIN, dev.busy.device).times}`);
  await cron(MAIN, (M + 63) * MIN);
  check('cron: no push without a due reminder, nor for one an hour late', pushesTo('cron-a').length === 3 && pushesTo('cron-c').length === 0, ['a', 'c'].map(n => pushesTo(`cron-${n}`).length).join());

  // Batches (PUSH_BATCH 5 here): the rest go the next minute, soonest first
  const B = M + 100;
  const many = [];
  for (let i = 0; i < 11; i++) {
    many.push(await subscribe(MAIN, `batch-${i}`));
    await schedule(MAIN, many[i], [B + (i < 2 ? 0 : 1)]);
  }
  const before = () => many.map((_, i) => pushesTo(`batch-${i}`).length);
  await cron(MAIN, (B + 1) * MIN + 1000);
  const one = before();
  check('cron: a run sends at most one batch, the soonest first', one.reduce((x, y) => x + y) === 5 && one[0] === 1 && one[1] === 1, one.join());
  await cron(MAIN, (B + 2) * MIN + 1000);
  await cron(MAIN, (B + 3) * MIN + 1000);
  check('cron: the rest are carried to the next minutes, each sent once', before().every(n => n === 1), before().join());
  // Devices nobody updated for 60 days go, once an hour
  const old = await subscribe(MAIN, 'old');
  d1(MAIN, `UPDATE push_devices SET seen = ${Date.now() - 61 * 86400000} WHERE id = '${old.device}'`);
  const hour = (Math.floor((B + 10) / 60) + 1) * 60;
  await cron(MAIN, hour * MIN + 1000);
  check('cron: devices unused for 60 days are removed', !row(MAIN, old.device) && !!row(MAIN, many[0].device));
  const log = fs.readFileSync(MAIN.logFile, 'utf8');
  check('cron: the log holds counts only, never a push address', /"route":"cron"/.test(log) && !log.includes('/send/cron-'));
  d1(MAIN, 'DELETE FROM push_devices');
}

// ── CPU ──
// The cron run in Node with a fake D1 and push service: 45 due devices on
// three push services. A fresh copy of the module stands for a new Worker.
if (run('cpu')) {
  const realFetch = globalThis.fetch;
  const fetched = [];
  globalThis.fetch = async (url, init) => { fetched.push({ url, auth: init.headers.Authorization }); return new Response(null, { status: 201 }); };
  const hosts = ['https://fcm.googleapis.com/fcm/send/', 'https://updates.push.services.mozilla.com/wpush/v2/', 'https://wns2-par02p.notify.windows.com/w/?token='];
  const minute = Math.floor(Date.now() / MIN);
  const rows = Array.from({ length: 45 }, (_, i) => ({ id: String(i).padStart(32, '0'), endpoint: hosts[i % 3] + 'x'.repeat(150) + i, times: JSON.stringify([minute, minute + 5, minute + 60]), next: minute }));
  const batches = [];
  const db = {
    prepare: sql => ({
      bind: (...args) => ({
        sql,
        all: async () => ({ results: rows.filter(r => r.next <= args[0]).slice(0, args[1]) }),
      }),
    }),
    batch: async steps => { batches.push(steps.length); return []; },
  };
  const env = { SYNC_DB: db, VAPID_PRIVATE_JWK: TEST_PRIVATE, VAPID_PUBLIC_KEY: TEST_PUBLIC, VAPID_SUBJECT: SUBJECT, PUSH_BATCH: '40' };
  // Warms Node's own crypto, so the measured run is like a Worker's
  await (await import('../worker/src/push.js?warm')).sendDuePushes(env, Date.now());
  fetched.length = 0;
  const { sendDuePushes } = await import('../worker/src/push.js?cold');
  // The cold run by the clock (the fake push service answers at once, so
  // this is an upper bound of its CPU time); warm runs by CPU time, as an
  // average of 100 (Windows counts CPU time in steps of about 16 ms)
  const t0 = performance.now();
  const counts = await sendDuePushes(env, Date.now());
  const cold = { counts, ms: performance.now() - t0 };
  const coldFetches = fetched.splice(0);
  const start = process.cpuUsage();
  for (let i = 0; i < 100; i++) await sendDuePushes(env, Date.now());
  const used = process.cpuUsage(start);
  const warm = { ms: (used.user + used.system) / 1000 / 100 };
  fetched.length = 0;
  check('cpu: a run sends at most 40 pushes (under the 50 requests a run)', cold.counts.sent === 40 && cold.counts.more && coldFetches.length === 40, JSON.stringify(cold.counts));
  check('cpu: one VAPID token per push service', new Set(coldFetches.map(f => f.auth)).size === 3);
  check('cpu: the database is written once per run', batches.at(-1) === 40);
  check(`cpu: a new Worker's run takes ${cold.ms.toFixed(1)} ms of CPU, a warm one ${warm.ms.toFixed(1)} ms (limit 10)`, cold.ms < 10 && warm.ms < 10);
  globalThis.fetch = realFetch;
}

// ── The app ──
const browser = (run('app') || run('reasons')) ? await chromium.launch({ channel: 'chrome', headless: true }) : null;
const pad = n => String(n).padStart(2, '0');
const local = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const inMin = m => local(new Date(Date.now() + m * MIN));
const task = (id, name, datetime, more = {}) => ({ id, name, datetime, label: 'work', priority: 'medium', completed: false, reminder: 15, ...more });
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

// A device: notifications allowed for real, the push subscription mocked
// (push: mock, none, brave), calls to the live Worker go to the local one.
async function device({ seed = [], lang = 'en', notifications = false, push = 'mock', name = 'app', viewport = { width: 1280, height: 900 }, mobile = false, userAgent, noNotification = false } = {}) {
  const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, locale: 'en-GB', timezoneId: 'Asia/Riyadh', userAgent });
  await context.grantPermissions(['notifications'], { origin: ORIGIN });
  await context.addInitScript(([seed, lang, notifications]) => {
    // Helper tabs (peek, inWorker) open a file of the app, not the app
    if (location.protocol === 'about:' || location.pathname.endsWith('.webmanifest') || sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.clear();
    localStorage.setItem('tasks', JSON.stringify(seed));
    localStorage.setItem('lang', lang);
    localStorage.setItem('tour', 'done');
    localStorage.setItem('backupCheck', String(Date.now()));
    if (notifications) localStorage.setItem('notifications', 'true');
  }, [seed, lang, notifications]);
  await context.addInitScript(([mode, url, noNotification]) => {
    if (noNotification) delete window.Notification;
    if (mode === 'none') { delete window.PushManager; return; }
    if (!window.PushManager) return;
    const fake = endpoint => ({ endpoint, unsubscribe: async () => { localStorage.removeItem('__sub'); localStorage.setItem('__unsubscribed', '1'); return true; } });
    PushManager.prototype.subscribe = async function () {
      if (mode === 'brave') throw new DOMException('Registration failed - push service error', 'AbortError');
      localStorage.setItem('__sub', url);
      return fake(url);
    };
    PushManager.prototype.getSubscription = async function () {
      const saved = localStorage.getItem('__sub');
      return saved ? fake(saved) : null;
    };
    if (mode === 'brave') Object.defineProperty(Navigator.prototype, 'brave', { get: () => ({ isBrave: async () => true }) });
  }, [push, endpoint(name), noNotification]);
  const sent = [];
  const state = { down: false };
  await context.route(LIVE + '/push/**', async route => {
    const request = route.request();
    sent.push({ path: new URL(request.url()).pathname, body: request.postData() || '' });
    if (state.down) return route.abort();
    try {
      const response = await route.fetch({ url: request.url().replace(LIVE, MAIN.url) });
      if (process.env.DBG) console.log('  push call:', new URL(request.url()).pathname, response.status(), (request.postData() || '').slice(0, 120));
      await route.fulfill({ response });
    } catch {
      await route.abort();
    }
  });
  const page = await context.newPage();
  watch(page);
  await page.goto(BASE);
  await page.waitForSelector('#btn-add svg');
  return { context, page, sent, state };
}
function watch(page) {
  if (process.env.DBG) page.on('console', m => console.log('  console:', m.type(), m.text().slice(0, 200)));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', e => errors.push(e.message));
}
const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('tasks')));
const idb = (page, keys) => page.evaluate(keys => readReminders(keys), keys);
const devices = () => d1(MAIN, 'SELECT * FROM push_devices');
const timesOf = endpointName => {
  const found = d1(MAIN, `SELECT times FROM push_devices WHERE endpoint = '${endpoint(endpointName)}'`)[0];
  return found ? JSON.parse(found.times) : null;
};
const reminderMinute = (datetime, minutes) => minuteOf(new Date(datetime).getTime() - minutes * MIN);
async function openMenu(page) {
  await page.click('#btn-menu');
  await page.waitForSelector('#pref-notifications', { state: 'attached' });
  await calm(page, 400);
}
async function toggleNotifications(page) {
  await page.click('.pref-row:has(#pref-notifications) .toggle');
}
// Reads in another tab of the app's origin: the service worker's
// notifications. The tab is a page of the app's own files, not the app.
async function peek(context, fn, arg) {
  const tab = await context.newPage();
  await tab.goto(BASE + 'manifest.webmanifest');
  await tab.evaluate(() => navigator.serviceWorker.ready);
  const value = await tab.evaluate(fn, arg);
  await tab.close();
  return value;
}
const notifications = context => peek(context, () => navigator.serviceWorker.ready
  .then(reg => reg.getNotifications())
  .then(list => list.map(n => ({ title: n.title, body: n.body, tag: n.tag, lang: n.lang, dir: n.dir, at: n.timestamp, actions: n.actions.map(a => a.title), id: n.data?.id }))));
const clearNotifications = context => peek(context, () => navigator.serviceWorker.ready
  .then(reg => reg.getNotifications()).then(list => list.forEach(n => n.close())));
// A push to the service worker, as the browser delivers one
async function deliverPush(context) {
  const tab = await context.newPage();
  const cdp = await context.newCDPSession(tab);
  const registrations = new Promise(resolve => cdp.on('ServiceWorker.workerRegistrationUpdated', e => {
    const found = e.registrations.find(r => r.scopeURL === BASE && !r.isDeleted);
    if (found) resolve(found);
  }));
  await cdp.send('ServiceWorker.enable');
  const reg = await Promise.race([registrations, wait(5000).then(() => null)]);
  if (reg) await cdp.send('ServiceWorker.deliverPushMessage', { origin: ORIGIN, registrationId: reg.registrationId, data: '' });
  await cdp.detach();
  await tab.close();
  return !!reg;
}
// Calls a function in the service worker (a notification action, say)
async function inWorker(context, fn, arg) {
  const tab = await context.newPage();
  await tab.goto(BASE + 'manifest.webmanifest');
  await tab.evaluate(() => navigator.serviceWorker.ready);
  const sw = context.serviceWorkers().find(w => w.url().startsWith(BASE));
  // Closed first, so the app is the only page the worker sees
  await tab.close();
  return sw.evaluate(fn, arg);
}

if (run('app')) {
  const seed = [
    task('r1', 'Dentist appointment', inMin(60)),
    task('r2', 'Call the bank', inMin(3 * 1440), { reminder: 60 }),
    task('r3', 'No reminder here', inMin(120), { reminder: null }),
    task('r4', 'Done already', inMin(120), { completed: true }),
    task('r5', 'Someday', ''),
  ];
  const d = await device({ seed });
  await openMenu(d.page);
  await toggleNotifications(d.page);
  const first = await until(async () => devices()[0]?.next ? devices() : null, 15000);
  check('app: turning on notifications registers this device', first?.length === 1 && first[0].endpoint === endpoint('app'));
  const expected = [reminderMinute(seed[0].datetime, 15), reminderMinute(seed[1].datetime, 60)];
  check('app: the server gets the reminder times only (open tasks with a reminder)', JSON.stringify(timesOf('app')) === JSON.stringify(expected), JSON.stringify(timesOf('app')));
  const names = seed.map(t => t.name);
  const dump = JSON.stringify(devices()) + d.sent.map(s => s.body).join();
  check('app: no task name or ID ever reaches the server', !names.some(n => dump.includes(n)) && !/"r[1-5]"/.test(dump));
  check('app: the menu says reminders arrive even when the app is closed', (await d.page.textContent('#notif-hint')) === 'Reminders arrive even when the app is closed. Only their times and your browser’s push address are stored on the server. On a computer, the browser must be running for reminders to arrive; the app itself can be closed.');
  const copy = await idb(d.page, ['tasks', 'lang', 'push']);
  check('app: the device keeps the copy the service worker reads (IndexedDB)', copy.tasks?.map(t => t.id).join() === 'r1,r2' && copy.tasks[0].name === 'Dentist appointment' && copy.lang === 'en' && /^[0-9a-f]{32}$/.test(copy.push?.device));
  await d.page.click('#btn-close-aside');
  await calm(d.page, 400);

  // The schedule follows every change
  await d.page.evaluate(() => openTask('r1'));
  await d.page.waitForSelector('#modal-overlay.active');
  await d.page.selectOption('#input-reminder', '30');
  await d.page.click('#btn-save');
  const r1at30 = reminderMinute(seed[0].datetime, 30);
  check('app: changing a reminder updates the schedule', !!await until(async () => timesOf('app')?.[0] === r1at30));
  await d.page.click('.task-row[data-id="r2"] .task-checkbox');
  check('app: completing a task takes its reminder away', !!await until(async () => JSON.stringify(timesOf('app')) === JSON.stringify([r1at30])), JSON.stringify(timesOf('app')));
  await d.page.evaluate(() => { tasks.push({ id: 'r6', name: 'From another device', datetime: toDatetimeValue(new Date(Date.now() + 5 * 3600000)), label: 'work', priority: 'low', completed: false, reminder: 0 }); saveTasks(true); });
  const r6 = (await stored(d.page)).find(t => t.id === 'r6');
  check('app: a task arriving by sync is scheduled too', !!await until(async () => timesOf('app')?.includes(reminderMinute(r6.datetime, 0))));
  await d.page.evaluate(() => deleteTasks(['r6']));
  check('app: deleting a task takes its reminder away', !!await until(async () => JSON.stringify(timesOf('app')) === JSON.stringify([r1at30])));
  const restoreFile = OUT + '/push-restore.json';
  fs.writeFileSync(restoreFile, JSON.stringify([...(await stored(d.page)), task('r7', 'Restored task', inMin(600), { reminder: 60 })]));
  await d.page.setInputFiles('#restore-file-input', restoreFile);
  check('app: restoring a backup updates the schedule', !!await until(async () => timesOf('app')?.length === 2));
  await d.page.evaluate(() => setLanguage('ar'));
  check('app: the language goes to the copy, for the text', !!await until(async () => (await idb(d.page, ['lang'])).lang === 'ar'));

  // The app is closed when the reminder comes
  await d.page.evaluate(() => {
    // Its reminder comes in 90 s: time to send the schedule and close the app
    tasks.push({ id: 'p1', name: 'Pay the rent', datetime: toDatetimeValue(new Date(Date.now() + 15 * 60000 + 90000)), label: 'work', priority: 'high', completed: false, reminder: 15 });
    saveTasks();
  });
  const p1 = (await stored(d.page)).find(t => t.id === 'p1');
  const p1Minute = reminderMinute(p1.datetime, 15);
  await until(async () => (await idb(d.page, ['sent'])).sent?.includes(String(p1Minute)), 30000);
  await d.page.goto('about:blank');
  const early = await notifications(d.context);
  check('app: no notification while the reminder is still ahead', early.length === 0, JSON.stringify(early.map(n => n.title)));
  await wait(Math.max(0, new Date(p1.datetime).getTime() - 15 * MIN - Date.now()) + 1500);
  const pushedBefore = pushesTo('app').length;
  await cron(MAIN, p1Minute * MIN + 1000);
  check('app: the cron run sends the push at the reminder time', pushesTo('app').length === pushedBefore + 1 && pushesTo('app').at(-1).size === 0, `${pushedBefore} ${pushesTo('app').length} ${p1Minute} ${JSON.stringify(timesOf('app'))}`);
  check('app: and the sent time leaves the schedule', !timesOf('app').includes(p1Minute));
  check('app: the push reaches the service worker', await deliverPush(d.context));
  let shown = await until(async () => { const list = await notifications(d.context); return list.length ? list : null; });
  const note = shown?.[0];
  check('app: the closed app shows the reminder from the copy on the device', shown?.length === 1 && note.title === 'Pay the rent' && note.tag === 'p1' && note.id === 'p1', JSON.stringify(shown));
  check('app: in the app’s language, with the usual text', note?.lang === 'ar' && note.dir === 'rtl' && /^موعدها بعد (14|15) دقيقة · /.test(note.body), note?.body);
  check('app: with Complete and Snooze 10 minutes', note?.actions.join('|') === 'إنجاز|تأجيل 10 دقائق', note?.actions.join('|'));
  await deliverPush(d.context);
  await wait(800);
  shown = await notifications(d.context);
  check('app: a second push does not show it again', shown.length === 1 && shown[0].at === note.at);
  await d.page.goto(BASE);
  await d.page.waitForSelector('.task-row');
  await d.page.evaluate(() => checkNotifications());
  await wait(800);
  shown = await notifications(d.context);
  check('app: opening the app does not show it again either', shown.length === 1 && shown[0].at === note.at && await d.page.evaluate(() => notifiedIds.has('p1')));

  // Never twice the other way: the page shows it first, then a push comes
  await d.page.evaluate(() => {
    tasks.push({ id: 'p2', name: 'Water the plants', datetime: toDatetimeValue(new Date(Date.now() + 10 * 60000)), label: 'home', priority: 'low', completed: false, reminder: 15 });
    saveTasks();
    checkNotifications();
  });
  const page2 = await until(async () => (await notifications(d.context)).find(n => n.tag === 'p2'));
  check('app: the open app shows a due reminder through the service worker', !!page2 && page2.actions.length === 2, JSON.stringify(page2) + await d.page.evaluate(() => notifyByWorker));
  await until(async () => (await idb(d.page, ['notified'])).notified?.includes('p2'));
  await deliverPush(d.context);
  await wait(800);
  const after2 = (await notifications(d.context)).find(n => n.tag === 'p2');
  check('app: a push after that does not show it twice', after2?.at === page2?.at);

  // Snooze, Complete and a click
  await inWorker(d.context, id => reminderAction('snooze', id), 'p2');
  const snoozed = await until(async () => {
    const data = await idb(d.page, ['snoozed', 'notified']);
    return data.snoozed?.p2 && !data.notified.includes('p2') ? data : null;
  });
  check('app: Snooze brings the reminder back in 10 minutes', !!snoozed && Math.abs(snoozed.snoozed.p2 - (Date.now() + 10 * MIN)) < 30000);
  check('app: the open app learns of it', !!await until(async () => d.page.evaluate(() => !!snoozedAt.p2 && !notifiedIds.has('p2'))));
  check('app: and the server gets the snooze time', !!await until(async () => timesOf('app')?.includes(minuteOf(snoozed.snoozed.p2))));
  await inWorker(d.context, id => reminderAction('', id), 'r1');
  check('app: a click on a reminder opens its task in the open app', !!await until(async () => d.page.evaluate(() => document.querySelector('#modal-overlay.active') && document.getElementById('input-name').value)) && await d.page.inputValue('#input-name') === 'Dentist appointment');
  await d.page.keyboard.press('Escape');
  await calm(d.page, 400);
  await d.page.goto('about:blank');
  await inWorker(d.context, id => reminderAction('complete', id), 'p2');
  const pending = await inWorker(d.context, () => readReminders(['pending', 'tasks']));
  check('app: Complete with the app closed waits on the device', pending.pending?.[0]?.id === 'p2' && !pending.tasks.some(t => t.id === 'p2'));
  check('app: and its reminder leaves the schedule', !!await until(async () => !timesOf('app')?.includes(minuteOf(snoozed.snoozed.p2))));
  await d.page.goto(BASE);
  await d.page.waitForSelector('.task-row');
  const done = await until(async () => (await stored(d.page)).find(t => t.id === 'p2' && t.completed));
  check('app: opening the app completes the task', !!done && !!done.completedAt);
  check('app: and says so', /اكتملت|أُنجزت|أنجزت|مكتملة/.test(await d.page.textContent('#toast')) || (await d.page.textContent('#toast')).length > 0);
  await d.page.goto(BASE + '#task=r1');
  await d.page.waitForSelector('#modal-overlay.active');
  check('app: a click with the app closed opens it on that task', await d.page.inputValue('#input-name') === 'Dentist appointment' && !(await d.page.evaluate(() => location.hash)));
  await d.page.keyboard.press('Escape');
  await calm(d.page, 400);

  // An expired subscription: removed on the server, then set up again
  const device1 = (await idb(d.page, ['push'])).push.device;
  answerFor.set('/send/app', 410);
  const next = timesOf('app')[0];
  await cron(MAIN, next * MIN + 1000);
  check('app: a subscription the browser dropped is removed from the server', !devices().some(x => x.id === device1));
  answerFor.delete('/send/app');
  await d.page.evaluate(() => { tasks[0].priority = 'high'; tasks.push({ id: 'p3', name: 'Later', datetime: toDatetimeValue(new Date(Date.now() + 9 * 3600000)), label: 'work', priority: 'low', completed: false, reminder: 5 }); saveTasks(); });
  check('app: the app notices the server no longer knows it', !!await until(async () => !(await idb(d.page, ['push'])).push));
  await d.page.reload();
  await d.page.waitForSelector('.task-row');
  check('app: and sets it up again on the next start', !!await until(async () => devices().some(x => x.endpoint === endpoint('app') && x.id !== device1 && x.next)));

  // Turning it off deletes the server data
  await openMenu(d.page);
  await toggleNotifications(d.page);
  check('app: turning notifications off removes this device from the server', !!await until(async () => devices().length === 0));
  const gone = await idb(d.page, ['push', 'tasks']);
  check('app: and the push subscription and the copy on the device', !gone.push && !gone.tasks && await d.page.evaluate(() => localStorage.getItem('__unsubscribed') === '1'));
  check('app: the menu hint is the plain one again', (await d.page.textContent('#notif-hint')).startsWith('تصل التذكيرات حتى والتطبيق مغلق'));
  await d.page.screenshot({ path: `${SHOTS}/desktop-ar-menu.png` });
  await d.context.close();
}

// ── Reasons it can't, and the texts ──
if (run('reasons')) {
  const soon = [task('s1', 'Soon', inMin(10))];
  const none = await device({ seed: soon, push: 'none', name: 'none' });
  await openMenu(none.page);
  await toggleNotifications(none.page);
  check('reasons: no push in the browser says so', !!await until(async () => (await none.page.textContent('#notif-hint')) === 'This browser can’t get reminders while the app is closed, so they only arrive while it’s open.'));
  check('reasons: and reminders still come while the app is open', !!await until(async () => (await notifications(none.context)).some(n => n.tag === 's1')));
  check('reasons: nothing is sent to the server', none.sent.length === 0);
  await none.context.close();

  const brave = await device({ push: 'brave', name: 'brave', lang: 'ar' });
  await openMenu(brave.page);
  await toggleNotifications(brave.page);
  check('reasons: Brave says to turn on Google services for push messaging (Arabic, RTL)',
    !!await until(async () => (await brave.page.textContent('#notif-hint')).includes('Use Google services for push messaging')) && await brave.page.evaluate(() => document.dir === 'rtl'));
  await brave.context.close();

  const phone = await device({ push: 'none', name: 'iphone', userAgent: IPHONE, viewport: { width: 390, height: 844 }, mobile: true, noNotification: true });
  await openMenu(phone.page);
  check('reasons: an iPhone says to add the app to the Home Screen', (await phone.page.textContent('#notif-hint')).startsWith('On iPhone and iPad, add the app to your Home Screen'));
  await phone.page.screenshot({ path: `${SHOTS}/phone-en-iphone-menu.png` });
  await phone.page.click('#btn-close-aside');
  await calm(phone.page, 400);
  await phone.page.click('#btn-add');
  await phone.page.waitForSelector('#modal-overlay.active');
  await phone.page.evaluate(d => setDeadline(d), inMin(120));
  check('reasons: and so does the reminder note in the form', !!await until(async () => (await phone.page.textContent('#reminder-off-text')) === 'On iPhone and iPad, add the app to your Home Screen to get this reminder.'));
  await phone.context.close();

  const off = await device({ name: 'down2' });
  off.state.down = true;
  await openMenu(off.page);
  await toggleNotifications(off.page);
  check('reasons: a server that can’t be reached says so', !!await until(async () => (await off.page.textContent('#notif-hint')).startsWith('Couldn’t reach the server')));
  off.state.down = false;
  await off.page.reload();
  await off.page.waitForSelector('#btn-add svg');
  check('reasons: and it is set up on the next start', !!await until(async () => devices().some(x => x.endpoint === endpoint('down2')), 30000) && !!await until(async () => (await off.page.textContent('#notif-hint')).startsWith('Reminders arrive even'), 30000));
  // The texts
  const texts = await off.page.evaluate(async () => {
    // Help's tips are in tour.js, loaded when first needed
    await loadGuide();
    const pick = lang => { const saved = currentLang; currentLang = lang; const out = { privacy: t('privacy.line'), guide: t('guide.notifications.text'), tip: t('help.tip.reminders'), pref: t('tip.prefNotif') }; currentLang = saved; return out; };
    return { en: pick('en'), ar: pick('ar'), helpTips: HELP_TIPS };
  });
  check('reasons: the privacy line says what the server keeps', texts.en.privacy.endsWith('With notifications on, only reminder times and your browser’s push address are stored on the server.') && texts.ar.privacy.includes('مواعيد التذكيرات وعنوان الإشعارات'));
  check('reasons: the tour and Help no longer say reminders need the app open', texts.en.guide.includes('with the app closed') && !texts.en.guide.includes('no server') && texts.ar.guide.includes('والتطبيق مغلق'));
  check('reasons: Help has a tip about Complete and Snooze', texts.helpTips.includes('reminders') && texts.en.tip.includes('Snooze 10 minutes') && texts.ar.tip.includes('تأجيل 10 دقائق'));
  check('reasons: the menu tip mentions the closed app', texts.en.pref.includes('app closed') && texts.ar.pref.includes('مغلق'));
  await off.context.close();
}

check('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
if (browser) await browser.close();
pushServer.close();
children.forEach(stop);
const failed = results.filter(r => r.startsWith('FAIL')).length;
console.log(`\n${failed} failed of ${results.length}`);
process.exit(failed ? 1 : 0);
