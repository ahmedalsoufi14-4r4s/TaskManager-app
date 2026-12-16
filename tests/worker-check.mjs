// Checks the AI Worker's guards: origin (CORS), methods and paths, body and
// field sizes, field checks, and the per-IP and daily limits.
// Run: WORKER=http://localhost:8787 node worker-check.mjs [all|cors,routes,size,fields,rate,daily,live]
// rate needs requests that reach the guard: locally that means a fake key
// (the call then fails with not_configured but is still counted); daily
// needs a Worker started with a small DAILY_CAP and a large PER_MINUTE.
const WORKER = process.env.WORKER || 'http://localhost:8787';
const ORIGIN = 'https://ahmedalsoufi14-4r4s.github.io';
const STEPS = (process.argv[2] || 'all').split(',');
const run = s => STEPS.includes('all') || STEPS.includes(s);
const results = [];
const printResult = line => { results.push(line); console.log(line); };
process.on('exit', code => { if (code) console.log(`CRASH  exit code ${code} after ${results.length} results`); });
const check = (name, ok, extra = '') => printResult(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra !== '' ? '  -> ' + extra : ''}`);

const pad = n => String(n).padStart(2, '0');
const localNow = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const NOW = localNow();
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

async function call(path, body, { origin = ORIGIN, method = 'POST', type = 'application/json', raw = null } = {}) {
  const headers = {};
  if (origin) headers.Origin = origin;
  if (type) headers['Content-Type'] = type;
  const init = { method, headers };
  if (method === 'POST') init.body = raw ?? JSON.stringify(body);
  if (raw instanceof ReadableStream) init.duplex = 'half';
  const res = await fetch(WORKER + path, init);
  let data = null;
  try { data = await res.json(); } catch {}
  return { status: res.status, headers: res.headers, data };
}

const parseBody = (text = 'gym tomorrow 7pm') => ({ text, now: NOW, tz: TZ, lang: 'en' });

if (run('cors')) {
  const pre = await fetch(WORKER + '/parse', { method: 'OPTIONS', headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } });
  check('cors: preflight from the app origin is allowed', pre.status === 204 && pre.headers.get('access-control-allow-origin') === ORIGIN
    && /POST/.test(pre.headers.get('access-control-allow-methods')) && /content-type/i.test(pre.headers.get('access-control-allow-headers')),
    `${pre.status} ${pre.headers.get('access-control-allow-origin')}`);
  const badPre = await fetch(WORKER + '/parse', { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } });
  check('cors: preflight from another origin is refused without CORS headers', badPre.status === 403 && !badPre.headers.get('access-control-allow-origin'), badPre.status);
  for (const origin of ['https://evil.example', 'http://ahmedalsoufi14-4r4s.github.io', 'https://ahmedalsoufi14-4r4s.github.io.evil.example', 'null', 'http://localhost:8765']) {
    const r = await call('/parse', parseBody(), { origin });
    check(`cors: POST from ${origin} gets 403 and no CORS headers`, r.status === 403 && !r.headers.get('access-control-allow-origin') && r.data?.error === 'origin', r.status);
  }
  const none = await call('/parse', parseBody(), { origin: null });
  check('cors: POST without an Origin header gets 403', none.status === 403, none.status);
}

if (run('routes')) {
  const get = await call('/parse', null, { method: 'GET', type: null });
  check('routes: GET /parse is 405', get.status === 405 && get.headers.get('access-control-allow-origin') === ORIGIN, get.status);
  for (const path of ['/', '/chat', '/v1/messages', '/parse/x', '/PARSE']) {
    const r = await call(path, parseBody());
    check(`routes: ${path} is 404`, r.status === 404 && r.data?.error === 'not_found', r.status);
  }
  const text = await call('/parse', null, { type: 'text/plain', raw: JSON.stringify(parseBody()) });
  check('routes: a non-JSON content type is 415', text.status === 415, text.status);
  const broken = await call('/parse', null, { raw: '{"text": "gym' });
  check('routes: broken JSON is 400', broken.status === 400 && broken.data?.error === 'bad_request', broken.status);
}

if (run('size')) {
  const big = await call('/parse', null, { raw: JSON.stringify({ ...parseBody(), pad: 'x'.repeat(3000) }) });
  check('size: a 3 KB /parse body is 413', big.status === 413 && big.data?.error === 'too_large', big.status);
  const huge = await call('/plan', null, { raw: 'x'.repeat(2_000_000) });
  check('size: a 2 MB body is 413', huge.status === 413, huge.status);
  // No Content-Length: the body arrives in chunks and is cut off while reading
  const stream = new ReadableStream({
    start(c) { for (let i = 0; i < 40; i++) c.enqueue(new TextEncoder().encode('x'.repeat(1000))); c.close(); },
  });
  const chunked = await call('/suggest', null, { raw: stream });
  check('size: a 40 KB chunked body without Content-Length is 413', chunked.status === 413, chunked.status);
  const longText = await call('/parse', parseBody('a'.repeat(301)));
  check('size: a 301-character note is 413', longText.status === 413 && longText.data?.error === 'too_large', longText.status);
  const longArabic = await call('/parse', parseBody('م'.repeat(301)));
  check('size: a 301-character Arabic note is 413', longArabic.status === 413, longArabic.status);
  const longName = await call('/suggest', { name: 'b'.repeat(121), lang: 'en' });
  check('size: a 121-character name is 413', longName.status === 413, longName.status);
  const task = { name: 'Read', deadline: NOW, label: 'personal', priority: 'low' };
  const many = await call('/plan', { now: NOW, tz: TZ, lang: 'en', tasks: Array(26).fill(task) });
  check('size: a plan with 26 tasks is 413', many.status === 413, many.status);
}

if (run('fields')) {
  const bad = [
    ['/parse', { ...parseBody(), now: '2026-13-01T10:00' }, 'an impossible date'],
    ['/parse', { ...parseBody(), now: '2020-01-01T10:00' }, 'a date far from today'],
    ['/parse', { ...parseBody(), now: NOW.replace('T', ' ') }, 'a badly written time'],
    ['/parse', { ...parseBody(), tz: 'Mars/Olympus' }, 'an unknown time zone'],
    ['/parse', { ...parseBody(), lang: 'fr' }, 'an unknown language'],
    ['/parse', { ...parseBody(), text: '   ' }, 'empty text'],
    ['/parse', { ...parseBody(), text: 42 }, 'text that is not a string'],
    ['/suggest', { name: '', lang: 'en' }, 'an empty name'],
    ['/suggest', [1, 2], 'an array body'],
    ['/plan', { now: NOW, tz: TZ, lang: 'en', tasks: [] }, 'no tasks'],
    ['/plan', { now: NOW, tz: TZ, lang: 'en', tasks: [{ name: 'A', deadline: 'soon', label: 'work', priority: 'low' }] }, 'a bad deadline'],
    ['/plan', { now: NOW, tz: TZ, lang: 'en', tasks: [{ name: 'A', deadline: NOW, label: 'work', priority: 'urgent' }] }, 'an unknown priority'],
  ];
  for (const [path, body, what] of bad) {
    const r = await call(path, body);
    check(`fields: ${path} with ${what} is 400`, r.status === 400 && r.data?.error === 'bad_request', `${r.status} ${JSON.stringify(r.data)}`);
  }
}

// PER_MINUTE (20) requests pass the guard, the next is refused with a wait time
if (run('rate')) {
  const statuses = [];
  for (let i = 0; i < 21; i++) statuses.push((await call('/suggest', { name: `rate check ${i % 2}`, lang: 'en' })).status);
  const refused = await call('/suggest', { name: 'rate check', lang: 'en' });
  check('rate: the first 20 requests in a minute are not rate limited', statuses.slice(0, 20).every(s => s !== 429), statuses.join(','));
  check('rate: request 21 is 429 rate_limited with Retry-After', statuses[20] === 429 && refused.status === 429 && refused.data?.error === 'rate_limited'
    && Number(refused.headers.get('retry-after')) > 0 && refused.data.retryAfter <= 60, `${statuses[20]} ${JSON.stringify(refused.data)}`);
  check('rate: a refused request still carries CORS headers', refused.headers.get('access-control-allow-origin') === ORIGIN);
}

// Run against a Worker started with DAILY_CAP=5 and a high PER_MINUTE
if (run('daily')) {
  const statuses = [];
  for (let i = 0; i < 7; i++) statuses.push((await call('/suggest', { name: 'daily check', lang: 'en' })));
  check('daily: the first 5 requests pass the daily cap', statuses.slice(0, 5).every(r => r.status !== 429), statuses.map(r => r.status).join(','));
  check('daily: then 429 daily_limit until midnight UTC', statuses.slice(5).every(r => r.status === 429 && r.data?.error === 'daily_limit' && r.data.retryAfter <= 86400),
    JSON.stringify(statuses[5].data));
}

// Against the deployed Worker with the key set: one real call per route
if (run('live')) {
  const parse = await call('/parse', parseBody('gym tomorrow 7pm'));
  check('live: /parse answers with the task fields', parse.status === 200 && typeof parse.data?.name === 'string' && 'date' in parse.data && 'time' in parse.data, JSON.stringify(parse.data));
}

const failed = results.filter(r => r.startsWith('FAIL')).length;
console.log(`\n${failed} failed of ${results.length}`);
process.exit(failed ? 1 : 0);
