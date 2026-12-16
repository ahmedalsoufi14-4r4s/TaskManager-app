// ─── CALENDAR ────────────────────────────────────────
// Week and Month views of the tasks the list shows (same filters and
// search). app.js adds this file and calendar.css the first time one is
// opened (setView) and calls renderCalendarView() each time the list is
// drawn. Uses tasks, t(), the date helpers, openModal() and
// rescheduleTask() from app.js.
// A task moves by dragging it (press and hold first on touch) or with Alt
// and the arrow keys, with Undo in the toast. Repeating tasks also show on
// their later days; those are only drawn, the real next task is still made
// when the current one is completed.

const CAL_HOUR = 56;      // px per hour in the week's timeline
const CAL_SNAP = 15;      // minutes a drag or Alt + ↑ ↓ moves by
const CAL_LANES = 2;      // tasks side by side at one time; more go into "+N"
const CAL_CHIPS = 3;      // tasks shown in a month day before "+N more"
const CAL_REPEATS = 5000; // later days drawn for one repeating task, at most
const cvPhone = matchMedia('(max-width: 640px)');
const cvCoarse = matchMedia('(pointer: coarse)');

let cvShown = [];        // the list's tasks, filtered and searched
let cvAnchor = toDateValue(new Date());  // the day the view is around
let cvDayOpen = null;    // the day whose list is open under the calendar
let cvMotion = 'fade';   // 'next', 'prev' or 'fade' for the next draw
let cvSeen = null;       // tasks already drawn; new ones rise in
let cvScrollReset = true;
let cvBuilt = false;
let cvDrag = null;
let cvSwipe = null;
let cvKeyMove = null;    // { id, before, at } while Alt + arrows move one task
let cvNoClick = false;   // the click that ends a drag opens nothing
let cvPending = false;   // a redraw waiting for a drag to end

const cvToday = () => toDateValue(new Date());
const cvRtl = () => document.documentElement.dir === 'rtl';
// One day at a time: Week on a phone
const cvSingle = () => currentView === 'week' && cvPhone.matches;

// The first day of the week a date is in (Monday in English, Sunday in Arabic)
function cvWeekStart(date) {
  return addDaysTo(date, -((weekdayOf(date) - dateNames().weekStart + 7) % 7));
}

function cvDays(start, end) {
  const days = [];
  for (let d = start; d <= end; d = addDaysTo(d, 1)) days.push(d);
  return days;
}

// The days drawn: a week, or the weeks the month touches
function cvRange() {
  if (currentView === 'week') {
    const start = cvWeekStart(cvAnchor);
    return { start, end: addDaysTo(start, 6) };
  }
  const first = `${cvAnchor.slice(0, 8)}01`;
  const [y, m] = first.split('-').map(Number);
  const last = `${cvAnchor.slice(0, 8)}${pad(daysInMonth(y, m))}`;
  return { start: cvWeekStart(first), end: addDaysTo(cvWeekStart(last), 6), first, last };
}

// The later deadlines of a repeating task up to a day, the ones completing
// it again and again would make (nextDeadline and nextRepeatTask in app.js)
function cvRepeats(task, now, end) {
  const dates = [];
  let current = task;
  for (let i = 0; i < CAL_REPEATS; i++) {
    const datetime = nextDeadline(current, now);
    if (!datetime || datetime.slice(0, 10) > end) break;
    dates.push(datetime);
    const { keep, ...repeat } = current.repeat;
    if (repeat.times) repeat.times -= 1;
    current = { datetime, repeat };
  }
  return dates;
}

// Each day's tasks in time order: the real ones, and the later days of
// repeating ones while the filter shows open tasks
function cvItems(start, end) {
  const byDay = {};
  const add = item => (byDay[item.date] = byDay[item.date] || []).push(item);
  const now = new Date();
  const later = currentFilter === 'all' || currentFilter === 'active';
  cvShown.forEach(task => {
    if (!hasDate(task)) return;
    const date = task.datetime.slice(0, 10);
    if (date >= start && date <= end) add({ task, datetime: task.datetime, date, ghost: false, key: task.id });
    if (task.completed || !later || !taskRepeat(task)) return;
    cvRepeats(task, now, end).forEach(datetime => {
      const day = datetime.slice(0, 10);
      if (day >= start) add({ task, datetime, date: day, ghost: true, key: `${task.id}@${datetime}` });
    });
  });
  Object.values(byDay).forEach(list => list.sort((a, b) => a.datetime.localeCompare(b.datetime)));
  return byDay;
}

// ── Pieces ──

const cvHourText = h => `${formatDigits(h % 12 || 12)} ${t(h < 12 ? 'time.am' : 'time.pm')}`;
const cvLongDate = date => formatLongDate(dateUTCLocal(date));
const cvDayLabel = (date, count) => {
  const text = date === cvToday() ? t('calendar.todayMark', { date: cvLongDate(date) }) : cvLongDate(date);
  return count === undefined ? text : `${text}, ${t('calendar.count', { count })}`;
};

// A task as a button. kind: slot (week timeline), chip (month day), row
// (a day's list) or pill (no date)
function cvTask(item, kind, style = '') {
  const { task, datetime, ghost, key } = item;
  // Later days use the details "This task only" kept, as the next task will
  const from = ghost && task.repeat.keep ? task.repeat.keep : task;
  const overdue = !ghost && isOverdue(task);
  const d = datetime ? new Date(datetime) : null;
  const time = d ? formatClock(d.getHours(), d.getMinutes()) : '';
  const movable = !ghost && !task.completed;
  const state = task.completed ? t('status.completed') : overdue ? t('status.overdue') : '';
  const label = [from.name, kind === 'pill' ? t('group.nodate') : time, state, ghost ? t('calendar.repeatHere') : ''].filter(Boolean).join(', ');
  const fresh = !ghost && cvSeen && !cvSeen.has(task.id);
  const cls = `cv-task cv-${kind}${task.completed ? ' cv-done' : ''}${overdue ? ' cv-overdue' : ''}${ghost ? ' cv-ghost' : ''}${fresh ? ' cv-new' : ''}`;
  const tag = kind === 'row'
    ? `<span class="cv-label" dir="auto"><i data-lucide="${LABEL_ICONS[from.label] || 'tag'}" aria-hidden="true"></i>${escapeHTML(labelName(from.label))}</span>` : '';
  return `<button type="button" class="${cls}" data-id="${escapeHTML(task.id)}" data-key="${escapeHTML(key)}" data-focus="${kind === 'row' ? 'row' : 'task'}:${escapeHTML(key)}"`
    + `${movable ? ' data-drag aria-describedby="cv-hint"' : ''} aria-haspopup="dialog" aria-label="${escapeHTML(label)}"`
    + ` title="${escapeHTML(ghost ? t('calendar.repeatHere') : d ? formatFullDate(datetime) : t('calendar.noDateHint'))}"${style ? ` style="${style}"` : ''}>`
    + `${ghost ? '<i class="cv-repeat" data-lucide="repeat" aria-hidden="true"></i>' : ''}`
    // Month days are narrow: the name only (the time is in its label)
    + `${time && kind !== 'pill' && kind !== 'chip' ? `<span class="cv-time">${time}</span>` : ''}`
    + `<span class="cv-name" dir="auto">${escapeHTML(from.name)}</span>${tag}</button>`;
}

// Tasks placed by time in one day's column. Tasks that meet share the
// width; when more meet than fit, the last place is a "+N" for the rest.
function cvColumn(date, items) {
  const height = CAL_HOUR - 6;
  const placed = items.map(item => {
    const d = new Date(item.datetime);
    return { item, top: (d.getHours() * 60 + d.getMinutes()) / 60 * CAL_HOUR };
  });
  const clusters = [];
  placed.forEach(p => {
    const last = clusters[clusters.length - 1];
    if (last && p.top < last.end) {
      last.list.push(p);
      last.end = Math.max(last.end, p.top + height);
    } else clusters.push({ list: [p], end: p.top + height });
  });
  let html = '';
  clusters.forEach(({ list }) => {
    const lanes = [];
    list.forEach(p => {
      let lane = lanes.findIndex(end => end <= p.top);
      if (lane < 0) lane = lanes.push(0) - 1;
      lanes[lane] = p.top + height;
      p.lane = lane;
    });
    // One day on a phone has room for one more
    const most = CAL_LANES + (cvSingle() ? 1 : 0);
    const crowded = lanes.length > most;
    const width = crowded ? most : lanes.length;
    const shown = crowded ? list.filter(p => p.lane < most - 1) : list;
    shown.forEach(p => {
      html += cvTask(p.item, 'slot', `top:${p.top}px;--lane:${p.lane};--lanes:${width}`);
    });
    if (crowded) {
      const rest = list.length - shown.length;
      html += `<button type="button" class="cv-more cv-more-slot" data-day="${date}" data-focus="more:${date}:${list[0].top}" style="top:${list[0].top}px;--lane:${most - 1};--lanes:${most}"`
        + ` aria-label="${escapeHTML(t('calendar.moreLabel', { count: rest }))}">${t('calendar.more', { count: rest })}</button>`;
    }
  });
  return html;
}

function cvNowLine(date) {
  if (date !== cvToday()) return '';
  const now = new Date();
  return `<span class="cv-now" aria-hidden="true" style="top:${(now.getHours() * 60 + now.getMinutes()) / 60 * CAL_HOUR}px"></span>`;
}

// The timeline: hours down the start side and one column per day, under
// the day names (they stay at the top while it scrolls)
function cvTimeline(days, byDay, heads = '') {
  const today = cvToday();
  let hours = '';
  for (let h = 1; h < 24; h++) hours += `<span class="cv-hour" style="top:${h * CAL_HOUR}px">${cvHourText(h)}</span>`;
  const columns = days.map(date => `
    <div class="cv-col${date === today ? ' cv-is-today' : ''}" data-slot-date="${date}" role="group" aria-label="${escapeHTML(cvDayLabel(date, (byDay[date] || []).length))}">
      ${cvNowLine(date)}${cvColumn(date, byDay[date] || [])}
    </div>`).join('');
  return `<div class="cv-scroll">${heads}<div class="cv-grid" style="--days:${days.length};height:${24 * CAL_HOUR}px">
    <div class="cv-hours" aria-hidden="true">${hours}</div>${columns}</div></div>`;
}

function cvWeekHTML(range, byDay) {
  const names = dateNames();
  const today = cvToday();
  const days = cvDays(range.start, range.end);
  if (cvSingle()) {
    // A strip of the week's days (a dot for days with tasks), then one day
    const strip = days.map(date => {
      const count = (byDay[date] || []).length;
      const d = dateUTCLocal(date);
      return `<button type="button" class="cv-pick${date === today ? ' cv-is-today' : ''}" data-pick="${date}" data-drop-date="${date}" data-focus="pick:${date}"
        aria-pressed="${date === cvAnchor}"${date === today ? ' aria-current="date"' : ''} aria-label="${escapeHTML(cvDayLabel(date, count))}">
        <span class="cv-wd">${names.daysNarrow[d.getDay()]}</span><span class="cv-num">${formatDigits(d.getDate())}</span><span class="cv-dot${count ? '' : ' cv-dot-none'}"></span></button>`;
    }).join('');
    return `<div class="cv-strip" role="group" aria-label="${escapeHTML(t('view.week'))}">${strip}</div>
      <div class="cv-week cv-single">${cvTimeline([cvAnchor], byDay)}</div>`;
  }
  const heads = days.map(date => {
    const d = dateUTCLocal(date);
    const count = (byDay[date] || []).length;
    return `<button type="button" class="cv-dayhead${date === today ? ' cv-is-today' : ''}" data-day="${date}" data-drop-date="${date}" data-focus="day:${date}"
      ${date === today ? 'aria-current="date" ' : ''}aria-label="${escapeHTML(cvDayLabel(date, count))}" aria-expanded="${cvDayOpen === date}">
      <span class="cv-wd">${names.daysShort[d.getDay()]}</span><span class="cv-num">${formatDigits(d.getDate())}</span></button>`;
  }).join('');
  return `<div class="cv-week">${cvTimeline(days, byDay, `<div class="cv-heads" style="--days:7"><span class="cv-corner"></span>${heads}</div>`)}</div>`;
}

function cvMonthHTML(range, byDay) {
  const names = dateNames();
  const today = cvToday();
  const days = cvDays(range.start, range.end);
  // On touch the day opens its list; the tasks are only marks
  const marks = cvCoarse.matches || cvPhone.matches;
  const weekdays = days.slice(0, 7).map(date => {
    const day = dateUTCLocal(date).getDay();
    return `<span class="cv-wdh" title="${names.days[day]}">${(cvPhone.matches ? names.daysNarrow : names.daysShort)[day]}</span>`;
  }).join('');
  const cells = days.map(date => {
    const items = byDay[date] || [];
    const out = date < range.first || date > range.last;
    const shown = items.slice(0, CAL_CHIPS);
    const rest = items.length - shown.length;
    const chips = marks
      ? shown.map(item => `<span class="cv-mark${item.task.completed ? ' cv-done' : ''}${!item.ghost && isOverdue(item.task) ? ' cv-overdue' : ''}${item.ghost ? ' cv-ghost' : ''}" aria-hidden="true"><span class="cv-name" dir="auto">${escapeHTML((item.ghost && item.task.repeat.keep || item.task).name)}</span></span>`).join('')
        + (rest > 0 ? `<span class="cv-rest" aria-hidden="true">${t('calendar.more', { count: rest })}</span>` : '')
      : shown.map(item => cvTask(item, 'chip')).join('')
        + (rest > 0 ? `<button type="button" class="cv-more" data-day="${date}" data-focus="more:${date}" aria-label="${escapeHTML(t('calendar.moreLabel', { count: rest }))}">${t('calendar.more', { count: rest })}</button>` : '');
    return `<div class="cv-cell${out ? ' cv-out' : ''}${date === today ? ' cv-is-today' : ''}${cvDayOpen === date ? ' cv-open' : ''}${marks ? ' cv-marks' : ''}" data-drop-date="${date}">
      <button type="button" class="cv-date" data-day="${date}" data-focus="day:${date}"${date === today ? ' aria-current="date"' : ''}
        aria-expanded="${cvDayOpen === date}" aria-label="${escapeHTML(cvDayLabel(date, items.length))}"><span class="cv-num">${formatDigits(Number(date.slice(8)))}</span></button>
      <div class="cv-chips">${chips}</div></div>`;
  }).join('');
  return `<div class="cv-month"><div class="cv-weekdays" aria-hidden="true">${weekdays}</div><div class="cv-mgrid">${cells}</div></div>`;
}

// Tasks with no date, above the week: drag one to a day to give it a date
function cvTrayHTML() {
  const undated = cvShown.filter(task => !hasDate(task));
  if (currentView !== 'week' || !undated.length) return '';
  return `<span class="cv-tray-title"><i data-lucide="calendar-off" aria-hidden="true"></i>${escapeHTML(t('group.nodate'))}<span class="cv-tray-count">${formatDigits(undated.length)}</span></span>
    <div class="cv-tray-list">${undated.map(task => cvTask({ task, datetime: '', ghost: false, key: task.id }, 'pill')).join('')}</div>`;
}

// The open day's tasks, under the calendar
function cvDayHTML(byDay) {
  if (!cvDayOpen) return '';
  const items = byDay[cvDayOpen] || [];
  return `<div class="cv-dl-head">
      <h3 class="cv-dl-title" tabindex="-1">${escapeHTML(cvDayLabel(cvDayOpen))}</h3>
      <span class="cv-dl-count">${t('calendar.count', { count: items.length })}</span>
      <button type="button" class="icon-btn cv-dl-close" data-focus="close" aria-label="${escapeHTML(t('calendar.closeDay'))}" title="${escapeHTML(t('calendar.closeDay'))}"><i data-lucide="x" aria-hidden="true"></i></button>
    </div>
    ${items.length ? `<div class="cv-dl-list">${items.map(item => cvTask(item, 'row')).join('')}</div>` : `<p class="cv-dl-empty">${t('calendar.dayEmpty')}</p>`}
    <button type="button" class="btn-secondary cv-add-here" data-focus="add"><i data-lucide="calendar-plus" aria-hidden="true"></i><span>${t('calendar.addHere')}</span></button>`;
}

function cvTitle(range) {
  const names = dateNames();
  const year = (date) => formatDigits(Number(date.slice(0, 4)));
  const month = (date, short) => (short ? names.monthsShort : names.months)[Number(date.slice(5, 7)) - 1];
  if (currentView === 'month' || cvSingle()) {
    const date = currentView === 'month' ? range.first : cvAnchor;
    return t('calendar.monthYear', { month: month(date), year: year(date) });
  }
  const { start, end } = range;
  if (start.slice(0, 7) === end.slice(0, 7)) return t('calendar.monthYear', { month: month(start), year: year(start) });
  if (start.slice(0, 4) === end.slice(0, 4)) {
    return t('calendar.monthYear', { month: t('calendar.range', { from: month(start, true), to: month(end, true) }), year: year(end) });
  }
  return t('calendar.range', {
    from: t('calendar.monthYear', { month: month(start, true), year: year(start) }),
    to: t('calendar.monthYear', { month: month(end, true), year: year(end) }),
  });
}

// ── Drawing ──

function cvBuild() {
  cvBuilt = true;
  calView.innerHTML = `
    <div class="cv-head">
      <button type="button" class="cv-today-btn"><i data-lucide="calendar-check" aria-hidden="true"></i><span data-i18n="calendar.today">${t('calendar.today')}</span></button>
      <span class="cv-arrows">
        <button type="button" class="cv-nav cv-prev"><i data-lucide="chevron-left" aria-hidden="true"></i></button>
        <button type="button" class="cv-nav cv-next"><i data-lucide="chevron-right" aria-hidden="true"></i></button>
      </span>
      <h2 class="cv-title" aria-live="polite"></h2>
    </div>
    <div class="cv-tray"></div>
    <div class="cv-body"></div>
    <div class="cv-daylist" role="region"></div>
    <p class="sr-only" id="cv-hint">${t('calendar.moveHint')}</p>`;
  lucide.createIcons({ root: calView.querySelector('.cv-head') });
}

function cvRender() {
  if (!cvBuilt) cvBuild();
  if (cvDrag && cvDrag.active) {
    cvPending = true;
    return;
  }
  const focused = calView.contains(document.activeElement) ? document.activeElement.dataset.focus : null;
  const oldScroll = calView.querySelector('.cv-scroll');
  const scrollTop = oldScroll ? oldScroll.scrollTop : null;

  const range = cvRange();
  const byDay = cvItems(range.start, range.end);
  const body = calView.querySelector('.cv-body');
  const tray = calView.querySelector('.cv-tray');
  const dayList = calView.querySelector('.cv-daylist');
  body.className = `cv-body cv-${currentView}-view`;
  body.innerHTML = currentView === 'month' ? cvMonthHTML(range, byDay) : cvWeekHTML(range, byDay);
  tray.innerHTML = cvTrayHTML();
  tray.hidden = !tray.innerHTML;
  dayList.innerHTML = cvDayHTML(byDay);
  dayList.hidden = !cvDayOpen;
  if (cvDayOpen) dayList.setAttribute('aria-label', cvDayLabel(cvDayOpen));
  [body, tray, dayList].forEach(root => lucide.createIcons({ root }));
  cvSeen = cvSeen || new Set();
  tasks.forEach(task => cvSeen.add(task.id));

  // The header: title, and what the arrows step by
  const title = calView.querySelector('.cv-title');
  const text = cvTitle(range);
  if (title.textContent !== text) title.textContent = text;
  const unit = currentView === 'month' ? 'month' : cvSingle() ? 'day' : 'week';
  [['.cv-prev', 'prev'], ['.cv-next', 'next']].forEach(([sel, way]) => {
    const btn = calView.querySelector(sel);
    btn.setAttribute('aria-label', t(`calendar.${way}.${unit}`));
    btn.title = t(`calendar.${way}.${unit}`);
  });
  calView.querySelector('.cv-today-btn span').textContent = t('calendar.today');
  document.getElementById('cv-hint').textContent = t('calendar.moveHint');

  // Scroll stays where it was; a new view starts near the first task or 8 AM
  const scroller = calView.querySelector('.cv-scroll');
  if (scroller) {
    if (scrollTop !== null && !cvScrollReset) scroller.scrollTop = scrollTop;
    else {
      const shown = cvSingle() ? [cvAnchor] : cvDays(range.start, range.end);
      const first = shown.flatMap(date => byDay[date] || []).map(item => new Date(item.datetime)).map(d => d.getHours() + d.getMinutes() / 60);
      scroller.scrollTop = Math.max(0, (Math.min(8, ...first) - 0.5) * CAL_HOUR);
    }
  }
  cvScrollReset = false;

  // Moving to another week, month or day slides in from that side
  if (cvMotion) {
    body.classList.add(`cv-in-${cvMotion}`);
    cvMotion = '';
  }
  if (focused) {
    const again = calView.querySelector(`[data-focus="${CSS.escape(focused)}"]`);
    if (again) again.focus({ preventScroll: true });
  }
}

// Called by app.js each time the list is drawn
window.renderCalendarView = (filtered, related = []) => {
  cvShown = [...filtered, ...related];
  cvRender();
};

// A switch between Week and Month (or from the list) draws afresh
window.calendarViewChanged = () => {
  cvMotion = 'fade';
  cvDayOpen = null;
  cvScrollReset = true;
};

// The time-now line, every 30 s with the list's refresh
window.calendarTick = () => {
  if (currentView === 'week') calView.querySelectorAll('.cv-now').forEach(line => {
    const now = new Date();
    line.style.top = `${(now.getHours() * 60 + now.getMinutes()) / 60 * CAL_HOUR}px`;
  });
};

window.calendarUndone = () => { cvKeyMove = null; };

// A phone turned or a window resized across the phone size
cvPhone.addEventListener('change', () => {
  if (currentView !== 'list') {
    cvScrollReset = true;
    cvRender();
  }
});

// ── Moving around ──

function cvStep(way) {
  if (currentView === 'month') cvAnchor = addMonthsTo(cvAnchor, way, 1);
  else cvAnchor = addDaysTo(cvAnchor, (cvSingle() ? 1 : 7) * way);
  cvMotion = way > 0 ? 'next' : 'prev';
  cvDayOpen = null;
  cvRender();
}

function cvGoToday() {
  const today = cvToday();
  cvMotion = cvAnchor === today ? '' : today > cvAnchor ? 'next' : 'prev';
  cvAnchor = today;
  cvDayOpen = null;
  cvScrollReset = true;
  cvRender();
}

function cvShowDay(date) {
  cvDayOpen = cvDayOpen === date ? null : date;
  cvRender();
  if (!cvDayOpen) return;
  const list = calView.querySelector('.cv-daylist');
  list.classList.remove('cv-in-fade');
  void list.offsetWidth;
  list.classList.add('cv-in-fade');
  list.querySelector('.cv-dl-title').focus({ preventScroll: true });
  list.scrollIntoView({ block: 'nearest', behavior: reducedMotion.matches ? 'instant' : 'smooth' });
}

function cvCloseDay() {
  const date = cvDayOpen;
  cvDayOpen = null;
  cvRender();
  calView.querySelector(`[data-focus="day:${date}"], [data-focus="pick:${date}"]`)?.focus({ preventScroll: true });
}

// A new task on the open day: at the next full hour today, else at 9 AM
function cvAddOn(date) {
  openModal();
  setDeadline(date === cvToday() ? defaultDeadline() : `${date}T09:00`);
}

function cvOpenTask(button) {
  const task = tasks.find(x => x.id === button.dataset.id);
  if (!task) return;
  button.focus({ preventScroll: true });
  openModal(task);
}

calView.addEventListener('click', (e) => {
  if (cvNoClick) {
    cvNoClick = false;
    return;
  }
  const taskBtn = e.target.closest('.cv-task');
  if (taskBtn) return cvOpenTask(taskBtn);
  const btn = e.target.closest('button');
  if (!btn) return;
  if (btn.classList.contains('cv-today-btn')) cvGoToday();
  else if (btn.classList.contains('cv-prev')) cvStep(-1);
  else if (btn.classList.contains('cv-next')) cvStep(1);
  else if (btn.dataset.pick) {
    if (btn.dataset.pick === cvAnchor) return;
    cvMotion = btn.dataset.pick > cvAnchor ? 'next' : 'prev';
    cvAnchor = btn.dataset.pick;
    cvRender();
  } else if (btn.dataset.day) cvShowDay(btn.dataset.day);
  else if (btn.classList.contains('cv-dl-close')) cvCloseDay();
  else if (btn.classList.contains('cv-add-here')) cvAddOn(cvDayOpen);
});

calView.addEventListener('animationend', (e) => {
  if (/^cv-in-/.test(e.animationName)) e.target.classList.remove('cv-in-next', 'cv-in-prev', 'cv-in-fade');
});

// ── Moving a task ──

// The day an undated task goes to with the keyboard: the day shown, or
// today if it is in sight
function cvKeyDay() {
  if (cvSingle()) return cvAnchor;
  const { start, end } = cvRange();
  const today = cvToday();
  return today >= start && today <= end ? today : start;
}

function cvMoveTo(id, datetime, before = null) {
  const date = datetime.slice(0, 10);
  const { start, end } = cvRange();
  // The view follows the task to a day out of sight (one day on phones)
  if (cvSingle() ? date !== cvAnchor : date < start || date > end) {
    cvMotion = date > cvAnchor ? 'next' : 'prev';
    cvAnchor = date;
  }
  return rescheduleTask(id, datetime, before);
}

// Alt + ← → moves a day (mirrored in Arabic), Alt + ↑ ↓ 15 minutes in
// Week or a week in Month. Undo puts it back where the key presses began.
function cvKeyMoveTask(button, key) {
  const task = tasks.find(x => x.id === button.dataset.id);
  if (!task) return;
  const forward = cvRtl() ? -1 : 1;
  const days = key === 'ArrowRight' ? forward : key === 'ArrowLeft' ? -forward
    : currentView === 'month' ? (key === 'ArrowDown' ? 7 : -7) : 0;
  const minutes = days ? 0 : key === 'ArrowDown' ? CAL_SNAP : -CAL_SNAP;
  if (!cvKeyMove || cvKeyMove.id !== task.id || Date.now() - cvKeyMove.at > 6000) cvKeyMove = { id: task.id, before: task };
  cvKeyMove.at = Date.now();
  let datetime;
  if (!hasDate(task)) datetime = `${cvKeyDay()}T09:00`;
  else {
    const d = new Date(task.datetime);
    d.setDate(d.getDate() + days);
    d.setMinutes(d.getMinutes() + minutes);
    datetime = toDatetimeValue(d);
  }
  // A task in the open day's list takes the list along
  const inList = button.classList.contains('cv-row');
  if (inList) cvDayOpen = datetime.slice(0, 10);
  cvMoveTo(task.id, datetime, cvKeyMove.before);
  const again = calView.querySelector(`[data-focus="${inList ? 'row' : 'task'}:${CSS.escape(task.id)}"]`)
    || calView.querySelector(`.cv-task[data-key="${CSS.escape(task.id)}"]`);
  again?.focus();
}

calView.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && cvDayOpen) {
    e.stopPropagation();
    cvCloseDay();
    return;
  }
  const button = e.target.closest('.cv-task[data-drag]');
  if (!button || !e.altKey || e.ctrlKey || e.metaKey || !/^Arrow(Left|Right|Up|Down)$/.test(e.key)) return;
  e.preventDefault();
  cvKeyMoveTask(button, e.key);
});

// Dragging: with a mouse once it moves a little, on touch after a long
// press. A copy follows the pointer; the day (and in Week the time) under
// it is marked, and the task moves there when let go.
calView.addEventListener('pointerdown', (e) => {
  const touch = e.pointerType !== 'mouse';
  if (touch && e.target.closest('.cv-single')) cvSwipe = { id: e.pointerId, x: e.clientX, y: e.clientY };
  const button = e.target.closest('.cv-task[data-drag]');
  if (!button || (!touch && e.button !== 0) || cvDrag) return;
  cvDrag = { id: button.dataset.id, button, pointer: e.pointerId, x: e.clientX, y: e.clientY, touch, active: false, target: null, timer: 0 };
  if (touch) cvDrag.timer = setTimeout(cvStartDrag, LONG_PRESS_MS);
});

function cvStartDrag() {
  const drag = cvDrag;
  if (!drag || !drag.button.isConnected) {
    cvDrag = null;
    return;
  }
  clearTimeout(drag.timer);
  drag.active = true;
  cvSwipe = null;
  const box = drag.button.getBoundingClientRect();
  drag.dx = drag.x - box.left;
  drag.dy = drag.y - box.top;
  const copy = drag.button.cloneNode(true);
  copy.removeAttribute('data-focus');
  copy.setAttribute('aria-hidden', 'true');
  copy.classList.add('cv-lift');
  copy.style.cssText = `width:${box.width}px;height:${box.height}px`;
  document.body.append(copy);
  drag.copy = copy;
  drag.button.classList.add('cv-dragging');
  calView.classList.add('cv-moving');
  cvDragMove(drag.x, drag.y);
}

function cvDragMove(x, y) {
  const drag = cvDrag;
  drag.copy.style.transform = `translate(${x - drag.dx}px, ${y - drag.dy}px)`;
  const under = document.elementFromPoint(x, y);
  const column = under && under.closest('#cal-view [data-slot-date]');
  const day = under && under.closest('#cal-view [data-drop-date]');
  let target = null;
  if (column) {
    const top = column.getBoundingClientRect().top;
    const minutes = Math.min(24 * 60 - CAL_SNAP, Math.max(0, Math.round((y - drag.dy - top) / CAL_HOUR * 60 / CAL_SNAP) * CAL_SNAP));
    target = { el: column, date: column.dataset.slotDate, time: `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`, minutes };
  } else if (day) target = { el: day, date: day.dataset.dropDate, time: null };
  cvMark(target);
  drag.target = target;
  // Near the top or bottom of the timeline it scrolls along
  const scroller = calView.querySelector('.cv-scroll');
  if (scroller && column) {
    const edge = scroller.getBoundingClientRect();
    if (y < edge.top + 32) scroller.scrollTop -= 10;
    else if (y > edge.bottom - 32) scroller.scrollTop += 10;
  }
}

// The place under the pointer: the day lights up, the time gets a line
function cvMark(target) {
  calView.querySelectorAll('.cv-over').forEach(el => el.classList.remove('cv-over'));
  let line = calView.querySelector('.cv-drop');
  if (!target) return line?.remove();
  target.el.classList.add('cv-over');
  if (target.time === null) return line?.remove();
  if (!line) {
    line = document.createElement('span');
    line.className = 'cv-drop';
    line.setAttribute('aria-hidden', 'true');
  }
  if (line.parentNode !== target.el) target.el.append(line);
  line.style.top = `${target.minutes / 60 * CAL_HOUR}px`;
  line.dataset.time = formatClock(Math.floor(target.minutes / 60), target.minutes % 60);
}

function cvEndDrag(drop) {
  const drag = cvDrag;
  cvDrag = null;
  if (!drag) return;
  clearTimeout(drag.timer);
  if (!drag.active) return;
  drag.copy.remove();
  drag.button.classList.remove('cv-dragging');
  calView.classList.remove('cv-moving');
  cvMark(null);
  // The click that follows the drop opens nothing
  cvNoClick = true;
  setTimeout(() => { cvNoClick = false; }, 0);
  const task = tasks.find(x => x.id === drag.id);
  if (drop && drag.target && task) {
    const time = drag.target.time || (hasDate(task) ? task.datetime.slice(11, 16) : '09:00');
    cvKeyMove = null;
    cvMoveTo(task.id, toDatetimeValue(new Date(`${drag.target.date}T${time}`)));
  }
  if (cvPending) {
    cvPending = false;
    cvRender();
  }
}

window.addEventListener('pointermove', (e) => {
  const drag = cvDrag;
  if (!drag || e.pointerId !== drag.pointer) return;
  if (!drag.active) {
    const far = Math.hypot(e.clientX - drag.x, e.clientY - drag.y);
    // On touch, moving before the long press is a scroll or a swipe
    if (drag.touch) {
      if (far > 10) cvEndDrag(false);
      return;
    }
    if (far < 6) return;
    cvStartDrag();
    if (!cvDrag) return;
  }
  cvDragMove(e.clientX, e.clientY);
});

window.addEventListener('pointerup', (e) => {
  // A swipe across the one day on a phone goes to the next or previous day
  const swipe = cvSwipe;
  cvSwipe = null;
  if (swipe && swipe.id === e.pointerId && !(cvDrag && cvDrag.active)) {
    const dx = e.clientX - swipe.x;
    const dy = e.clientY - swipe.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 2 && cvSingle()) {
      if (cvDrag) cvEndDrag(false);
      cvNoClick = true;
      setTimeout(() => { cvNoClick = false; }, 0);
      cvStep((dx < 0 ? 1 : -1) * (cvRtl() ? -1 : 1));
      return;
    }
  }
  if (cvDrag && e.pointerId === cvDrag.pointer) cvEndDrag(true);
});

window.addEventListener('pointercancel', (e) => {
  if (cvSwipe && cvSwipe.id === e.pointerId) cvSwipe = null;
  if (cvDrag && e.pointerId === cvDrag.pointer) cvEndDrag(false);
});

// While a task is dragged on touch, the page doesn't scroll
document.addEventListener('touchmove', (e) => {
  if (cvDrag && cvDrag.active) e.preventDefault();
}, { passive: false });

// A long press doesn't open the browser's menu
calView.addEventListener('contextmenu', (e) => {
  if (e.target.closest('.cv-task')) e.preventDefault();
});

// Esc while dragging puts the task back
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !cvDrag || !cvDrag.active) return;
  e.stopPropagation();
  cvEndDrag(false);
}, true);
