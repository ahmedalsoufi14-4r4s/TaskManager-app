// ─── GUARD ───────────────────────────────────────────
// One Durable Object counts every request before it reaches Claude: a
// per-IP limit per minute (kept in memory, so it resets if the object is
// evicted), a daily cap for each IP (so one person cannot use up everyone's
// allowance) and a daily cap for everyone together (both kept in storage,
// reset at midnight UTC), counted apart for Claude, for /transcribe and for
// /sync. Only requests that passed every other check get here.

import { DurableObject } from 'cloudflare:workers';

const MINUTE = 60_000;

export class Guard extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // IP -> times of its requests in the last minute
    this.recent = new Map();
  }

  // counter is the storage key of the daily count: usage (Claude) or transcribe
  // perIpDaily (optional) is the most one IP may use per day on this counter
  async take(ip, perMinute, dailyCap, counter = 'usage', perIpDaily = 0) {
    const now = Date.now();
    const times = (this.recent.get(ip) || []).filter(time => now - time < MINUTE);
    if (times.length >= perMinute) {
      this.recent.set(ip, times);
      return { ok: false, error: 'rate_limited', retryAfter: Math.ceil((times[0] + MINUTE - now) / 1000) };
    }

    const day = new Date(now).toISOString().slice(0, 10);
    const usage = (await this.ctx.storage.get(counter)) || { day, count: 0 };
    const count = usage.day === day ? usage.count : 0;
    const midnight = Date.parse(`${day}T00:00:00Z`) + 24 * 60 * MINUTE;
    // A new day: forget yesterday's per-IP counts (keys carry their day)
    if (perIpDaily && usage.day !== day) {
      // 128 keys at a time (the most one delete takes)
      for (let round = 0; round < 50; round++) {
        const old = await this.ctx.storage.list({ prefix: `ip:${counter}:`, end: `ip:${counter}:${day}`, limit: 128 });
        if (!old.size) break;
        await this.ctx.storage.delete([...old.keys()]);
      }
    }
    // This IP's own share comes first, so its message names it
    const ipKey = `ip:${counter}:${day}:${ip}`;
    const ipCount = perIpDaily ? (await this.ctx.storage.get(ipKey)) || 0 : 0;
    if (perIpDaily && ipCount >= perIpDaily) {
      return { ok: false, error: 'ip_daily_limit', retryAfter: Math.ceil((midnight - now) / 1000) };
    }
    if (count >= dailyCap) {
      return { ok: false, error: 'daily_limit', retryAfter: Math.ceil((midnight - now) / 1000) };
    }
    await this.ctx.storage.put(counter, { day, count: count + 1 });
    if (perIpDaily) await this.ctx.storage.put(ipKey, ipCount + 1);

    times.push(now);
    this.recent.set(ip, times);
    // Forget IPs that have been quiet for a minute
    if (this.recent.size > 500) {
      for (const [key, list] of this.recent) {
        if (now - list[list.length - 1] >= MINUTE) this.recent.delete(key);
      }
    }
    return { ok: true };
  }

  // A daily amount for everyone, such as task rows written by /sync/push
  async spend(counter, amount, dailyCap) {
    const now = Date.now();
    const day = new Date(now).toISOString().slice(0, 10);
    const usage = (await this.ctx.storage.get(counter)) || { day, count: 0 };
    const count = usage.day === day ? usage.count : 0;
    if (count + amount > dailyCap) {
      const midnight = Date.parse(`${day}T00:00:00Z`) + 24 * 60 * MINUTE;
      return { ok: false, error: 'daily_limit', retryAfter: Math.ceil((midnight - now) / 1000) };
    }
    await this.ctx.storage.put(counter, { day, count: count + amount });
    return { ok: true };
  }
}
