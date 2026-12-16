// Local checks of the Worker's own date and time logic in /parse, with
// made-up model answers: no network, no API calls.
// Run: node worker-unit.mjs
import { ROUTES } from '../worker/src/routes.js';

const clean = Object.values(ROUTES)[0].clean;
const base = { name: 'x', time_only: false, day_named: '', next_week: false, said_today: false, date: '', day_part: '', clock: '', in_minutes: '', time: '',
  label: 'personal', custom_label: '', priority: 'low', priority_said: false, reminder: '' };
const at = now => ({ text: 'x', now, tz: 'Asia/Riyadh' });
const say = (text, now) => ({ text, now, tz: 'Asia/Riyadh' });
const SAT = at('2026-11-21T19:00'); // a Saturday

const cases = [
  // Dates
  ['next week alone is today + 7', SAT, { next_week: true, date: '2026-11-23' }, { date: '2026-11-28' }],
  ['a weekday with next week keeps the model date', SAT, { next_week: true, day_named: 'thursday', date: '2026-11-26' }, { date: '2026-11-26' }],
  ['Saturday said on a Saturday is 7 days ahead', SAT, { day_named: 'saturday', date: '2026-11-21' }, { date: '2026-11-28' }],
  ['Saturday today stays today', SAT, { day_named: 'saturday', said_today: true, date: '2026-11-21' }, { date: '2026-11-21' }],
  ['a weekday alone is the next one', SAT, { day_named: 'wednesday', date: '2026-11-26' }, { date: '2026-11-25' }],
  ['a clock time with no day has no date', SAT, { time_only: true, date: '2026-11-21', time: '18:00', day_part: 'evening' }, { date: null }],
  // Parts of the day
  ['afternoon alone is 16:00', SAT, { day_part: 'afternoon', time: '15:30', time_only: true }, { time: '16:00' }],
  ['tonight alone is 21:00 even with no model time', SAT, { day_part: 'night', said_today: true, date: '2026-11-21' }, { time: '21:00' }],
  ['3 العصر is 15:00', SAT, { day_part: 'afternoon', clock: '3:00', time: '15:30' }, { time: '15:00' }],
  ['4 إلا ربع العصر is 15:45', SAT, { day_part: 'afternoon', clock: '3:45', time: '15:45' }, { time: '15:45' }],
  ['٥ ونص المسا is 17:30', SAT, { day_part: 'isha', clock: '5:30', time: '17:30' }, { time: '17:30' }],
  ['12 noon is 12:00', SAT, { day_part: 'noon', clock: '12:00', time: '12:00' }, { time: '12:00' }],
  ['8 in the morning is 08:00', SAT, { day_part: 'morning', clock: '8:00', time: '08:00' }, { time: '08:00' }],
  ['11 الليل is 23:00', SAT, { day_part: 'night', clock: '11:00', time: '23:00' }, { time: '23:00' }],
  ['12 at night keeps the model time', SAT, { day_part: 'night', clock: '12:00', time: '23:59' }, { time: '23:59' }],
  ['no part of the day keeps the model time', SAT, { clock: '2:30', time: '14:30' }, { time: '14:30' }],
  // In N hours or minutes
  ['بعد ساعتين with no model time', SAT, { in_minutes: '120' }, { date: '2026-11-21', time: '21:00' }],
  ['بعد نص ساعة', at('2026-11-21T19:45'), { in_minutes: '30', time: '19:00' }, { date: '2026-11-21', time: '20:15' }],
  ['in 2 hours past midnight moves the date', at('2026-11-21T23:10'), { in_minutes: '120' }, { date: '2026-11-22', time: '01:10' }],
  ['in 30 minutes at the end of a month and year', at('2026-12-31T23:45'), { in_minutes: '30' }, { date: '2027-01-01', time: '00:15' }],
  ['the offset wins over a wrong model date and time', SAT, { in_minutes: '90', date: '2026-11-22', time: '09:00' }, { date: '2026-11-21', time: '20:30' }],
  ['an empty offset keeps the model answer', SAT, { in_minutes: '', date: '2026-11-22', time: '09:00' }, { date: '2026-11-22', time: '09:00' }],
  ['a bad offset is ignored', SAT, { in_minutes: '2h', date: '2026-11-22', time: '09:00' }, { date: '2026-11-22', time: '09:00' }],
  ['zero is ignored', SAT, { in_minutes: '0', time: '09:00' }, { time: '09:00' }],
  ['more than a week is ignored', SAT, { in_minutes: '10081', date: '2026-11-22' }, { date: '2026-11-22' }],
  ['an offset past tomorrow lowers a high by kind to medium', SAT, { in_minutes: '4320', priority: 'high' }, { date: '2026-11-24', priority: 'medium' }],
  // A bare hour: 1 to 6 is PM, 7 to 12 the next one from now
  ['الساعة 5 with no model time is 17:00', say('قهوة مع الشباب الساعة 5', '2026-11-21T10:00'), { clock: '5:00', time_only: true }, { time: '17:00', date: null }],
  ['1 is 13:00 even in the morning', say('call mom at 1', '2026-11-21T08:00'), { clock: '1:00', time: '01:00' }, { time: '13:00' }],
  ['6:30 is 18:30', say('meeting at 6:30', '2026-11-21T07:00'), { clock: '6:30', time: '06:30' }, { time: '18:30' }],
  ['8 before 8 AM is 08:00', say('gym at 8', '2026-11-21T06:00'), { clock: '8:00', time: '20:00' }, { time: '08:00' }],
  ['8 after 8 AM is 20:00', say('gym at 8', '2026-11-21T10:00'), { clock: '8:00', time: '08:00' }, { time: '20:00' }],
  ['8 after 8 PM is 08:00 (the app picks tomorrow)', say('gym at 8', '2026-11-21T21:00'), { clock: '8:00', time: '20:00' }, { time: '08:00' }],
  ['11:30 at 11:00 is 11:30', say('pay rent at 11:30', '2026-11-21T11:00'), { clock: '11:30' }, { time: '11:30' }],
  ['12 before noon is 12:00', say('lunch at 12', '2026-11-21T09:00'), { clock: '12:00' }, { time: '12:00' }],
  ['12 after noon is 00:00', say('call at 12', '2026-11-21T15:00'), { clock: '12:00', time: '12:00' }, { time: '00:00' }],
  ['tomorrow at 9 is 09:00', say('dentist tomorrow at 9', '2026-11-21T22:00'), { clock: '9:00', date: '2026-11-22', time: '21:00' }, { date: '2026-11-22', time: '09:00' }],
  ['بكرة الساعة 4 is 16:00', say('اجتماع بكرة الساعة 4', '2026-11-21T22:00'), { clock: '4:00', date: '2026-11-22', time: '' }, { date: '2026-11-22', time: '16:00' }],
  ['Arabic-Indic ٥ said as clock 5:00 is 17:00', say('قهوة الساعة ٥', '2026-11-21T10:00'), { clock: '5:00' }, { time: '17:00' }],
  ['7pm keeps the model time', say('gym tomorrow 7pm', '2026-11-21T10:00'), { clock: '7:00', date: '2026-11-22', time: '19:00' }, { time: '19:00' }],
  ['7 am keeps the model time', say('walk at 7 am', '2026-11-21T10:00'), { clock: '7:00', time: '07:00' }, { time: '07:00' }],
  ['5 م keeps the model time', say('اجتماع الساعة 5 م', '2026-11-21T10:00'), { clock: '5:00', time: '17:00' }, { time: '17:00' }],
  ['9 ص keeps the model time', say('اجتماع الساعة 9 ص', '2026-11-21T10:00'), { clock: '9:00', time: '09:00' }, { time: '09:00' }],
  ['مع after a number is not م', say('قهوة 5 مع الشباب', '2026-11-21T10:00'), { clock: '5:00', time: '05:00' }, { time: '17:00' }],
  ['a 24-hour 17:00 keeps the model time', say('call at 17:00', '2026-11-21T10:00'), { clock: '5:00', time: '17:00' }, { time: '17:00' }],
  ['a 24-hour 09:00 keeps the model time', say('call at 09:00', '2026-11-21T10:00'), { clock: '9:00', time: '09:00' }, { time: '09:00' }],
  ['a part of the day still decides (3 العصر)', say('سلّم تقرير الجامعة بكرة الساعة 3 العصر', '2026-11-21T10:00'), { clock: '3:00', day_part: 'afternoon', time: '15:30' }, { time: '15:00' }],
  ['no clock keeps the model answer', say('read a book', '2026-11-21T10:00'), { clock: '', time: '' }, { time: null }],
  ['in N hours still wins', say('بعد ساعتين', '2026-11-21T10:00'), { clock: '', in_minutes: '120' }, { time: '12:00' }],
  // Names: at most 4 words, no little word left at the end, no empty name
  ['a long name is cut to 4 words', SAT, { name: 'Prepare the slides for the client meeting' }, { name: 'Prepare the slides' }],
  ['a name of 4 words is kept', SAT, { name: 'Buy milk and eggs' }, { name: 'Buy milk and eggs' }],
  ['an Arabic name over 4 words is cut', SAT, { name: 'سلم تقرير الجامعة للدكتور أحمد غدا' }, { name: 'سلم تقرير الجامعة للدكتور' }],
  ['an empty name falls back to the note', say('gym', '2026-11-21T10:00'), { name: '' }, { name: 'gym' }],
  // The answer has no new keys
  ['the answer keeps its fields', SAT, { in_minutes: '60' }, { keys: 'date,label,name,priority,time' }],
];

let failed = 0;
for (const [name, input, answer, want] of cases) {
  const got = clean({ ...base, ...answer }, input);
  got.keys = Object.keys(got).sort().join();
  const wrong = Object.keys(want).filter(k => got[k] !== want[k]);
  if (wrong.length) failed++;
  console.log(`${wrong.length ? 'FAIL' : 'PASS'}  ${name}${wrong.length ? '  -> ' + wrong.map(k => `${k}: got ${got[k]}, want ${want[k]}`).join('; ') : ''}`);
}
console.log(`${failed} failed of ${cases.length}`);
process.exit(failed ? 1 : 0);
