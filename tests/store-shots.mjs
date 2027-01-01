// Screenshots for the manifest (screenshots/) and for the store listing
// (a folder outside the repo, 1366x768 for desktop), on a fixed clock with
// sample tasks. Served by serve.mjs (node serve.mjs 8765).
// Run: node store-shots.mjs     STORE_DIR=<folder> to change where the listing goes
//      node store-shots.mjs desktop   the Windows desktop app's listing: its
//      texts (a stand-in for its bridge; the page is the same), a shot of
//      reminders from the tray, no phone shots, nothing in screenshots/
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';
import { REPO } from './lib.mjs';

const BASE = process.env.BASE || 'http://localhost:8765/TaskManager-app/';
const STORE = process.env.STORE_DIR || path.resolve(REPO, '../Awwal-store-listing');
const DESKTOP = process.argv[2] === 'desktop';
const REPO_SHOTS = REPO + 'screenshots/';
fs.mkdirSync(REPO_SHOTS, { recursive: true });
for (const lang of ['en', 'ar']) fs.mkdirSync(`${STORE}/screenshots/${lang}`, { recursive: true });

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
  T('9', 'Book the flights', '2026-12-22T12:00', 'personal', 'medium'),
  T('10', 'Send the invoice', '2026-12-23T15:00', 'work', 'high'),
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
  T('9', 'حجز تذاكر الطيران', '2026-12-22T12:00', 'personal', 'medium'),
  T('10', 'إرسال الفاتورة', '2026-12-23T15:00', 'work', 'high'),
  { id: '8', name: 'التخطيط لرحلة الصيف', label: 'personal', priority: 'low', completed: false },
];

const browser = await chromium.launch({ channel: 'chrome' });

async function shot({ file, lang = 'en', theme = 'light', width, height, scale = 1, mobile = false, view = 'list', then = null, to = [] }) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, isMobile: mobile, hasTouch: mobile, timezoneId: 'Europe/Berlin', locale: lang === 'ar' ? 'ar' : 'en-GB' });
  if (DESKTOP) {
    await context.grantPermissions(['notifications'], { origin: new URL(BASE).origin });
    await context.addInitScript(() => {
      localStorage.setItem('notifications', 'true');
      const none = () => Promise.resolve(true);
      window.awwalDesktop = { hello() {}, notify: none, closeReminder() {}, wakeAt() {}, testReminder: none, openNotificationSettings() {}, onReminder() {}, onWake() {}, onCommand() {} };
    });
  }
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
    localStorage.setItem('hintAdd', 'done');
    localStorage.setItem('hintCard', 'done');
  }, [lang === 'ar' ? AR : EN, lang, theme, view]);
  await page.goto(BASE);
  await page.waitForSelector('#btn-add svg', { state: 'attached', timeout: 10000 });
  await page.clock.runFor(2500);
  await page.waitForTimeout(500);
  if (then) {
    await then(page, lang);
    await page.clock.runFor(1500);
    await page.waitForTimeout(500);
  }
  await page.mouse.move(1, 1);
  const buffer = await page.screenshot();
  for (const dest of to) fs.writeFileSync(dest, buffer);
  await context.close();
  console.log('saved', file, `${width * scale}x${height * scale}`);
}

const openAdd = async (page, lang) => {
  await page.click('#btn-add');
  await page.waitForSelector('#modal-overlay.active');
  await page.fill('#input-name', lang === 'ar' ? 'موعد طبيب الأسنان' : 'Dentist appointment');
  await page.click('[data-quick-date="tomorrow"]');
  await page.fill('#input-time', lang === 'ar' ? '10:00 ص' : '10:00 AM');
  // Leave the time field without landing on a button (no tip showing)
  await page.locator('#input-name').focus();
};
const openStats = async page => {
  await page.click('#btn-stats-card');
  await page.waitForSelector('.stats-overlay.active');
  await page.clock.runFor(2000);
};

// The menu's Notifications part: reminders from the tray, on
const openReminders = async page => {
  await page.click('#btn-menu');
  await page.waitForSelector('.aside-overlay.active');
  await page.clock.runFor(1000);
  await page.evaluate(() => {
    document.activeElement?.blur();
    const row = document.getElementById('pref-notifications').closest('.pref-row');
    row.scrollIntoView({ block: 'start' });
    row.closest('.aside, aside, [class*="aside"]')?.scrollBy?.(0, -16);
  });
};

const D = { width: 1366, height: 768 };
const P = { width: 360, height: 640, scale: 1.5, mobile: true };

if (DESKTOP) {
  for (const lang of ['en', 'ar']) {
    const dir = `${STORE}/screenshots/${lang}/`;
    await shot({ file: '1-tasks', lang, ...D, to: [dir + '1-tasks.png'] });
    await shot({ file: '2-calendar', lang, ...D, view: 'month', then: async page => { await page.evaluate(() => scrollTo(0, 330)); }, to: [dir + '2-calendar.png'] });
    await shot({ file: '3-add-task', lang, ...D, then: openAdd, to: [dir + '3-add-task.png'] });
    await shot({ file: '4-statistics', lang, ...D, then: openStats, to: [dir + '4-statistics.png'] });
    await shot({ file: '5-dark', lang, theme: 'dark', ...D, to: [dir + '5-dark.png'] });
    await shot({ file: '6-reminders', lang, ...D, then: openReminders, to: [dir + '6-reminders.png'] });
  }
  await browser.close();
  process.exit(0);
}

for (const lang of ['en', 'ar']) {
  const dir = `${STORE}/screenshots/${lang}/`;
  await shot({ file: '1-tasks', lang, ...D, to: [dir + '1-tasks.png', ...(lang === 'en' ? [REPO_SHOTS + 'desktop-tasks.png'] : [])] });
  await shot({ file: '2-calendar', lang, ...D, view: 'month', then: async page => { await page.evaluate(() => scrollTo(0, 330)); }, to: [dir + '2-calendar.png', ...(lang === 'en' ? [REPO_SHOTS + 'desktop-calendar.png'] : [])] });
  await shot({ file: '3-add-task', lang, ...D, then: openAdd, to: [dir + '3-add-task.png'] });
  await shot({ file: '4-statistics', lang, ...D, then: openStats, to: [dir + '4-statistics.png'] });
  await shot({ file: '5-dark', lang, theme: 'dark', ...D, to: [dir + '5-dark.png', ...(lang === 'ar' ? [REPO_SHOTS + 'desktop-arabic-dark.png'] : [])] });
  await shot({ file: 'phone-tasks', lang, ...P, to: [dir + 'phone-tasks.png', ...(lang === 'en' ? [REPO_SHOTS + 'phone-tasks.png'] : [])] });
  await shot({ file: 'phone-add', lang, ...P, then: openAdd, to: [dir + 'phone-add.png', ...(lang === 'en' ? [REPO_SHOTS + 'phone-add.png'] : [])] });
}
await browser.close();
