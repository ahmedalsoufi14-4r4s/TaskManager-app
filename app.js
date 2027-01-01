// ─── DATA ────────────────────────────────────────────

let tasks = [];

function loadTasks() {
  const stored = localStorage.getItem('tasks');
  const parsed = stored ? JSON.parse(stored) : [];
  // Missing fields get safe defaults, so a task from sync never breaks the list
  tasks = parsed.map(cleanTask).filter(Boolean).map(t => ({
    ...t,
    completed: t.completed ?? false
  }));
  rememberSaved();
  // The day completion times started to be recorded (Statistics says so)
  if (!localStorage.getItem('statsSince')) localStorage.setItem('statsSince', toDateValue(new Date()));
}

// When a task was ticked, as local time like a deadline: "2027-01-20T10:05:30".
// Only completed tasks have it; tasks done before it existed have none.
function completedStamp(d = new Date()) {
  return `${toDateValue(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

// A task that is not done any more keeps no completion time
function reopened(task) {
  const { completedAt, ...open } = task;
  return { ...open, completed: false };
}

// fromSync: the change came from another device (sync.js), so it keeps its
// times and is not sent back
function saveTasks(fromSync = false) {
  // Sample tasks shown during the tour (tour.js) are never saved
  const kept = tasks.filter(task => !task.sample);
  if (!fromSync) stampChanges(kept);
  localStorage.setItem('tasks', JSON.stringify(kept));
  rememberSaved();
  // Keeps smart search's stored task vectors in step (semantic.js). The
  // smart* calls do nothing until that file has loaded.
  window.smartTasksChanged?.();
  if (!fromSync) window.syncTasksChanged?.();
  // The service worker's copy for reminders while the app is closed
  mirrorReminders();
}

// Sync keeps the newest change of each task, so every change records when
// it was made: updatedAt, in ms. It is added only while sync is on (tasks
// get one on their first sync) and kept up to date once a task has it, so
// the stored format stays as it was without sync. While sync is on, a
// deleted task leaves a record of when (syncDeleted, id -> time) so it
// doesn't come back.
let savedForms = new Map();
const taskForm = ({ updatedAt, ...task }) => JSON.stringify(task);
const syncIsOn = () => localStorage.getItem('syncCode') !== null;
// The device clock, corrected by the server's when they differ (sync.js)
const syncNow = () => Date.now() + (Number(localStorage.getItem('syncOffset')) || 0);

function rememberSaved() {
  savedForms = new Map(tasks.filter(task => !task.sample).map(task => [task.id, taskForm(task)]));
}

function stampChanges(kept) {
  const now = syncNow();
  const deleted = syncIsOn() ? JSON.parse(localStorage.getItem('syncDeleted') || '{}') : null;
  const ids = new Set();
  kept.forEach(task => {
    ids.add(task.id);
    if (savedForms.get(task.id) === taskForm(task)) return;
    if (deleted || 'updatedAt' in task) task.updatedAt = now;
    if (deleted) delete deleted[task.id];
  });
  if (!deleted) return;
  savedForms.forEach((form, id) => {
    if (!ids.has(id)) deleted[id] = now;
  });
  localStorage.setItem('syncDeleted', JSON.stringify(deleted));
}

// Reminders are stored on a task as minutes before the deadline (0 is at
// the deadline), or null for none. Tasks saved before reminders could be
// chosen have no field and keep the old 15 minutes.
const DEFAULT_REMINDER = 15;
const REMINDER_PRESETS = [0, 5, 15, 30, 60, 1440];
const MAX_REMINDER = 30 * 1440;

function validReminder(value) {
  return value === null || (Number.isInteger(value) && value >= 0 && value <= MAX_REMINDER);
}

function taskReminder(task) {
  return task.reminder !== undefined && validReminder(task.reminder) ? task.reminder : DEFAULT_REMINDER;
}

// What new tasks start with: the menu's Default reminder
function defaultReminder() {
  const saved = localStorage.getItem('defaultReminder');
  if (saved === 'none') return null;
  return saved !== null && REMINDER_PRESETS.includes(Number(saved)) ? Number(saved) : DEFAULT_REMINDER;
}

// reminderParts() and leadText() are in reminders.js

// "30 minutes before", "At the deadline" or "No reminder", or the card's
// shorter "30 min before"
function reminderText(minutes, short = false) {
  if (minutes === null) return t('reminder.none');
  if (minutes === 0) return t(short ? 'reminder.cardAt' : 'reminder.atDeadline');
  const { unit, count } = reminderParts(minutes);
  return t(short ? 'reminder.card' : 'reminder.option', { amount: t(`${short ? 'unit' : 'unitLong'}.${unit}`, { count }) });
}

// ── Repeat ──
// A repeating task has one more field, repeat:
//   { type: daily | weekdays | weekly | monthly | yearly | custom,
//     days: weekdays 0-6 (weekdays, and custom weeks),
//     every, unit: day | week (custom),
//     day: the day of the month it falls on (monthly, yearly),
//     until: "YYYY-MM-DD" or times: how many are left, this one included,
//     keep: the name, deadline, label, priority and reminder the next
//       ones go back to after "This task only" }
// Tasks without it, and any it can't read, don't repeat.
const REPEAT_TYPES = ['daily', 'weekdays', 'weekly', 'monthly', 'yearly', 'custom'];
const DATE_VALUE = /^\d{4}-\d{2}-\d{2}$/;
const isWholeIn = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

function validRepeat(repeat) {
  if (!repeat || typeof repeat !== 'object' || !REPEAT_TYPES.includes(repeat.type)) return false;
  if (repeat.days !== undefined && !(Array.isArray(repeat.days) && repeat.days.length && repeat.days.every(d => isWholeIn(d, 0, 6)))) return false;
  if (repeat.type === 'weekdays' && !repeat.days) return false;
  if (repeat.type === 'custom' && !(isWholeIn(repeat.every, 1, 99) && ['day', 'week'].includes(repeat.unit))) return false;
  if (repeat.day !== undefined && !isWholeIn(repeat.day, 1, 31)) return false;
  if (repeat.until !== undefined && !(typeof repeat.until === 'string' && DATE_VALUE.test(repeat.until))) return false;
  if (repeat.times !== undefined && !isWholeIn(repeat.times, 1, 999)) return false;
  return true;
}

// The task's repeat, or null. Never without a date.
function taskRepeat(task) {
  return hasDate(task) && validRepeat(task.repeat) ? task.repeat : null;
}

// Dates as "YYYY-MM-DD", counted in UTC so clock changes never shift a day
const dateUTC = date => new Date(`${date}T00:00:00Z`);
const weekdayOf = date => dateUTC(date).getUTCDay();
const daysInMonth = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();

function addDaysTo(date, days) {
  const d = dateUTC(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// The date months later on the given day of the month, or the last day
// of a shorter month (the 31st falls on 30 April and 28 or 29 February)
function addMonthsTo(date, months, day) {
  const [year, month] = date.split('-').map(Number);
  const index = year * 12 + month - 1 + months;
  const y = Math.floor(index / 12);
  const m = index % 12 + 1;
  return `${y}-${pad(m)}-${pad(Math.min(day, daysInMonth(y, m)))}`;
}

// The next day after date on one of the weekdays, in weeks every apart
// (weeks start on Sunday)
function nextWeekday(date, days, every = 1) {
  const today = weekdayOf(date);
  const sorted = [...days].sort((a, b) => a - b);
  const later = sorted.find(d => d > today);
  return later !== undefined ? addDaysTo(date, later - today) : addDaysTo(date, 7 * every - today + sorted[0]);
}

// One step of the repeat from a date
function repeatStep(repeat, date) {
  const day = repeat.day || Number(date.slice(8));
  switch (repeat.type) {
    case 'daily': return addDaysTo(date, 1);
    case 'weekdays': return nextWeekday(date, repeat.days);
    case 'weekly': return addDaysTo(date, 7);
    case 'monthly': return addMonthsTo(date, 1, day);
    case 'yearly': return addMonthsTo(date, 12, day);
    default: return repeat.unit === 'day' ? addDaysTo(date, repeat.every)
      : nextWeekday(date, repeat.days || [weekdayOf(date)], repeat.every);
  }
}

// The next deadline ("YYYY-MM-DDTHH:mm") of a repeating task, or null
// when the repeat has ended. An overdue task's next one comes after today,
// so missed ones never pile up.
function nextDeadline(task, now = new Date()) {
  const repeat = taskRepeat(task);
  if (!repeat || repeat.times === 1) return null;
  const base = repeat.keep && DATE_VALUE.test(String(repeat.keep.datetime).slice(0, 10)) ? repeat.keep.datetime : task.datetime;
  let after = task.datetime.slice(0, 10);
  if (new Date(task.datetime) <= now) {
    const today = toDateValue(now);
    if (today > after) after = today;
  }
  let date = repeatStep(repeat, base.slice(0, 10));
  for (let i = 0; date <= after && i < 40000; i++) date = repeatStep(repeat, date);
  if (repeat.until && date > repeat.until) return null;
  return toDatetimeValue(new Date(`${date}T${base.slice(11, 16)}`));
}

// The next task of a repeating one, or null: a new id, the same details
// (or the kept ones) and reminder, one fewer left. The id comes from the
// series (the task completed) and its date, so two synced devices that
// complete the same task make the same next one, not two.
function nextRepeatTask(task, now = new Date()) {
  const datetime = nextDeadline(task, now);
  if (!datetime) return null;
  const { keep, ...repeat } = task.repeat;
  const from = keep || task;
  if (repeat.times) repeat.times -= 1;
  const items = taskChecklist(task);
  return {
    id:        repeatNextId(task),
    name:      from.name,
    datetime,
    label:     from.label,
    priority:  from.priority,
    completed: false,
    reminder:  taskReminder(from),
    repeat,
    // The same items, unticked
    ...(items.length ? { checklist: items.map(item => ({ ...item, done: false })) } : {}),
  };
}

// The weekdays repeat in the current language: Sunday to Thursday in
// Arabic, Monday to Friday in English
const workWeek = () => currentLang === 'ar' ? [0, 1, 2, 3, 4] : [1, 2, 3, 4, 5];

// A repeat from a type read from words (quick add, AI features)
function repeatFromType(type, date) {
  if (!REPEAT_TYPES.includes(type) || type === 'custom' || !date) return null;
  if (type === 'weekdays') return { type, days: workWeek() };
  if (type === 'monthly' || type === 'yearly') return { type, day: Number(date.slice(8)) };
  return { type };
}

// "Every week", "Every 2 weeks on Mon, Wed" («كل أسبوعين: الاثنين، الأربعاء»)
function repeatText(repeat) {
  if (repeat.type !== 'custom') return t(`repeat.text.${repeat.type}`);
  const text = t(`repeat.text.every.${repeat.unit}`, { count: repeat.every });
  if (repeat.unit === 'day' || !repeat.days) return text;
  const start = dateNames().weekStart;
  const days = [...repeat.days].sort((a, b) => (a - start + 7) % 7 - (b - start + 7) % 7)
    .map(d => dateNames().daysShort[d]).join(t('repeat.daySep'));
  return t('repeat.text.onDays', { text, days });
}

// Checklist: items inside a task, one optional field,
//   checklist: [{ text: "Buy milk", done: false }, ...]
// Tasks and backups without it have no items, and anything it holds that
// can't be read as an item is left out.
const MAX_CHECKLIST = 50;
const MAX_ITEM_LENGTH = 200;

function taskChecklist(task) {
  if (!Array.isArray(task.checklist)) return [];
  return task.checklist
    .filter(item => item && typeof item.text === 'string' && item.text.trim())
    .slice(0, MAX_CHECKLIST)
    .map(item => ({ text: item.text.trim().slice(0, MAX_ITEM_LENGTH), done: item.done === true }));
}

const checklistDone = items => items.length > 0 && items.every(item => item.done);

// An id in the form of a UUID made from text: four 32-bit FNV-1a hashes
function repeatNextId(task) {
  const text = `${task.id}|${task.datetime}`;
  const hex = [0x811c9dc5, 0x050c5d1f, 0x2b3b1c4d, 0x6a09e667].map(seed => {
    let h = seed;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return (h >>> 0).toString(16).padStart(8, '0');
  }).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// Random UUID, with a fallback where crypto.randomUUID is missing (old
// browsers, plain http). Older tasks keep their numeric string ids.
function generateId() {
  if (window.crypto && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return Date.now().toString(36)
    + Math.random().toString(36).slice(2, 10)
    + Math.random().toString(36).slice(2, 10);
}

// ─── RENDER ──────────────────────────────────────────

const taskListEl = document.getElementById('task-list');
const emptyStateEl = document.getElementById('empty-state');

let selectedIds = new Set();
// Cards whose checklist is open (kept while the list redraws)
const openChecklists = new Set();
// The search text of the current draw, and cards whose search-opened
// checklist the user closed again (cleared when the text changes)
let searchQuery = '';
const searchClosed = new Set();
// Select mode: a tap on a card selects it instead of opening it
let selecting = false;
let currentSort = localStorage.getItem('sort') || 'deadline';

// Order the groups appear in the list (titles come from i18n.js)
const GROUPS = ['overdue', 'today', 'upcoming', 'completed', 'nodate'];
const GROUP_ICONS = {
  overdue: 'alarm-clock', today: 'sun', upcoming: 'calendar-days', completed: 'circle-check',
  nodate: 'calendar-off', related: 'sparkles',
};

const PRIORITY_RANK = { high: 0, medium: 1, low: 2 };

// Tasks from a backup file or another device keep every field as it is, but
// the fields the page puts into markup are made safe: the name and label are
// text, the priority is one of the three, the deadline is text. A valid task
// comes out unchanged; something that is not a task comes out null.
function cleanTask(task) {
  if (!task || typeof task !== 'object' || Array.isArray(task)) return null;
  const clean = { ...task, name: String(task.name ?? '') };
  // A missing field gets a safe default, so the list always draws (a task
  // from another device may lack one)
  clean.label = String(task.label ?? 'other') || 'other';
  if (PRIORITY_RANK[task.priority] === undefined) clean.priority = 'low';
  if (typeof task.datetime !== 'string') clean.datetime = '';
  return clean;
}

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

// Tasks already shown once. Only first load and new tasks animate in, so
// redrawing the list (30 s refresh, selection, filters, sort, language)
// never replays the entrance.
const seenIds = new Set();
let firstRender = true;
// Checkbox that was just ticked (it pops once) and the last group counts
// (a badge pops when its count changes)
let poppedId = null;
let lastCounts = {};
// Tasks shown last time as meaning matches; newly found ones fade in
let lastRelated = new Set();

// A deadline is optional: a task without one has an empty datetime. It
// never locks, never becomes overdue and never reminds.
function hasDate(task) {
  return getTime(task) !== Infinity;
}

function isLocked(task) {
  return hasDate(task) && new Date(task.datetime) <= new Date();
}

// A locked task can't be ticked, except an open repeating one: ticking it
// brings the next one, after today
function tickLocked(task) {
  return isLocked(task) && (task.completed || !taskRepeat(task));
}

// Overdue is derived, never stored: deadline passed and not completed.
function isOverdue(task) {
  return !task.completed && isLocked(task);
}

function getStatus(task) {
  if (task.completed) return t('status.completed');
  return t(isOverdue(task) ? 'status.overdue' : 'status.active');
}

function isDueToday(task) {
  return new Date(task.datetime).toDateString() === new Date().toDateString();
}

function getGroup(task) {
  if (task.completed) return 'completed';
  if (!hasDate(task)) return 'nodate';
  if (isOverdue(task)) return 'overdue';
  return isDueToday(task) ? 'today' : 'upcoming';
}

// Tasks without a valid date sort last
function getTime(task) {
  const time = new Date(task.datetime).getTime();
  return Number.isNaN(time) ? Infinity : time;
}

// Soonest deadline first. Priority sort uses deadline as the tie-break.
function compareTasks(a, b) {
  if (currentSort === 'priority') {
    const diff = (PRIORITY_RANK[a.priority] ?? 3) - (PRIORITY_RANK[b.priority] ?? 3);
    if (diff !== 0) return diff;
  }
  return getTime(a) - getTime(b) || 0;
}

function escapeHTML(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// related: smart search's meaning matches, shown after the others
function renderTasks(filtered = tasks, related = []) {
  taskListEl.innerHTML = '';
  const counts = {};
  // Stagger position; on first load the header and band come first
  let order = firstRender ? 3 : 0;

  if (filtered.length === 0 && related.length === 0) {
    emptyStateEl.querySelector('.empty-text').textContent = t(tasks.length ? 'empty.filtered' : 'empty.none');
    renderEmptyExamples(!tasks.length);
    // Smart search may still find some by meaning
    emptyStateEl.style.display = window.smartWaiting?.() ? 'none' : 'block';
  } else {
    emptyStateEl.style.display = 'none';
  }

  GROUPS.forEach(group => {
    const groupTasks = filtered
      .filter(task => getGroup(task) === group)
      .sort(compareTasks);
    order = renderGroup(group, groupTasks, counts, order);
  });
  // Meaning matches keep their closest-first order
  renderGroup('related', related, counts, order);

  // Only the list's icons: redrawing the header's would restart their hover motion
  lucide.createIcons({ root: taskListEl });
  tasks.forEach(task => seenIds.add(task.id));
  firstRender = false;
  poppedId = null;
  lastCounts = counts;
  lastRelated = new Set(related.map(task => task.id));
  taskListEl.classList.toggle('selecting', selecting);
  followTaskMenu();
  showHints();
}

// One header per group, only for groups that have tasks. The icon comes
// last in the markup (CSS shows it first), so the title stays firstChild.
function renderGroup(group, groupTasks, counts, order) {
  if (groupTasks.length === 0) return order;
  const related = group === 'related';
  counts[group] = groupTasks.length;
  const pop = lastCounts[group] !== undefined && lastCounts[group] !== groupTasks.length;

  const header = document.createElement('h2');
  header.className = `group-header group-${group}`;
  header.dataset.group = group;
  header.innerHTML = `${t(`group.${group}`)} <span class="group-count${pop ? ' pop' : ''}">${formatDigits(groupTasks.length)}</span>`
    + `<i data-lucide="${GROUP_ICONS[group]}" aria-hidden="true"></i>`;
  if (firstRender) enter(header, order++);
  else if (related && lastRelated.size === 0) header.classList.add('fade-in');
  taskListEl.appendChild(header);

  groupTasks.forEach(task => {
    const row = renderTaskRow(task, related);
    if (!seenIds.has(task.id)) enter(row, order++);
    else if (related && !lastRelated.has(task.id)) row.classList.add('fade-in');
    taskListEl.appendChild(row);
  });
  return order;
}

function enter(el, order) {
  el.classList.add('enter');
  el.style.setProperty('--i', Math.min(order, 12));
}

taskListEl.addEventListener('animationend', (e) => {
  if (e.animationName === 'rise-in') e.target.classList.remove('enter');
  if (e.animationName === 'fade-rise') e.target.classList.remove('fade-in');
});

function renderTaskRow(task, related = false) {
  const row = document.createElement('div');
  const locked = tickLocked(task);
  const overdue = isOverdue(task);

  row.className = 'task-row'
    + (task.completed ? ' completed' : '')
    + (overdue ? ' overdue' : '')
    + (selectedIds.has(task.id) ? ' selected' : '');
  row.dataset.id = task.id;

  // dir="auto" lets an English or Arabic name read in its own direction
  const priorityTitle = PRIORITY_RANK[task.priority] === undefined ? '' : t(`priorityDot.${task.priority}`);
  // A small sparkle says why a meaning match is in the results
  const relatedHint = related
    ? `<span class="task-related" title="${t('task.related')}"><i data-lucide="sparkles" aria-hidden="true"></i><span class="sr-only">${t('task.related')}</span></span>`
    : '';
  const sampleTag = task.sample ? `<span class="task-sample">${t('sample.tag')}</span>` : '';
  // A bell with the task's reminder, if it has one (never without a date)
  const reminder = hasDate(task) ? taskReminder(task) : null;
  const reminderTag = reminder === null ? '' : `<span class="task-reminder" title="${escapeHTML(t('reminder.title', { value: reminderText(reminder) }))}">
        <i data-lucide="bell" aria-hidden="true"></i><span class="sr-only">${escapeHTML(t('field.reminder'))}: </span>${escapeHTML(reminderText(reminder, true))}</span>`;
  // A repeat icon and how often ("Every week")
  const repeat = taskRepeat(task);
  const repeatTag = !repeat ? '' : `<span class="task-repeat" title="${escapeHTML(t('repeat.title', { value: repeatText(repeat) }))}">
        <i data-lucide="repeat" aria-hidden="true"></i><span class="sr-only">${escapeHTML(t('field.repeat'))}: </span>${escapeHTML(repeatText(repeat))}</span>`;
  const items = taskChecklist(task);
  // A search that matches only items opens the card so they show
  const hits = items.map(item => !!searchQuery && normalizeSearchText(item.text).includes(searchQuery));
  const itemsOnly = hits.includes(true) && !normalizeSearchText(task.name).includes(searchQuery);
  const open = items.length > 0 && (openChecklists.has(task.id) || (itemsOnly && !searchClosed.has(task.id)));
  row.innerHTML = `
    <div class="task-info">
      ${relatedHint}
      <button type="button" class="task-name" dir="auto"${selecting ? ` aria-pressed="${selectedIds.has(task.id)}"` : ' aria-haspopup="dialog"'}>${escapeHTML(task.name)}</button>
      ${sampleTag}
      <span class="task-date" title="${formatFullDate(task.datetime)}">${formatDate(task.datetime)}</span>
      <span class="task-relative${overdue ? ' task-overdue' : ''}" title="${formatFullDate(task.datetime)}">${formatRelative(task)}</span>
      <span class="task-label" dir="auto">
        <i data-lucide="${LABEL_ICONS[task.label] || 'tag'}" aria-hidden="true"></i>
        <span class="task-label-text">${escapeHTML(labelName(task.label))}</span>
      </span>
      <span class="task-priority priority-${task.priority}" role="img" title="${priorityTitle}" aria-label="${priorityTitle}"><span></span><span></span><span></span></span>
      ${reminderTag}
      ${repeatTag}
      ${items.length ? checklistChip(task, items, open) : ''}
    </div>
    <input type="checkbox" class="task-checkbox${task.id === poppedId ? ' pop' : ''}" aria-label="${escapeHTML(t('task.markDone', { name: task.name }))}"
      ${task.completed ? 'checked' : ''} ${locked ? `disabled title="${t('task.locked')}"` : ''} />
    <button type="button" class="task-more" aria-haspopup="menu" aria-expanded="false"
      title="${escapeHTML(t('task.more'))}" aria-label="${escapeHTML(t('task.moreFor', { name: task.name }))}">
      <i data-lucide="ellipsis" aria-hidden="true"></i>
    </button>
    ${items.length ? checklistPanel(task, items, open, hits) : ''}
  `;

  return row;
}

// ─── FIRST-USE HINTS ─────────────────────────────────
// A first visit gets two short hints: under the quick add bar, and above the
// list (with a ring on the first box). Each is gone for good after first use
// or with its close button. Anyone who already has tasks, or has seen the
// welcome card, never gets them. Stored as hintAdd and hintCard.
const hintEls = { Add: document.getElementById('hint-add'), Card: document.getElementById('hint-card') };
const hintOn = name => localStorage.getItem('hint' + name) === 'on';

function initHints() {
  const first = localStorage.getItem('tour') === null && !tasks.length;
  ['Add', 'Card'].forEach(name => {
    if (localStorage.getItem('hint' + name) === null) localStorage.setItem('hint' + name, first ? 'on' : 'done');
  });
}

function endHint(name) {
  if (!hintOn(name)) return;
  localStorage.setItem('hint' + name, 'done');
  showHints();
}

function showHints() {
  const real = tasks.some(task => !task.sample);
  if (hintOn('Add') && real) localStorage.setItem('hintAdd', 'done');
  hintEls.Add.hidden = !hintOn('Add');
  hintEls.Card.hidden = !(hintOn('Card') && real);
  // On phones the round + also gets its label while a hint is showing
  document.documentElement.classList.toggle('hints-on', !hintEls.Add.hidden || !hintEls.Card.hidden);
  taskListEl.querySelectorAll('.hint-ring').forEach(box => box.classList.remove('hint-ring'));
  if (hintEls.Card.hidden) return;
  const box = [...taskListEl.querySelectorAll('.task-row')]
    .filter(row => !tasks.find(task => task.id === row.dataset.id)?.sample)
    .map(row => row.querySelector('.task-checkbox:not(:checked):not(:disabled)'))
    .find(Boolean);
  if (box) box.classList.add('hint-ring');
}

document.addEventListener('click', (e) => {
  const close = e.target.closest('.hint-close');
  if (close) endHint(close.dataset.hint);
});

// ─── CARD CHECKLIST ──────────────────────────────────
// A chip with the progress ("2/5" and a small bar) opens the items under
// the card, where they can be ticked without opening the form. Ticking
// changes the card in place, so nothing redraws or replays.

function checklistProgress(items) {
  const done = items.filter(item => item.done).length;
  return { done, total: items.length, text: t('checklist.progress', { done: formatDigits(done), total: formatDigits(items.length) }) };
}

function checklistChip(task, items, open) {
  const { done, total, text } = checklistProgress(items);
  return `<button type="button" class="task-sub" aria-expanded="${open}" aria-controls="sub-${escapeHTML(String(task.id))}" title="${escapeHTML(text)}">
        <i data-lucide="list-checks" aria-hidden="true"></i>
        <span class="task-sub-count" dir="ltr" aria-hidden="true">${formatDigits(done)}/${formatDigits(total)}</span>
        <span class="task-sub-bar" aria-hidden="true"><span style="--done:${done / total}"></span></span>
        <span class="sr-only">${escapeHTML(text)}</span>
        <i data-lucide="chevron-down" class="task-sub-arrow" aria-hidden="true"></i>
      </button>`;
}

function checklistPanel(task, items, open, hits = []) {
  return `<div class="sub-panel${open ? ' open' : ''}" id="sub-${escapeHTML(String(task.id))}" role="group" aria-label="${escapeHTML(t('checklist.for', { name: task.name }))}">
      <div class="sub-clip"><ul class="sub-list">${items.map((item, index) => `
        <li><label class="sub-item${item.done ? ' done' : ''}${hits[index] ? ' match' : ''}">
          <input type="checkbox" class="sub-check" data-index="${index}" ${item.done ? 'checked' : ''} />
          <span class="sub-text" dir="auto">${escapeHTML(item.text)}${hits[index] ? `<span class="sr-only"> (${escapeHTML(t('checklist.match'))})</span>` : ''}</span>
        </label></li>`).join('')}
      </ul></div>
    </div>`;
}

function toggleChecklist(row, button) {
  const id = row.dataset.id;
  const panel = row.querySelector('.sub-panel');
  // What is shown decides, so a list the search opened can be closed too
  const open = !panel.classList.contains('open');
  if (open) {
    openChecklists.add(id);
    searchClosed.delete(id);
  } else {
    openChecklists.delete(id);
    searchClosed.add(id);
  }
  button.setAttribute('aria-expanded', open);
  panel.classList.toggle('open', open);
}

// Ticks one item. The task, its chip and the bar change in place; when
// that was the last open item the toast offers to complete the task (it
// never completes by itself).
function tickChecklistItem(row, index, done) {
  const id = row.dataset.id;
  const task = tasks.find(t => t.id === id);
  const items = task ? taskChecklist(task) : [];
  if (!items[index]) return;
  items[index].done = done;
  const updated = { ...task, checklist: items };
  tasks = tasks.map(t => t.id === id ? updated : t);
  saveTasks();

  const { done: count, total, text } = checklistProgress(items);
  const chip = row.querySelector('.task-sub');
  chip.title = text;
  chip.querySelector('.sr-only').textContent = text;
  chip.querySelector('.task-sub-count').textContent = `${formatDigits(count)}/${formatDigits(total)}`;
  chip.querySelector('.task-sub-bar span').style.setProperty('--done', count / total);
  const box = row.querySelectorAll('.sub-check')[index];
  box.closest('.sub-item').classList.toggle('done', done);
  // The box that was just ticked pops once
  if (done) {
    box.classList.add('pop');
    box.addEventListener('animationend', () => box.classList.remove('pop'), { once: true });
  }

  if (done) offerComplete(updated);
}

// All items done on an open task that can still be ticked: a toast offers it
function offerComplete(task) {
  if (!checklistDone(taskChecklist(task)) || !canComplete(task)) return;
  showToast(() => t('toast.checklistDone'), 'task.complete', () => {
    const current = tasks.find(item => item.id === task.id);
    if (current && canComplete(current)) completeTasks([task.id]);
  });
}

// Dates and times: pad(), formatClock() and formatDate() are in
// reminders.js, shared with the service worker

// "Saturday, 17 October 2026"
function formatLongDate(d) {
  const names = dateNames();
  return t('date.long', {
    weekday: names.days[d.getDay()], day: d.getDate(),
    month: names.months[d.getMonth()], year: d.getFullYear(),
  });
}

// Exact timestamp for the tooltip
function formatFullDate(datetime) {
  if (!datetime || Number.isNaN(new Date(datetime).getTime())) return '';
  const d = new Date(datetime);
  return t('date.full', { date: formatLongDate(d), time: formatClock(d.getHours(), d.getMinutes()) });
}

// Short label like "in 2 h", "in 3 days" or "overdue by 1 day"
function formatRelative(task) {
  const time = getTime(task);
  if (time === Infinity) return '';

  // Rounded to the nearest unit, so 5 h 50 min reads "6 h"
  const diff = time - Date.now();
  const minutes = Math.round(Math.abs(diff) / 60000);
  const hours = Math.round(minutes / 60);
  const days = Math.round(hours / 24);

  let amount;
  if (minutes < 1) amount = t('rel.lessThanMinute');
  else if (minutes < 60) amount = t('unit.minute', { count: minutes });
  else if (hours < 24) amount = t('unit.hour', { count: hours });
  else amount = t('unit.day', { count: days });

  if (diff > 0) return t('rel.in', { amount });
  return t(isOverdue(task) ? 'rel.overdue' : 'rel.ago', { amount });
}

// Updates the relative labels in place, so selection and hover stay put
function refreshRelativeTimes() {
  taskListEl.querySelectorAll('.task-row').forEach(row => {
    const task = tasks.find(t => t.id === row.dataset.id);
    if (task) row.querySelector('.task-relative').textContent = formatRelative(task);
  });
}

// Built-in labels are stored as English ids and shown translated; custom
// labels are shown exactly as typed
const BUILT_IN_LABELS = ['university', 'work', 'personal', 'health', 'other'];

function labelName(label) {
  return BUILT_IN_LABELS.includes(label) ? t(`label.${label}`) : label;
}

// Labels share one main-tinted pill and differ by icon; custom labels get a tag
const LABEL_ICONS = {
  university: 'graduation-cap',
  work:       'briefcase',
  personal:   'user',
  health:     'heart-pulse',
};

// ─── SLIDING INDICATORS ──────────────────────────────

// Segmented controls (status filter, sort, AM/PM) have a pill that slides
// to the active item. Its offset is measured from the start side, so it
// slides the mirrored way in Arabic.
const segmentedGroups = document.querySelectorAll('.segmented');

function moveIndicator(group) {
  const active = group.querySelector('.active, [aria-pressed="true"]');
  if (!active || !group.clientWidth) return;
  const start = document.documentElement.dir === 'rtl'
    ? group.clientWidth - active.offsetLeft - active.offsetWidth
    : active.offsetLeft;
  // The first placement jumps there; later ones slide
  const first = !group.style.getPropertyValue('--seg-width');
  if (first) group.classList.add('seg-instant');
  group.style.setProperty('--seg-start', `${start}px`);
  group.style.setProperty('--seg-width', `${active.offsetWidth}px`);
  if (first) {
    group.getBoundingClientRect();
    group.classList.remove('seg-instant');
  }
}

function updateIndicators() {
  segmentedGroups.forEach(moveIndicator);
}

// Sizes change when a bar opens, the language changes or fonts load
const indicatorObserver = new ResizeObserver(entries => {
  new Set(entries.map(entry => entry.target.closest('.segmented'))).forEach(moveIndicator);
});
segmentedGroups.forEach(group => {
  indicatorObserver.observe(group);
  group.querySelectorAll('.seg-btn').forEach(btn => indicatorObserver.observe(btn));
});

// ─── MODAL ───────────────────────────────────────────

const modalOverlay      = document.getElementById('modal-overlay');
const modalTitle        = document.getElementById('modal-title');
const inputName         = document.getElementById('input-name');
const inputDate         = document.getElementById('input-date');
const inputTime         = document.getElementById('input-time');
const deadlineSummary   = document.getElementById('deadline-summary');
const deadlineWarning   = document.getElementById('deadline-warning');
const deadlineError     = document.getElementById('deadline-error');
const inputLabel        = document.getElementById('input-label');
const inputCustomLabel  = document.getElementById('input-custom-label');
const customLabelGroup  = document.getElementById('custom-label-group');
const inputPriority     = document.getElementById('input-priority');
const btnAdd            = document.getElementById('btn-add');

let editingId = null;
let editingCompleted = false;
let modalOpener = null;

// Puts focus back on an element, or on the fallback if that element is
// gone, hidden or disabled
function restoreFocus(el, fallback) {
  // A card that was redrawn: the same control on its new copy
  const row = el && !el.isConnected && el.closest?.('.task-row');
  if (row) el = rowFor(row.dataset.id)?.querySelector(`.${el.classList[0]}`);
  // A task in the calendar that was redrawn: its new copy
  else if (el && !el.isConnected && el.classList?.contains('cv-task')) {
    el = calView.querySelector(`[data-focus="${CSS.escape(el.dataset.focus)}"]`) || calView.querySelector(`.cv-task[data-key="${CSS.escape(el.dataset.key)}"]`);
  }
  const usable = el && el !== document.body && el.isConnected
    && !el.disabled && el.getClientRects().length > 0;
  (usable ? el : fallback).focus();
}

// ── Deadline input ──
// Tasks store the deadline as a local "YYYY-MM-DDTHH:mm" string (24-hour).
// The modal shows it as a DD/MM/YYYY date field and a 12-hour time field
// with AM/PM buttons.

const inputDateWrap = document.getElementById('date-wrap');
const btnCalendar   = document.getElementById('btn-calendar');
const calendar      = document.getElementById('calendar');
const calTitle      = document.getElementById('cal-title');
const calHead       = document.getElementById('cal-head');
const calBody       = document.getElementById('cal-body');
const ampmButtons   = document.querySelectorAll('[data-period]');

// AM or PM for a typed hour from 1 to 12 without AM/PM
let timePeriod = 'AM';
// Day the calendar is showing and has keyboard focus on, "YYYY-MM-DD"
let calFocus = '';
// Builds the visible deadline error in the current language, or null
let deadlineErrorText = null;

function toDateValue(d) {
  return `${String(d.getFullYear()).padStart(4, '0')}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function toDatetimeValue(d) {
  return `${toDateValue(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// "YYYY-MM-DD" to "DD/MM/YYYY", always day first, whatever the browser's
// region
function toDateText(value) {
  const [year, month, day] = value.split('-');
  return formatDigits(`${day}/${month}/${year}`);
}

// "HH:MM" (24-hour) to "3:00 PM"
function toTimeText(value) {
  const [hours, minutes] = value.split(':').map(Number);
  return formatClock(hours, minutes);
}

// Text for the time field, which stays left to right: "3:00 PM" or "3:00 م",
// the same in both languages
function toTimeFieldText(value) {
  return toTimeText(value);
}

// Reads DD/MM/YYYY, also 1/2/2026, 1-2-2026, 1.2.2026, 01022026 and
// Arabic-Indic digits. Returns { date: "YYYY-MM-DD" }, { error } (a
// function that gives the message in the current language) or null.
function parseDateText(text) {
  const value = normalizeDigits(text).trim();
  if (!value) return null;
  const m = value.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/) || value.match(/^(\d{2})(\d{2})(\d{4})$/);
  if (!m) return { error: () => t('error.dateFormat') };
  const [day, month, year] = m.slice(1, 4).map(Number);
  if (year < 1900) return { error: () => t('error.year', { min: 1900 }) };
  if (month < 1 || month > 12) {
    return { error: () => t('error.month', { from: formatDigits('01'), to: 12 }) };
  }
  const days = new Date(year, month, 0).getDate();
  if (day < 1 || day > days) {
    return { error: () => t('error.day', {
      from: formatDigits('01'), to: days, month: dateNames().months[month - 1], year,
    }) };
  }
  return { date: `${year}-${pad(month)}-${pad(day)}` };
}

// Reads 2:30pm, 2:30 PM, 230pm, 2.30 pm, 9am, 14:30, Arabic-Indic digits
// and ص/م for AM/PM. Without AM/PM an hour from 1 to 12 uses the selected
// AM/PM button, while 0 and 13 to 23 are read as 24-hour.
// Returns { time: "HH:MM" (24-hour), period } or null.
function parseTime(text, period = timePeriod) {
  const value = normalizeDigits(text).toLowerCase().replace(/\s+/g, '')
    .replace(/(صباحًا|صباحاً|صباحا|ص)$/, 'am').replace(/(مساءً|مساءا|مساء|م)$/, 'pm')
    .replace(/a\.?m?\.?$/, 'am').replace(/p\.?m?\.?$/, 'pm')
    .replace(/[.,٫،]/, ':');
  const m = value.match(/^(\d{1,2})(?::(\d{2})|(\d{2}))?(am|pm)?$/);
  if (!m) return null;
  const hours = Number(m[1]);
  const minutes = Number(m[2] ?? m[3] ?? 0);
  if (minutes > 59) return null;

  if (m[4]) {
    if (hours < 1 || hours > 12) return null;
    period = m[4].toUpperCase();
  } else if (hours === 0 || hours > 12) {
    if (hours > 23) return null;
    return { time: `${pad(hours)}:${pad(minutes)}`, period: hours < 12 ? 'AM' : 'PM' };
  }

  // 12 AM is midnight and 12 PM is noon
  const hours24 = (hours % 12) + (period === 'PM' ? 12 : 0);
  return { time: `${pad(hours24)}:${pad(minutes)}`, period };
}

// Today, tomorrow, or seven days from today ("next week")
function quickDate(key) {
  const d = new Date();
  if (key === 'tomorrow') d.setDate(d.getDate() + 1);
  if (key === 'next-week') d.setDate(d.getDate() + 7);
  return toDateValue(d);
}

// New tasks start at the next full hour (after 11 PM that is tomorrow)
function defaultDeadline() {
  const d = new Date();
  d.setHours(d.getHours() + 1, 0, 0, 0);
  return toDatetimeValue(d);
}

function setDeadline(datetime) {
  const valid = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(datetime || '');
  inputDate.value = valid ? toDateText(datetime.slice(0, 10)) : '';
  inputTime.value = valid ? toTimeFieldText(datetime.slice(11, 16)) : '';
  if (valid) timePeriod = Number(datetime.slice(11, 13)) < 12 ? 'AM' : 'PM';
  updateDeadlineSummary();
}

// Shows the chosen deadline in the list's format, warns about past
// times, and marks the matching AM/PM and quick pick buttons
function updateDeadlineSummary() {
  const dateResult = parseDateText(inputDate.value);
  const timeResult = parseTime(inputTime.value);
  const date = dateResult && dateResult.date;
  const time = timeResult && timeResult.time;
  const period = timeResult ? timeResult.period : timePeriod;

  // Both fields empty: a task with no date, and so no reminder
  const noDate = formHasNoDate();
  setReminderEnabled(!noDate);
  setRepeatEnabled(!noDate);
  renderRepeat();

  ampmButtons.forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.period === period)));
  moveIndicator(ampmButtons[0].parentElement);
  document.querySelectorAll('[data-quick-date]').forEach(chip => {
    const key = chip.dataset.quickDate;
    chip.setAttribute('aria-pressed', String(key === 'none' ? noDate : quickDate(key) === date));
  });
  document.querySelectorAll('[data-quick-time]').forEach(chip => {
    chip.setAttribute('aria-pressed', String(chip.dataset.quickTime === time));
  });

  if (!date || !time) {
    deadlineSummary.textContent = t(noDate ? 'deadline.none'
      : !date ? 'deadline.pickDate' : 'deadline.pickTime');
    deadlineWarning.hidden = true;
    updateReminderNotes(null);
    return;
  }

  const task = { datetime: `${date}T${time}`, completed: editingCompleted };
  const due = new Date(task.datetime);
  let text = t('deadline.preview', {
    weekday: dateNames().daysShort[due.getDay()],
    date: formatDate(task.datetime),
    relative: formatRelative(task),
  });
  // When the reminder comes: its time on the same day, or its date and time
  const remindAt = updateReminderNotes(task.datetime);
  if (remindAt !== null && due > new Date()) {
    const at = new Date(remindAt);
    text += t('reminder.preview', {
      time: at.toDateString() === due.toDateString() ? formatClock(at.getHours(), at.getMinutes()) : formatDate(at),
    });
  }
  // A time skipped by a clock change (e.g. 2:30 AM) moves to the real one
  const realTime = `${pad(due.getHours())}:${pad(due.getMinutes())}`;
  if (realTime !== time) {
    text += t('deadline.clockChange', { typed: toTimeText(time), real: toTimeText(realTime) });
  }
  deadlineSummary.textContent = text;
  deadlineWarning.hidden = !isOverdue(task);
}

function formHasNoDate() {
  return !inputDate.value.trim() && !inputTime.value.trim();
}

// ── Reminder ──
// Common times before the deadline, or a custom number of minutes, hours
// or days. The preview line says when it comes, and notes say if that time
// has passed or notifications are off (with a button to turn them on).

const inputReminder       = document.getElementById('input-reminder');
const reminderCustom      = document.getElementById('reminder-custom');
const inputReminderAmount = document.getElementById('input-reminder-amount');
const inputReminderUnit   = document.getElementById('input-reminder-unit');
const reminderPassed      = document.getElementById('reminder-passed');
const reminderOff         = document.getElementById('reminder-off');
const reminderError       = document.getElementById('reminder-error');
const btnReminderOn       = document.getElementById('btn-reminder-on');
const prefReminder        = document.getElementById('pref-reminder');
const reminderPhrase      = document.getElementById('reminder-phrase');
const UNIT_MINUTES = { minute: 1, hour: 60, day: 1440 };

// Option texts in the current language, for the form and the menu
function renderReminderOptions() {
  const formValue = inputReminder.value;
  [inputReminder, prefReminder].forEach(select => {
    select.replaceChildren(
      new Option(t('reminder.none'), 'none'),
      ...REMINDER_PRESETS.map(minutes => new Option(reminderText(minutes), String(minutes))),
    );
  });
  inputReminder.add(new Option(t('reminder.custom'), 'custom'));
  if (formValue) inputReminder.value = formValue;
  const fallback = defaultReminder();
  prefReminder.value = fallback === null ? 'none' : String(fallback);
  renderReminderUnits();
}

// The picker names the units; the line under it says the whole reminder
// with the right plural ("2 hours before", «قبل ساعتين»)
function renderReminderUnits() {
  [...inputReminderUnit.options].forEach(option => {
    const unit = Object.keys(UNIT_MINUTES).find(key => String(UNIT_MINUTES[key]) === option.value);
    option.textContent = t(`reminder.unit.${unit}`);
  });
  const reminder = readReminder();
  reminderPhrase.textContent = inputReminder.value === 'custom' && !reminder.error ? reminderText(reminder.value) : '';
}

// A task with no date has no reminder: the fields wait until a date is set
function setReminderEnabled(on) {
  document.getElementById('reminder-group').classList.toggle('off', !on);
  [inputReminder, inputReminderAmount, inputReminderUnit].forEach(field => { field.disabled = !on; });
}

// Puts a reminder (minutes or null) into the field
function setReminderField(minutes) {
  clearFieldError(inputReminderAmount);
  reminderError.hidden = true;
  const choice = minutes === null ? 'none' : REMINDER_PRESETS.includes(minutes) ? String(minutes) : 'custom';
  inputReminder.value = choice;
  reminderCustom.hidden = choice !== 'custom';
  if (choice === 'custom') {
    const { unit, count } = reminderParts(minutes);
    inputReminderAmount.value = formatDigits(String(count));
    inputReminderUnit.value = String(UNIT_MINUTES[unit]);
  } else {
    inputReminderAmount.value = '';
    inputReminderUnit.value = '1';
  }
  renderReminderUnits();
  updateDeadlineSummary();
}

// The field's reminder: { value } in minutes or null, or { error: true }
// for a custom amount that is not a whole number from 1 up to 30 days
function readReminder() {
  if (inputReminder.value === 'none') return { value: null };
  if (inputReminder.value !== 'custom') return { value: Number(inputReminder.value) };
  const text = normalizeDigits(inputReminderAmount.value.trim());
  const minutes = /^\d{1,4}$/.test(text) ? Number(text) * Number(inputReminderUnit.value) : NaN;
  return minutes >= 1 && minutes <= MAX_REMINDER ? { value: minutes } : { error: true };
}

// Shows or hides the notes for a deadline ("YYYY-MM-DDTHH:mm" or null),
// and returns when the reminder comes (ms) or null
function updateReminderNotes(datetime) {
  const reminder = readReminder();
  const on = !inputReminder.disabled && !reminder.error && reminder.value !== null;
  const due = datetime ? new Date(datetime).getTime() : NaN;
  const remindAt = on && !Number.isNaN(due) ? due - reminder.value * 60000 : null;
  const now = Date.now();
  reminderPassed.hidden = !(remindAt !== null && due > now && remindAt <= now);

  const state = notificationState();
  reminderOff.hidden = !on || state === 'on';
  if (!reminderOff.hidden) {
    // On iPhone and iPad notifications need the app on the Home Screen
    const ios = state === 'unsupported' && pushBlocker() === 'ios';
    document.getElementById('reminder-off-text').textContent = t(ios ? 'reminder.ios' : `reminder.${state}`);
    btnReminderOn.hidden = state === 'unsupported';
    btnReminderOn.textContent = t(state === 'blocked' ? 'reminder.howTo' : 'reminder.turnOn');
  }
  return remindAt;
}

inputReminder.addEventListener('change', () => {
  const custom = inputReminder.value === 'custom';
  clearFieldError(inputReminderAmount);
  reminderError.hidden = true;
  reminderCustom.hidden = !custom;
  if (custom) inputReminderAmount.focus();
  renderReminderUnits();
  updateDeadlineSummary();
});

inputReminderAmount.addEventListener('input', () => {
  clearFieldError(inputReminderAmount);
  reminderError.hidden = true;
  renderReminderUnits();
  updateDeadlineSummary();
});

inputReminderUnit.addEventListener('change', () => {
  renderReminderUnits();
  updateDeadlineSummary();
});

// Turns notifications on from the form; blocked ones say where to allow them
btnReminderOn.addEventListener('click', async () => {
  if (notificationState() === 'blocked') {
    showToast(() => t('toast.notificationHelp'));
    return;
  }
  await turnOnNotifications();
  updateDeadlineSummary();
  (reminderOff.hidden ? inputReminder : btnReminderOn).focus();
});

prefReminder.addEventListener('change', () => localStorage.setItem('defaultReminder', prefReminder.value));

// ── Repeat field ──
// Never, the common repeats, or Custom: every N days or weeks, on chosen
// weekdays. It can end on a date or after a number of times. The line
// under it says how often and when the next one is due. Waits, like the
// reminder, while the task has no date.

const repeatGroup      = document.getElementById('repeat-group');
const inputRepeat      = document.getElementById('input-repeat');
const repeatCustom     = document.getElementById('repeat-custom');
const inputRepeatEvery = document.getElementById('input-repeat-every');
const inputRepeatUnit  = document.getElementById('input-repeat-unit');
const repeatDaysEl     = document.getElementById('repeat-days');
const repeatEnd        = document.getElementById('repeat-end');
const inputRepeatEnd   = document.getElementById('input-repeat-end');
const inputRepeatUntil = document.getElementById('input-repeat-until');
const inputRepeatTimes = document.getElementById('input-repeat-times');
const repeatSummary    = document.getElementById('repeat-summary');
const repeatOff        = document.getElementById('repeat-off');
const repeatError      = document.getElementById('repeat-error');
const repeatAsk        = document.getElementById('repeat-ask');

// Custom weekdays picked; a weekdays task keeps its own days (they don't
// change with the language); a monthly 31st stays on the 31st while its
// date is unchanged
let repeatDays = new Set();
let repeatKeptDays = null;
let repeatAnchor = null;
let repeatErrorText = null;
let repeatAskCompleted;

function renderRepeatOptions() {
  const names = dateNames();
  const days = repeatKeptDays || workWeek();
  inputRepeat.querySelector('[value="weekdays"]').textContent = t('repeat.weekdays', { from: names.days[days[0]], to: names.days[days[days.length - 1]] });
  [...inputRepeatUnit.options].forEach(option => { option.textContent = t(`repeat.unit.${option.value}`); });
  inputRepeatUntil.placeholder = t('field.datePlaceholder', { example: formatDigits('17/10/2026') });
  // Weekday chips in the week's order for the language
  repeatDaysEl.replaceChildren(...[0, 1, 2, 3, 4, 5, 6].map(i => (i + names.weekStart) % 7).map(day => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip repeat-day';
    chip.dataset.day = day;
    chip.textContent = names.daysShort[day];
    chip.title = names.days[day];
    return chip;
  }));
  if (repeatErrorText) repeatError.textContent = repeatErrorText();
  renderRepeat();
}

function setRepeatEnabled(on) {
  repeatGroup.classList.toggle('off', !on);
  repeatOff.hidden = on;
  repeatGroup.querySelectorAll('select, input, .repeat-day').forEach(field => { field.disabled = !on; });
}

// Puts a repeat (or null) into the field, for a task due at datetime
function setRepeatField(repeat, datetime = '') {
  repeatKeptDays = repeat && repeat.type === 'weekdays' ? repeat.days : null;
  inputRepeat.value = repeat ? repeat.type : 'none';
  inputRepeatEvery.value = formatDigits(String(repeat && repeat.every || 1));
  inputRepeatUnit.value = repeat && repeat.unit || 'week';
  repeatDays = new Set(repeat && repeat.type === 'custom' && repeat.days || []);
  inputRepeatEnd.value = repeat && repeat.until ? 'date' : repeat && repeat.times ? 'count' : 'never';
  inputRepeatUntil.value = repeat && repeat.until ? toDateText(repeat.until) : '';
  inputRepeatTimes.value = repeat && repeat.times ? formatDigits(String(repeat.times)) : '';
  repeatAnchor = repeat && repeat.day && datetime ? { date: datetime.slice(0, 10), day: repeat.day } : null;
  clearRepeatError();
  renderRepeatOptions();
}

function clearRepeatError() {
  [inputRepeatEvery, inputRepeatUntil, inputRepeatTimes].forEach(clearFieldError);
  repeatErrorText = null;
  repeatError.hidden = true;
}

// The field's repeat for a task due on date ("YYYY-MM-DD", or null for no
// date): { value } (a repeat or null), or { error, field } for a number
// or end date that needs fixing
function readRepeat(date) {
  const type = inputRepeat.value;
  if (type === 'none' || !date) return { value: null };
  let repeat = { type };
  if (type === 'weekdays') repeat.days = repeatKeptDays || workWeek();
  if (type === 'monthly' || type === 'yearly') {
    repeat.day = repeatAnchor && repeatAnchor.date === date ? repeatAnchor.day : Number(date.slice(8));
  }
  if (type === 'custom') {
    const text = normalizeDigits(inputRepeatEvery.value.trim());
    const every = /^\d{1,2}$/.test(text) ? Number(text) : 0;
    if (every < 1) return { error: () => t('repeat.invalidEvery'), field: inputRepeatEvery };
    repeat.every = every;
    repeat.unit = inputRepeatUnit.value;
    if (repeat.unit === 'week' && repeatDays.size) repeat.days = [...repeatDays].sort((a, b) => a - b);
  }
  if (inputRepeatEnd.value === 'date') {
    const until = parseDateText(inputRepeatUntil.value);
    if (!until) return { error: () => t('repeat.pickUntil'), field: inputRepeatUntil };
    if (until.error) return { error: until.error, field: inputRepeatUntil };
    if (until.date < date) return { error: () => t('repeat.untilBefore'), field: inputRepeatUntil };
    repeat.until = until.date;
  } else if (inputRepeatEnd.value === 'count') {
    const text = normalizeDigits(inputRepeatTimes.value.trim());
    const times = /^\d{1,3}$/.test(text) ? Number(text) : 0;
    if (times < 1) return { error: () => t('repeat.invalidTimes'), field: inputRepeatTimes };
    repeat.times = times;
  }
  return { value: repeat };
}

// Shows the parts the choice needs, and the line saying how often it
// repeats and when the next one is due
function renderRepeat() {
  const type = inputRepeat.value;
  const custom = type === 'custom';
  repeatCustom.hidden = !custom;
  repeatDaysEl.hidden = !custom || inputRepeatUnit.value !== 'week';
  repeatEnd.hidden = type === 'none';
  inputRepeatUntil.hidden = inputRepeatEnd.value !== 'date';
  inputRepeatTimes.hidden = inputRepeatEnd.value !== 'count';
  repeatDaysEl.querySelectorAll('.repeat-day').forEach(chip => {
    chip.setAttribute('aria-pressed', String(repeatDays.has(Number(chip.dataset.day))));
  });

  const dateResult = parseDateText(inputDate.value);
  const timeResult = parseTime(inputTime.value);
  const date = dateResult && dateResult.date;
  const read = readRepeat(date || null);
  if (!read.value || !timeResult) {
    repeatSummary.textContent = '';
    return;
  }
  const repeat = read.value;
  let text = repeatText(repeat);
  if (repeat.until) text = t('repeat.endsOn', { text, date: formatLongDate(dateUTCLocal(repeat.until)) });
  if (repeat.times) text = t('repeat.timesLeft', { text, count: repeat.times });
  const next = nextDeadline({ datetime: `${date}T${timeResult.time}`, repeat });
  repeatSummary.textContent = next ? t('repeat.summaryNext', { text, date: formatDate(next) }) : t('repeat.summaryLast', { text });
}

// "YYYY-MM-DD" as a local Date at midnight, for formatLongDate
const dateUTCLocal = date => new Date(`${date}T00:00`);

function showRepeatError(result) {
  repeatErrorText = result.error;
  repeatError.textContent = result.error();
  repeatError.hidden = false;
  showFieldError(result.field);
}

inputRepeat.addEventListener('change', () => {
  clearRepeatError();
  renderRepeat();
  if (inputRepeat.value === 'custom') inputRepeatEvery.focus();
});

inputRepeatEnd.addEventListener('change', () => {
  clearRepeatError();
  renderRepeat();
  if (inputRepeatEnd.value === 'date') inputRepeatUntil.focus();
  if (inputRepeatEnd.value === 'count') inputRepeatTimes.focus();
});

[inputRepeatEvery, inputRepeatUnit, inputRepeatUntil, inputRepeatTimes].forEach(field => {
  field.addEventListener(field.tagName === 'SELECT' ? 'change' : 'input', () => {
    clearRepeatError();
    renderRepeat();
  });
});

repeatDaysEl.addEventListener('click', (e) => {
  const chip = e.target.closest('.repeat-day');
  if (!chip) return;
  const day = Number(chip.dataset.day);
  if (repeatDays.has(day)) repeatDays.delete(day);
  else repeatDays.add(day);
  renderRepeat();
});

// Saving changes to a repeating task asks: this one only, or this and the
// later ones. The question sits above the form's buttons.
function askRepeatScope(completed) {
  repeatAskCompleted = completed;
  hideDiscardAsk();
  repeatAsk.hidden = false;
  repeatAsk.scrollIntoView({ block: 'nearest' });
  document.getElementById('btn-repeat-this').focus();
}

function hideRepeatAsk() {
  repeatAsk.hidden = true;
}

document.getElementById('btn-repeat-this').addEventListener('click', () => saveTask(repeatAskCompleted, 'this'));
document.getElementById('btn-repeat-future').addEventListener('click', () => saveTask(repeatAskCompleted, 'future'));

// errorText is a function that returns the message in the current
// language, so a visible error follows a language switch
function showFieldError(field, errorText = null, moveFocus = true) {
  field.classList.add('invalid');
  field.setAttribute('aria-invalid', 'true');
  // A deadline error takes the place of the preview line
  if (errorText) {
    deadlineErrorText = errorText;
    deadlineError.textContent = errorText();
    deadlineError.hidden = false;
    deadlineSummary.hidden = true;
  }
  if (moveFocus) field.focus();
}

function clearFieldError(field) {
  field.classList.remove('invalid');
  field.removeAttribute('aria-invalid');
}

function clearDeadlineErrors() {
  clearFieldError(inputDate);
  clearFieldError(inputTime);
  deadlineErrorText = null;
  deadlineError.hidden = true;
  deadlineSummary.hidden = false;
}

// No date clears both fields. A date picked with no time yet gets the
// next full hour, as a new task does.
document.querySelectorAll('[data-quick-date]').forEach(chip => {
  chip.addEventListener('click', () => {
    if (chip.dataset.quickDate === 'none') {
      inputDate.value = '';
      inputTime.value = '';
    } else {
      inputDate.value = toDateText(quickDate(chip.dataset.quickDate));
      if (!inputTime.value.trim()) {
        const time = defaultDeadline().slice(11);
        inputTime.value = toTimeFieldText(time);
        timePeriod = Number(time.slice(0, 2)) < 12 ? 'AM' : 'PM';
      }
    }
    clearDeadlineErrors();
    updateDeadlineSummary();
  });
});

// A quick time with no date yet means today
document.querySelectorAll('[data-quick-time]').forEach(chip => {
  chip.addEventListener('click', () => {
    inputTime.value = toTimeFieldText(chip.dataset.quickTime);
    timePeriod = Number(chip.dataset.quickTime.slice(0, 2)) < 12 ? 'AM' : 'PM';
    if (!parseDateText(inputDate.value)?.date) inputDate.value = toDateText(quickDate('today'));
    clearDeadlineErrors();
    updateDeadlineSummary();
  });
});

// AM/PM buttons switch the typed time between morning and afternoon
ampmButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    timePeriod = btn.dataset.period;
    const result = parseTime(inputTime.value);
    if (result) {
      const hours = Number(result.time.slice(0, 2)) % 12 + (timePeriod === 'PM' ? 12 : 0);
      inputTime.value = toTimeFieldText(`${pad(hours)}:${result.time.slice(3)}`);
    }
    clearDeadlineErrors();
    updateDeadlineSummary();
  });
});

// Arabic-Indic digits typed into the date or time field become 0-9 as
// they are typed (formatDigits shapes them again when tidied)
function normalizeFieldDigits(field) {
  const normal = normalizeDigits(field.value);
  if (normal !== field.value) field.value = normal;
}

// Adds the slashes while typing a date at the end of the field
inputDate.addEventListener('input', (e) => {
  normalizeFieldDigits(inputDate);
  const v = inputDate.value;
  if (e.inputType === 'insertText' && inputDate.selectionStart === v.length) {
    if (/^\d{2}$/.test(v) || /^\d{1,2}\/\d{2}$/.test(v)) inputDate.value = v + '/';
    else if (v.endsWith('//')) inputDate.value = v.slice(0, -1);
  }
});

inputTime.addEventListener('input', () => normalizeFieldDigits(inputTime));

[inputDate, inputTime].forEach(field => {
  field.addEventListener('input', () => {
    clearDeadlineErrors();
    updateDeadlineSummary();
  });
});

// Tidy a typed date such as "1/2/2026" into "01/02/2026" when leaving the
// field, and point out an impossible one unless the calendar or a quick
// date button is about to set it
inputDate.addEventListener('blur', (e) => {
  const result = parseDateText(inputDate.value);
  if (result && result.date) {
    inputDate.value = toDateText(result.date);
  } else if (result && result.error) {
    const next = e.relatedTarget;
    const picking = next && (inputDateWrap.contains(next) || next.matches('[data-quick-date]'));
    if (!picking) showFieldError(inputDate, result.error, false);
  }
});

// Tidy a typed time such as "230pm" into "2:30 PM" when leaving the field,
// and point out one that cannot be read (25:00) at once, not only on Save
inputTime.addEventListener('blur', () => {
  const result = parseTime(inputTime.value);
  if (result) {
    inputTime.value = toTimeFieldText(result.time);
    timePeriod = result.period;
    updateDeadlineSummary();
  } else if (inputTime.value.trim()) {
    showFieldError(inputTime, () => t('error.timeFormat', { example: formatClock(14, 30) }), false);
  }
});

// ── Calendar ──
// A small month view. The week starts on Monday in English and Sunday in
// Arabic. Arrow keys move by day or week (mirrored in right-to-left),
// Page Up/Down by month, Home/End to the week's ends.

// Position of a weekday (0 = Sunday) within the displayed week
function weekPosition(weekday) {
  return (weekday - dateNames().weekStart + 7) % 7;
}

function renderCalendar() {
  const [year, month] = calFocus.split('-').map(Number);
  const offset = weekPosition(new Date(year, month - 1, 1).getDay());
  const days = new Date(year, month, 0).getDate();
  const selected = parseDateText(inputDate.value)?.date;
  const today = quickDate('today');
  const names = dateNames();

  calTitle.textContent = t('date.monthYear', { month: names.months[month - 1], year });
  calHead.innerHTML = [0, 1, 2, 3, 4, 5, 6].map(i => {
    const weekday = (i + names.weekStart) % 7;
    return `<th scope="col" abbr="${names.days[weekday]}">${names.daysNarrow[weekday]}</th>`;
  }).join('');
  let html = '';
  for (let day = 1 - offset; day <= days; day += 7) {
    html += '<tr>';
    for (let i = day; i < day + 7; i++) {
      if (i < 1 || i > days) {
        html += '<td></td>';
        continue;
      }
      const value = `${year}-${pad(month)}-${pad(i)}`;
      html += `<td><button type="button" class="cal-day" data-date="${value}"`
        + ` tabindex="${value === calFocus ? 0 : -1}" aria-pressed="${value === selected}"`
        + `${value === today ? ' aria-current="date"' : ''}`
        + ` aria-label="${formatLongDate(new Date(year, month - 1, i))}">${formatDigits(i)}</button></td>`;
    }
    html += '</tr>';
  }
  calBody.innerHTML = html;
}

function focusCalendarDay() {
  const btn = calBody.querySelector(`[data-date="${calFocus}"]`);
  if (btn) btn.focus();
}

function openCalendar() {
  calFocus = parseDateText(inputDate.value)?.date || quickDate('today');
  renderCalendar();
  calendar.hidden = false;
  btnCalendar.setAttribute('aria-expanded', 'true');
  focusCalendarDay();
}

function closeCalendar(returnFocus = true) {
  if (calendar.hidden) return;
  calendar.hidden = true;
  btnCalendar.setAttribute('aria-expanded', 'false');
  if (returnFocus) btnCalendar.focus();
}

// Moves the calendar by days or by months (keeping the day if it exists)
function shiftCalendar(days, months = 0) {
  const [year, month, day] = calFocus.split('-').map(Number);
  const target = new Date(year, month - 1 + months, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(day, lastDay) + days);
  calFocus = toDateValue(target);
  renderCalendar();
}

btnCalendar.addEventListener('click', () => {
  if (calendar.hidden) openCalendar();
  else closeCalendar();
});

document.getElementById('cal-prev').addEventListener('click', () => shiftCalendar(0, -1));
document.getElementById('cal-next').addEventListener('click', () => shiftCalendar(0, 1));

calBody.addEventListener('click', (e) => {
  const btn = e.target.closest('.cal-day');
  if (!btn) return;
  inputDate.value = toDateText(btn.dataset.date);
  clearDeadlineErrors();
  updateDeadlineSummary();
  closeCalendar();
});

calBody.addEventListener('keydown', (e) => {
  const step = document.documentElement.dir === 'rtl' ? -1 : 1;
  const moves = { ArrowLeft: -step, ArrowRight: step, ArrowUp: -7, ArrowDown: 7 };
  const weekday = weekPosition(new Date(`${calFocus}T00:00`).getDay());
  if (e.key in moves) shiftCalendar(moves[e.key]);
  else if (e.key === 'PageUp') shiftCalendar(0, -1);
  else if (e.key === 'PageDown') shiftCalendar(0, 1);
  else if (e.key === 'Home') shiftCalendar(-weekday);
  else if (e.key === 'End') shiftCalendar(6 - weekday);
  else return;
  e.preventDefault();
  focusCalendarDay();
});

// Clicking or tabbing anywhere else closes the calendar
document.addEventListener('pointerdown', (e) => {
  if (!calendar.hidden && !calendar.contains(e.target) && !btnCalendar.contains(e.target)) {
    closeCalendar(false);
  }
});

document.addEventListener('focusin', (e) => {
  if (!calendar.hidden && !calendar.contains(e.target) && e.target !== btnCalendar) {
    closeCalendar(false);
  }
});

inputName.addEventListener('input', () => clearFieldError(inputName));

// Tooltips with the real dates behind the quick date buttons
function updateQuickDateTitles() {
  document.querySelectorAll('[data-quick-date]:not([data-quick-date="none"])').forEach(chip => {
    chip.title = formatLongDate(new Date(`${quickDate(chip.dataset.quickDate)}T00:00`));
  });
}

// ─── CHECKLIST FIELD ─────────────────────────────────
// The form's items live in the list itself. Each row has a handle, a box,
// the text (edited in place) and a delete button. Enter in the add field
// adds an item. The handle drags, or moves with the arrow keys (Alt and
// the arrows do the same from the text).
const checklistEl     = document.getElementById('checklist-items');
const checklistInput  = document.getElementById('input-checklist');
const checklistCount  = document.getElementById('checklist-count');
const checklistError  = document.getElementById('checklist-error');
const checklistStatus = document.getElementById('checklist-status');
let checklistRowId = 0;

function checklistRow(item) {
  const li = document.createElement('li');
  li.className = 'check-row';
  const textId = `check-text-${++checklistRowId}`;
  li.innerHTML = `
    <button type="button" class="check-grip" aria-keyshortcuts="ArrowUp ArrowDown"><i data-lucide="grip-vertical" aria-hidden="true"></i></button>
    <input type="checkbox" class="sub-check" aria-labelledby="${textId}" />
    <div class="form-group"><input type="text" class="check-text" id="${textId}" dir="auto" maxlength="${MAX_ITEM_LENGTH}" autocomplete="off" /></div>
    <button type="button" class="check-del"><i data-lucide="x" aria-hidden="true"></i></button>`;
  li.querySelector('.sub-check').checked = item.done;
  li.querySelector('.check-text').value = item.text;
  return li;
}

const checklistRows = () => [...checklistEl.children];

// Items as typed: empty ones are left out
function readChecklist() {
  return checklistRows()
    .map(li => ({ text: li.querySelector('.check-text').value.trim(), done: li.querySelector('.sub-check').checked }))
    .filter(item => item.text);
}

// Names that carry the row's number, and the "2 of 5 done" line
function labelChecklist() {
  checklistRows().forEach((li, index) => {
    const n = formatDigits(index + 1);
    li.querySelector('.check-text').setAttribute('aria-label', t('checklist.itemLabel', { n }));
    const grip = li.querySelector('.check-grip');
    grip.setAttribute('aria-label', t('checklist.move', { n }));
    grip.title = t('checklist.moveHint');
    const del = li.querySelector('.check-del');
    del.setAttribute('aria-label', t('checklist.delete', { n }));
    del.title = t('checklist.deleteTitle');
  });
  const items = readChecklist();
  const done = items.filter(item => item.done).length;
  checklistCount.textContent = items.length ? t('checklist.count', { done: formatDigits(done), total: formatDigits(items.length) }) : '';
}

function setChecklistField(items) {
  checklistEl.replaceChildren(...items.map(checklistRow));
  checklistInput.value = '';
  checklistError.hidden = true;
  checklistStatus.textContent = '';
  lucide.createIcons({ root: checklistEl });
  labelChecklist();
}

function addChecklistItem() {
  const text = checklistInput.value.trim();
  if (!text) return;
  if (checklistEl.children.length >= MAX_CHECKLIST) {
    checklistError.textContent = t('checklist.max', { max: formatDigits(MAX_CHECKLIST) });
    checklistError.hidden = false;
    return;
  }
  checklistError.hidden = true;
  const li = checklistRow({ text, done: false });
  li.classList.add('added');
  checklistEl.append(li);
  checklistInput.value = '';
  lucide.createIcons({ root: li });
  labelChecklist();
  // The add field moved down a row: keep it in view for the next item
  checklistInput.scrollIntoView({ block: 'nearest' });
}

// Moves a row to a place in the list, then says where it went
function moveChecklistRow(li, to, announce = true) {
  const rows = checklistRows();
  const from = rows.indexOf(li);
  const target = rows[to];
  if (!target || target === li) return false;
  checklistEl.insertBefore(li, to > from ? target.nextSibling : target);
  labelChecklist();
  if (announce) checklistStatus.textContent = t('checklist.moved', { position: formatDigits(to + 1), total: formatDigits(rows.length) });
  return true;
}

document.getElementById('btn-checklist-add').addEventListener('click', () => {
  addChecklistItem();
  checklistInput.focus();
});

checklistEl.addEventListener('click', (e) => {
  const del = e.target.closest('.check-del');
  if (!del) return;
  const li = del.closest('.check-row');
  const rows = checklistRows();
  const next = rows[rows.indexOf(li) + 1] || rows[rows.indexOf(li) - 1];
  li.remove();
  labelChecklist();
  checklistError.hidden = true;
  (next ? next.querySelector('.check-text') : checklistInput).focus();
});

checklistEl.addEventListener('change', (e) => {
  if (e.target.matches('.sub-check, .check-text')) labelChecklist();
});

// Enter adds (or moves on) and never saves the form
document.getElementById('checklist-group').addEventListener('keydown', (e) => {
  if (e.isComposing) return;
  const field = e.target;
  if (e.key === 'Enter' && field.matches('input[type="text"]')) {
    e.preventDefault();
    e.stopPropagation();
    if (field === checklistInput) addChecklistItem();
    else checklistInput.focus();
    return;
  }
  const step = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
  const li = field.closest('.check-row');
  if (!step || !li) return;
  if (field.matches('.check-grip') || (e.altKey && field.matches('.check-text'))) {
    e.preventDefault();
    moveChecklistRow(li, checklistRows().indexOf(li) + step);
    field.focus();
  }
});

// Dragging the handle: the row under the pointer swaps places with the
// dragged one. The list holds the pointer, so moving the row keeps it.
let checklistDrag = null;

checklistEl.addEventListener('pointerdown', (e) => {
  const grip = e.target.closest('.check-grip');
  if (!grip || e.button !== 0) return;
  e.preventDefault();
  checklistDrag = { li: grip.closest('.check-row'), grip, id: e.pointerId };
  checklistDrag.li.classList.add('dragging');
  checklistEl.classList.add('sorting');
  checklistEl.setPointerCapture(e.pointerId);
  grip.focus({ preventScroll: true });
});

checklistEl.addEventListener('pointermove', (e) => {
  if (!checklistDrag || e.pointerId !== checklistDrag.id) return;
  const { li } = checklistDrag;
  const rows = checklistRows();
  const over = rows.find(row => {
    const box = row.getBoundingClientRect();
    return row !== li && e.clientY >= box.top && e.clientY <= box.bottom;
  });
  if (over) {
    const box = over.getBoundingClientRect();
    const down = rows.indexOf(over) > rows.indexOf(li);
    // Past the middle of the row it is over, so it doesn't flicker
    if (down ? e.clientY > box.top + box.height / 2 : e.clientY < box.top + box.height / 2) {
      moveChecklistRow(li, rows.indexOf(over), false);
    }
  }
  // Near the top or bottom of the dialog it scrolls along
  const modal = li.closest('.modal');
  const edge = modal.getBoundingClientRect();
  if (e.clientY < edge.top + 36) modal.scrollTop -= 12;
  else if (e.clientY > edge.bottom - 36) modal.scrollTop += 12;
});

function endChecklistDrag(e) {
  if (!checklistDrag || e.pointerId !== checklistDrag.id) return;
  const { li, grip } = checklistDrag;
  checklistDrag = null;
  li.classList.remove('dragging');
  checklistEl.classList.remove('sorting');
  // The row moved in the document, so the handle gets its focus back
  grip.focus({ preventScroll: true });
  checklistStatus.textContent = t('checklist.moved', { position: formatDigits(checklistRows().indexOf(li) + 1), total: formatDigits(checklistEl.children.length) });
}

checklistEl.addEventListener('pointerup', endChecklistDrag);
checklistEl.addEventListener('pointercancel', endChecklistDrag);
checklistEl.addEventListener('lostpointercapture', endChecklistDrag);

// New rows drop in once
checklistEl.addEventListener('animationend', (e) => {
  if (e.animationName === 'rise-in') e.target.classList.remove('added');
});

function openModal(task = null) {
  // A message from before must not sit on top of the form
  hideToast();
  modalOpener = document.activeElement;
  editingId = task ? task.id : null;
  editingCompleted = task ? task.completed : false;
  modalTitle.textContent = t(task ? 'modal.edit' : 'modal.add');

  // Cancel and reopen always starts clean
  clearFieldError(inputName);
  clearDeadlineErrors();

  inputName.value      = task ? task.name : '';
  inputPriority.value  = task ? task.priority : 'low';
  setDeadline(task ? task.datetime : defaultDeadline());
  setReminderField(task ? taskReminder(task) : defaultReminder());
  setRepeatField(task ? taskRepeat(task) : null, task ? task.datetime : '');
  hideRepeatAsk();
  hideDiscardAsk();
  setChecklistField(task ? taskChecklist(task) : []);

  updateQuickDateTitles();
  closeCalendar(false);

  const knownLabels = ['university', 'work', 'personal', 'health'];
  if (task && !knownLabels.includes(task.label)) {
    inputLabel.value = 'other';
    inputCustomLabel.value = task.label;
    customLabelGroup.style.display = 'flex';
  } else {
    inputLabel.value = task ? task.label : 'university';
    inputCustomLabel.value = '';
    customLabelGroup.style.display = 'none';
  }
  // AI features: label and priority suggestions for new tasks
  window.aiModalOpened?.(task);
  renderModalActions();

  modalOverlay.classList.remove('leaving');
  modalOverlay.classList.add('active');
  inputName.focus();
  formAtOpen = formState();
}

// What the form held when it opened, to tell whether closing loses anything
let formAtOpen = '';
const formState = () => JSON.stringify([...modalOverlay.querySelectorAll('input, select, textarea')]
  .map(el => el.type === 'checkbox' || el.type === 'radio' ? el.checked : el.value));
const discardAsk = document.getElementById('discard-ask');

function hideDiscardAsk() {
  discardAsk.hidden = true;
}

// Cancel, the X, a tap outside and Esc: a form with changes asks first, so
// typing is never lost by accident. Saving and deleting close it directly.
function requestCloseModal() {
  if (!discardAsk.hidden) return hideDiscardAsk();
  if (formState() === formAtOpen) return closeModal();
  hideRepeatAsk();
  discardAsk.hidden = false;
  discardAsk.scrollIntoView({ block: 'nearest' });
  document.getElementById('btn-keep-editing').focus();
}

document.getElementById('btn-keep-editing').addEventListener('click', () => {
  hideDiscardAsk();
  inputName.focus();
});
document.getElementById('btn-discard').addEventListener('click', closeModal);

function closeModal() {
  closeCalendar(false);
  modalOverlay.classList.remove('active');
  playLeave(modalOverlay);
  editingId = null;
  restoreFocus(modalOpener, btnAdd);
}

// The dialog and side menu fade out with a 'leaving' class, which lets
// clicks through and goes when the animation ends (on animation time, not
// a timer). Reduced motion closes them at once.
function playLeave(overlay) {
  if (!reducedMotion.matches) overlay.classList.add('leaving');
}

function endLeave(e) {
  if (e.target === e.currentTarget) e.currentTarget.classList.remove('leaving');
}

inputLabel.addEventListener('change', () => {
  customLabelGroup.style.display =
    inputLabel.value === 'other' ? 'flex' : 'none';
});

// ─── TOAST ───────────────────────────────────────────

const toastEl      = document.getElementById('toast');
const toastMessage = document.getElementById('toast-message');
const toastAction  = document.getElementById('toast-action');
const toastAction2 = document.getElementById('toast-action-2');

let toastTimer = null;
let toastCallback = null;
let toastText = null;
let toastActionKey = null;
// The second button: { key, run } or null
let toastExtra = null;

// Short message at the bottom of the screen, with an optional action
// button (used for Undo) and a second one (extra: { key, run }). Hides
// itself after 6 seconds, 10 when there is an action, and waits while the
// pointer is over it or a button in it has focus. getText returns the
// message in the current language, so it follows a language switch.
function showToast(getText, actionKey = null, onAction = null, extra = null) {
  toastText = getText;
  toastActionKey = actionKey;
  toastExtra = extra;
  renderToast();
  toastAction.hidden = !actionKey;
  toastAction2.hidden = !extra;
  toastCallback = onAction;
  toastEl.classList.add('active');
  startToastTimer();
}

function startToastTimer() {
  clearTimeout(toastTimer);
  if (toastHeld) return;
  toastTimer = setTimeout(hideToast, toastActionKey || toastExtra ? 10000 : 6000);
}

// Reading time: the timer stops over the message and while a button in it
// has focus. Only a mouse counts as over, so a tap never leaves it stuck.
let toastHeld = false;
const holdToast = hold => {
  toastHeld = hold;
  if (hold) clearTimeout(toastTimer);
  else if (toastEl.classList.contains('active') && !toastEl.contains(document.activeElement)) startToastTimer();
};
toastEl.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') holdToast(true); });
toastEl.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') holdToast(false); });
toastEl.addEventListener('focusin', () => clearTimeout(toastTimer));
toastEl.addEventListener('focusout', () => { if (!toastHeld) holdToast(false); });

function renderToast() {
  if (!toastText) return;
  toastMessage.textContent = toastText();
  toastAction.textContent = toastActionKey ? t(toastActionKey) : '';
  toastAction2.textContent = toastExtra ? t(toastExtra.key) : '';
}

function hideToast() {
  toastEl.classList.remove('active');
  toastCallback = null;
  toastHeld = false;
}

toastAction.addEventListener('click', () => {
  const callback = toastCallback;
  clearTimeout(toastTimer);
  hideToast();
  if (callback) callback();
});

toastAction2.addEventListener('click', () => {
  const run = toastExtra && toastExtra.run;
  clearTimeout(toastTimer);
  hideToast();
  toastExtra = null;
  if (run) run();
});

// ─── EVENTS ──────────────────────────────────────────

btnAdd.addEventListener('click', () => openModal());

document.getElementById('btn-close-modal').addEventListener('click', requestCloseModal);
document.getElementById('btn-cancel').addEventListener('click', requestCloseModal);

modalOverlay.addEventListener('click', (e) => {
  if (e.target === modalOverlay) requestCloseModal();
});
modalOverlay.addEventListener('animationend', endLeave);

document.getElementById('btn-save').addEventListener('click', () => saveTask());

// Checks and saves the form. completed (true or false) also sets the
// task's done state, for the form's Complete button. Returns false when a
// field needs fixing.
function saveTask(completed, scope) {
  const name = inputName.value.trim();
  const dateResult = parseDateText(inputDate.value);
  const timeResult = parseTime(inputTime.value);

  if (!name) {
    showFieldError(inputName);
    return false;
  }
  clearFieldError(inputName);

  // Both deadline fields empty: no date (an empty datetime), no reminder
  let datetime = '';
  if (!formHasNoDate()) {
    if (!dateResult || dateResult.error) {
      showFieldError(inputDate, dateResult ? dateResult.error : () => t('deadline.pickDate'));
      return false;
    }

    if (!timeResult) {
      showFieldError(inputTime, inputTime.value.trim()
        ? () => t('error.timeFormat', { example: formatClock(14, 30) })
        : () => t('error.time'));
      return false;
    }
    inputDate.value = toDateText(dateResult.date);
    inputTime.value = toTimeFieldText(timeResult.time);
    timePeriod = timeResult.period;

    // Same "YYYY-MM-DDTHH:mm" format as before. Going through Date turns a
    // time skipped by a clock change into the real one.
    datetime = toDatetimeValue(new Date(`${dateResult.date}T${timeResult.time}`));
  }
  clearDeadlineErrors();

  const reminder = datetime ? readReminder() : { value: null };
  if (reminder.error) {
    reminderError.hidden = false;
    showFieldError(inputReminderAmount);
    return false;
  }

  const repeatResult = readRepeat(datetime ? datetime.slice(0, 10) : null);
  if (repeatResult.error) {
    showRepeatError(repeatResult);
    return false;
  }
  clearRepeatError();
  let repeat = repeatResult.value;

  const label = inputLabel.value === 'other'
    ? (inputCustomLabel.value.trim() || 'other')
    : inputLabel.value;

  const taskData = {
    id:        editingId || generateId(),
    name,
    datetime,
    label,
    priority:  inputPriority.value,
    completed: false,
    reminder:  reminder.value,
  };

  const existing = editingId ? tasks.find(t => t.id === editingId) : null;

  // Changed details of an open repeating task: this one only (the later
  // ones go back to the kept details), or this and the later ones
  const series = existing && !existing.completed ? taskRepeat(existing) : null;
  if (series && repeat && scope === undefined && repeatDetailsChanged(existing, taskData)) {
    askRepeatScope(completed);
    return false;
  }
  if (series && repeat && scope === 'this') {
    repeat = { ...repeat, keep: series.keep || repeatKeep(existing) };
    if (series.day) repeat.day = series.day;
  } else if (series && repeat && series.keep && scope !== 'future') {
    // Nothing kept changed: the later ones still go back to what was kept
    repeat = { ...repeat, keep: series.keep };
  }
  if (repeat) taskData.repeat = repeat;
  // Only tasks with items get the field, so the others are stored as before
  const checklist = readChecklist().slice(0, MAX_CHECKLIST);
  if (checklist.length) taskData.checklist = checklist;

  // A new deadline or reminder means a new reminder
  const changed = !existing || existing.datetime !== datetime || taskReminder(existing) !== reminder.value;
  if (existing && changed) clearNotified(editingId);
  // A reminder whose time has already gone comes right away, and says so
  const due = new Date(datetime).getTime();
  const passed = changed && reminder.value !== null && due > Date.now() && due - reminder.value * 60000 <= Date.now();

  // Complete saves the edit first, then ticks it the way the checkbox does
  const was = existing ? existing.completed : false;
  const completing = completed === true && !was;
  // A task deleted on another device while open here is saved again
  if (existing) {
    taskData.completed = completing ? false : completed ?? was;
    // Still done: keeps the time it was ticked
    if (taskData.completed && existing.completedAt) taskData.completedAt = existing.completedAt;
    tasks = tasks.map(t => t.id === editingId ? taskData : t);
  } else {
    tasks.push(taskData);
  }

  saveTasks();
  applyFilterAndSearch();
  closeModal();
  checkNotifications();
  if (completing) completeTasks([taskData.id]);
  else if (passed && notificationState() === 'on') showToast(() => t('toast.reminderPassed'));
  else if (!existing) announceAdded(taskData);
  else if (!checklistDone(taskChecklist(existing))) offerComplete(taskData);
  return true;
}

// What "This task only" keeps for the later ones, and whether the form
// changed any of it
function repeatKeep(task) {
  return { name: task.name, datetime: task.datetime, label: task.label, priority: task.priority, reminder: taskReminder(task) };
}

function repeatDetailsChanged(task, data) {
  const kept = repeatKeep(task);
  return Object.keys(kept).some(key => kept[key] !== data[key]);
}

// ─── QUICK ADD ───────────────────────────────────────
// The bar at the top of the list: Enter adds the task at once, with Undo
// and Edit in the toast. Here it reads today, tomorrow (اليوم، بكرة) and
// times like 7pm, 19:30 or 7 مساء; with AI features on, ai.js reads the
// words instead (aiQuickRead) and this reading is the fallback. More
// options opens the full form with what was typed.
const quickInput = document.getElementById('ai-quick-input');
const quickGo    = document.getElementById('btn-ai-go');
const quickMore  = document.getElementById('btn-quick-more');
let quickReading = false;

// A word or time counts only on its own: "7 مع" or "20 صفحة" is no time
const QUICK_END = '(?=$|[\\s.,،!?؟])';
const QUICK_AT = '(?:(?:at|@|الساعة|الساعه|ساعة)\\s*)?';
const QUICK_DAY = new RegExp(`(^|\\s)(today|tonight|tomorrow|tmrw|اليوم|الليلة|بكرة|بكره|بكرا|غدًا|غداً|غدا)${QUICK_END}`, 'i');
const QUICK_TIME_12 = new RegExp(`(^|\\s)${QUICK_AT}(\\d{1,2})(?:[:.](\\d{2}))?\\s*`
  + `(am|pm|a\\.m\\.|p\\.m\\.|صباحًا|صباحاً|صباحا|الصبح|ص|مساءً|مساءا|مساء|المساء|م|العصر|المغرب|بالليل)${QUICK_END}`, 'i');
const QUICK_TIME_24 = new RegExp(`(^|\\s)${QUICK_AT}([01]?\\d|2[0-3]):([0-5]\\d)${QUICK_END}`, 'i');
const QUICK_TOMORROW = /^(tomorrow|tmrw|بكر|غد)/i;
const QUICK_AM = /^(am|a\.m\.|ص)/i;
// Repeats: every day, every week, every Monday, كل يوم، كل أسبوع، كل خميس
const QUICK_WEEKDAYS = [
  ['sunday', 'الأحد|الاحد|أحد|احد'],
  ['monday', 'الاثنين|الإثنين|اثنين|إثنين|الاتنين|اتنين'],
  ['tuesday', 'الثلاثاء|الثلاثا|ثلاثاء|ثلاثا'],
  ['wednesday', 'الأربعاء|الاربعاء|أربعاء|اربعاء|الأربعا|الاربعا'],
  ['thursday', 'الخميس|خميس'],
  ['friday', 'الجمعة|الجمعه|جمعة|جمعه'],
  ['saturday', 'السبت|سبت'],
];
const QUICK_EVERY_DAY = new RegExp(`(^|\\s)(?:every\\s+(${QUICK_WEEKDAYS.map(([en]) => en).join('|')})s?|كل\\s+(?:يوم\\s+)?(${QUICK_WEEKDAYS.map(([, ar]) => ar).join('|')}))${QUICK_END}`, 'i');
const QUICK_REPEATS = [
  ['weekdays', '(?:every\\s+weekday|on\\s+weekdays|weekdays|أيام\\s+الدوام|ايام\\s+الدوام|أيام\\s+العمل|ايام\\s+العمل)'],
  ['daily', '(?:every\\s*day|daily|كل\\s+يوم|يوميًا|يومياً|يوميا)'],
  ['weekly', '(?:every\\s+week|weekly|كل\\s+(?:أسبوع|اسبوع|إسبوع)|أسبوعيًا|أسبوعياً|أسبوعيا|اسبوعيا)'],
  ['monthly', '(?:every\\s+month|monthly|كل\\s+شهر|شهريًا|شهرياً|شهريا)'],
  ['yearly', '(?:every\\s+year|yearly|annually|كل\\s+(?:سنة|سنه|عام)|سنويًا|سنوياً|سنويا)'],
].map(([type, words]) => [type, new RegExp(`(^|\\s)${words}${QUICK_END}`, 'i')]);

// The first date from today on a weekday (0-6), today only if the time
// is still ahead
function quickWeekdayDate(day, time) {
  const now = new Date();
  const today = toDateValue(now);
  const ahead = !time || toDatetimeValue(now).slice(11) < time;
  const gap = (day - now.getDay() + 7) % 7;
  return addDaysTo(today, gap === 0 && !ahead ? 7 : gap);
}

// { name, date: "YYYY-MM-DD" or null, time: "HH:MM" or null }. Digits are
// read as 0-9 but the name keeps the words exactly as typed.
function parseQuickText(text) {
  const plain = normalizeDigits(text);
  const cut = [];
  let date = null;
  let time = null;

  const day = plain.match(QUICK_DAY);
  if (day) {
    date = quickDate(QUICK_TOMORROW.test(day[2]) ? 'tomorrow' : 'today');
    cut.push([day.index + day[1].length, day.index + day[0].length]);
  }

  const twelve = plain.match(QUICK_TIME_12);
  const hours12 = twelve && Number(twelve[2]);
  if (twelve && hours12 >= 1 && hours12 <= 12 && Number(twelve[3] || 0) < 60) {
    const hours = hours12 % 12 + (QUICK_AM.test(twelve[4]) ? 0 : 12);
    time = `${pad(hours)}:${pad(Number(twelve[3] || 0))}`;
    cut.push([twelve.index + twelve[1].length, twelve.index + twelve[0].length]);
  } else {
    const clock = plain.match(QUICK_TIME_24);
    if (clock) {
      time = `${pad(Number(clock[2]))}:${clock[3]}`;
      cut.push([clock.index + clock[1].length, clock.index + clock[0].length]);
    }
  }

  // A repeat; every Monday also sets the day
  let repeat = null;
  let weekday = null;
  const everyDay = plain.match(QUICK_EVERY_DAY);
  if (everyDay) {
    repeat = 'weekly';
    weekday = everyDay[2]
      ? QUICK_WEEKDAYS.findIndex(([en]) => en === everyDay[2].toLowerCase())
      : QUICK_WEEKDAYS.findIndex(([, ar]) => ar.split('|').includes(everyDay[3]));
    cut.push([everyDay.index + everyDay[1].length, everyDay.index + everyDay[0].length]);
  } else {
    for (const [type, pattern] of QUICK_REPEATS) {
      const found = plain.match(pattern);
      if (!found) continue;
      repeat = type;
      cut.push([found.index + found[1].length, found.index + found[0].length]);
      break;
    }
  }
  if (weekday !== null && weekday >= 0 && !date) date = quickWeekdayDate(weekday, time);

  // The same characters come out of the words as typed (digits map one to one)
  let name = text;
  cut.sort((a, b) => b[0] - a[0]).forEach(([from, to]) => {
    name = `${name.slice(0, from)} ${name.slice(to)}`;
  });
  name = name.replace(/\s+/g, ' ').trim()
    .replace(/\s+(at|on|by|في|يوم)$/i, '').replace(/^[\s,.،-]+|[\s,.،-]+$/g, '');
  return { name: name || text.trim(), date, time, repeat };
}

// The task's datetime from a read date and time, or '' for no date. A
// time alone is today if still ahead, otherwise tomorrow; a day alone is
// the end of today, or 9 AM on a later day.
function quickDeadline(date, time) {
  if (!date && !time) return '';
  if (!date) {
    const now = toDatetimeValue(new Date());
    date = now.slice(11) < time ? now.slice(0, 10) : quickDate('tomorrow');
  }
  if (!time) time = date === quickDate('today') ? '23:59' : '09:00';
  return toDatetimeValue(new Date(`${date}T${time}`));
}

// Adds a task read from words: { name, date, time } and, from AI
// features, label, priority and reminder
function addQuickTask(fields) {
  // A repeat needs a date: today, if the words gave none
  const repeatType = REPEAT_TYPES.includes(fields.repeat) ? fields.repeat : null;
  const datetime = quickDeadline(fields.date || (repeatType && !fields.time ? quickDate('today') : null), fields.time);
  const reminder = !datetime ? null
    : fields.reminder !== undefined && validReminder(fields.reminder) ? fields.reminder : defaultReminder();
  // Same fields, in the same order, as the form saves
  const task = {
    id:        generateId(),
    name:      fields.name,
    datetime,
    label:     fields.label || 'other',
    priority:  PRIORITY_RANK[fields.priority] === undefined ? 'low' : fields.priority,
    completed: false,
    reminder,
  };
  const repeat = datetime && repeatFromType(repeatType, datetime.slice(0, 10));
  if (repeat) task.repeat = repeat;
  tasks.push(task);
  saveTasks();
  applyFilterAndSearch();
  checkNotifications();
  announceAdded(task);
  return task;
}

// "Task added" with Undo and Edit, after the quick bar or the form
function announceAdded(task) {
  const { datetime, repeat } = task;
  showToast(() => !datetime ? t('toast.addedNoDate')
    : repeat ? t('toast.addedRepeat', { date: formatDate(datetime), repeat: repeatText(repeat) })
    : t('toast.added', { date: formatDate(datetime) }),
    'toast.undo', () => removeAddedTask(task.id),
    { key: 'task.edit', run: () => openTask(task.id) });
}

// Undo for a task just added: it fades out, with no toast of its own
function removeAddedTask(ids) {
  const set = new Set([ids].flat());
  if (!tasks.some(task => set.has(task.id))) return;
  const before = listPositions();
  fadeOutRows(set);
  tasks = tasks.filter(task => !set.has(task.id));
  set.forEach(id => {
    selectedIds.delete(id);
    seenIds.delete(id);
    clearNotified(id);
  });
  saveTasks();
  applyFilterAndSearch();
  slideIntoPlace(before);
}

const aiTurnedOn = () => localStorage.getItem('ai') === 'on';

async function quickAdd() {
  const text = quickInput.value.trim();
  if (!text || quickReading || window.aiQuickBusy?.()) return;
  let fields = null;
  if (aiTurnedOn() && window.aiQuickRead) {
    quickReading = true;
    fields = await window.aiQuickRead(text);
    quickReading = false;
  }
  // Words typed meanwhile stay in the bar
  if (quickInput.value.trim() === text) quickInput.value = '';
  renderQuickBar();
  // The local reading also finds repeat words the answer left out
  if (fields && !fields.repeat) fields.repeat = parseQuickText(text).repeat || undefined;
  addQuickTask(fields || parseQuickText(text));
}

function renderQuickBar() {
  quickGo.disabled = !quickInput.value.trim();
}

quickInput.addEventListener('input', renderQuickBar);
quickInput.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.isComposing || e.repeat) return;
  e.preventDefault();
  quickAdd();
});
quickGo.addEventListener('click', quickAdd);

// The full form. With AI features on, ai.js reads the words into it as
// before; otherwise the name, date and time read here fill it.
quickMore.addEventListener('click', () => {
  const text = quickInput.value.trim();
  if (text && aiTurnedOn() && window.aiFillForm) {
    window.aiFillForm(text);
    return;
  }
  openModal();
  if (!text) return;
  const fields = parseQuickText(text);
  inputName.value = fields.name;
  if (fields.date || fields.time || fields.repeat) setDeadline(quickDeadline(fields.date || (fields.repeat && !fields.time ? quickDate('today') : null), fields.time));
  if (fields.repeat) setRepeatField(repeatFromType(fields.repeat, parseDateText(inputDate.value)?.date));
  quickInput.value = '';
  renderQuickBar();
});

// ── Empty state examples ──
// With no tasks at all, three examples in the current language; a tap adds
// one the way the quick add bar would
const emptyExamples = document.getElementById('empty-examples');
const emptyExampleList = emptyExamples.querySelector('.empty-example-list');
const EXAMPLE_KEYS = ['empty.example1', 'empty.example2', 'empty.example3'];
let examplesLang = null;

function renderEmptyExamples(show) {
  emptyExamples.hidden = !show;
  if (!show || examplesLang === currentLang) return;
  // Drawn again only for a new language, so focus stays put
  examplesLang = currentLang;
  emptyExampleList.replaceChildren(...EXAMPLE_KEYS.map(key => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chip empty-example';
    button.dataset.example = key;
    button.dir = 'auto';
    button.innerHTML = '<i data-lucide="plus" aria-hidden="true"></i><span></span>';
    button.querySelector('span').textContent = t(key);
    return button;
  }));
  lucide.createIcons({ root: emptyExampleList });
}

emptyExampleList.addEventListener('click', (e) => {
  const button = e.target.closest('[data-example]');
  if (!button) return;
  const task = addQuickTask(parseQuickText(t(button.dataset.example)));
  // The button is gone with the empty state: focus goes to the new card
  rowFor(task.id)?.querySelector('.task-name').focus({ preventScroll: true });
});

// ─── TASK CARDS ──────────────────────────────────────

// Tapping a card opens it in the edit form. In Select mode a tap selects
// it instead (a halo, via the 'selected' class), and a long press on a
// card starts Select mode with that card selected. The ... button opens
// the card menu.
const btnSelect         = document.getElementById('btn-select');
const selectBar         = document.getElementById('select-bar');
const selectCount       = document.getElementById('select-count');
const btnSelectComplete = document.getElementById('btn-select-complete');
const btnSelectDelete   = document.getElementById('btn-select-delete');
const LONG_PRESS_MS = 450;
let longPressTimer = null;
let longPressed = false;
let pressStart = null;

function rowFor(id) {
  return taskListEl.querySelector(`.task-row[data-id="${CSS.escape(id)}"]`);
}

// The card's name button takes focus first, so closing the form returns there
function openTask(id) {
  const task = tasks.find(t => t.id === id);
  if (!task) return;
  endHint('Card');
  rowFor(id)?.querySelector('.task-name').focus({ preventScroll: true });
  openModal(task);
}

// Only open tasks whose deadline is still ahead can be ticked
function canComplete(task) {
  return !task.completed && !tickLocked(task);
}

function toggleSelected(row) {
  const id = row.dataset.id;
  if (selectedIds.has(id)) selectedIds.delete(id);
  else selectedIds.add(id);
  // Only the row's look changes, so the list is not redrawn
  row.classList.toggle('selected', selectedIds.has(id));
  row.querySelector('.task-name').setAttribute('aria-pressed', selectedIds.has(id));
  updateActionButtons();
}

// Select mode changes the cards in place, so a long press never loses
// the card under the finger
function setSelectMode(on) {
  if (selecting === on) return;
  selecting = on;
  if (!on) selectedIds.clear();
  closeTaskMenu(false);
  taskListEl.classList.toggle('selecting', on);
  taskListEl.querySelectorAll('.task-row').forEach(row => {
    const name = row.querySelector('.task-name');
    row.classList.toggle('selected', selectedIds.has(row.dataset.id));
    if (on) {
      name.removeAttribute('aria-haspopup');
      name.setAttribute('aria-pressed', selectedIds.has(row.dataset.id));
    } else {
      name.removeAttribute('aria-pressed');
      name.setAttribute('aria-haspopup', 'dialog');
    }
  });
  updateActionButtons();
}

taskListEl.addEventListener('click', (e) => {
  const row = e.target.closest('.task-row');
  if (!row) return;
  // The click that ends a long press only starts Select mode
  if (longPressed) {
    longPressed = false;
    e.preventDefault();
    return;
  }
  if (selecting) {
    // In Select mode the whole card selects, the checkbox too
    e.preventDefault();
    toggleSelected(row);
    return;
  }
  const more = e.target.closest('.task-more');
  const chip = e.target.closest('.task-sub');
  if (more) openTaskMenu(more);
  else if (chip) toggleChecklist(row, chip);
  // The items tick on their own, without opening the task
  else if (!e.target.classList.contains('task-checkbox') && !e.target.closest('.sub-panel')) openTask(row.dataset.id);
});

taskListEl.addEventListener('pointerdown', (e) => {
  longPressed = false;
  const row = e.target.closest('.task-row');
  if (!row || e.button !== 0 || e.target.closest('.task-more, .task-sub, .sub-panel')) return;
  pressStart = { x: e.clientX, y: e.clientY };
  clearTimeout(longPressTimer);
  longPressTimer = setTimeout(() => {
    longPressTimer = null;
    longPressed = true;
    setSelectMode(true);
    if (!selectedIds.has(row.dataset.id)) toggleSelected(row);
    navigator.vibrate?.(12);
  }, LONG_PRESS_MS);
});

function cancelLongPress() {
  clearTimeout(longPressTimer);
  longPressTimer = null;
}

// On the whole page, so dragging off the list and letting go still cancels
document.addEventListener('pointermove', (e) => {
  if (longPressTimer && Math.hypot(e.clientX - pressStart.x, e.clientY - pressStart.y) > 10) cancelLongPress();
});
document.addEventListener('pointerup', cancelLongPress);
document.addEventListener('pointercancel', cancelLongPress);
// No browser menu on a long-pressed card
taskListEl.addEventListener('contextmenu', (e) => {
  if ((longPressTimer || longPressed) && e.target.closest('.task-row')) e.preventDefault();
});

// The checkbox only toggles "completed"; ticking it can be undone
taskListEl.addEventListener('change', (e) => {
  if (e.target.classList.contains('sub-check')) {
    tickChecklistItem(e.target.closest('.task-row'), Number(e.target.dataset.index), e.target.checked);
    return;
  }
  if (!e.target.classList.contains('task-checkbox')) return;
  endHint('Card');
  const id = e.target.closest('.task-row').dataset.id;
  if (e.target.checked) {
    completeTasks([id]);
  } else {
    poppedId = null;
    tasks = tasks.map(t => t.id === id ? reopened(t) : t);
    saveTasks();
    applyFilterAndSearch();
  }
  // The redrawn card's box keeps keyboard focus
  rowFor(id)?.querySelector('.task-checkbox').focus({ preventScroll: true });
});

// The Select button and the bar at the bottom in Select mode. Complete is
// only offered when a selected task can still be ticked.
function updateActionButtons() {
  const count = selectedIds.size;
  btnSelect.hidden = tasks.length === 0 && !selecting;
  btnSelect.setAttribute('aria-pressed', selecting);
  document.documentElement.classList.toggle('selecting', selecting);
  selectBar.classList.toggle('active', selecting);
  selectBar.inert = !selecting;
  selectCount.textContent = count ? t('select.count', { count }) : t('select.none');
  btnSelectComplete.disabled = !tasks.some(task => selectedIds.has(task.id) && canComplete(task));
  btnSelectDelete.disabled = count === 0;
}

btnSelect.addEventListener('click', () => setSelectMode(!selecting));
document.getElementById('btn-select-cancel').addEventListener('click', () => {
  setSelectMode(false);
  btnSelect.focus();
});

btnSelectComplete.addEventListener('click', () => {
  const ids = tasks.filter(task => selectedIds.has(task.id) && canComplete(task)).map(task => task.id);
  if (!ids.length) return;
  setSelectMode(false);
  completeTasks(ids);
  btnSelect.focus();
});

btnSelectDelete.addEventListener('click', () => {
  const ids = [...selectedIds];
  if (!ids.length) return;
  setSelectMode(false);
  deleteTasks(ids);
  btnSelect.focus();
});

// Ticks tasks, with Undo in the toast
// A repeating task stays in history, done and without its repeat, and the
// next one comes right after it with the repeat. Undo puts each task back
// as it was and takes the new ones away.
// at: when they were completed (from a notification), else now
function completeTasks(ids, at = new Date()) {
  const set = new Set(ids);
  const before = new Map();
  const added = [];
  const completedAt = completedStamp(at);
  tasks = tasks.flatMap(task => {
    if (!set.has(task.id) || task.completed) return [task];
    before.set(task.id, task);
    const next = nextRepeatTask(task);
    if (!next) return [{ ...task, completed: true, completedAt }];
    added.push(next);
    const { repeat, ...done } = task;
    return [{ ...done, completed: true, completedAt }, next];
  });
  if (ids.length === 1) poppedId = ids[0];
  saveTasks();
  applyFilterAndSearch();
  checkNotifications();
  showCompletedToast(ids, before, added);
}

function showCompletedToast(ids, before, added = []) {
  const count = ids.length;
  const next = added.length === 1 && count === 1 ? added[0] : null;
  showToast(() => next ? t('toast.completedNext', { date: formatDate(next.datetime) }) : t('toast.completed', { count }), 'toast.undo', () => {
    if (added.length) removeAddedTask(added.map(task => task.id));
    tasks = tasks.map(t => before.get(t.id) || t);
    saveTasks();
    updateOverdueTasks();
    applyFilterAndSearch();
  });
}

function deleteTasks(ids) {
  const set = new Set(ids);
  // Keep each task's index so undo can put it back in place
  const removed = tasks
    .map((task, index) => ({ task, index }))
    .filter(({ task }) => set.has(task.id));
  if (!removed.length) return;
  const before = listPositions();
  fadeOutRows(set);
  tasks = tasks.filter(t => !set.has(t.id));
  set.forEach(id => selectedIds.delete(id));
  saveTasks();
  applyFilterAndSearch();
  slideIntoPlace(before);
  // Forgotten, so Undo brings them back with the entrance animation
  removed.forEach(({ task }) => seenIds.delete(task.id));

  const count = removed.length;
  showToast(() => t('toast.deleted', { count }), 'toast.undo', () => {
    removed.forEach(({ task, index }) => tasks.splice(index, 0, task));
    saveTasks();
    updateOverdueTasks();
    applyFilterAndSearch();
  });
}

// A copy right after the original, not done yet, with Edit in the toast
function duplicateTask(id) {
  const index = tasks.findIndex(t => t.id === id);
  if (index < 0) return;
  const copy = { ...reopened(tasks[index]), id: generateId() };
  // Its items start unticked
  if (copy.checklist) copy.checklist = taskChecklist(copy).map(item => ({ ...item, done: false }));
  tasks.splice(index + 1, 0, copy);
  saveTasks();
  applyFilterAndSearch();
  showToast(() => t('toast.duplicated'), 'task.edit', () => openTask(copy.id));
}

// ── Card menu ──
const taskMenu = document.getElementById('task-menu');
const menuItems = [...taskMenu.querySelectorAll('.task-menu-item')];
let menuTaskId = null;
let menuButton = null;

function openTaskMenu(button) {
  const id = button.closest('.task-row').dataset.id;
  const task = tasks.find(t => t.id === id);
  // A second tap on the same ... closes it
  if (!task || menuTaskId === id) {
    closeTaskMenu();
    return;
  }
  closeTaskMenu(false);
  hideToast();
  endHint('Card');
  menuTaskId = id;
  menuButton = button;
  renderTaskMenu();
  taskMenu.hidden = false;
  placeTaskMenu();
  button.setAttribute('aria-expanded', 'true');
  menuItems.find(item => !item.disabled).focus({ preventScroll: true });
}

// Complete says Not done for a done task, and waits for an open deadline
function renderTaskMenu() {
  const task = tasks.find(t => t.id === menuTaskId);
  if (!task) return;
  const complete = taskMenu.querySelector('[data-action="complete"]');
  complete.querySelector('span').textContent = t(task.completed ? 'task.notDone' : 'task.complete');
  complete.disabled = tickLocked(task);
  complete.title = tickLocked(task) ? t('task.locked') : '';
}

// Under the ... button, or above it near the bottom of the screen, lined
// up with its end side
function placeTaskMenu() {
  const main = mainEl.getBoundingClientRect();
  const box = menuButton.getBoundingClientRect();
  const height = taskMenu.offsetHeight;
  const below = box.bottom + 4 + height <= window.innerHeight - 8 || box.top - 4 - height < 8;
  const rtl = document.documentElement.dir === 'rtl';
  taskMenu.style.top = `${(below ? box.bottom + 4 : box.top - 4 - height) - main.top}px`;
  taskMenu.style.insetInlineEnd = `${rtl ? box.left - main.left : main.right - box.right}px`;
  taskMenu.dataset.side = below ? 'below' : 'above';
}

function closeTaskMenu(returnFocus = true) {
  if (!menuTaskId) return;
  taskMenu.hidden = true;
  menuButton.setAttribute('aria-expanded', 'false');
  if (returnFocus && menuButton.isConnected) menuButton.focus({ preventScroll: true });
  menuTaskId = null;
  menuButton = null;
}

// After the list is redrawn the open menu stays with its card
function followTaskMenu() {
  if (!menuTaskId) return;
  const row = rowFor(menuTaskId);
  if (!row || selecting) {
    closeTaskMenu(false);
    return;
  }
  menuButton = row.querySelector('.task-more');
  menuButton.setAttribute('aria-expanded', 'true');
  renderTaskMenu();
  placeTaskMenu();
}

taskMenu.addEventListener('click', (e) => {
  const item = e.target.closest('.task-menu-item');
  if (!item || item.disabled) return;
  const id = menuTaskId;
  const task = tasks.find(t => t.id === id);
  closeTaskMenu();
  if (!task) return;
  const action = item.dataset.action;
  if (action === 'edit') openModal(task);
  else if (action === 'duplicate') duplicateTask(id);
  else if (action === 'delete') deleteTasks([id]);
  else if (task.completed) {
    tasks = tasks.map(t => t.id === id ? reopened(t) : t);
    saveTasks();
    applyFilterAndSearch();
  } else {
    completeTasks([id]);
  }
  // The redrawn card's ... button keeps focus
  if (action === 'complete' || action === 'duplicate') rowFor(id)?.querySelector('.task-more').focus({ preventScroll: true });
});

// Arrow keys, Home and End move through the items; Esc closes, Tab leaves
taskMenu.addEventListener('keydown', (e) => {
  const items = menuItems.filter(item => !item.disabled);
  const index = items.indexOf(document.activeElement);
  const moves = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 };
  if (e.key in moves) {
    e.preventDefault();
    items[(moves[e.key] + items.length) % items.length].focus();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    closeTaskMenu();
  } else if (e.key === 'Tab') {
    closeTaskMenu(false);
  }
});

// A tap anywhere else closes it
document.addEventListener('pointerdown', (e) => {
  if (menuTaskId && !taskMenu.contains(e.target) && !e.target.closest('.task-more')) closeTaskMenu(false);
});
window.addEventListener('resize', () => closeTaskMenu(false));

// Form: Complete (or Not done) and Delete for the task being edited
const modalTaskActions = document.getElementById('modal-task-actions');
const btnModalComplete = document.getElementById('btn-modal-complete');
const btnModalDelete   = document.getElementById('btn-modal-delete');

function renderModalActions() {
  const task = editingId && tasks.find(t => t.id === editingId);
  modalTaskActions.hidden = !task;
  if (!task) return;
  btnModalComplete.querySelector('span').textContent = t(editingCompleted ? 'task.notDone' : 'task.complete');
  btnModalComplete.disabled = tickLocked(task);
  btnModalComplete.title = tickLocked(task) ? t('task.locked') : '';
}

// Saves what was typed too, so nothing is lost
btnModalComplete.addEventListener('click', () => saveTask(!editingCompleted));

btnModalDelete.addEventListener('click', () => {
  const id = editingId;
  closeModal();
  deleteTasks([id]);
});

// Deleted rows fade and shrink while the rest slide up into place. The
// fading copies sit in a closed shadow root, so they never count as rows.
const mainEl = document.querySelector('.main');
let ghostRoot = null;

function ghostLayer() {
  if (!ghostRoot) {
    const host = document.createElement('div');
    host.className = 'ghost-layer';
    host.setAttribute('aria-hidden', 'true');
    ghostRoot = host.attachShadow({ mode: 'closed' });
    // The page's own rules, copied once, so the copies look the same
    const sheet = new CSSStyleSheet();
    const pageSheet = [...document.styleSheets].find(s => s.href && s.href.endsWith('style.css'));
    sheet.replaceSync([...pageSheet.cssRules].map(rule => rule.cssText).join('\n'));
    ghostRoot.adoptedStyleSheets = [sheet];
    mainEl.appendChild(host);
  }
  return ghostRoot;
}

function fadeOutRows(ids) {
  if (reducedMotion.matches) return;
  const base = mainEl.getBoundingClientRect();
  // Cards in the list, or tasks in the calendar: only the ones on screen
  [...taskListEl.querySelectorAll('.task-row'), ...calView.querySelectorAll('.cv-task')].forEach(row => {
    if (!ids.has(row.dataset.id) || !row.getClientRects().length) return;
    const box = row.getBoundingClientRect();
    const ghost = row.cloneNode(true);
    ghost.classList.remove('enter');
    Object.assign(ghost.style, {
      position: 'absolute', margin: '0',
      top: `${box.top - base.top}px`, left: `${box.left - base.left}px`,
      width: `${box.width}px`, height: `${box.height}px`,
    });
    ghostLayer().appendChild(ghost);
    const fade = ghost.animate(
      [{ opacity: 1 }, { opacity: 0, transform: 'scale(0.94)' }],
      { duration: 260, easing: 'ease-in', id: 'row-out' },
    );
    fade.onfinish = () => ghost.remove();
  });
}

// Where each row and group header is, so they can slide from there
function listPositions() {
  const tops = new Map();
  taskListEl.querySelectorAll('[data-id], [data-group]').forEach(el => {
    tops.set(el.dataset.id ?? `group:${el.dataset.group}`, el.getBoundingClientRect().top);
  });
  return tops;
}

function slideIntoPlace(before) {
  if (reducedMotion.matches) return;
  taskListEl.querySelectorAll('[data-id], [data-group]').forEach(el => {
    const top = before.get(el.dataset.id ?? `group:${el.dataset.group}`);
    if (top === undefined) return;
    const shift = top - el.getBoundingClientRect().top;
    if (Math.abs(shift) < 1) return;
    el.animate(
      [{ transform: `translateY(${shift}px)` }, { transform: 'none' }],
      { duration: 300, easing: 'ease-out' },
    );
  });
}


// ─── SEARCH ──────────────────────────────────────────

const searchBar   = document.getElementById('search-bar');
const searchInput = document.getElementById('search-input');
const btnSearch   = document.getElementById('btn-search');
const btnClearSearch = document.getElementById('btn-clear-search');
let currentFilter = 'all';

// Search ignores case, extra spaces, Arabic short vowels (tashkeel),
// tatweel and invisible direction marks, treats أ إ آ ٱ as ا, ة as ه and
// ى as ي, and reads Arabic-Indic digits as 0-9. Task names and the search
// text go through the same steps.
const ARABIC_MARKS = /[ؐ-ًؚ-ٰٟۖ-ۜ۟-۪ۨ-ۭـ​-‏؜]/g;

function normalizeSearchText(text) {
  return normalizeDigits(text.normalize('NFKC'))
    .toLowerCase()
    .replace(ARABIC_MARKS, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}

// The clear button only shows while there is text to clear
function updateClearButton() {
  btnClearSearch.hidden = !searchInput.value;
}

function closeSearch() {
  searchBar.classList.remove('active');
  searchInput.value = '';
  updateClearButton();
  applyFilterAndSearch();
  btnSearch.focus();
}

btnSearch.addEventListener('click', () => {
  if (searchBar.classList.contains('active')) {
    closeSearch();
  } else {
    searchBar.classList.add('active');
    searchInput.focus();
    loadSmart();
    window.smartSearchOpened?.();
  }
});

document.getElementById('btn-close-search').addEventListener('click', closeSearch);

searchInput.addEventListener('input', () => {
  updateClearButton();
  applyFilterAndSearch();
});

btnClearSearch.addEventListener('click', () => {
  searchInput.value = '';
  updateClearButton();
  applyFilterAndSearch();
  searchInput.focus();
});

// ─── FILTER ──────────────────────────────────────────

const filterBar = document.getElementById('filter-bar');

document.getElementById('btn-filter').addEventListener('click', () => {
  filterBar.classList.toggle('active');
});

document.querySelectorAll('.filter-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    moveIndicator(btn.parentElement);
    currentFilter = btn.dataset.filter;
    applyFilterAndSearch();
  });
});

const filterLabel    = document.getElementById('filter-label');
const filterPriority = document.getElementById('filter-priority');

filterLabel.addEventListener('change', applyFilterAndSearch);
filterPriority.addEventListener('change', applyFilterAndSearch);

// Same capitalisation the label pills get from CSS. Built-in labels show
// their translated name.
function formatLabel(label) {
  return BUILT_IN_LABELS.includes(label)
    ? labelName(label)
    : label.replace(/(^|\s)\S/g, c => c.toUpperCase());
}

// Label options come from the labels in use, custom ones included. The
// selected label stays in the list even if no task uses it any more.
function updateLabelOptions() {
  const selected = filterLabel.value;
  const labels = [...new Set(tasks.map(t => t.label).filter(Boolean))];
  if (selected !== 'all' && !labels.includes(selected)) labels.push(selected);
  labels.sort((a, b) => formatLabel(a).localeCompare(formatLabel(b), currentLang));

  filterLabel.innerHTML = `<option value="all">${escapeHTML(t('filter.allLabels'))}</option>`
    + labels.map(l => `<option value="${escapeHTML(l)}" dir="auto">${escapeHTML(formatLabel(l))}</option>`).join('');
  filterLabel.value = selected;
}

function applyFilterAndSearch() {
  const query = normalizeSearchText(searchInput.value);
  if (query !== searchQuery) searchClosed.clear();
  searchQuery = query;

  updateLabelOptions();
  const label = filterLabel.value;
  const priority = filterPriority.value;
  filterLabel.classList.toggle('active', label !== 'all');
  filterPriority.classList.toggle('active', priority !== 'all');

  let filtered = tasks;

  if (currentFilter === 'active') {
    filtered = filtered.filter(t => !t.completed && !isOverdue(t));
  } else if (currentFilter === 'overdue') {
    filtered = filtered.filter(isOverdue);
  } else if (currentFilter === 'completed') {
    filtered = filtered.filter(t => t.completed);
  }

  if (label !== 'all') {
    filtered = filtered.filter(t => t.label === label);
  }

  if (priority !== 'all') {
    filtered = filtered.filter(t => t.priority === priority);
  }

  // Word matches first; smart search (if on) adds tasks that match by
  // meaning. Those are picked from all tasks, so a filter only hides them
  // and never lets a weaker one in.
  let related = [];
  if (query) {
    // The name or any checklist item
    const matches = t => [t.name, ...taskChecklist(t).map(item => item.text)].some(text => normalizeSearchText(text).includes(query));
    const matchIds = new Set(tasks.filter(matches).map(t => t.id));
    const shownIds = new Set(filtered.map(t => t.id));
    related = (window.smartMatches?.(searchInput.value, tasks.filter(t => !matchIds.has(t.id))) || [])
      .filter(t => shownIds.has(t.id));
    filtered = filtered.filter(t => matchIds.has(t.id));
  } else {
    window.smartMatches?.('', []);
  }

  // Tasks hidden by a filter or search (or deleted) leave the
  // selection, so Delete never removes a hidden task
  const visibleIds = new Set([...filtered, ...related].map(t => t.id));
  selectedIds = new Set([...selectedIds].filter(id => visibleIds.has(id)));

  renderTasks(filtered, related);
  // Week and Month show the same tasks (calendar.js)
  if (currentView !== 'list') window.renderCalendarView?.(filtered, related);
  renderStats();
  updateActionButtons();
}

// ─── SORT ────────────────────────────────────────────

// Sorts inside each group. The choice is remembered.
const sortButtons = document.querySelectorAll('[data-sort]');

function showSort() {
  sortButtons.forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.sort === currentSort)));
}

sortButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    currentSort = btn.dataset.sort;
    localStorage.setItem('sort', currentSort);
    showSort();
    moveIndicator(btn.parentElement);
    applyFilterAndSearch();
  });
});

showSort();

// ─── VIEW ────────────────────────────────────────────

// List, Week or Month. The calendar views are in calendar.js and
// calendar.css, added the first time one is opened. The choice is
// remembered; the list is still drawn (hidden), so switching back is instant.
const VIEWS = ['list', 'week', 'month'];
const viewButtons = document.querySelectorAll('[data-view]');
const calView = document.getElementById('cal-view');
let currentView = VIEWS.includes(localStorage.getItem('view')) ? localStorage.getItem('view') : 'list';

function loadCalendar() {
  return Promise.all([loadGuideFile('link', 'calendar.css'), loadGuideFile('script', 'calendar.js')]);
}

// save: false for a switch that is only for now (the tour)
function setView(view, save = true) {
  if (!VIEWS.includes(view)) return;
  currentView = view;
  if (save) localStorage.setItem('view', view);
  viewButtons.forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.view === view)));
  moveIndicator(viewButtons[0].parentElement);
  const calendarOn = view !== 'list';
  if (calendarOn && selecting) setSelectMode(false);
  mainEl.classList.toggle('calendar-on', calendarOn);
  calView.hidden = !calendarOn;
  if (!calendarOn) return applyFilterAndSearch();
  window.calendarViewChanged?.();
  loadCalendar().then(() => {
    if (currentView === view) applyFilterAndSearch();
  }, () => {
    showToast(() => t('calendar.failed'));
    if (currentView === view) setView('list', false);
  });
}

viewButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    if (btn.dataset.view !== currentView) setView(btn.dataset.view);
  });
});

// ─── STATS ───────────────────────────────────────────

const statsText    = document.getElementById('stats-text');
const statsPercent = document.getElementById('stats-percent');
const progressEl   = document.getElementById('progress');
const progressBar  = document.getElementById('progress-bar');
let lastStats = null;

// Progress for tasks due today, counted over all tasks (not the filtered list)
function renderStats() {
  const dueToday = tasks.filter(isDueToday);
  const done = dueToday.filter(t => t.completed).length;
  const percent = dueToday.length ? Math.round(done / dueToday.length * 100) : 0;

  statsText.textContent = dueToday.length
    ? t('stats.done', { done, total: dueToday.length })
    : t('stats.none');
  // The line rolls in when the numbers change (not on a language switch),
  // and CSS counts the percentage to its new value
  const numbers = `${done}/${dueToday.length}`;
  if (lastStats !== null && numbers !== lastStats) {
    statsText.classList.remove('roll');
    void statsText.offsetWidth;
    statsText.classList.add('roll');
  }
  lastStats = numbers;
  statsPercent.style.setProperty('--pct', percent);
  statsPercent.classList.toggle('empty', !dueToday.length);
  progressBar.style.width = `${percent}%`;
  progressEl.setAttribute('aria-valuenow', percent);
}

// ─── OVERDUE AUTO-LOCK ───────────────────────────────

// A task whose deadline has passed gets its checkbox disabled in
// renderTasks() (see isLocked()). Overdue is never saved; this only
// tracks which group each task is in so the list re-renders when one
// crosses its deadline or moves into Today at midnight.
let lastGroups = '';

function updateOverdueTasks() {
  const current = tasks.map(t => `${t.id}:${getGroup(t)}`).join(',');
  const changed = current !== lastGroups;
  lastGroups = current;
  return changed;
}

// ─── ASIDE ───────────────────────────────────────────

const asideOverlay  = document.getElementById('aside-overlay');
const btnMenu       = document.getElementById('btn-menu');
const btnCloseAside = document.getElementById('btn-close-aside');

// Focus moves into the menu when it opens and back to its button on close
function openAside() {
  hideToast();
  loadSmart();
  asideOverlay.classList.remove('leaving');
  asideOverlay.classList.add('active');
  btnCloseAside.focus();
}

function closeAside() {
  asideOverlay.classList.remove('active');
  playLeave(asideOverlay);
  btnMenu.focus();
}

btnMenu.addEventListener('click', openAside);
btnCloseAside.addEventListener('click', closeAside);

asideOverlay.addEventListener('click', (e) => {
  if (e.target === asideOverlay) closeAside();
});
asideOverlay.addEventListener('animationend', endLeave);

// Theme
// The colours live in style.css; a theme only sets data-theme on <html>.
// The theme-color tags keep their own colour for each OS setting under
// System, and both show the chosen theme's colour otherwise.
const systemDark = window.matchMedia('(prefers-color-scheme: dark)');
const themeMetas = [...document.querySelectorAll('meta[name="theme-color"]')];
themeMetas.forEach(meta => { meta.dataset.color = meta.content; });

const prefTheme = document.getElementById('pref-theme');
prefTheme.value = localStorage.getItem('theme') || 'system';
applyTheme(prefTheme.value);

prefTheme.addEventListener('change', () => {
  localStorage.setItem('theme', prefTheme.value);
  applyTheme(prefTheme.value);
});

// Follow OS changes while "System default" is selected
systemDark.addEventListener('change', () => {
  if (prefTheme.value === 'system') applyTheme('system');
});

function applyTheme(theme) {
  const shown = theme === 'light' || theme === 'dark' ? theme
    : systemDark.matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = shown;
  // Browser and installed app title bar match the header
  const chosen = themeMetas.find(meta => meta.media.includes(shown)).dataset.color;
  themeMetas.forEach(meta => {
    meta.content = theme === 'system' ? meta.dataset.color : chosen;
  });
}

// Notifications
const prefNotif = document.getElementById('pref-notifications');
prefNotif.checked = localStorage.getItem('notifications') === 'true';

// on, off (not turned on or not yet allowed), blocked or unsupported
function notificationState() {
  if (!('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  return localStorage.getItem('notifications') === 'true' && Notification.permission === 'granted' ? 'on' : 'off';
}

// Asks for permission and turns notifications on if it is given.
// Reminders while the app is closed come on and go off with them.
async function turnOnNotifications() {
  const on = await Notification.requestPermission() === 'granted';
  prefNotif.checked = on;
  localStorage.setItem('notifications', on);
  if (on) {
    await updateNotifyByWorker();
    checkNotifications();
    startBackgroundReminders();
  }
  showNotifHint();
  return on;
}

prefNotif.addEventListener('change', () => {
  if (prefNotif.checked) turnOnNotifications();
  else {
    localStorage.setItem('notifications', false);
    stopBackgroundReminders();
  }
});

// AI features
// Quick add, suggestions and Plan my day (ai.js) send text to Claude
// through the app's Worker, so they stay off until turned on here. Their
// code and styles load only then. The 'ai-on' class on <html> shows the
// quick add bar and the plan button (set before the first paint too).
const prefAi = document.getElementById('pref-ai');
prefAi.checked = localStorage.getItem('ai') === 'on';

function loadAi() {
  return Promise.all([loadGuideFile('link', 'ai.css'), loadGuideFile('script', 'ai.js')]).catch(() => {});
}

function setAi(on, save = true) {
  prefAi.checked = on;
  if (save) localStorage.setItem('ai', on ? 'on' : 'off');
  document.documentElement.classList.toggle('ai-on', on);
  if (on) loadAi();
  window.aiChanged?.();
}

prefAi.addEventListener('change', () => setAi(prefAi.checked));

// Each task reminds once, at its own reminder time. One that came due while
// the app was closed, or was already due when saved, shows as soon as it
// can if the deadline is ahead. Completed and overdue tasks never notify,
// except that "at the deadline" may still come within a short grace after
// it, since the task turns overdue at that very moment. Notified ids are
// kept in localStorage so a reload does not notify again, and in IndexedDB
// (reminders.js), which the service worker shares, so the page and the
// service worker never both notify; both use the task's ID as the tag. A
// new deadline or reminder clears them. A snoozed reminder comes back at
// its snooze time.
let reminderTimer = null;
let notifiedIds = new Set(JSON.parse(localStorage.getItem('notifiedIds') || '[]'));
let snoozedAt = {};
// Shown through the service worker where notifications are allowed, for
// Complete and Snooze; else as a plain notification from the page
let notifyByWorker = false;
// In the Windows desktop app (desktop/), its bridge: reminders show as
// Windows notifications and keep coming while it is in the tray
const desktopApp = window.awwalDesktop || null;
let desktopPulled = 0;

// In the desktop app's tray with sync on, a due reminder first waits for
// one pull of the other devices' changes (at most 15 s), so a task
// completed or moved there doesn't remind here. True while it waits.
function desktopPullFirst() {
  if (!desktopApp || document.visibilityState === 'visible' || !syncIsOn() || !window.runSync) return false;
  const now = Date.now();
  if (now - desktopPulled < 60000 || now - Number(localStorage.getItem('syncLast')) < 30000) return false;
  desktopPulled = now;
  Promise.race([window.runSync(), new Promise(resolve => setTimeout(resolve, 15000))])
    .catch(() => {})
    .then(checkNotifications);
  return true;
}

function saveNotifiedIds() {
  localStorage.setItem('notifiedIds', JSON.stringify([...notifiedIds]));
}

function clearNotified(id) {
  if (notifiedIds.delete(id)) saveNotifiedIds();
  delete snoozedAt[id];
  reminderStore(['notified', 'snoozed'], d => {
    d.notified = d.notified?.filter(x => x !== id);
    if (d.snoozed) delete d.snoozed[id];
  });
}

// What a reminder needs, or null for a task that never reminds
function reminderItem(task) {
  const reminder = taskReminder(task);
  if (!hasDate(task) || reminder === null) return null;
  return { id: task.id, name: task.name, datetime: task.datetime, reminder };
}

function checkNotifications() {
  clearTimeout(reminderTimer);
  if (notificationState() !== 'on') return desktopApp?.wakeAt(0);

  const now = Date.now();
  const due = [];
  let next = Infinity;
  tasks.forEach(task => {
    if (task.completed || task.sample || notifiedIds.has(task.id)) return;
    const item = reminderItem(task);
    const span = item && reminderWindow(item, snoozedAt[task.id]);
    if (!span || now >= span.until) return;
    if (span.from > now) next = Math.min(next, span.from);
    else due.push(item);
  });
  if (due.length && desktopPullFirst()) return;
  const shown = due.map(item => {
    showReminder(item, now);
    notifiedIds.add(item.id);
    delete snoozedAt[item.id];
    return item.id;
  });
  if (shown.length) {
    saveNotifiedIds();
    reminderStore(['notified', 'snoozed'], d => {
      d.notified = [...new Set([...(d.notified || []), ...shown])];
      if (d.snoozed) shown.forEach(id => delete d.snoozed[id]);
    }).then(() => mirrorReminders());
  }
  // Between the 30-second checks, a timer brings the next reminder on time
  if (next - now < 30000) reminderTimer = setTimeout(checkNotifications, next - now + 20);
  // Timers in a hidden page can run late: the desktop app wakes it then
  desktopApp?.wakeAt(Number.isFinite(next) ? next : 0);
}

function showReminder(item, now) {
  const { title, options } = reminderNotice(item, now);
  // The desktop app shows it as a Windows notification with the same buttons
  if (desktopApp) {
    const [complete, snooze] = options.actions.map(action => action.title);
    desktopApp.notify({ id: item.id, title, body: options.body, complete, snooze }).catch(() => {});
    return;
  }
  if (!notifyByWorker) return plainNotification(title, options);
  navigator.serviceWorker.ready
    .then(reg => reg.showNotification(title, options))
    .catch(() => plainNotification(title, options));
}

// A notification from the page itself: no actions, a click opens the task
function plainNotification(title, { actions, ...options }) {
  try {
    const note = new Notification(title, options);
    note.onclick = () => {
      window.focus();
      note.close?.();
      openTaskFromReminder(options.data.id);
    };
  } catch {}
}

async function updateNotifyByWorker() {
  try {
    const status = await navigator.permissions.query({ name: 'notifications' });
    notifyByWorker = status.state === 'granted' && !!(await navigator.serviceWorker.getRegistration());
  } catch {
    notifyByWorker = false;
  }
}

// A click on a reminder opens its task: sw.js sends the ID to an open app,
// or opens it with #task=
function openTaskFromReminder(id) {
  if (!tasks.some(task => task.id === id) || modalOverlay.classList.contains('active')) return;
  rowFor(id)?.scrollIntoView({ block: 'center' });
  openTask(id);
}

function openTaskLink() {
  const link = location.hash.match(/^#task=(.+)$/);
  if (!link) return;
  history.replaceState(null, '', location.pathname + location.search);
  setTimeout(() => openTaskFromReminder(decodeURIComponent(link[1])), 0);
}

// ── Background reminders ──
// With notifications on, reminders also come while the app is closed
// (reminders.js, sw.js). pushStatus says whether they do on this device or
// why not: on, ios (iPhone or iPad, not added to the Home Screen), brave
// (Brave with Google's push service off), unsupported, or failed (the
// server couldn't be reached; tried again on the next start). Kept in
// localStorage for the menu hint.
const hasReminderStore = 'indexedDB' in window;
const notifHint = document.getElementById('notif-hint');
let pushStatus = localStorage.getItem('push') || '';
let pushWork = Promise.resolve();

function reminderStore(keys, edit) {
  return hasReminderStore ? editReminders(keys, edit).catch(() => null) : Promise.resolve(null);
}

function isAppleMobile() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

// Why this browser can't get reminders while the app is closed, or null.
// The desktop app has no Web Push: its tray keeps reminders coming.
function pushBlocker() {
  if (desktopApp) return 'desktop';
  const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  if (isAppleMobile() && !installed) return 'ios';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !hasReminderStore) return 'unsupported';
  return null;
}

function setPushStatus(status) {
  pushStatus = status;
  if (status) localStorage.setItem('push', status);
  else localStorage.removeItem('push');
  showNotifHint();
}

// The menu says what notifications do, and in the box under them whether
// reminders come while the app is closed, or why not and what to do
function showNotifHint() {
  notifHint.dataset.i18n = 'menu.notificationsHint';
  notifHint.textContent = t('menu.notificationsHint');
  renderPushStatus();
}

// Why reminders don't come with the app closed, or 'on'
function pushReason() {
  if (pushBlocker() === 'ios') return 'ios';
  const state = notificationState();
  if (state === 'unsupported' || state === 'blocked' || state === 'off') return state;
  if (desktopApp) return 'desktop';
  return pushStatus || 'wait';
}

function setText(el, key) {
  el.dataset.i18n = key;
  el.textContent = t(key);
}

function renderPushStatus() {
  const permission = 'Notification' in window ? Notification.permission : 'unsupported';
  const reason = pushReason();
  const on = reason === 'on' || reason === 'desktop';
  setText(document.getElementById('push-permission'), `push.permission.${permission}`);
  setText(document.getElementById('push-background'), on ? 'push.on' : 'push.off');
  setText(document.getElementById('push-reason'), ['ios', 'brave', 'failed'].includes(reason) ? `menu.notifPush.${reason}`
    : reason === 'unsupported' ? 'menu.notifPush.unsupported' : `push.reason.${reason}`);
  document.getElementById('btn-test-reminder').disabled = !on;
}

// Send a test reminder: a real push from the server in the next minute (at
// least 30 s away, time to close the app). The service worker shows it.
// In the desktop app, the app itself shows it then, also from the tray.
document.getElementById('btn-test-reminder').addEventListener('click', async (e) => {
  const button = e.currentTarget;
  const note = document.getElementById('push-test-note');
  button.disabled = true;
  const minute = Math.ceil((Date.now() + 30000) / 60000);
  let ok = false;
  try {
    if (desktopApp) {
      ok = await desktopApp.testReminder({ at: minute * 60000, title: t('notify.testTitle'), body: t('notify.testBody') });
    } else {
      await editReminders(['test'], d => { d.test = minute; });
      await sendReminderTimes(true);
      const { sent } = await readReminders(['sent']);
      ok = !!sent && JSON.parse(sent)[0].includes(minute);
    }
  } catch {}
  if (!ok && !desktopApp) reminderStore(['test'], d => { d.test = undefined; });
  const at = new Date(minute * 60000);
  // Windows Do Not Disturb hides a reminder that did arrive, so say where to look
  note.textContent = ok ? `${t('push.testSet', { time: formatClock(at.getHours(), at.getMinutes()) })} ${t('push.testMissed')}` : t('push.testFailed');
  renderPushStatus();
});

// Permission changed in the browser's site settings
navigator.permissions?.query({ name: 'notifications' })
  .then(status => { status.onchange = () => showNotifHint(); })
  .catch(() => {});

// One change at a time, so turning off and on quickly ends right
function pushStep(step) {
  pushWork = pushWork.catch(() => {}).then(step);
  return pushWork;
}

const swReady = () => Promise.race([
  navigator.serviceWorker.ready,
  new Promise((resolve, reject) => setTimeout(() => reject(new Error('timeout')), 15000)),
]);

function startBackgroundReminders() {
  return pushStep(async () => {
    if (notificationState() !== 'on') return;
    const blocked = pushBlocker();
    if (blocked) return setPushStatus(blocked);
    // Only once the browser itself has allowed notifications (a page can't
    // subscribe to push before that)
    const allowed = await navigator.permissions?.query({ name: 'notifications' }).catch(() => null);
    if (allowed && allowed.state !== 'granted') return setPushStatus('unsupported');
    try {
      // Turning off removed the copy, so it is written again
      mirrored = '';
      await mirrorReminders(true);
      setPushStatus(await subscribePush(await swReady()));
      // With sync on, the service worker gets the space's keys and this
      // device joins the space's reminders (sync.js)
      if (syncIsOn()) window.runSync?.();
    } catch {
      setPushStatus('failed');
    }
  });
}

// Turning notifications off removes this device's data from the server
function stopBackgroundReminders() {
  return pushStep(async () => {
    setPushStatus('');
    if (pushBlocker()) return;
    try {
      await unsubscribePush(await navigator.serviceWorker.getRegistration());
    } catch {}
  });
}

// The copy the service worker reads: open tasks with a reminder, and the
// language. With sync on, also the change time of every task and deletion,
// and the server's counter the tasks are up to date with, so the service
// worker can apply later changes from other devices (sync.js adds the
// keys). Written a moment after changes; then the reminder times go to the
// server if they changed.
let mirrorTimer = null;
let mirrored = '';

function mirrorReminders(now = false) {
  clearTimeout(mirrorTimer);
  if (!hasReminderStore || notificationState() !== 'on') return Promise.resolve();
  if (!now) {
    mirrorTimer = setTimeout(() => mirrorReminders(true), 1000);
    return Promise.resolve();
  }
  const items = tasks.filter(task => !task.completed && !task.sample).map(reminderItem).filter(Boolean);
  const synced = syncIsOn();
  const stamps = synced ? { ...JSON.parse(localStorage.getItem('syncDeleted') || '{}') } : null;
  if (synced) tasks.forEach(task => { if (!task.sample && Number.isFinite(task.updatedAt)) stamps[task.id] = task.updatedAt; });
  const rev = synced ? Number(localStorage.getItem('syncRev')) || 0 : null;
  const copy = JSON.stringify([items, currentLang, stamps, rev]);
  const write = copy === mirrored ? Promise.resolve()
    : reminderStore(['tasks', 'lang', 'stamps', 'sync'], d => {
      d.tasks = items;
      d.lang = currentLang;
      if (synced && d.sync) {
        d.stamps = stamps;
        d.sync = { ...d.sync, rev };
      } else if (!synced) {
        d.stamps = d.sync = undefined;
      }
    }).then(() => { mirrored = copy; });
  return write.then(() => pushStatus === 'on' ? sendReminderTimes() : null).catch(() => {});
}

// What the service worker changed: reminders it showed or snoozed, and
// tasks completed from a notification while the app was closed (completed
// as of when Complete was pressed)
async function loadReminderState() {
  const data = await reminderStore(['notified', 'snoozed', 'pending'], d => {
    const pending = d.pending || [];
    d.pending = undefined;
    // Both lists joined (older versions kept only the page's), less the
    // reminders snoozed since
    const snoozed = d.snoozed || {};
    d.notified = [...new Set([...(d.notified || []), ...notifiedIds])].filter(id => !(id in snoozed));
    return { notified: d.notified, snoozed, pending };
  });
  if (!data) return;
  notifiedIds = new Set(data.notified);
  saveNotifiedIds();
  snoozedAt = data.snoozed;
  const done = data.pending.filter(({ id, at }) => {
    const task = tasks.find(item => item.id === id);
    return task && !task.completed && (canComplete(task) || at < new Date(task.datetime).getTime());
  });
  if (done.length) completeTasks(done.map(item => item.id), new Date(Math.max(...done.map(item => item.at))));
  checkNotifications();
}

async function initBackgroundReminders() {
  if (!hasReminderStore) return showNotifHint();
  await loadReminderState();
  if (notificationState() === 'on') return startBackgroundReminders();
  showNotifHint();
  const data = await reminderStore(['push', 'leave']);
  if (data?.push || data?.leave) stopBackgroundReminders();
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type === 'reminders-changed') loadReminderState();
    if (e.data?.type === 'reminder-open') openTaskFromReminder(e.data.id);
  });
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    loadReminderState();
    showNotifHint();
  }
});

document.getElementById('btn-notif-settings').addEventListener('click', () => {
  // The desktop app opens Windows' notification settings
  if (desktopApp) desktopApp.openNotificationSettings();
  else showToast(() => t('toast.notificationHelp'));
});

// ── Desktop app ──
// What the desktop app sends: a notification's click or button, a wake-up
// (a reminder is due, the computer woke from sleep, or in the tray it is
// time to pull other devices' changes) and the tray's New task
function desktopReminder({ type, id } = {}) {
  if (type === 'open') return id && openTaskFromReminder(id);
  const task = tasks.find(item => item.id === id);
  if (!task || task.completed) return;
  if (type === 'complete') {
    // As Complete on a notification while the app was closed (pending)
    if (canComplete(task) || Date.now() < new Date(task.datetime).getTime()) completeTasks([id]);
  } else if (type === 'snooze') {
    const at = Date.now() + SNOOZE_MINUTES * 60000;
    snoozedAt[id] = at;
    if (notifiedIds.delete(id)) saveNotifiedIds();
    reminderStore(['snoozed', 'notified'], d => {
      d.snoozed = { ...d.snoozed, [id]: at };
      d.notified = (d.notified || []).filter(item => item !== id);
    });
    checkNotifications();
  }
}

async function desktopWake(reason) {
  // Hidden (in the tray) with sync on: the other devices' changes first
  if (reason !== 'reminder' && syncIsOn() && document.visibilityState !== 'visible' && window.runSync) {
    await Promise.race([window.runSync(), new Promise(resolve => setTimeout(resolve, 15000))]).catch(() => {});
  }
  if (updateOverdueTasks()) applyFilterAndSearch();
  loadReminderState();
}

if (desktopApp) {
  desktopApp.onReminder(desktopReminder);
  desktopApp.onWake(desktopWake);
  desktopApp.onCommand(name => {
    if (name === 'new-task' && !modalOverlay.classList.contains('active')) openModal();
  });
}

// Export report, in the app's current language
document.getElementById('btn-export').addEventListener('click', () => {
  const completed = tasks.filter(task => task.completed).length;
  const overdue = tasks.filter(isOverdue).length;
  const active = tasks.length - completed - overdue;
  const priorityName = p => PRIORITY_RANK[p] === undefined ? p : t(`priority.${p}`);

  const lines = [
    t('report.title'),
    t('report.generated', { date: formatDate(new Date()) }),
    t('report.counts', { total: tasks.length, active, overdue, completed }),
    '─────────────────────────────────────────',
    '',
  ];
  tasks.forEach((task, i) => {
    lines.push(
      `[${formatDigits(i + 1)}] ${task.name}`,
      t('report.date', { value: formatDate(task.datetime) || t('report.noDate') }),
      t('report.label', { value: labelName(task.label) }),
      t('report.priority', { value: priorityName(task.priority) }),
      t('report.status', { value: getStatus(task) }),
      t('report.reminder', { value: reminderText(taskReminder(task)) }),
    );
    // Only repeating tasks get a repeat line
    const repeat = taskRepeat(task);
    if (repeat) lines.push(t('report.repeat', { value: repeatText(repeat) }));
    // Only tasks with a checklist get its items, ticked or not
    const items = taskChecklist(task);
    if (items.length) {
      lines.push(t('report.checklist', { done: formatDigits(items.filter(item => item.done).length), total: formatDigits(items.length) }));
      items.forEach(item => lines.push(`        ${item.done ? '[x]' : '[ ]'} ${item.text}`));
    }
    lines.push('');
  });

  // A right-to-left mark at the start of each Arabic line makes Notepad and
  // other plain text viewers lay it out right to left
  const rtl = currentLang === 'ar' ? '‏' : '';
  const report = lines.map(line => line ? rtl + line : line).join('\n') + '\n';
  // UTF-8 with a byte order mark so Arabic opens correctly in Notepad and Excel
  downloadFile(t('report.file'), '﻿' + report, 'text/plain;charset=utf-8');
});

// Backup. Tour samples are left out, as in localStorage.
function backupTasks() {
  const data = JSON.stringify(tasks.filter(task => !task.sample), null, 2);
  downloadFile('awwal-backup.json', data, 'application/json');
  localStorage.setItem('backupCheck', String(Date.now()));
}

document.getElementById('btn-backup').addEventListener('click', backupTasks);

// Weekly backup reminder: tasks live only in this browser, so once a week
// (counted from the last backup or reminder, or from when there were first
// tasks) a toast offers a backup. It can be turned off in the menu or from
// the toast. Never over another message, a dialog or the tour.
const BACKUP_EVERY = 7 * 24 * 60 * 60 * 1000;
const prefBackupReminder = document.getElementById('pref-backup-reminder');
const backupReminderOn = () => localStorage.getItem('backupReminder') !== 'off';
prefBackupReminder.checked = backupReminderOn();

function setBackupReminder(on) {
  prefBackupReminder.checked = on;
  localStorage.setItem('backupReminder', on ? 'on' : 'off');
}

prefBackupReminder.addEventListener('change', () => setBackupReminder(prefBackupReminder.checked));

function checkBackupReminder() {
  if (!backupReminderOn() || !tasks.some(task => !task.sample)) return;
  const now = Date.now();
  const since = Number(localStorage.getItem('backupCheck'));
  if (!since) {
    localStorage.setItem('backupCheck', String(now));
    return;
  }
  if (now - since < BACKUP_EVERY) return;
  if (toastEl.classList.contains('active') || document.querySelector('.modal-overlay.active')
    || asideOverlay.classList.contains('active') || document.documentElement.classList.contains('touring')) return;
  localStorage.setItem('backupCheck', String(now));
  showToast(() => t('toast.backupDue'), 'toast.backupNow', backupTasks, {
    key: 'toast.backupOff',
    run: () => {
      setBackupReminder(false);
      showToast(() => t('toast.backupOffDone'));
    },
  });
}

// Restore
document.getElementById('btn-restore').addEventListener('click', () => {
  document.getElementById('restore-file-input').click();
});

document.getElementById('restore-file-input').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (event) => {
    try {
      const restored = JSON.parse(event.target.result);
      if (!Array.isArray(restored)) throw new Error();
      // Ids are kept as strings; a missing or duplicate id gets a new one
      const seenIds = new Set();
      tasks = restored.map(cleanTask).filter(Boolean).map(t => {
        let id = t.id == null || t.id === '' ? '' : String(t.id);
        if (!id || seenIds.has(id)) id = generateId();
        seenIds.add(id);
        return { ...t, id, completed: t.completed ?? false };
      });
      setSelectMode(false);
      saveTasks();
      updateOverdueTasks();
      applyFilterAndSearch();
      closeAside();
      const count = tasks.length;
      showToast(() => t('toast.restored', { count }));
    } catch {
      showToast(() => t('toast.invalidBackup'));
    }
  };
  reader.readAsText(file);
  e.target.value = '';
});

function downloadFile(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// ─── LANGUAGE ────────────────────────────────────────

const btnLang  = document.getElementById('btn-lang');
const prefLang = document.getElementById('pref-lang');

// Each language is listed in its own script
prefLang.querySelectorAll('option').forEach(option => {
  option.textContent = LANGUAGE_NAMES[option.value];
});

// Puts the whole UI into the current language without a reload. The
// selection, filters, search text and anything typed in the modal stay.
function applyLanguage() {
  const root = document.documentElement;
  const other = currentLang === 'ar' ? 'en' : 'ar';
  root.lang = currentLang;
  root.dir = currentLang === 'ar' ? 'rtl' : 'ltr';
  document.title = t('app.pageTitle');
  translatePage();
  renderAbout();

  // The header button names the language you would switch to
  btnLang.textContent = LANGUAGE_NAMES[other];
  btnLang.lang = other;
  prefLang.value = currentLang;

  // Modal: times shown as "3:00 PM" or "3:00 م", the preview and any error.
  // The date placeholder is "DD/MM/YYYY" in English, an example date in Arabic.
  inputDate.placeholder = t('field.datePlaceholder', { example: formatDigits('17/10/2026') });
  document.querySelectorAll('[data-quick-time]').forEach(chip => {
    chip.textContent = toTimeText(chip.dataset.quickTime);
  });
  if (document.activeElement !== inputTime) {
    const time = parseTime(inputTime.value);
    if (time) {
      inputTime.value = toTimeFieldText(time.time);
      timePeriod = time.period;
    }
  }
  if (document.activeElement !== inputDate) {
    const date = parseDateText(inputDate.value);
    if (date && date.date) inputDate.value = toDateText(date.date);
  }
  modalTitle.textContent = t(editingId ? 'modal.edit' : 'modal.add');
  renderReminderOptions();
  renderRepeatOptions();
  labelChecklist();
  updateQuickDateTitles();
  updateDeadlineSummary();
  if (deadlineErrorText) deadlineError.textContent = deadlineErrorText();

  // An open calendar is redrawn with the new week start and names
  if (!calendar.hidden) {
    const dayFocused = document.activeElement.classList.contains('cal-day');
    renderCalendar();
    if (dayFocused) focusCalendarDay();
  }

  renderToast();
  window.renderSmart?.();
  window.renderAi?.();
  window.renderGuide?.();
  window.renderStatsPage?.();
  window.renderSync?.();
  applyFilterAndSearch();
  // Item widths and the start side change with the language
  updateIndicators();
}

function setLanguage(lang, save = true) {
  if (!STRINGS[lang]) return;
  currentLang = lang;
  if (save) localStorage.setItem('lang', lang);
  applyLanguage();
  // Reminders shown while the app is closed use the new language too
  mirrorReminders();
  // So does the desktop app's tray menu
  desktopApp?.hello(currentLang);
}

btnLang.addEventListener('click', () => setLanguage(currentLang === 'ar' ? 'en' : 'ar'));
prefLang.addEventListener('change', () => setLanguage(prefLang.value));

// A switch made in another open tab of the app
window.addEventListener('storage', (e) => {
  if (e.key === 'lang' && e.newValue && e.newValue !== currentLang) setLanguage(e.newValue, false);
  if (e.key === 'ai') setAi(e.newValue === 'on', false);
  if (e.key === 'backupReminder') prefBackupReminder.checked = e.newValue !== 'off';
  // Tasks changed in another tab show here at once (no Reload button)
  if (e.key === 'tasks') {
    // The tour's sample tasks stay
    const samples = tasks.filter(task => task.sample);
    loadTasks();
    tasks.push(...samples);
    window.smartTasksChanged?.();
    updateOverdueTasks();
    applyFilterAndSearch();
  }
});

// ─── GUIDE ───────────────────────────────────────────

// A first visit gets the welcome card and the four-step basics tour, people
// who already have tasks a one-time offer of the basics in a toast. The tour and the Help panel are in tour.js
// and tour.css, added the first time either is opened. localStorage 'tour'
// remembers that the tour was offered, skipped or done.
const welcomeOverlay = document.getElementById('welcome-overlay');
const welcomeTitle   = document.getElementById('welcome-title');
const welcomeSamples = document.getElementById('welcome-samples');
const welcomeText    = document.getElementById('welcome-text');
const welcomeStart   = document.getElementById('btn-welcome-start');
let welcomeOpener = null;
let welcomeFirst = false;
const guideFiles = {};

// Each file is added once; one that failed to load is tried again next time
function loadGuideFile(tag, url) {
  guideFiles[url] = guideFiles[url] || new Promise((resolve, reject) => {
    const el = document.createElement(tag);
    if (tag === 'link') {
      el.rel = 'stylesheet';
      el.href = url;
    } else {
      el.src = url;
    }
    el.onload = resolve;
    el.onerror = () => {
      el.remove();
      delete guideFiles[url];
      reject();
    };
    (tag === 'link' ? document.head : document.body).append(el);
  });
  return guideFiles[url];
}

function loadGuide() {
  return Promise.all([loadGuideFile('link', 'tour.css'), loadGuideFile('script', 'tour.js')]);
}

function startTour(options) {
  loadGuide().then(() => runTour(options), () => showToast(() => t('tour.failed')));
}

// The tour needs tasks to point at, so with none it starts from the
// welcome card, which offers sample tasks
function takeTour(opener) {
  if (tasks.length) startTour({ opener });
  else openWelcome(false, opener);
}

// The Statistics page is in stats.js and stats.css, added when it is first opened
function openStatsPage(opener) {
  Promise.all([loadGuideFile('link', 'stats.css'), loadGuideFile('script', 'stats.js')])
    .then(() => openStats(opener), () => showToast(() => t('stats.failed')));
}

// Sync between devices is in sync.js (and qr.js, sync.css for its dialog)
function loadSync() {
  return loadGuideFile('script', 'sync.js');
}

function openSyncPage(opener, join = '') {
  Promise.all([loadGuideFile('link', 'sync.css'), loadGuideFile('script', 'qr.js'), loadSync()])
    .then(() => openSync(opener, join), () => showToast(() => t('sync.failed')));
}

document.getElementById('btn-sync').addEventListener('click', (e) => openSyncPage(e.currentTarget));

// A task moved to another day or time in the calendar (calendar.js):
// datetime is the new deadline. A repeating task moves this time only, as
// "This task only" in the form does, so the later ones keep their days.
// before: the task to put back on Undo (the first of several key presses).
function rescheduleTask(id, datetime, before = null) {
  const task = tasks.find(t => t.id === id);
  if (!task || task.completed || task.datetime === datetime) return false;
  const original = before || task;
  const moved = { ...task, datetime };
  const series = taskRepeat(task);
  if (series) moved.repeat = { ...task.repeat, keep: series.keep || repeatKeep(task) };
  tasks = tasks.map(t => t.id === id ? moved : t);
  clearNotified(id);
  saveTasks();
  updateOverdueTasks();
  applyFilterAndSearch();
  checkNotifications();
  showToast(() => t('calendar.moved', { name: moved.name, date: formatDate(datetime) }), 'toast.undo', () => {
    tasks = tasks.map(t => t.id === id ? original : t);
    clearNotified(id);
    saveTasks();
    updateOverdueTasks();
    applyFilterAndSearch();
    checkNotifications();
    window.calendarUndone?.(original);
  });
  return true;
}

function openHelpPanel(opener, topic) {
  loadGuide().then(() => openHelp(opener, topic), () => showToast(() => t('tour.failed')));
}

function openWelcome(first, opener = document.activeElement) {
  welcomeFirst = first;
  welcomeOpener = opener;
  // A first visit gets the four-step basics, later ones the full tour
  welcomeTitle.dataset.i18n = first ? 'welcome.title' : 'welcome.titleAgain';
  welcomeText.dataset.i18n = first ? 'welcome.text' : 'welcome.textAll';
  welcomeStart.dataset.i18n = first ? 'welcome.basics' : 'welcome.start';
  [welcomeTitle, welcomeText, welcomeStart].forEach(el => { el.textContent = t(el.dataset.i18n); });
  welcomeSamples.checked = true;
  welcomeOverlay.classList.remove('leaving');
  welcomeOverlay.classList.add('active');
  welcomeStart.focus();
}

function closeWelcome(returnFocus = true) {
  if (!welcomeOverlay.classList.contains('active')) return;
  welcomeOverlay.classList.remove('active');
  playLeave(welcomeOverlay);
  if (returnFocus) restoreFocus(welcomeOpener, btnAdd);
}

// Skipping on a first visit is remembered and says where the tour lives
function skipWelcome() {
  if (!welcomeOverlay.classList.contains('active')) return;
  closeWelcome();
  if (!welcomeFirst) return;
  localStorage.setItem('tour', 'skipped');
  showToast(() => t('tour.later'));
}

welcomeStart.addEventListener('click', () => {
  closeWelcome(false);
  startTour({ opener: welcomeOpener, samples: welcomeSamples.checked, basics: welcomeFirst });
});
document.getElementById('btn-welcome-skip').addEventListener('click', skipWelcome);
welcomeOverlay.addEventListener('click', (e) => {
  if (e.target === welcomeOverlay) skipWelcome();
});
welcomeOverlay.addEventListener('animationend', endLeave);
welcomeOverlay.addEventListener('keydown', (e) => trapTab(e, welcomeOverlay));

// Shown once, and not over another message
function offerTour() {
  if (toastEl.classList.contains('active') || localStorage.getItem('tour') !== null) return;
  localStorage.setItem('tour', 'offered');
  showToast(() => t('tour.offer'), 'tour.offerGo', () => startTour({ opener: null, basics: true }));
}

document.getElementById('btn-tour').addEventListener('click', (e) => takeTour(e.currentTarget));
document.getElementById('btn-help').addEventListener('click', (e) => openHelpPanel(e.currentTarget));
document.getElementById('btn-empty-help').addEventListener('click', (e) => openHelpPanel(e.currentTarget));
document.getElementById('btn-stats').addEventListener('click', (e) => openStatsPage(e.currentTarget));
document.getElementById('btn-stats-card').addEventListener('click', (e) => openStatsPage(e.currentTarget));
document.getElementById('btn-install-help').addEventListener('click', (e) => openHelpPanel(e.currentTarget, 'install'));

// Keeps Tab and Shift+Tab inside an open dialog (welcome card, tour, Help)
function trapTab(e, box) {
  if (e.key !== 'Tab') return;
  const items = [...box.querySelectorAll('button, input, select')]
    .filter(el => !el.disabled && el.getClientRects().length);
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  const outside = !box.contains(document.activeElement);
  if (outside || document.activeElement === (e.shiftKey ? first : last)) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  }
}

// ─── KEYBOARD ────────────────────────────────────────

// True while focus is in a field, so letter shortcuts don't fire
function isTypingTarget(el) {
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
}

// The smart search prompt (semantic.js) also takes Esc and blocks N
const smartOverlay = document.getElementById('smart-overlay');

// ── About ──
// The version shown in About and in the changelog (CHANGELOG.md)
const APP_VERSION = '1.0.0';
const aboutOverlay = document.getElementById('about-overlay');
const aboutVersion = document.getElementById('about-version');
let aboutOpener = null;

function renderAbout() {
  aboutVersion.textContent = t('about.version', { version: APP_VERSION });
}

function openAbout() {
  aboutOpener = document.activeElement;
  renderAbout();
  aboutOverlay.classList.remove('leaving');
  aboutOverlay.classList.add('active');
  document.getElementById('btn-about-done').focus();
}

function closeAbout() {
  if (!aboutOverlay.classList.contains('active')) return;
  aboutOverlay.classList.remove('active');
  playLeave(aboutOverlay);
  restoreFocus(aboutOpener, document.getElementById('btn-about'));
}

document.getElementById('btn-about').addEventListener('click', openAbout);
document.getElementById('btn-about-done').addEventListener('click', closeAbout);
document.getElementById('btn-close-about').addEventListener('click', closeAbout);
aboutOverlay.addEventListener('click', (e) => { if (e.target === aboutOverlay) closeAbout(); });
aboutOverlay.addEventListener('animationend', endLeave);

// Adds semantic.js the first time smart search may be needed. Once loaded
// it catches up with the page by itself.
let smartRequested = false;
function loadSmart() {
  if (smartRequested) return;
  smartRequested = true;
  const script = document.createElement('script');
  script.src = 'semantic.js';
  document.body.append(script);
}

document.addEventListener('keydown', (e) => {
  // Esc closes whatever is on top: calendar, modal, smart search prompt,
  // welcome card, side menu, Select mode, then search (the tour, Help and
  // the card menu take their own)
  if (e.key === 'Escape') {
    if (!calendar.hidden) closeCalendar();
    else if (aboutOverlay.classList.contains('active')) closeAbout();
    else if (modalOverlay.classList.contains('active')) requestCloseModal();
    else if (smartOverlay.classList.contains('active')) closeSmartDialog();
    else if (welcomeOverlay.classList.contains('active')) skipWelcome();
    else if (asideOverlay.classList.contains('active')) closeAside();
    else if (selecting) setSelectMode(false);
    else if (searchBar.classList.contains('active')) closeSearch();
    return;
  }

  // Letter and Delete shortcuts wait while typing, with Ctrl/Cmd/Alt held,
  // or while the modal, side menu or a prompt is open. e.code is the
  // physical key, so they also work with an Arabic keyboard layout.
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
  if (isTypingTarget(e.target)) return;
  if ([modalOverlay, asideOverlay, smartOverlay, welcomeOverlay, aboutOverlay].some(el => el.classList.contains('active'))) return;
  if (document.querySelector('.stats-overlay.active, .sync-overlay.active')) return;

  // Delete: the selected tasks in Select mode, else the focused card
  if (e.key === 'Delete') {
    // A card in the list, or a task in the calendar (not a repeat's later date)
    const row = e.target.closest?.('.task-row, .cv-task:not(.cv-ghost)');
    const ids = selecting ? [...selectedIds] : row ? [row.dataset.id] : [];
    if (!ids.length) return;
    e.preventDefault();
    if (selecting) setSelectMode(false);
    deleteTasks(ids);
    return;
  }

  // S starts or ends Select mode (in the list only)
  if (e.code === 'KeyS' && currentView === 'list' && (tasks.length || selecting)) {
    e.preventDefault();
    setSelectMode(!selecting);
    return;
  }

  // N opens a new task (with an Arabic layout that key types ى)
  if (e.code !== 'KeyN') return;
  e.preventDefault();
  openModal();
});

// Enter saves from a text field in the modal (name, date, time, custom
// label). Buttons and selects keep their own Enter behaviour, and a held
// key saves once.
modalOverlay.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.repeat || e.isComposing) return;
  if (!e.target.matches('input[type="text"]')) return;
  e.preventDefault();
  document.getElementById('btn-save').click();
});

// ─── MOTION ──────────────────────────────────────────

// The moving background rests while the tab is hidden
document.addEventListener('visibilitychange', () => {
  document.documentElement.classList.toggle('paused', document.hidden);
});

// The sticky header gets its shadow once the page scrolls under it
const headerEl = document.querySelector('.header');
window.addEventListener('scroll', () => {
  headerEl.classList.toggle('scrolled', window.scrollY > 4);
}, { passive: true });

// ─── INIT ────────────────────────────────────────────

function init() {
  loadTasks();
  initHints();
  updateOverdueTasks();
  // Translates the page and draws the list
  applyLanguage();
  showNotifHint();
  lucide.createIcons();
  // Week or Month, if that was the last view (the list stays hidden)
  if (currentView !== 'list') setView(currentView, false);
  // A reminder that came due while the app was closed shows now
  checkNotifications();
  // Re-check deadlines every 30s so a task locks itself the moment it
  // becomes overdue, without needing a manual reload. Relative due
  // times and reminders are updated from the same check.
  setInterval(() => {
    if (updateOverdueTasks()) applyFilterAndSearch();
    else refreshRelativeTimes();
    // The calendar's line for the time now
    window.calendarTick?.();
    checkNotifications();
    checkBackupReminder();
  }, 30000);
  setTimeout(checkBackupReminder, 3000);

  // Offline support. Relative path so it also works under /TaskManager-app/
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js')
      .then(updateNotifyByWorker)
      .catch(err => console.warn('Service worker not registered', err))
      .then(initBackgroundReminders);
  } else {
    showNotifHint();
  }
  // A click on a reminder while the app was closed opens it at #task=ID
  openTaskLink();
  window.addEventListener('hashchange', openTaskLink);

  // Smart search is optional, so its code never holds up the first render:
  // it loads after the page if it was used before, otherwise when the
  // search bar or side menu first opens
  if (localStorage.getItem('smartSearch') !== null) window.addEventListener('load', loadSmart, { once: true });
  // AI features load only when turned on, also after the first render
  if (localStorage.getItem('ai') === 'on') window.addEventListener('load', loadAi, { once: true });
  // Sync starts after the first render when it is on
  if (syncIsOn()) window.addEventListener('load', loadSync, { once: true });
  // A link from a sync QR code opens Join with its code, and leaves the
  // address bar and history at once
  const syncLink = location.hash.match(/^#sync=([0-9A-Za-z-]+)$/);
  if (location.hash.startsWith('#sync=')) history.replaceState(null, '', location.pathname + location.search);
  if (syncLink) setTimeout(() => openSyncPage(null, syncLink[1].replace(/-/g, '').toUpperCase()), 0);

  // First visit: the welcome card with the first render (tour.js loads only
  // if the tour is taken). Existing tasks: a toast once the page has settled.
  if (localStorage.getItem('tour') === null) {
    if (tasks.length) setTimeout(offerTour, 1500);
    else openWelcome(true);
  }
  openShortcut();
  // The desktop app: ready for its messages (and the tray menu's language)
  desktopApp?.hello(currentLang);
}

// The app's shortcuts (manifest.webmanifest): ?shortcut=new opens the new
// task form, ?shortcut=calendar the month view. The address is cleaned at
// once, and nothing opens over the welcome card.
function openShortcut() {
  const params = new URLSearchParams(location.search);
  const shortcut = params.get('shortcut');
  if (!shortcut) return;
  params.delete('shortcut');
  const rest = params.toString();
  history.replaceState(null, '', location.pathname + (rest ? `?${rest}` : '') + location.hash);
  if (welcomeOverlay.classList.contains('active')) return;
  if (shortcut === 'new') setTimeout(() => openModal(), 0);
  else if (shortcut === 'calendar') document.querySelector('[data-view="month"]').click();
}

init();