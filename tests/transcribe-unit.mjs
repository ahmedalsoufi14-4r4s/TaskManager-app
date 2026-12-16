// Local checks of the Worker's /transcribe route and the shared checks it
// goes through (origin, content type, size, rate limit), with Workers AI
// and the Guard faked: no network, no API calls.
// Run: node transcribe-unit.mjs
import { register } from 'node:module';

// guard.js imports cloudflare:workers, which only exists in Workers
register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(spec, ctx, next) {
  if (spec === 'cloudflare:workers') return { url: 'data:text/javascript,export class DurableObject {}', shortCircuit: true };
  return next(spec, ctx);
}`));
const { default: worker } = await import('../worker/src/index.js');

const ORIGIN = 'https://ahmedalsoufi14-4r4s.github.io';
const results = [];
const check = (name, ok, extra = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra !== '' ? '  -> ' + extra : ''}`); };

function makeEnv({ ai = true, answer, fail, pass = { ok: true } } = {}) {
  const env = { ALLOWED_ORIGIN: ORIGIN, PER_MINUTE: '20', DAILY_CAP: '300', TRANSCRIBE_CAP: '250', calls: [], taken: 0, takes: [] };
  env.GUARD = { idFromName: () => 'g', get: () => ({ take: async (...args) => { env.taken++; env.takes.push(args); return pass; } }) };
  if (ai) env.AI = { run: async (model, input) => {
    env.calls.push({ model, input });
    if (fail) throw new Error(fail);
    return answer ?? { text: '  gym   tomorrow 7pm ', transcription_info: { duration: 3.2 } };
  } };
  return env;
}

const audio = (size = 4000) => new Uint8Array(size).map((_, i) => i % 251);
function post(path, body, { type = 'audio/webm', origin = ORIGIN, length } = {}) {
  const headers = { 'Content-Type': type };
  if (origin) headers.Origin = origin;
  if (length) headers['Content-Length'] = String(length);
  return new Request('https://w.example' + path, { method: 'POST', headers, body });
}
const send = async (request, env) => {
  const res = await worker.fetch(request, env);
  return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
};

// Accepted
let env = makeEnv();
let r = await send(post('/transcribe?lang=en', audio()), env);
check('a webm recording comes back as tidy text', r.status === 200 && r.body.text === 'gym tomorrow 7pm', JSON.stringify(r.body));
const sent = env.calls[0];
check('Whisper large v3 turbo is asked to transcribe in the app language', sent.model === '@cf/openai/whisper-large-v3-turbo' && sent.input.language === 'en' && sent.input.task === 'transcribe' && sent.input.vad_filter === true);
check('the audio goes as base64 of the exact bytes', Buffer.from(sent.input.audio, 'base64').equals(Buffer.from(audio())));
check('CORS answers the app origin', r.headers.get('Access-Control-Allow-Origin') === ORIGIN);
check('recordings count toward their own daily cap', JSON.stringify(env.takes[0].slice(1)) === JSON.stringify([20, 250, 'transcribe']), JSON.stringify(env.takes[0]));
env = makeEnv();
r = await send(post('/transcribe?lang=ar', audio(), { type: 'audio/ogg; codecs=opus' }), env);
check('ogg with a codecs parameter is accepted, in Arabic', r.status === 200 && env.calls[0].input.language === 'ar');
r = await send(post('/transcribe?lang=en', audio(), { type: 'audio/mp4' }), makeEnv());
check('Safari mp4 is accepted', r.status === 200);
const big = audio(500 * 1024);
env = makeEnv();
r = await send(post('/transcribe?lang=en', big), env);
check('a 500 KB recording is accepted and sent whole', r.status === 200 && Buffer.from(env.calls[0].input.audio, 'base64').length === big.length);

// Refused before Workers AI or the limits are used
const refused = async (name, request, status, error, opts) => {
  const e = makeEnv(opts);
  const res = await send(request, e);
  check(name, res.status === status && res.body?.error === error && e.calls.length === 0 && e.taken === 0, `${res.status} ${JSON.stringify(res.body)} taken=${e.taken}`);
};
await refused('another origin is refused', post('/transcribe?lang=en', audio(), { origin: 'https://evil.example' }), 403, 'origin');
await refused('no origin is refused', post('/transcribe?lang=en', audio(), { origin: null }), 403, 'origin');
await refused('JSON is refused on /transcribe', post('/transcribe?lang=en', '{"a":1}', { type: 'application/json' }), 415, 'content_type');
await refused('video is refused', post('/transcribe?lang=en', audio(), { type: 'video/webm' }), 415, 'content_type');
await refused('audio is refused on /parse', post('/parse', audio()), 415, 'content_type');
await refused('a missing language is refused', post('/transcribe', audio()), 400, 'bad_request');
await refused('an unknown language is refused', post('/transcribe?lang=fr', audio()), 400, 'bad_request');
await refused('an almost empty recording is refused', post('/transcribe?lang=en', audio(500)), 400, 'bad_request');
await refused('over 640 KB is refused', post('/transcribe?lang=en', audio(640 * 1024 + 1)), 413, 'too_large');
await refused('a big Content-Length is refused unread', post('/transcribe?lang=en', audio(), { length: 10_000_000 }), 413, 'too_large');
await refused('no Workers AI binding says not_configured', post('/transcribe?lang=en', audio()), 503, 'not_configured', { ai: false });
r = await send(new Request('https://w.example/transcribe?lang=en', { method: 'GET', headers: { Origin: ORIGIN } }), makeEnv());
check('GET is refused', r.status === 405);

// Limits and failures
env = makeEnv({ pass: { ok: false, error: 'rate_limited', retryAfter: 12 } });
r = await send(post('/transcribe?lang=en', audio()), env);
check('the rate limit applies to /transcribe', r.status === 429 && r.body.error === 'rate_limited' && r.headers.get('Retry-After') === '12' && env.calls.length === 0);
env = makeEnv({ pass: { ok: false, error: 'daily_limit', retryAfter: 3600 } });
r = await send(post('/transcribe?lang=en', audio()), env);
check('the daily cap applies to /transcribe', r.status === 429 && r.body.error === 'daily_limit');
r = await send(post('/transcribe?lang=en', audio()), makeEnv({ answer: { text: 'long', transcription_info: { duration: 90 } } }));
check('audio longer than 35 s gives too_long and no text', r.status === 413 && r.body.error === 'too_long' && !('text' in r.body));
r = await send(post('/transcribe?lang=en', audio()), makeEnv({ answer: { text: 'x'.repeat(400), transcription_info: { duration: 20 } } }));
check('text is cut to 300 characters', r.status === 200 && r.body.text.length === 300);
r = await send(post('/transcribe?lang=en', audio()), makeEnv({ answer: { text: '', transcription_info: { duration: 2 } } }));
check('silence comes back as empty text', r.status === 200 && r.body.text === '');
const logs = [];
const log = console.log;
console.log = line => logs.push(line);
r = await send(post('/transcribe?lang=en', audio()), makeEnv({ fail: 'AiError: 3010: Invalid or incomplete input for the model' }));
console.log = log;
check('a Workers AI failure gives upstream 502', r.status === 502 && r.body.error === 'upstream', JSON.stringify(r.body));
check('the log has the failure detail', logs.some(line => line.includes('"route":"transcribe"') && line.includes('3010')), logs.join(' | '));

// The JSON routes still read their bodies as before
env = makeEnv();
env.ANTHROPIC_API_KEY = 'test';
env.GUARD = { idFromName: () => 'g', get: () => ({ take: async (...args) => { env.takes.push(args); return { ok: false, error: 'rate_limited', retryAfter: 1 }; } }) };
await send(post('/suggest', JSON.stringify({ name: 'gym', lang: 'en' }), { type: 'application/json' }), env);
r = await send(post('/suggest', JSON.stringify({ name: 'gym', lang: 'en' }), { type: 'application/json; charset=utf-8' }), makeEnv());
check('JSON routes still accept JSON (no key: not_configured)', r.status === 503 && r.body.error === 'not_configured', JSON.stringify(r.body));
check('Claude routes keep the shared daily cap', JSON.stringify(env.takes[0].slice(1)) === JSON.stringify([20, 300]), JSON.stringify(env.takes[0]));
r = await send(post('/suggest', '{bad', { type: 'application/json' }), makeEnv());
check('bad JSON is still bad_request', r.status === 400 && r.body.error === 'bad_request');
r = await send(post('/suggest', JSON.stringify({ name: 'x'.repeat(2000), lang: 'en' }), { type: 'application/json' }), makeEnv());
check('a JSON body over its limit is still too_large', r.status === 413);

const failed = results.filter(ok => !ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed of ${results.length}`);
process.exit(failed ? 1 : 0);
