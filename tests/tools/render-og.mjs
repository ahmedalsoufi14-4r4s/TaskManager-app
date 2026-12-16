// Draws the link preview image (icons/og-image.png, 1200x630) in the
// app's design: the purple band with waves and the yellow progress bar,
// the quick add bar and a few task cards on the light canvas.
// Run: node tools/render-og.mjs
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'url';
import fs from 'fs';
import { REPO } from '../lib.mjs';
import os from 'os';
import path from 'path';

const APP = REPO.slice(0, -1);
const url = file => pathToFileURL(`${APP}/${file}`).href;

const check = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const card = (name, meta, label, bars, done = false, overdue = false) => `
  <div class="card${done ? ' done' : ''}${overdue ? ' overdue' : ''}">
    <span class="box">${done ? check : ''}</span>
    <div class="info">
      <div class="name">${name}</div>
      <div class="meta"><span class="${overdue ? 'late' : ''}">${meta}</span><span class="pill">${label}</span>
        <span class="bars">${[1, 2, 3].map(i => `<i class="${i <= bars ? 'on' : ''}"></i>`).join('')}</span></div>
    </div>
  </div>`;

const html = `<!DOCTYPE html><html><head><style>
@font-face { font-family: Inter; src: url('${url('fonts/inter-latin.woff2')}'); font-weight: 100 900; }
@font-face { font-family: Cairo; src: url('${url('fonts/cairo-arabic.woff2')}'); font-weight: 200 1000; }
* { box-sizing: border-box; margin: 0; }
body { width: 1200px; height: 630px; overflow: hidden; background: #f7f6fb; font-family: Inter, Cairo, sans-serif; color: #1c1633; position: relative; }
.blob { position: absolute; border-radius: 50%; }
.b1 { width: 520px; height: 520px; left: -160px; top: 330px; background: radial-gradient(circle, rgba(46,31,107,.13), rgba(46,31,107,0) 70%); }
.b2 { width: 420px; height: 420px; right: 300px; top: 380px; background: radial-gradient(circle, rgba(255,212,59,.28), rgba(255,212,59,0) 70%); }
.band { position: absolute; inset: 0 0 auto 0; height: 330px; background: #2e1f6b; overflow: hidden; }
.band::before { content: ''; position: absolute; inset: 0; background-image: radial-gradient(rgba(255,255,255,.09) 2px, transparent 2.5px); background-size: 28px 28px; }
.glow1 { position: absolute; width: 640px; height: 640px; left: -200px; top: -330px; border-radius: 50%; background: radial-gradient(circle, rgba(185,168,255,.35), rgba(185,168,255,0) 70%); }
.glow2 { position: absolute; width: 520px; height: 520px; right: -120px; top: -260px; border-radius: 50%; background: radial-gradient(circle, rgba(255,212,59,.22), rgba(255,212,59,0) 70%); }
.waves { position: absolute; left: 0; bottom: -2px; width: 1200px; height: 90px; }
.brand { position: absolute; left: 72px; top: 58px; display: flex; align-items: center; gap: 22px; }
.brand img { width: 84px; height: 84px; border-radius: 22px; box-shadow: 0 8px 24px rgba(0,0,0,.25); }
h1 { color: #fff; font-size: 60px; font-weight: 800; letter-spacing: -0.02em; line-height: 1; }
.ar { color: #ffd43b; font-family: Cairo, sans-serif; font-size: 30px; font-weight: 700; margin-top: 6px; direction: rtl; text-align: left; }
.tag { position: absolute; left: 72px; top: 182px; color: #fff; font-size: 24px; font-weight: 500; max-width: 540px; line-height: 1.35; opacity: .95; }
.progress { position: absolute; left: 72px; top: 262px; width: 420px; }
.progress .row { display: flex; justify-content: space-between; color: #fff; font-size: 17px; font-weight: 600; margin-bottom: 8px; }
.progress .row b { color: #ffd43b; font-size: 20px; }
.track { height: 12px; border-radius: 99px; background: rgba(255,255,255,.18); }
.fill { width: 75%; height: 100%; border-radius: 99px; background: #ffd43b; }
.quick { position: absolute; left: 72px; top: 400px; width: 470px; height: 68px; display: flex; align-items: center; gap: 12px; padding: 0 10px 0 22px; background: #fff; border: 2px solid #b9a8ff; border-radius: 20px; box-shadow: 0 10px 30px rgba(46,31,107,.14); font-size: 22px; }
.quick .plus { width: 30px; height: 30px; border-radius: 50%; border: 2.5px solid #2e1f6b; position: relative; flex-shrink: 0; }
.quick .plus::before, .quick .plus::after { content: ''; position: absolute; background: #2e1f6b; border-radius: 2px; left: 50%; top: 50%; transform: translate(-50%, -50%); }
.quick .plus::before { width: 14px; height: 2.5px; } .quick .plus::after { width: 2.5px; height: 14px; }
.quick .text { flex: 1; color: #1c1633; font-weight: 500; }
.quick .btn { background: #ffd43b; color: #1c1633; font-weight: 800; font-size: 19px; padding: 12px 20px; border-radius: 14px; box-shadow: 0 0 0 2px #2e1f6b; }
.note { position: absolute; left: 76px; top: 492px; color: #5d5775; font-size: 20px; font-weight: 500; }
.note b { color: #2e1f6b; }
.list { position: absolute; right: 56px; top: 150px; width: 450px; display: flex; flex-direction: column; gap: 14px; }
.group { color: #2e1f6b; font-size: 16px; font-weight: 800; letter-spacing: .04em; text-transform: uppercase; margin: 4px 0 -4px 6px; }
.band-group { color: #fff; }
.card { display: flex; align-items: center; gap: 16px; padding: 18px 20px; background: #fff; border: 1px solid #e4e1ee; border-radius: 18px; box-shadow: 0 10px 28px rgba(28,22,51,.12), 0 2px 6px rgba(28,22,51,.06); position: relative; overflow: hidden; }
.card.overdue::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 6px; background: #c62828; }
.box { width: 30px; height: 30px; border-radius: 9px; border: 2.5px solid #2e1f6b; flex-shrink: 0; display: grid; place-items: center; }
.done .box { background: #2e1f6b; }
.name { font-size: 21px; font-weight: 700; }
.done .name { color: #5d5775; text-decoration: line-through; }
.meta { display: flex; align-items: center; gap: 12px; margin-top: 6px; font-size: 15px; color: #5d5775; font-weight: 500; }
.late { color: #c62828; font-weight: 700; }
.pill { color: #2e1f6b; background: #efedf6; padding: 3px 10px; border-radius: 99px; font-weight: 700; font-size: 14px; }
.bars { display: inline-flex; gap: 3px; align-items: flex-end; height: 16px; }
.bars i { width: 5px; border-radius: 2px; background: #d9d5e8; }
.bars i:nth-child(1) { height: 7px; } .bars i:nth-child(2) { height: 11px; } .bars i:nth-child(3) { height: 16px; }
.bars i.on { background: #2e1f6b; }
</style></head><body>
<span class="blob b1"></span><span class="blob b2"></span>
<div class="band">
  <span class="glow1"></span><span class="glow2"></span>
  <svg class="waves" viewBox="0 0 1200 90" preserveAspectRatio="none">
    <path d="M0 40 C 200 10, 400 70, 600 40 S 1000 10, 1200 40 V90 H0z" fill="rgba(255,255,255,.08)"/>
    <path d="M0 58 C 220 30, 420 86, 640 58 S 1020 34, 1200 60 V90 H0z" fill="rgba(185,168,255,.16)"/>
    <path d="M0 74 C 240 56, 460 96, 700 76 S 1040 58, 1200 76 V90 H0z" fill="#f7f6fb"/>
  </svg>
  <div class="brand">
    <img src="${url('icons/icon-192.png')}" alt="">
    <div><h1>Task Manager</h1><div class="ar">مدير المهام</div></div>
  </div>
  <p class="tag">Add tasks in plain words, get reminders and see your day at a glance.</p>
  <div class="progress"><div class="row"><span>Today’s progress</span><b>3 of 4</b></div><div class="track"><div class="fill"></div></div></div>
</div>
<div class="quick"><span class="plus"></span><span class="text">Gym tomorrow 7pm</span><span class="btn">Add task</span></div>
<p class="note">Works offline · English and <b>العربية</b> · No sign-up</p>
<div class="list">
  ${card('Finish the project report', 'Today, 5:00 PM · in 3 h', 'Work', 3)}
  ${card('Gym', 'Tomorrow, 7:00 PM', 'Health', 1)}
  ${card('Pay the phone bill', 'Overdue by 1 day', 'Personal', 2, false, true)}
  ${card('Read chapter 4', 'Done', 'University', 2, true)}
</div>
</body></html>`;

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
// From a file, so the page may load the app's local fonts and icon
const tmp = path.join(os.tmpdir(), 'og-image.html');
fs.writeFileSync(tmp, html);
await page.goto(pathToFileURL(tmp).href, { waitUntil: 'load' });
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: `${APP}/icons/og-image.png`, clip: { x: 0, y: 0, width: 1200, height: 630 } });
await browser.close();
console.log('wrote icons/og-image.png');
