// ─── TIPS ────────────────────────────────────────────
// One tooltip for the whole app. A short name, one plain sentence and the
// keyboard shortcut if there is one, all from i18n.js (tip.<id> and
// tip.<id>.n). It shows on hover (half a second) and on keyboard focus, on
// a phone after a long press, and in Help mode on a tap. The rules below
// say which element gets which tip.

(() => {
  const tipEl = document.getElementById('tip');
  const nameEl = tipEl.querySelector('.tip-name');
  const keyEl = tipEl.querySelector('.tip-key');
  const textEl = tipEl.querySelector('.tip-text');
  const bar = document.getElementById('helpbar');
  const DELAY = 500;       // hover and focus
  const QUICK = 120;       // next control while a tip was just showing
  const LONG_MS = 500;     // long press on a phone

  // [selector, tip id (or a function of the element), options]
  // key: shortcut shown in the tip; help: only in Help mode; long: false
  // keeps a long press for what the element already does (cards, calendar)
  const RULES = [
    ['[data-help-toggle]', 'helpMode'],
    ['#btn-search', 'search'],
    ['#btn-filter', 'filter'],
    ['#btn-lang', 'lang'],
    ['#btn-menu', 'menu'],
    ['#btn-stats-card', 'statsCard'],
    ['#ai-quick-input', 'quickInput'],
    ['#btn-ai-mic', 'mic'],
    ['#btn-ai-go', 'quickGo', { key: 'Enter' }],
    ['#btn-quick-more', 'quickMore'],
    ['.hint-close', 'hintClose'],
    ['.ai-suggest-chip', 'aiSuggest'],
    ['#search-input', 'searchInput'],
    ['#btn-clear-search, .help-clear', 'searchClear'],
    ['#btn-smart', 'smart'],
    ['#btn-close-search', 'searchClose', { key: 'Esc' }],
    ['#btn-smart-cancel', 'smartCancel'],
    ['.filter-btn', el => 'filter.' + el.dataset.filter],
    ['#filter-label', 'filterLabel'],
    ['#filter-priority', 'filterPriority'],
    ['#btn-add', 'add', { key: 'N' }],
    ['#btn-select', 'select', { key: 'S' }],
    ['#btn-ai-plan', 'aiPlan'],
    ['.view-switch [data-view]', el => 'view.' + el.dataset.view],
    ['.seg-btn[data-sort]', el => 'sort.' + el.dataset.sort],
    // Cards: a long press there starts Select mode, so Help mode explains them
    ['.task-row .task-name', el => el.hasAttribute('aria-pressed') ? 'taskSelect' : 'taskName', { long: false }],
    ['.task-row .task-checkbox', 'taskCheck', { long: false }],
    ['.task-row .task-more', 'taskMore'],
    ['.task-row .task-sub', 'taskSub'],
    ['.sub-check', 'subCheck'],
    ['.check-text', 'checkText'],
    ['.task-label', 'cardLabel', { help: true }],
    ['.task-priority', 'cardPriority', { help: true }],
    ['.task-date, .task-relative', 'cardDate', { help: true }],
    ['.task-reminder', 'cardReminder', { help: true }],
    ['.task-repeat', 'cardRepeat', { help: true }],
    ['.task-row', 'card', { help: true }],
    ['.group-header', 'group', { help: true }],
    ['.empty-example', 'example'],
    ['.empty-state', 'empty', { help: true }],
    ['.task-menu-item[data-action]', el => 'menu' + el.dataset.action[0].toUpperCase() + el.dataset.action.slice(1), { keys: { delete: 'Delete' } }],
    ['#btn-select-complete', 'selComplete'],
    ['#btn-select-delete', 'selDelete', { key: 'Delete' }],
    ['#btn-select-cancel', 'selCancel', { key: 'Esc' }],
    // The task form
    ['#btn-close-modal', 'formClose', { key: 'Esc' }],
    ['#input-name', 'fieldName'],
    ['#input-checklist', 'checklistInput', { key: 'Enter' }],
    ['#btn-checklist-add', 'checklistAdd'],
    ['.check-grip', 'checkGrip'],
    ['.check-del', 'checkDel'],
    ['#input-date', 'fieldDate'],
    ['#btn-calendar', 'btnCalendar'],
    ['#cal-prev', 'calPrev'],
    ['#cal-next', 'calNext'],
    ['.cal-day', 'calDay'],
    ['[data-quick-date]', el => 'quickDate.' + el.dataset.quickDate],
    ['#input-time', 'fieldTime'],
    ['.ampm-btn', el => 'period.' + el.dataset.period],
    ['[data-quick-time]', 'quickTime'],
    ['#input-reminder', 'fieldReminder'],
    ['#input-reminder-amount', 'reminderAmount'],
    ['#input-reminder-unit', 'reminderUnit'],
    ['#btn-reminder-on', 'reminderOn'],
    ['#input-repeat', 'fieldRepeat'],
    ['#input-repeat-every', 'repeatEvery'],
    ['#input-repeat-unit', 'repeatUnit'],
    ['.repeat-day', 'repeatDay'],
    ['#input-repeat-end', 'repeatEnd'],
    ['#input-repeat-until', 'repeatUntil'],
    ['#input-repeat-times', 'repeatTimes'],
    ['#input-label', 'fieldLabel'],
    ['#input-custom-label', 'customLabel'],
    ['#input-priority', 'fieldPriority'],
    ['#btn-modal-complete', 'modalComplete'],
    ['#btn-modal-delete', 'modalDelete'],
    ['#btn-repeat-this', 'repeatThis'],
    ['#btn-repeat-future', 'repeatFuture'],
    ['#btn-cancel', 'cancel', { key: 'Esc' }],
    ['#btn-save', 'save', { key: 'Enter' }],
    // Smart search prompt
    ['#btn-close-smart', 'smartClose', { key: 'Esc' }],
    ['#btn-smart-no', 'smartNo'],
    ['#btn-smart-yes', 'smartYes'],
    // The side menu
    ['#btn-close-aside', 'asideClose', { key: 'Esc' }],
    ['#btn-stats', 'menuStats'],
    ['#btn-sync', 'menuSync'],
    ['#btn-sync-retry', 'syncRetry'],
    ['#pref-lang', 'prefLang'],
    ['#pref-theme', 'prefTheme'],
    ['#pref-tips', 'prefTips'],
    ['#pref-smart', 'prefSmart'],
    ['#pref-ai', 'prefAi'],
    ['#pref-notifications', 'prefNotif'],
    ['#pref-reminder', 'prefReminder'],
    ['#btn-test-reminder', 'testReminder'],
    ['#btn-notif-settings', 'notifSettings'],
    ['#btn-export', 'export'],
    ['#btn-backup', 'backup'],
    ['#btn-restore', 'restore'],
    ['#pref-backup-reminder', 'prefBackup'],
    ['#btn-tour', 'menuTour'],
    ['#btn-help', 'menuHelp'],
    ['#btn-install-help', 'menuInstall'],
    ['#btn-about', 'menuAbout'],
    ['#link-privacy', 'menuPrivacy'],
    ['#btn-close-about', 'aboutClose', { key: 'Esc' }],
    ['#btn-about-done', 'aboutDone'],
    ['.about-link', el => el.getAttribute('href').includes('issues') ? 'aboutReport' : 'aboutPrivacy'],
    ['#btn-empty-help', 'emptyHelp'],
    ['#btn-discard', 'discard'],
    ['#btn-keep-editing', 'keepEditing'],
    // Welcome card
    ['#btn-welcome-skip', 'welcomeSkip'],
    ['#btn-welcome-start', 'welcomeStart'],
    ['#welcome-samples', 'welcomeSamples'],
    // Messages
    ['.toast-action', el => el.textContent.trim() === t('toast.undo') ? 'toastUndo' : 'toastAction'],
    // Week and month views
    ['.cv-task', 'cvTask', { long: false }],
    ['.cv-more', 'cvMore', { long: false }],
    ['.cv-pick, .cv-dayhead, .cv-date', 'cvDay', { long: false }],
    ['.cv-dl-close', 'cvClose'],
    ['.cv-add-here', 'cvAdd'],
    ['.cv-today-btn', 'cvToday'],
    ['.cv-prev', 'cvPrev'],
    ['.cv-next', 'cvNext'],
    // Statistics, sync, tour, Help and plan windows
    ['.stats-close, .sync-close, .help-close, #btn-close-plan', 'close', { key: 'Esc' }],
    ['#sync-code-input', 'syncCode'],
    ['.sync-overlay [data-action]', el => ({
      join: 'syncJoin', on: 'syncOn', scan: 'syncScan', back: 'syncBack', 'join-go': 'syncJoinGo', copy: 'syncCopy',
      done: 'syncDone', retry: 'syncRetry', show: 'syncShow', off: 'syncOff', 'off-go': 'syncOffGo',
    })[el.dataset.action]],
    ['.tour-all', 'tourAll'],
    ['.tour-skip', 'tourSkip'],
    ['.tour-back', 'tourBack'],
    ['.tour-next', 'tourNext'],
    ['.help-input', 'helpInput'],
    ['.help-tour', 'helpTour'],
    ['#btn-plan-again', 'planAgain'],
    ['#btn-plan-done', 'planDone'],
  ];
  const RULE_SELECTOR = RULES.map(rule => rule[0]).join(',');
  const ALL = RULE_SELECTOR + ',label[for],.toggle';

  const hasText = key => STRINGS[currentLang][key] !== undefined;
  const tipsOn = () => localStorage.getItem('tips') !== 'off';
  const helpOn = () => document.body.classList.contains('help-mode');
  const clean = text => (text || '').replace(/\s+/g, ' ').trim();

  // Which tip an element has: { anchor, id, opts }, or null. A label or a
  // switch shows the tip of its control.
  function find(target, forHelp = false) {
    let el = target?.closest?.(ALL);
    if (!el) return null;
    let anchor = el;
    if (el.matches('.toggle')) el = el.querySelector('input') || el;
    else if (el.matches('label[for]') && !el.matches(RULE_SELECTOR)) el = document.getElementById(el.htmlFor) || el;
    // A switch's box is hidden, so the tip points at the whole switch
    anchor = el.closest('.toggle') || anchor;
    for (const [selector, id, opts = {}] of RULES) {
      if (!el.matches(selector)) continue;
      const tipId = typeof id === 'function' ? id(el) : id;
      if (!tipId || (opts.help && !forHelp)) return null;
      return { anchor, control: el, id: tipId, opts };
    }
    return null;
  }

  // The name: its own text if the tip has none, from what the element says
  function nameFor(hit) {
    if (hasText(`tip.${hit.id}.n`)) return t(`tip.${hit.id}.n`);
    const el = hit.control;
    const labelled = el.getAttribute('aria-labelledby')?.split(' ').map(id => document.getElementById(id)?.textContent).join(' ');
    const row = el.matches('.menu-row') ? el.querySelector('.pref-label')?.textContent : '';
    return clean(row || el.getAttribute('aria-label') || labelled || el.labels?.[0]?.textContent
      || el.textContent || el.dataset.nativeTitle || el.title || el.placeholder);
  }

  // The tip replaces the browser's own title tooltip, which is kept as
  // the name for assistive technology when nothing else gives one
  function stripTitle(el) {
    const title = el.getAttribute('title');
    if (title === null) return;
    el.dataset.nativeTitle = title;
    if (!el.getAttribute('aria-label') && !clean(el.textContent)) el.setAttribute('aria-label', title);
    el.removeAttribute('title');
  }
  function restoreTitles() {
    document.querySelectorAll('[data-native-title]').forEach(el => {
      el.setAttribute('title', el.dataset.nativeTitle);
      delete el.dataset.nativeTitle;
    });
  }

  // ── Showing ──
  let cur = null;        // { anchor, was } while a tip shows
  let timer = null;      // waiting to show
  let waiting = null;    // the anchor it waits for
  let hiddenAt = 0;
  let watch = null;      // checks the control is still there
  let suppressed = null; // clicked: no tip until the pointer leaves

  function place(anchor, px) {
    const r = anchor.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    const margin = 8, gap = 10;
    const w = tipEl.offsetWidth, h = tipEl.offsetHeight;
    // A wide field or card: the tip stays near the pointer
    const cx = px != null && r.width > 260 ? Math.min(Math.max(px, r.left + 24), r.right - 24) : r.left + r.width / 2;
    const left = Math.min(Math.max(cx - w / 2, margin), Math.max(margin, vw - w - margin));
    const below = r.bottom + gap + h <= vh - margin || r.top - gap - h < margin;
    const top = Math.min(Math.max(below ? r.bottom + gap : r.top - gap - h, margin), Math.max(margin, vh - h - margin));
    tipEl.dataset.side = below ? 'below' : 'above';
    tipEl.style.left = `${Math.round(left)}px`;
    tipEl.style.top = `${Math.round(top)}px`;
    tipEl.style.setProperty('--arrow-x', `${Math.round(Math.min(Math.max(cx - left, 16), w - 16))}px`);
  }

  function show(hit, px) {
    hide();
    stripTitle(hit.control);
    stripTitle(hit.anchor);
    nameEl.textContent = nameFor(hit);
    textEl.textContent = t(`tip.${hit.id}`);
    const key = hit.opts.keys?.[hit.control.dataset.action] || hit.opts.key;
    keyEl.hidden = !key;
    keyEl.textContent = key || '';
    tipEl.style.left = '0px';
    tipEl.style.top = '0px';
    tipEl.classList.add('show');
    place(hit.anchor, px);
    const was = hit.anchor.getAttribute('aria-describedby');
    hit.anchor.setAttribute('aria-describedby', was ? `${was} tip` : 'tip');
    hit.anchor.classList.add('tip-target');
    cur = { anchor: hit.anchor, was, id: hit.id };
    // Only while a tip shows: it goes if its control is redrawn or hidden
    watch = setInterval(() => { if (!cur || !cur.anchor.isConnected || cur.anchor.closest('[hidden], [inert]')) hide(); }, 400);
    window.dispatchEvent(new CustomEvent('tipshown', { detail: hit.id }));
  }

  function hide() {
    clearTimeout(timer);
    clearInterval(watch);
    timer = waiting = null;
    if (!cur) return;
    tipEl.classList.remove('show');
    cur.anchor.classList.remove('tip-target');
    if (cur.was === null) cur.anchor.removeAttribute('aria-describedby');
    else cur.anchor.setAttribute('aria-describedby', cur.was);
    cur = null;
    hiddenAt = performance.now();
  }

  function later(hit, px, delay) {
    clearTimeout(timer);
    waiting = hit.anchor;
    stripTitle(hit.control);
    stripTitle(hit.anchor);
    timer = setTimeout(() => { timer = waiting = null; if (hit.anchor.isConnected) show(hit, px); }, delay);
  }

  // ── Hover (mouse and pen) ──
  window.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch' || !tipsOn()) return;
    const hit = find(e.target);
    if (!hit || cur?.anchor === hit.anchor || waiting === hit.anchor || suppressed === hit.anchor) return;
    later(hit, e.clientX, performance.now() - hiddenAt < 300 || cur ? QUICK : DELAY);
  }, true);
  window.addEventListener('pointerout', (e) => {
    // A finger lifting is not the pointer leaving
    if (e.pointerType === 'touch') return;
    const from = cur?.anchor || waiting;
    // Only the pointer leaving the tip's own control counts
    if (from && from.contains(e.target) && !from.contains(e.relatedTarget)) hide();
    if (suppressed && !suppressed.contains(e.relatedTarget)) suppressed = null;
  }, true);

  // ── Keyboard focus ──
  let tabAt = -Infinity;
  window.addEventListener('focusin', (e) => {
    // Only focus that came from the Tab key, not a dialog moving focus itself
    if (!tipsOn() || performance.now() - tabAt > 600) return;
    const hit = find(e.target);
    if (hit) later(hit, null, DELAY);
  }, true);
  window.addEventListener('focusout', (e) => {
    if ((cur?.anchor || waiting)?.contains(e.target)) hide();
  }, true);

  // ── Phones: long press ──
  let press = null;
  let swallowUntil = 0;
  const swallowing = () => swallowUntil === Infinity || performance.now() < swallowUntil;
  function endPress() {
    clearTimeout(press?.timer);
    press = null;
    if (swallowUntil === Infinity) swallowUntil = performance.now() + 600;
  }

  // ── Help mode ──
  let opener = null;
  let tap = null;
  const exempt = target => target?.closest?.('.helpbar, [data-help-toggle], .tip');

  function setHelp(on) {
    if (on === helpOn()) return;
    document.body.classList.toggle('help-mode', on);
    bar.hidden = !on;
    document.querySelectorAll('[data-help-toggle]').forEach(button => button.setAttribute('aria-pressed', String(on)));
    hide();
    if (!on) opener?.focus?.({ preventScroll: true });
  }

  // Shows the tip of what was tapped, or nothing for plain space
  function helpTip(target, px) {
    const hit = find(target, true);
    if (hit) show(hit, px);
    else hide();
  }

  function helpPointer(e) {
    if (exempt(e.target)) return false;
    e.stopPropagation();
    if (e.type === 'pointerdown') tap = { x: e.clientX, y: e.clientY, target: e.target };
    else if (e.type === 'pointerup' && tap) {
      if (Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 10) helpTip(tap.target, e.clientX);
      tap = null;
    } else if (e.type === 'pointercancel') tap = null;
    return true;
  }

  // ── One set of listeners, so Help mode can come first ──
  window.addEventListener('pointerdown', (e) => {
    if (helpOn() && helpPointer(e)) return;
    if (cur && !tipEl.contains(e.target)) {
      // A tap elsewhere closes it; a click on the control it belongs to keeps it quiet
      if (e.pointerType !== 'touch' && cur.anchor.contains(e.target)) suppressed = cur.anchor;
      hide();
    } else if (waiting) {
      if (waiting.contains(e.target)) suppressed = waiting;
      hide();
    }
    if (e.pointerType !== 'touch' || !tipsOn() || helpOn()) return;
    const hit = find(e.target);
    if (!hit || hit.opts.long === false) return;
    press = { x: e.clientX, y: e.clientY, timer: setTimeout(() => {
      swallowUntil = Infinity;
      show(hit, e.clientX);
      navigator.vibrate?.(10);
    }, LONG_MS) };
  }, true);
  window.addEventListener('pointermove', (e) => {
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) { clearTimeout(press.timer); press = null; }
  }, true);
  window.addEventListener('pointerup', (e) => { if (helpOn() && helpPointer(e)) return; endPress(); }, true);
  window.addEventListener('pointercancel', (e) => { if (helpOn() && helpPointer(e)) return; endPress(); }, true);

  // Mouse and touch events that follow: no focus, no pickers, no menus
  ['mousedown', 'mouseup', 'touchend'].forEach(type => window.addEventListener(type, (e) => {
    if (helpOn() && !exempt(e.target)) {
      e.stopPropagation();
      if (e.type !== 'mouseup' && e.cancelable) e.preventDefault();
    } else if (type === 'touchend' && swallowUntil === Infinity && e.cancelable) e.preventDefault();
  }, { capture: true, passive: false }));

  window.addEventListener('click', (e) => {
    if (helpOn() && !exempt(e.target)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    // The click that ends a long press is not an action
    if (swallowing()) {
      swallowUntil = 0;
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);

  window.addEventListener('contextmenu', (e) => {
    if (press || swallowing() || (helpOn() && !exempt(e.target))) e.preventDefault();
  }, true);

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') tabAt = performance.now();
    // Esc leaves Help mode first
    if (helpOn() && e.key === 'Escape') { setHelp(false); e.preventDefault(); e.stopPropagation(); return; }
    if (helpOn()) {
      // Enter or Space on a control shows its tip instead of using it
      // (the Done and ? buttons keep working)
      if (e.key === 'Enter' || e.key === ' ') {
        if (exempt(e.target)) return;
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) helpTip(e.target);
        return;
      }
      // Nothing else is typed or run while learning
      if (!/^(Tab|Shift|Control|Alt|Meta|Arrow\w+|Page\w+|Home|End|F\d+)$/.test(e.key)) { e.preventDefault(); e.stopPropagation(); }
      return;
    }
    if (e.key === 'Escape') { hide(); return; }
    if (!/^(Tab|Shift|Control|Alt|Meta)$/.test(e.key)) hide();
  }, true);

  // Scrolling, or a tip whose control went away
  window.addEventListener('scroll', hide, true);
  window.addEventListener('resize', hide);
  document.addEventListener('visibilitychange', hide);

  // ── Help mode switches and the Show tips switch ──
  document.addEventListener('click', (e) => {
    const toggle = e.target.closest('[data-help-toggle]');
    if (!toggle) return;
    if (toggle.id === 'btn-help-done') setHelp(false);
    else { opener = toggle; setHelp(!helpOn()); }
  });

  const prefTips = document.getElementById('pref-tips');
  prefTips.checked = tipsOn();
  prefTips.addEventListener('change', () => {
    localStorage.setItem('tips', prefTips.checked ? 'on' : 'off');
    hide();
    if (!prefTips.checked) restoreTitles();
  });
  window.addEventListener('storage', (e) => {
    if (e.key !== 'tips') return;
    prefTips.checked = tipsOn();
    hide();
    if (!tipsOn()) restoreTitles();
  });

  // For the tests
  window.tipFor = (el, forHelp = true) => {
    const hit = find(el, forHelp);
    return hit && { id: hit.id, name: nameFor(hit), text: t(`tip.${hit.id}`), has: hasText(`tip.${hit.id}`) };
  };
  window.tipRules = RULES.length;
})();
