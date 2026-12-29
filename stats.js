// ─── STATISTICS ──────────────────────────────────────
// The Statistics page: tasks completed this week and last week, charts of
// the last 7 days and 8 weeks, on-time rate, streaks, completed by label
// and by priority, and what is overdue now. app.js adds this file and
// stats.css the first time the page is opened (openStatsPage). Uses tasks,
// t(), the date helpers and the page helpers from app.js. Charts are inline
// SVG; each has a text summary and a table for screen readers.

const STATS_DAYS = 7;
const STATS_WEEKS = 8;
const STATS_MAX_LABELS = 7;

// ── The numbers ──

const statsAt = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
// A "YYYY-MM-DD" day as a whole number, so days subtract without clock changes
const statsDayNumber = key => {
  const [y, m, d] = key.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86400000;
};

// Everything the page shows, from the tasks, the time now, the first day of
// the week and the day tracking started. Completed tasks from before
// completion times were recorded have none: they count in the label and
// priority totals only, and days before tracking started show no data.
function statsCompute(list, now = new Date(), weekStart = 1, since = '') {
  const done = list.filter(task => task.completed && !task.sample);
  const timed = done.filter(task => /^\d{4}-\d\d-\d\dT/.test(task.completedAt || ''));
  const perDay = {};
  timed.forEach(task => {
    const key = task.completedAt.slice(0, 10);
    perDay[key] = (perDay[key] || 0) + 1;
  });

  const today = statsAt(now, 0);
  const todayKey = toDateValue(today);
  let first = since || todayKey;
  Object.keys(perDay).forEach(key => { if (key < first) first = key; });

  const days = Array.from({ length: STATS_DAYS }, (_, i) => {
    const date = statsAt(today, i - STATS_DAYS + 1);
    const key = toDateValue(date);
    return { date, key, value: key >= first ? perDay[key] || 0 : null, now: key === todayKey };
  });

  const thisStart = statsAt(today, -((today.getDay() - weekStart + 7) % 7));
  const weeks = Array.from({ length: STATS_WEEKS }, (_, i) => {
    const start = statsAt(thisStart, (i - STATS_WEEKS + 1) * 7);
    const keys = Array.from({ length: 7 }, (_, d) => toDateValue(statsAt(start, d)));
    const has = keys[6] >= first;
    return { date: start, end: statsAt(start, 6), value: has ? keys.reduce((sum, key) => sum + (perDay[key] || 0), 0) : null, now: i === STATS_WEEKS - 1 };
  });

  // Finished before the deadline, among finished tasks that had one
  const withDeadline = timed.filter(task => task.datetime && !Number.isNaN(new Date(task.datetime).getTime()));
  const onTime = withDeadline.filter(task => new Date(task.completedAt) < new Date(task.datetime)).length;

  // Days in a row with at least one task done; today may still be to come
  const numbers = [...new Set(Object.keys(perDay).map(statsDayNumber))].sort((a, b) => a - b);
  let best = 0;
  let run = 0;
  numbers.forEach((n, i) => {
    run = i && n === numbers[i - 1] + 1 ? run + 1 : 1;
    best = Math.max(best, run);
  });
  const have = new Set(numbers);
  const todayNumber = statsDayNumber(todayKey);
  let current = 0;
  for (let n = have.has(todayNumber) ? todayNumber : todayNumber - 1; have.has(n); n--) current++;

  const byLabel = new Map();
  done.forEach(task => byLabel.set(task.label, (byLabel.get(task.label) || 0) + 1));
  const labels = [...byLabel].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);

  return {
    days,
    weeks,
    thisWeek: weeks[STATS_WEEKS - 1].value,
    lastWeek: weeks[STATS_WEEKS - 2].value,
    onTime: { on: onTime, total: withDeadline.length, rate: withDeadline.length ? Math.round(onTime / withDeadline.length * 100) : null },
    streak: { current, best, todayDone: have.has(todayNumber) },
    labels,
    priorities: ['high', 'medium', 'low'].map(key => ({ key, count: done.filter(task => task.priority === key).length })),
    overdue: list.filter(task => !task.completed && !task.sample && task.datetime && new Date(task.datetime) <= now).length,
    completed: done.length,
    since: first,
    // Where earlier days or tasks have no completion time
    gap: weeks[0].date < new Date(`${first}T00:00`) || timed.length < done.length,
  };
}

// ── Charts ──

// Shorter text that ends in an ellipsis
const statsClip = (text, max) => text.length > max ? `${text.slice(0, Math.max(1, max - 1))}…` : text;

// Columns, oldest to newest (newest on the start side in Arabic). Each item:
// { label, sub, value, now }. The current one is the accent. The drawing is
// always left to right inside, so the text anchors stay simple; the
// order is mirrored here.
function statsColumns(items, width, rtl, enter) {
  const n = items.length;
  const height = 190;
  const top = 24;
  const bottom = items.some(item => item.sub) ? 46 : 30;
  const side = 6;
  const plot = height - top - bottom;
  const slot = (width - side * 2) / n;
  const bar = Math.min(40, slot * 0.6);
  const max = Math.max(1, ...items.map(item => item.value || 0));
  const base = top + plot;
  const parts = items.map((item, i) => {
    const cx = side + slot * ((rtl ? n - 1 - i : i) + 0.5);
    const h = item.value ? Math.max(4, item.value / max * plot) : item.value === null ? 4 : 0;
    const cls = item.value === null ? 'bar nodata' : item.now ? 'bar now' : 'bar';
    return `
      ${h ? `<rect class="${cls}" style="--i:${i}" x="${cx - bar / 2}" y="${base - h}" width="${bar}" height="${h}" rx="4" />` : ''}
      ${item.value ? `<text class="chart-val" x="${cx}" y="${base - h - 6}" text-anchor="middle">${formatDigits(item.value)}</text>` : ''}
      <text class="chart-lab${item.now ? ' now' : ''}" x="${cx}" y="${base + 17}" text-anchor="middle">${item.label}</text>
      ${item.sub ? `<text class="chart-lab sub" x="${cx}" y="${base + 31}" text-anchor="middle">${item.sub}</text>` : ''}`;
  });
  return `<svg class="chart${enter ? ' enter' : ''}" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-hidden="true" focusable="false">
    <line class="chart-axis" x1="0" x2="${width}" y1="${base}" y2="${base}" />${parts.join('')}</svg>`;
}

// Rows with the name at the start side, the number at the end and a bar
// under them that grows from the start. Each item: { name, value }.
function statsRows(items, width, rtl, enter) {
  const rowHeight = 46;
  const max = Math.max(1, ...items.map(item => item.value));
  const chars = Math.max(6, Math.floor((width - 44) / 7.5));
  const parts = items.map((item, i) => {
    const y = i * rowHeight;
    const w = item.value ? Math.max(10, item.value / max * width) : 0;
    return `
      <text class="chart-name" x="${rtl ? width : 0}" y="${y + 16}" text-anchor="${rtl ? 'end' : 'start'}">${escapeHTML(statsClip(item.name, chars))}</text>
      <text class="chart-val" x="${rtl ? 0 : width}" y="${y + 16}" text-anchor="${rtl ? 'start' : 'end'}">${formatDigits(item.value)}</text>
      <rect class="track" x="0" y="${y + 24}" width="${width}" height="10" rx="5" />
      ${w ? `<rect class="bar hbar" style="--i:${i}" x="${rtl ? width - w : 0}" y="${y + 24}" width="${w}" height="10" rx="5" />` : ''}`;
  });
  const height = items.length * rowHeight;
  return `<svg class="chart rows${enter ? ' enter' : ''}" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-hidden="true" focusable="false">${parts.join('')}</svg>`;
}

// ── The page ──

let statsEl, statsDialog, statsBody, statsClose, statsObserver;
let statsOpener = null;
let statsWidth = 0;
let statsData = null;
// True only for the render when the page opens: numbers count up, bars and
// cards come in. A language switch or a resize redraws without them.
let statsAnimate = false;

function buildStats() {
  statsEl = document.createElement('div');
  statsEl.className = 'modal-overlay stats-overlay';
  statsEl.innerHTML = `
    <div class="modal stats-dialog" role="dialog" aria-modal="true" aria-labelledby="stats-title">
      <div class="stats-top">
        <div class="modal-header">
          <h2 class="modal-title" id="stats-title" data-i18n="stats.title"></h2>
          <button type="button" class="icon-btn stats-close" data-i18n-title="modal.close" data-i18n-aria-label="modal.close">
            <i data-lucide="x"></i>
          </button>
        </div>
      </div>
      <div class="stats-body"></div>
    </div>`;
  document.body.append(statsEl);
  statsDialog = statsEl.querySelector('.stats-dialog');
  statsBody = statsEl.querySelector('.stats-body');
  statsClose = statsEl.querySelector('.stats-close');
  translatePage();
  lucide.createIcons({ root: statsEl });

  statsClose.addEventListener('click', () => closeStats());
  statsEl.addEventListener('click', (e) => {
    if (e.target === statsEl) closeStats();
  });
  statsEl.addEventListener('animationend', endLeave);
  // Charts are drawn at the width they have, so text keeps its size
  statsObserver = new ResizeObserver(() => {
    const width = chartWidth();
    if (statsEl.classList.contains('active') && width && Math.abs(width - statsWidth) > 2) drawStatsCharts();
  });
  statsObserver.observe(statsBody);
}

const chartWidth = () => Math.floor(statsBody.clientWidth);

function statsDate(date) {
  return `${formatDigits(date.getDate())} ${dateNames().monthsShort[date.getMonth()]}`;
}

function statsCard({ id, icon, name, n, suffix = '', unit = '', sub = '', tone = '' }) {
  const value = n === null
    ? `<span class="stat-dash" aria-hidden="true">–</span><span class="sr-only">${t('stats.noData')}</span>`
    : `<span class="count${suffix ? ' pct' : ''}${formatDigits(0) !== '0' ? ' indic' : ''}" aria-hidden="true" data-n="${n}" style="--n:${statsAnimate ? 0 : n}"></span><span class="sr-only">${formatDigits(n)}${suffix}</span>`;
  return `
    <div class="stat-card${tone ? ` ${tone}` : ''}" data-stat="${id}"${n === null ? '' : ` data-n="${n}"`}>
      <span class="stat-icon" aria-hidden="true"><i data-lucide="${icon}"></i></span>
      <h3 class="stat-name">${name}</h3>
      <p class="stat-value">${value}${unit ? ` <span class="stat-unit">${unit}</span>` : ''}</p>
      <p class="stat-sub">${sub}</p>
    </div>`;
}

// A table for screen readers: header cells, then one row per item
function statsTable(caption, head, rows) {
  return `<table class="sr-only"><caption>${caption}</caption>
    <thead><tr><th scope="col">${head[0]}</th><th scope="col">${head[1]}</th></tr></thead>
    <tbody>${rows.map(([name, value]) => `<tr><th scope="row">${name}</th><td>${value}</td></tr>`).join('')}</tbody></table>`;
}

const statsValue = value => value === null ? t('stats.noData') : formatDigits(value);

function statsSection(id, title, summary, table) {
  return `
    <section class="stat-chart" data-chart="${id}" aria-labelledby="stats-${id}-title">
      <h3 class="stat-heading" id="stats-${id}-title">${title}</h3>
      <p class="stat-summary">${summary}</p>
      <div class="chart-box" data-box="${id}"></div>
      ${table}
    </section>`;
}

// Draws the page from the tasks. animate: the page is opening.
function renderStatsPage(animate = false) {
  if (!statsEl || !statsEl.classList.contains('active')) return;
  statsAnimate = animate;
  const names = dateNames();
  const data = statsCompute(tasks, new Date(), names.weekStart, localStorage.getItem('statsSince') || '');
  statsData = data;
  const { days, weeks, streak, onTime } = data;

  const dayName = item => names.days[item.date.getDay()];
  const weekText = item => statsDate(item.date);
  const sum = list => list.reduce((total, item) => total + (item.value || 0), 0);
  const bestOf = list => list.reduce((best, item) => (item.value || 0) >= (best.value || 0) && item.value ? item : best, { value: 0 });

  const bestDay = bestOf(days);
  const daysSummary = [
    t('stats.days.summary', { count: sum(days) }),
    bestDay.value ? t('stats.days.best', { day: dayName(bestDay), value: bestDay.value }) : '',
    t('stats.days.today', { value: days[days.length - 1].value || 0 }),
  ].filter(Boolean).join(' ');
  const bestWeek = bestOf(weeks);
  const weeksSummary = [
    t('stats.weeks.summary', { count: sum(weeks) }),
    bestWeek.value ? t('stats.weeks.best', { date: weekText(bestWeek), value: bestWeek.value }) : '',
    t('stats.weeks.current', { value: weeks[weeks.length - 1].value || 0 }),
  ].filter(Boolean).join(' ');

  // Labels: the most, then the rest together
  const shown = data.labels.slice(0, STATS_MAX_LABELS).map(item => ({ name: labelName(item.label), value: item.count }));
  const rest = data.labels.slice(STATS_MAX_LABELS).reduce((total, item) => total + item.count, 0);
  if (rest) shown.push({ name: t('stats.more'), value: rest });
  const priorities = data.priorities.map(item => ({ name: t(`priority.${item.key}`), value: item.count }));
  const topOf = list => list.reduce((top, item) => item.value > top.value ? item : top, { value: 0 });
  const groupSummary = list => {
    const top = topOf(list);
    return top.value ? t('stats.group.top', { name: escapeHTML(top.name), value: top.value }) : t('stats.group.none');
  };

  const streakSub = !streak.current ? t('stats.streakStart') : streak.todayDone ? t('stats.streakOn') : t('stats.streakKeep');
  const cards = [
    statsCard({ id: 'thisWeek', icon: 'calendar-check', name: t('stats.thisWeek'), n: data.thisWeek, unit: t('stats.tasksDone', { count: data.thisWeek }), sub: t('stats.since', { date: weekText(weeks[weeks.length - 1]) }) }),
    statsCard({ id: 'lastWeek', icon: 'history', name: t('stats.lastWeek'), n: data.lastWeek, unit: data.lastWeek === null ? '' : t('stats.tasksDone', { count: data.lastWeek }), sub: `${weekText(weeks[weeks.length - 2])} – ${weekText({ date: weeks[weeks.length - 2].end })}` }),
    statsCard({ id: 'onTime', icon: 'timer', name: t('stats.onTime'), n: onTime.rate, suffix: '%', sub: onTime.total ? t('stats.onTimeSub', { on: onTime.on, total: onTime.total }) : t('stats.onTimeNone') }),
    statsCard({ id: 'streak', icon: 'flame', name: t('stats.streak'), n: streak.current, unit: t('stats.daysUnit', { count: streak.current }), sub: streakSub }),
    statsCard({ id: 'best', icon: 'trophy', name: t('stats.best'), n: streak.best, unit: t('stats.daysUnit', { count: streak.best }), sub: t('stats.bestSub') }),
    statsCard({ id: 'overdue', icon: 'alarm-clock', name: t('stats.overdue'), n: data.overdue, unit: t('stats.tasksUnit', { count: data.overdue }), sub: t(data.overdue ? 'stats.overdueSub' : 'stats.overdueNone'), tone: data.overdue ? 'bad' : '' }),
  ].join('');

  const head = (a, b) => [t(a), t(b)];
  statsBody.classList.toggle('enter', animate);
  statsBody.innerHTML = `
    ${data.completed ? '' : `<p class="info-box stats-empty"><i data-lucide="chart-column" aria-hidden="true"></i><span>${t('stats.empty')}</span></p>`}
    ${data.gap ? `<p class="info-box stats-note"><i data-lucide="info" aria-hidden="true"></i><span>${t('stats.tracking', { date: toDateText(data.since) })}</span></p>` : ''}
    <div class="stat-cards">${cards}</div>
    ${statsSection('days', t('stats.days.title'), daysSummary, statsTable(t('stats.days.title'), head('stats.col.day', 'stats.col.done'),
      days.map(item => [item.now ? t('stats.todayMark', { day: dayName(item) }) : dayName(item), statsValue(item.value)])))}
    ${statsSection('weeks', t('stats.weeks.title'), weeksSummary, statsTable(t('stats.weeks.title'), head('stats.col.week', 'stats.col.done'),
      weeks.map(item => [item.now ? t('stats.thisWeekMark', { date: weekText(item) }) : weekText(item), statsValue(item.value)])))}
    ${statsSection('labels', t('stats.labels.title'), groupSummary(shown), shown.length ? statsTable(t('stats.labels.title'), head('stats.col.label', 'stats.col.done'),
      shown.map(item => [escapeHTML(item.name), formatDigits(item.value)])) : '')}
    ${statsSection('priority', t('stats.priority.title'), groupSummary(priorities), statsTable(t('stats.priority.title'), head('stats.col.priority', 'stats.col.done'),
      priorities.map(item => [item.name, formatDigits(item.value)])))}`;
  statsData.shownLabels = shown;
  statsData.shownPriorities = priorities;
  lucide.createIcons({ root: statsBody });
  drawStatsCharts(animate);
  // The numbers count up from 0 to where they are
  if (animate) {
    void statsBody.offsetWidth;
    statsBody.querySelectorAll('.count').forEach(el => el.style.setProperty('--n', el.dataset.n));
  }
}

// Draws the four charts at the width the page has now
function drawStatsCharts(enter = false) {
  if (!statsData) return;
  const width = chartWidth();
  if (!width) return;
  statsWidth = width;
  const rtl = currentLang === 'ar';
  const names = dateNames();
  const { days, weeks } = statsData;
  // Arabic day names are too wide for seven columns on a phone
  const dayLabels = rtl ? names.daysNarrow : names.daysShort;
  const draw = (id, html) => {
    const box = statsBody.querySelector(`[data-box="${id}"]`);
    if (box) box.innerHTML = html;
  };
  draw('days', statsColumns(days.map(item => ({ label: dayLabels[item.date.getDay()], value: item.value, now: item.now })), width, rtl, enter));
  draw('weeks', statsColumns(weeks.map((item, i) => ({
    label: formatDigits(item.date.getDate()),
    // The month shows under the first week and wherever it changes
    sub: !i || item.date.getMonth() !== weeks[i - 1].date.getMonth() ? names.monthsShort[item.date.getMonth()] : '',
    value: item.value,
    now: item.now,
  })), width, rtl, enter));
  if (statsData.shownLabels.length) draw('labels', statsRows(statsData.shownLabels, width, rtl, enter));
  draw('priority', statsRows(statsData.shownPriorities, width, rtl, enter));
}

function openStats(opener) {
  if (!statsEl) buildStats();
  statsOpener = opener;
  statsEl.classList.remove('leaving');
  statsEl.classList.add('active');
  window.addEventListener('keydown', statsKeydown, true);
  statsDialog.scrollTop = 0;
  renderStatsPage(true);
  statsClose.focus();
}

function closeStats(returnFocus = true) {
  if (!statsEl || !statsEl.classList.contains('active')) return;
  window.removeEventListener('keydown', statsKeydown, true);
  statsEl.classList.remove('active');
  playLeave(statsEl);
  if (returnFocus) restoreFocus(statsOpener, btnMenu);
}

// Esc closes the page (not the side menu under it), Tab stays inside
function statsKeydown(e) {
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    closeStats();
  } else if (e.key === 'Tab') {
    trapTab(e, statsDialog);
  }
}
