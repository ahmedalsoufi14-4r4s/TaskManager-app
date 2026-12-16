// Screenshots for the README (docs/images/). Sample tasks on a fixed clock,
// served by serve.mjs (node serve.mjs 8765). Run: node docs-shots.mjs
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const BASE = process.env.BASE || 'http://localhost:8765/TaskManager-app/';
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../docs/images') + '/';
fs.mkdirSync(OUT, { recursive: true });

// Wednesday 16 December 2026, 09:00
const NOW = '2026-12-16T09:00:00+01:00';
const T = (id, name, datetime, label, priority, extra = {}) => ({ id, name, datetime, label, priority, completed: false, reminder: 15, ...extra });
const EN = [
  T('1', 'Submit project report', '2026-12-15T17:00', 'university', 'high'),
  T('2', 'Team meeting', '2026-12-16T11:00', 'work', 'medium', { checklist: [{ text: 'Agenda', done: true }, { text: 'Slides', done: true }, { text: 'Demo build', done: false }] }),
  T('3', 'Gym', '2026-12-16T18:30', 'health', 'low', { repeat: { type: 'weekdays', days: [1, 3, 5] } }),
  T('4', 'Call the dentist', '2026-12-17T10:00', 'personal', 'medium'),
  T('5', 'Pay rent', '2026-12-31T09:00', 'personal', 'high', { repeat: { type: 'monthly', day: 31 } }),
  T('6', 'Read chapter 4', '2026-12-18T20:00', 'university', 'low'),
  T('7', 'Buy a gift', '2026-12-16T08:00', 'personal', 'medium', { completed: true, completedAt: '2026-12-16T08:20:00' }),
  { id: '8', name: 'Plan the summer trip', label: 'personal', priority: 'low', completed: false },
];
const AR = [
  T('1', 'تسليم تقرير المشروع', '2026-12-15T17:00', 'university', 'high'),
  T('2', 'اجتماع الفريق', '2026-12-16T11:00', 'work', 'medium', { checklist: [{ text: 'جدول الأعمال', done: true }, { text: 'العرض', done: true }, { text: 'النسخة التجريبية', done: false }] }),
  T('3', 'النادي', '2026-12-16T18:30', 'health', 'low', { repeat: { type: 'weekdays', days: [0, 2, 4] } }),
  T('4', 'الاتصال بطبيب الأسنان', '2026-12-17T10:00', 'personal', 'medium'),
  T('5', 'دفع الإيجار', '2026-12-31T09:00', 'personal', 'high', { repeat: { type: 'monthly', day: 31 } }),
  T('6', 'قراءة الفصل الرابع', '2026-12-18T20:00', 'university', 'low'),
  T('7', 'شراء هدية', '2026-12-16T08:00', 'personal', 'medium', { completed: true, completedAt: '2026-12-16T08:20:00' }),
  { id: '8', name: 'التخطيط لرحلة الصيف', label: 'personal', priority: 'low', completed: false },
];

const browser = await chromium.launch({ channel: 'chrome' });
async function shot(name, { lang = 'en', theme = 'light', width, height, scale = 1, mobile = false, view = 'list', stats = false }) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, isMobile: mobile, hasTouch: mobile, timezoneId: 'Europe/Berlin', locale: lang === 'ar' ? 'ar' : 'en-GB' });
  const page = await context.newPage();
  await page.clock.install({ time: NOW });
  await page.addInitScript(([tasks, lang, theme, view]) => {
    localStorage.setItem('tasks', JSON.stringify(tasks));
    localStorage.setItem('lang', lang);
    localStorage.setItem('theme', theme);
    localStorage.setItem('view', view);
    localStorage.setItem('tour', 'done');
    localStorage.setItem('backupCheck', String(Date.now()));
    localStorage.setItem('statsSince', '2026-12-01');
  }, [lang === 'ar' ? AR : EN, lang, theme, view]);
  await page.goto(BASE);
  await page.waitForSelector('.task-row, .cal-event, .cal-grid, [class*="cal"]', { timeout: 10000 });
  // let the entrance animations and the background settle
  await page.clock.runFor(2500);
  await page.waitForTimeout(600);
  await page.mouse.move(1, 1);
  await page.screenshot({ path: `${OUT}${name}.png` });
  await context.close();
  console.log('saved', name);
}

await shot('desktop-light', { width: 1280, height: 800 });
await shot('desktop-dark', { width: 1280, height: 800, theme: 'dark' });
await shot('desktop-arabic', { width: 1280, height: 800, lang: 'ar' });
await shot('phone-light', { width: 390, height: 844, scale: 2, mobile: true });
await shot('calendar-week', { width: 1280, height: 800, view: 'week' });
await browser.close();
