// ─── PUSH ────────────────────────────────────────────
// Reminders while the app is closed, with Web Push. The server keeps only a
// device's push address, a random device ID, a hash of its secret token and
// the times its reminders are due, never what they are about. A cron run
// every minute sends an empty push (no payload) to each device with a
// reminder due; the app's service worker then finds the due reminders on
// the device and shows them. Stored in D1 (migrations/0002_push.sql).
//   POST /push/subscribe   { endpoint }               -> { device, token }
//   POST /push/schedule    { device, token, times, space } -> { ok, count }
//   POST /push/unsubscribe { device, token }          -> { ok }
// times are minutes since 1970 (UTC): each reminder's time, rounded up.
// space is the device's sync space ID while sync is on (null when off): the
// device then also gets a push at the space's reminder times (sync.js), for
// tasks added on another device.

const DEVICE = /^[0-9a-f]{32}$/;
const TOKEN = /^[0-9a-f]{64}$/;
const SPACE = /^[0-9a-f]{64}$/;
const MINUTE = 60_000;
const DAY = 86_400_000;
// Times more than this far ahead are refused, and a device whose schedule
// was not updated for this long is removed
const AHEAD = 400 * 1440;
const KEEP_DEVICE = 60 * DAY;
// A failed push is tried again each minute for up to an hour
const RETRY_MINUTES = 60;
// The push services browsers use. Others are refused, so the Worker can't
// be made to send requests anywhere else.
const PUSH_HOSTS = ['fcm.googleapis.com', 'push.services.mozilla.com', 'notify.windows.com', 'push.apple.com'];

export const PUSH_PATHS = ['/push/subscribe', '/push/schedule', '/push/unsubscribe'];
export const PUSH_MAX_BYTES = 4096;

// A missing or mistyped limit falls back to the default, never to none
export function pushLimits(env) {
  return {
    perMinute: Number(env.PUSH_PER_MINUTE) || 30,
    daily: Number(env.PUSH_DAILY_CAP) || 20000,
    reminders: Number(env.PUSH_MAX_REMINDERS) || 100,
    devices: Number(env.PUSH_MAX_DEVICES) || 5000,
    batch: Math.min(Number(env.PUSH_BATCH) || 40, 45),
  };
}

function pushHostAllowed(url, env) {
  // Tests run a stand-in push service at an origin of their own
  if (env.PUSH_TEST_ORIGIN && url.origin === env.PUSH_TEST_ORIGIN) return true;
  return url.protocol === 'https:' && !url.port && PUSH_HOSTS.some(host => url.hostname === host || url.hostname.endsWith(`.${host}`));
}

export function checkPush(path, data, env) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { error: 'bad_request' };
  if (path === '/push/subscribe') {
    if (typeof data.endpoint !== 'string' || data.endpoint.length > 1024) return { error: 'bad_request' };
    let url;
    try {
      url = new URL(data.endpoint);
    } catch {
      return { error: 'bad_request' };
    }
    if (!pushHostAllowed(url, env)) return { error: 'bad_endpoint' };
    return { input: { endpoint: url.href } };
  }
  if (typeof data.device !== 'string' || !DEVICE.test(data.device)) return { error: 'bad_request' };
  if (typeof data.token !== 'string' || !TOKEN.test(data.token)) return { error: 'bad_request' };
  if (path === '/push/unsubscribe') return { input: { device: data.device, token: data.token } };

  const { reminders } = pushLimits(env);
  if (!Array.isArray(data.times)) return { error: 'bad_request' };
  if (data.space !== undefined && data.space !== null && (typeof data.space !== 'string' || !SPACE.test(data.space))) return { error: 'bad_request' };
  if (data.times.length > reminders) return { error: 'too_many' };
  const now = Math.floor(Date.now() / MINUTE);
  for (const time of data.times) {
    if (!Number.isSafeInteger(time) || time < now - 1440 || time > now + AHEAD) return { error: 'bad_request' };
  }
  const times = [...new Set(data.times)].sort((a, b) => a - b);
  return { input: { device: data.device, token: data.token, times, space: data.space || null } };
}

const hex = bytes => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
const randomHex = size => hex(crypto.getRandomValues(new Uint8Array(size)));
const hashToken = async token => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));

// Returns [status, body]
export async function runPush(path, input, env) {
  const db = env.SYNC_DB;
  const now = Date.now();
  if (path === '/push/subscribe') {
    const { devices } = pushLimits(env);
    const count = await db.prepare('SELECT count(*) AS n FROM push_devices').first('n');
    if (count >= devices) return [503, { error: 'full' }];
    const device = randomHex(16);
    const token = randomHex(32);
    // The same push address subscribing again (site data cleared, say)
    // replaces its old device
    await db.batch([
      db.prepare('DELETE FROM push_devices WHERE endpoint = ?').bind(input.endpoint),
      db.prepare('INSERT INTO push_devices (id, token, endpoint, created, seen) VALUES (?, ?, ?, ?, ?)')
        .bind(device, await hashToken(token), input.endpoint, now, now),
    ]);
    return [200, { device, token }];
  }
  const token = await hashToken(input.token);
  if (path === '/push/unsubscribe') {
    const result = await db.prepare('DELETE FROM push_devices WHERE id = ? AND token = ?').bind(input.device, token).run();
    return result.meta.changes ? [200, { ok: true }] : [404, { error: 'unknown' }];
  }
  // Replaces the whole schedule: one row written
  const result = await db.prepare('UPDATE push_devices SET times = ?, next = ?, space = ?, seen = ? WHERE id = ? AND token = ?')
    .bind(JSON.stringify(input.times), input.times[0] ?? null, input.space, now, input.device, token).run();
  return result.meta.changes ? [200, { ok: true, count: input.times.length }] : [404, { error: 'unknown' }];
}

// ── The cron run ──
// Every minute: one empty push to each device with a reminder due, at most
// batch of them (the free plan allows 50 requests to other sites per run);
// the rest stay due and go in the next minute, soonest first. One VAPID
// token per push service is signed and reused for 12 hours.

const vapidTokens = new Map();
let signingKey = null;

const base64url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const base64urlText = text => base64url(new TextEncoder().encode(text));

function vapidHeader(endpoint, env, now) {
  const audience = new URL(endpoint).origin;
  const kept = vapidTokens.get(audience);
  if (kept && kept.until > now) return kept.header;
  if (!signingKey || signingKey.source !== env.VAPID_PRIVATE_JWK) {
    signingKey = {
      source: env.VAPID_PRIVATE_JWK,
      key: crypto.subtle.importKey('jwk', JSON.parse(env.VAPID_PRIVATE_JWK), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']),
    };
  }
  const unsigned = `${base64urlText(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))}.${base64urlText(JSON.stringify({
    aud: audience, exp: Math.floor(now / 1000) + 12 * 3600, sub: env.VAPID_SUBJECT,
  }))}`;
  // Kept as a promise, so pushes to the same service in one run share it
  const header = signingKey.key
    .then(key => crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(unsigned)))
    .then(signature => `vapid t=${unsigned}.${base64url(signature)}, k=${env.VAPID_PUBLIC_KEY}`);
  vapidTokens.set(audience, { header, until: now + 11 * 3600 * 1000 });
  header.catch(() => vapidTokens.delete(audience));
  return header;
}

// The status of the push, or 0 when the push service could not be reached
async function sendPush(endpoint, env, now) {
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: await vapidHeader(endpoint, env, now),
        // Dropped if the device is offline for longer than an hour; a
        // newer push for the same device replaces one still waiting
        TTL: '3600',
        Urgency: 'high',
        Topic: 'reminders',
        'Content-Length': '0',
      },
    });
    return response.status;
  } catch {
    return 0;
  }
}

// Times due for over an hour (the push service was busy) are dropped unsent
const isStale = (times, minute) => !times.some(time => time <= minute && time > minute - RETRY_MINUTES);
// Busy or unreachable: tried again next minute, for up to an hour.
// Refused for another reason (a bad request): not tried again.
const shouldRetry = status => status === 0 || status === 429 || status >= 500;

export async function sendDuePushes(env, now) {
  const db = env.SYNC_DB;
  if (!db || !env.VAPID_PRIVATE_JWK || !env.VAPID_PUBLIC_KEY) return null;
  const { batch } = pushLimits(env);
  const minute = Math.floor(now / MINUTE);
  const { results } = await db.prepare('SELECT id, endpoint, times FROM push_devices WHERE next <= ? ORDER BY next LIMIT ?')
    .bind(minute, batch + 1).all();
  const rows = results.slice(0, batch);
  // Device ID -> its push address: one push each, even when its own
  // schedule and its space are due in the same minute
  const targets = new Map(rows.map(row => [row.id, row.endpoint]));
  let more = results.length > batch;

  // Sync spaces with a reminder due: every device of the space, while
  // they fit in this run; the rest go the next minute
  const spaces = [];
  if (targets.size < batch) {
    const due = (await db.prepare('SELECT id, times FROM spaces WHERE next <= ? ORDER BY next LIMIT ?').bind(minute, batch).all()).results;
    const members = due.length ? (await db.prepare('SELECT id, endpoint, space FROM push_devices WHERE space IN (SELECT value FROM json_each(?))')
      .bind(JSON.stringify(due.map(space => space.id))).all()).results : [];
    for (const space of due) {
      const stale = isStale(JSON.parse(space.times), minute);
      const list = stale ? [] : members.filter(member => member.space === space.id);
      const fresh = list.filter(member => !targets.has(member.id));
      if (targets.size && targets.size + fresh.length > batch) {
        more = true;
        break;
      }
      fresh.slice(0, batch).forEach(member => targets.set(member.id, member.endpoint));
      spaces.push({ ...space, stale, members: list.map(member => member.id) });
    }
  }

  const counts = { due: rows.length, spaces: spaces.length, sent: 0, gone: 0, failed: 0, stale: 0, more };
  const steps = [];
  // Stale own schedules get no push
  const statusOf = new Map();
  await Promise.all([...targets].map(async ([id, endpoint]) => {
    const own = rows.find(row => row.id === id);
    const onlyStale = own && isStale(JSON.parse(own.times), minute) && !spaces.some(space => space.members.includes(id));
    const status = onlyStale ? 400 : await sendPush(endpoint, env, now);
    statusOf.set(id, status);
    // The browser dropped the subscription: the device goes
    if (status === 404 || status === 410) {
      counts.gone += 1;
      steps.push(db.prepare('DELETE FROM push_devices WHERE id = ?').bind(id));
      return;
    }
    counts[status >= 200 && status < 300 ? 'sent' : onlyStale ? 'stale' : 'failed'] += 1;
  }));
  rows.forEach(row => {
    const status = statusOf.get(row.id);
    if (status === 404 || status === 410) return;
    const sent = status >= 200 && status < 300;
    const retry = !sent && !isStale(JSON.parse(row.times), minute) && shouldRetry(status);
    const left = JSON.parse(row.times).filter(time => time > (retry ? minute - RETRY_MINUTES : minute));
    // Only if the app hasn't replaced the schedule meanwhile
    steps.push(db.prepare('UPDATE push_devices SET times = ?, next = ? WHERE id = ? AND times = ?')
      .bind(JSON.stringify(left), left[0] ?? null, row.id, row.times));
  });
  spaces.forEach(space => {
    // Kept for the next minute if a device of the space should get it again
    const retry = !space.stale && space.members.some(id => shouldRetry(statusOf.get(id)));
    const left = JSON.parse(space.times).filter(time => time > (retry ? minute - RETRY_MINUTES : minute));
    steps.push(db.prepare('UPDATE spaces SET times = ?, next = ? WHERE id = ? AND times = ?')
      .bind(JSON.stringify(left), left[0] ?? null, space.id, space.times));
  });
  // Once an hour, devices whose schedule nobody updated for 60 days go
  if (minute % 60 === 0) steps.push(db.prepare('DELETE FROM push_devices WHERE seen < ?').bind(now - KEEP_DEVICE));
  if (steps.length) await db.batch(steps);
  return counts;
}
