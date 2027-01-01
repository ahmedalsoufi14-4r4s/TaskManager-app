// Runs suites side by side and prints only a summary and the failures.
// Each suite has its own browser contexts, so they do not share state; the
// service-worker hook of test-pwa has its own server port. Servers are started
// here when they are not already running. Full logs go to logs/<suite>.log.
//
//   node run.mjs smoke                 the fast key checks (about 140, ~10 s)
//   node run.mjs test15 smoke          one or more suites (.mjs optional)
//   node run.mjs full                  every suite except the real model
//   node run.mjs real-model            test8-real.mjs: the real 138 MB download
//   options: --jobs N (default 5)
import { spawn } from 'child_process';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
process.chdir(DIR);

// Longest first, so the slow ones start early
const FULL = ['test19', 'test20', 'test22', 'test21', 'test9', 'test7', 'test6', 'test10', 'test8', 'test17', 'test18', 'test15', 'test16', 'test12', 'test13', 'test14', 'test11', 'test5', 'test3', 'test2', 'test', 'test-pwa'];
// desktop.mjs (the Windows app) is its own run: node run.mjs desktop
const LIMITS = { 'test8-real': 5400, test8: 900, test9: 900, test7: 900, desktop: 1200 };
// Suites that measure real animation timing (staggers, sliding pills, hover
// motion) are load sensitive: they run after the others, a few at a time
const QUIET = ['test7'];
const QUIET_JOBS = 3;
// Long suites are run as parts side by side (the parts do not share state)
const SPLIT = {
  test9: ['steps-en', 'steps-ar', 'welcome,basics,offer,flow,keys,restore,samples,help,motion,looks'],
  test7: ['hex,contrast,indicators,accent', 'interact,slide,cls', 'motion,entrance'],
};

const args = process.argv.slice(2);
const jobsAt = args.indexOf('--jobs');
const JOBS = jobsAt >= 0 ? Number(args.splice(jobsAt, 2)[1]) : 5;
// A job is { suite, name, part }; "test9:steps-en" runs just that part
const wanted = args.flatMap(a => a === 'full' ? FULL : a === 'real-model' ? ['test8-real'] : [a.replace(/\.mjs$/, '')]);
if (!wanted.length) { console.log('usage: node run.mjs smoke | full | real-model | <suite>[:parts] ...  [--jobs N]'); process.exit(2); }
const jobs = [];
for (const w of [...new Set(wanted)]) {
  const [file, part] = w.split(':');
  if (!fs.existsSync(`${file}.mjs`)) { console.log(`no suite ${file}.mjs`); process.exit(2); }
  if (part) jobs.push({ suite: file, name: `${file}:${part}`, part });
  else if (SPLIT[file]) SPLIT[file].forEach(p => jobs.push({ suite: file, name: `${file}:${p.split(',')[0]}${p.includes(',') ? '+' : ''}`, part: p }));
  else jobs.push({ suite: file, name: file, part: null });
}

const up = port => new Promise(resolve => {
  const socket = net.connect(port, '127.0.0.1');
  socket.on('connect', () => { socket.destroy(); resolve(true); });
  socket.on('error', () => resolve(false));
});
const servers = [];
for (const port of [8765, 8766]) {
  if (await up(port)) continue;
  const child = spawn(process.execPath, ['serve.mjs', String(port)], { stdio: 'ignore' });
  servers.push(child);
}
for (const port of [8765, 8766]) for (let i = 0; i < 50 && !(await up(port)); i++) await new Promise(r => setTimeout(r, 100));

fs.mkdirSync('logs', { recursive: true });
const started = Date.now();
const results = {};

function runSuite({ suite, name, part }) {
  return new Promise(resolve => {
    const t0 = Date.now();
    const limit = (LIMITS[suite] || 600) * 1000;
    const logFile = `logs/${name.replace(/[:+]/g, '-')}.log`;
    const out = fs.openSync(logFile, 'w');
    const child = spawn(process.execPath, [`${suite}.mjs`, ...(part ? [part] : [])], { stdio: ['ignore', out, out] });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, limit);
    child.on('close', code => {
      clearTimeout(timer);
      fs.closeSync(out);
      const log = fs.readFileSync(logFile, 'utf8');
      const summary = [...log.matchAll(/(\d+) failed of (\d+)/g)].pop();
      const lines = log.split('\n');
      const bad = lines.filter(l => /^\s*(FAIL|CRASH)\s/.test(l) && !/^FAIL\s+\S+\s+\d+ checks/.test(l)).map(l => l.slice(0, 400));
      const total = summary ? Number(summary[2]) : lines.filter(l => /^(PASS|FAIL)\s/.test(l)).length;
      let failed = summary ? Number(summary[1]) : bad.length;
      if (timedOut) bad.push(`TIMEOUT after ${limit / 1000} s`);
      if (!summary && !bad.length) bad.push(`no result line (exit ${code})`);
      if (!summary || timedOut) failed = Math.max(failed, 1);
      results[name] = { total, failed, bad, secs: (Date.now() - t0) / 1000 };
      const r = results[name];
      console.log(`${r.failed ? 'FAIL' : 'ok  '}  ${name.padEnd(18)} ${String(r.total).padStart(4)} checks  ${r.secs.toFixed(0).padStart(4)} s`);
      r.bad.slice(0, 12).forEach(l => console.log('    ' + l));
      resolve();
    });
  });
}

async function runPool(list, width) {
  const queue = [...list];
  await Promise.all(Array.from({ length: Math.min(width, queue.length) }, async () => { while (queue.length) await runSuite(queue.shift()); }));
}
await runPool(jobs.filter(j => !QUIET.includes(j.suite)), JOBS);
await runPool(jobs.filter(j => QUIET.includes(j.suite)), Math.min(JOBS, QUIET_JOBS));
servers.forEach(s => s.kill());

const total = Object.values(results).reduce((a, r) => a + r.total, 0);
const failed = Object.values(results).reduce((a, r) => a + r.failed, 0);
console.log(`\n${failed} failed of ${total} checks in ${new Set(jobs.map(j => j.suite)).size} suites, ${((Date.now() - started) / 1000).toFixed(0)} s (logs in ${DIR}/logs)`);
process.exit(failed ? 1 : 0);
