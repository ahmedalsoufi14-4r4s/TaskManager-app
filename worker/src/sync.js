// ─── SYNC ────────────────────────────────────────────
// Sync between devices, without accounts. The app derives a space ID and an
// encryption key from a sync code it never sends, encrypts every task on the
// device, and sends only the space ID, a key derived from each task's ID and
// the encrypted data. Stored in D1 (migrations/0001_sync.sql).
//   POST /sync/pull { id, since }                -> { rev, now, items: [{ k, d, gone }] }
//   POST /sync/push { id, create, items: [...] } -> { rev, prev, now }
// rev goes up by one on every push; a pull returns what changed after since.
// now is the server's clock, so devices with a wrong clock can correct it.

const ID = /^[0-9a-f]{64}$/;
const KEY = /^[0-9a-f]{32}$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const DAY = 86_400_000;
// Deletions are kept this long so deleted tasks don't come back, and a space
// nobody has opened for a year is removed
const KEEP_GONE = 30 * DAY;
const KEEP_SPACE = 365 * DAY;
const PUSH_ITEMS = 500;

export const SYNC_PATHS = ['/sync/pull', '/sync/push'];
export const SYNC_MAX_BYTES = 512 * 1024;

// A missing or mistyped limit falls back to the default, never to none
export function syncLimits(env) {
  return {
    perMinute: Number(env.SYNC_PER_MINUTE) || 60,
    daily: Number(env.SYNC_DAILY_CAP) || 20000,
    writes: Number(env.SYNC_WRITE_CAP) || 20000,
    spaceBytes: Number(env.SYNC_SPACE_BYTES) || 3_000_000,
    spaceItems: Number(env.SYNC_SPACE_ITEMS) || 5000,
    itemBytes: Number(env.SYNC_ITEM_BYTES) || 24000,
  };
}

export function checkSync(path, data, env) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { error: 'bad_request' };
  if (typeof data.id !== 'string' || !ID.test(data.id)) return { error: 'bad_request' };
  if (path === '/sync/pull') {
    if (!Number.isSafeInteger(data.since) || data.since < 0) return { error: 'bad_request' };
    return { input: { id: data.id, since: data.since } };
  }
  const { itemBytes } = syncLimits(env);
  if (!Array.isArray(data.items) || data.items.length > PUSH_ITEMS) return { error: 'bad_request' };
  if (!data.items.length && data.create !== true) return { error: 'bad_request' };
  const keys = new Set();
  for (const item of data.items) {
    if (!item || typeof item.k !== 'string' || !KEY.test(item.k) || keys.has(item.k)) return { error: 'bad_request' };
    if (typeof item.d !== 'string' || !BASE64.test(item.d)) return { error: 'bad_request' };
    if (item.d.length > itemBytes) return { error: 'too_large' };
    keys.add(item.k);
  }
  const items = data.items.map(item => ({ k: item.k, d: item.d, g: item.gone === true ? 1 : 0 }));
  return { input: { id: data.id, create: data.create === true, items } };
}

// Returns [status, body]
export async function runSync(path, input, env) {
  const db = env.SYNC_DB;
  const now = Date.now();
  if (path === '/sync/pull') {
    // One batch is one transaction: the rev and the items agree
    const [space, rows] = await db.batch([
      db.prepare('SELECT rev, seen FROM spaces WHERE id = ?').bind(input.id),
      db.prepare('SELECT k, d, gone FROM items WHERE space = ? AND rev > ? ORDER BY rev').bind(input.id, input.since),
    ]);
    const found = space.results[0];
    if (!found) return [404, { error: 'unknown' }];
    // Seen at most once a day, to keep writes down
    if (now - found.seen > DAY) await db.prepare('UPDATE spaces SET seen = ? WHERE id = ?').bind(now, input.id).run();
    return [200, { rev: found.rev, now, items: rows.results.map(row => ({ k: row.k, d: row.d, ...(row.gone ? { gone: true } : {}) })) }];
  }

  const limits = syncLimits(env);
  const keys = JSON.stringify(input.items.map(item => item.k));
  const [space, old] = await db.batch([
    db.prepare('SELECT bytes, items, cleaned FROM spaces WHERE id = ?').bind(input.id),
    db.prepare('SELECT k, length(d) AS size FROM items WHERE space = ? AND k IN (SELECT value FROM json_each(?))').bind(input.id, keys),
  ]);
  const found = space.results[0];
  if (!found && !input.create) return [404, { error: 'unknown' }];

  // The storage cap: what the space would hold after this push
  const replaced = new Map(old.results.map(row => [row.k, row.size]));
  let bytes = found ? found.bytes : 0;
  let count = found ? found.items : 0;
  for (const item of input.items) {
    bytes += item.d.length - (replaced.get(item.k) || 0);
    if (!replaced.has(item.k)) count += 1;
  }
  if (bytes > limits.spaceBytes || count > limits.spaceItems) return [413, { error: 'space_full' }];

  const steps = [];
  if (!found) steps.push(db.prepare('INSERT INTO spaces (id, created, seen) VALUES (?, ?, ?) ON CONFLICT DO NOTHING').bind(input.id, now, now));
  steps.push(db.prepare('UPDATE spaces SET rev = rev + 1, seen = ? WHERE id = ?').bind(now, input.id));
  if (input.items.length) {
    steps.push(db.prepare(`INSERT INTO items (space, k, rev, gone, changed, d)
      SELECT ?1, json_extract(value, '$.k'), (SELECT rev FROM spaces WHERE id = ?1), json_extract(value, '$.g'), ?2, json_extract(value, '$.d')
      FROM json_each(?3) WHERE true
      ON CONFLICT (space, k) DO UPDATE SET rev = excluded.rev, gone = excluded.gone, changed = excluded.changed, d = excluded.d`)
      .bind(input.id, now, JSON.stringify(input.items)));
  }
  // Old deletions go once a day per space
  if (found && now - found.cleaned > DAY) {
    steps.push(db.prepare('DELETE FROM items WHERE space = ? AND gone = 1 AND changed < ?').bind(input.id, now - KEEP_GONE));
    steps.push(db.prepare('UPDATE spaces SET cleaned = ? WHERE id = ?').bind(now, input.id));
  }
  steps.push(db.prepare('SELECT rev FROM spaces WHERE id = ?').bind(input.id));
  const results = await db.batch(steps);
  const rev = results[results.length - 1].results[0].rev;

  // Now and then, spaces unused for a year are removed
  if (Math.random() < 0.01) {
    const before = now - KEEP_SPACE;
    await db.batch([
      db.prepare('DELETE FROM items WHERE space IN (SELECT id FROM spaces WHERE seen < ?)').bind(before),
      db.prepare('DELETE FROM spaces WHERE seen < ?').bind(before),
    ]);
  }
  return [200, { rev, prev: rev - 1, now }];
}
