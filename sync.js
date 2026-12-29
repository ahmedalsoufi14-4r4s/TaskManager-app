// ─── SYNC ────────────────────────────────────────────
// Sync between devices with end-to-end encryption and no accounts. "Turn on
// sync" makes a random sync code (130 bits and 2 check characters); other
// devices join with it. The code stays on the device: an ID for the server,
// an AES-GCM key and a key for task IDs are derived from it with HKDF, and
// every task is encrypted here before it is sent (worker/src/sync.js).
//
// Each task travels on its own with updatedAt, the time of its last change
// (set by saveTasks in app.js), and the newest change wins. A deleted task
// leaves a record (syncDeleted) for 30 days so it doesn't come back.
// Settings, notified reminders, smart-search vectors, AI suggestions and
// statsSince stay on each device.
//
// app.js adds this file when sync is on, or when the menu row is opened.
// Kept in localStorage: syncCode, syncRev (the server's counter last seen),
// syncKnown (id -> the change time the server has), syncDeleted, syncLast
// (last sync), syncOffset (server clock minus this device's, when they
// differ by more than 30 s).

const SYNC_URL = 'https://task-manager-ai.ahmedalsoufi14.workers.dev';
// Crockford's base 32: no I, L, O or U, so the code is easy to read and type
const SYNC_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const SYNC_RANDOM = 26;
const SYNC_LENGTH = 28;
const SYNC_EVERY = 3 * 60 * 1000;
const SYNC_WAIT = 1500;
const SYNC_KEEP_DELETED = 30 * 24 * 60 * 60 * 1000;
const SYNC_CHUNK_ITEMS = 200;
const SYNC_CHUNK_BYTES = 400 * 1024;

const syncText = new TextEncoder();
let syncState = syncIsOn() ? 'syncing' : 'off';
let syncProblem = '';
let syncRunning = null;
let syncAgain = false;
let syncTimer = null;
let syncKeysCache = null;

// ── The code ──

function syncCheckChars(body) {
  let h = 0x811c9dc5;
  for (const c of body) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h >>>= 0;
  return SYNC_ALPHABET[h & 31] + SYNC_ALPHABET[(h >>> 5) & 31];
}

function syncNewCode() {
  // 256 is a multiple of 32, so every character is equally likely
  const bytes = crypto.getRandomValues(new Uint8Array(SYNC_RANDOM));
  const body = [...bytes].map(b => SYNC_ALPHABET[b & 31]).join('');
  return body + syncCheckChars(body);
}

// "abcd efgh-..." as typed, or a link from the QR code -> { code } or { error }
function syncReadCode(text) {
  const link = String(text).match(/#sync=([0-9A-Za-z-]+)/);
  const raw = normalizeDigits(link ? link[1] : String(text))
    .toUpperCase().replace(/[\s\-‐‑–—_.]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (raw.length !== SYNC_LENGTH || [...raw].some(c => !SYNC_ALPHABET.includes(c))) return { error: 'format' };
  if (syncCheckChars(raw.slice(0, SYNC_RANDOM)) !== raw.slice(SYNC_RANDOM)) return { error: 'typo' };
  return { code: raw };
}

const syncGroups = code => code.match(/.{1,4}/g).join('-');

// ── Keys and encryption ──

const syncHex = bytes => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');

async function syncKeys(code) {
  if (syncKeysCache && syncKeysCache.code === code) return syncKeysCache;
  const base = await crypto.subtle.importKey('raw', syncText.encode(code), 'HKDF', false, ['deriveBits', 'deriveKey']);
  const params = info => ({ name: 'HKDF', hash: 'SHA-256', salt: syncText.encode('task-manager-sync-v1'), info: syncText.encode(info) });
  const id = syncHex(await crypto.subtle.deriveBits(params('space id'), base, 256));
  const key = await crypto.subtle.deriveKey(params('task key'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const mac = await crypto.subtle.deriveKey(params('item key'), base, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign']);
  syncKeysCache = { code, id, key, mac, items: new Map() };
  return syncKeysCache;
}

// The server sees a key made from the task ID, never the ID itself
async function syncItemKey(keys, id) {
  if (!keys.items.has(id)) keys.items.set(id, syncHex((await crypto.subtle.sign('HMAC', keys.mac, syncText.encode(id))).slice(0, 16)));
  return keys.items.get(id);
}

function syncBase64(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}

// entry: { id, at, task } or { id, at, gone: true }
async function syncSeal(keys, entry) {
  const k = await syncItemKey(keys, entry.id);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: syncText.encode(keys.id + k) },
    keys.key, syncText.encode(JSON.stringify({ v: 1, ...entry }))));
  const bytes = new Uint8Array(12 + sealed.length);
  bytes.set(iv);
  bytes.set(sealed, 12);
  return { k, d: syncBase64(bytes), ...(entry.gone ? { gone: true } : {}) };
}

// The entry, or null if it can't be read or isn't a task
async function syncOpen(keys, item) {
  try {
    const bytes = Uint8Array.from(atob(item.d), c => c.charCodeAt(0));
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: syncText.encode(keys.id + item.k) },
      keys.key, bytes.slice(12));
    const entry = JSON.parse(new TextDecoder().decode(plain));
    if (typeof entry.id !== 'string' || !Number.isFinite(entry.at)) return null;
    if (await syncItemKey(keys, entry.id) !== item.k) return null;
    if (entry.gone) return { id: entry.id, at: entry.at, gone: true };
    const task = entry.task;
    if (!task || typeof task !== 'object' || task.id !== entry.id || typeof task.name !== 'string') return null;
    const { sample, ...kept } = task;
    return { id: entry.id, at: entry.at, task: cleanTask({ ...kept, completed: kept.completed === true, updatedAt: entry.at }) };
  } catch {
    return null;
  }
}

// ── Server ──

class SyncError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

async function syncCall(path, body) {
  const sent = Date.now();
  let res;
  try {
    res = await fetch(SYNC_URL + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
    });
  } catch {
    throw new SyncError(navigator.onLine ? 'server' : 'offline');
  }
  let data = null;
  try {
    data = await res.json();
  } catch {}
  if (!res.ok || !data) {
    const error = data && data.error;
    throw new SyncError(error === 'unknown' ? 'unknown' : error === 'space_full' ? 'full'
      : res.status === 429 ? 'limit' : 'server');
  }
  // Change times follow the server's clock when this one is off
  if (Number.isFinite(data.now)) {
    const offset = Math.round(data.now - (sent + Date.now()) / 2);
    if (Math.abs(offset) > 30000) localStorage.setItem('syncOffset', String(offset));
    else localStorage.removeItem('syncOffset');
  }
  return data;
}

// ── Merging ──

const syncRead = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
};

// Which of two versions of a task wins: the newer one, and when both have
// the same time, a deletion, then the larger text, so every device agrees
function syncWins(remote, at, local) {
  if (remote.at !== at) return remote.at > at;
  if (!local) return false;
  if (remote.gone || local.gone) return remote.gone && !local.gone;
  return taskForm(remote.task) > taskForm(local);
}

function syncTasksChanged() {
  if (!syncIsOn()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(runSync, SYNC_WAIT);
}

// One sync at a time; a change made during one starts another after it
function runSync() {
  clearTimeout(syncTimer);
  if (!syncIsOn()) return Promise.resolve();
  if (syncRunning) {
    syncAgain = true;
    return syncRunning;
  }
  syncRunning = (async () => {
    do {
      syncAgain = false;
      await syncOnce();
    } while (syncAgain && syncIsOn());
  })().finally(() => { syncRunning = null; });
  return syncRunning;
}

async function syncOnce() {
  const code = localStorage.getItem('syncCode');
  if (!navigator.onLine) return setSyncState('offline');
  setSyncState('syncing');
  try {
    const keys = await syncKeys(code);
    // Tasks from before sync get a change time on the first one
    const now = syncNow();
    const unstamped = tasks.filter(task => !task.sample && !Number.isFinite(task.updatedAt));
    if (unstamped.length) {
      unstamped.forEach(task => { task.updatedAt = now; });
      saveTasks(true);
    }

    const since = Number(localStorage.getItem('syncRev')) || 0;
    const pulled = await syncCall('/sync/pull', { id: keys.id, since });
    const entries = (await Promise.all(pulled.items.map(item => syncOpen(keys, item)))).filter(Boolean);
    if (localStorage.getItem('syncCode') !== code) return;
    syncMerge(entries);
    localStorage.setItem('syncRev', String(pulled.rev));
    await syncPush(keys, code);
    if (localStorage.getItem('syncCode') !== code) return;
    localStorage.setItem('syncLast', String(Date.now()));
    setSyncState('synced');
  } catch (err) {
    if (localStorage.getItem('syncCode') !== code) return;
    setSyncState(err.code === 'offline' ? 'offline' : 'error', err.code || 'server');
  }
}

// Applies what other devices changed, keeping the newest version of each task
function syncMerge(entries) {
  const known = syncRead('syncKnown', {});
  const deleted = syncRead('syncDeleted', {});
  const list = tasks.filter(task => !task.sample);
  const byId = new Map(list.map((task, index) => [task.id, index]));
  const gone = new Set();
  let changed = false;
  entries.forEach(entry => {
    known[entry.id] = entry.at;
    const index = byId.get(entry.id);
    const local = index === undefined ? null : list[index];
    const at = local ? (Number(local.updatedAt) || 0) : (deleted[entry.id] ?? -1);
    if (!syncWins(entry, at, local || (entry.id in deleted ? { gone: true } : null))) return;
    changed = true;
    if (entry.gone) {
      deleted[entry.id] = entry.at;
      if (local) gone.add(entry.id);
      return;
    }
    delete deleted[entry.id];
    gone.delete(entry.id);
    if (local) list[index] = entry.task;
    else {
      byId.set(entry.id, list.length);
      list.push(entry.task);
    }
  });
  // Deletions older than 30 days are forgotten, here and on the server
  const oldest = syncNow() - SYNC_KEEP_DELETED;
  Object.keys(deleted).forEach(id => {
    if (deleted[id] < oldest) {
      delete deleted[id];
      delete known[id];
    }
  });
  localStorage.setItem('syncKnown', JSON.stringify(known));
  localStorage.setItem('syncDeleted', JSON.stringify(deleted));
  if (changed) syncApply(list.filter(task => !gone.has(task.id)));
}

// The merged list replaces this device's, like a change from another tab:
// cards that stay keep their place, new ones animate in
function syncApply(list) {
  const samples = tasks.filter(task => task.sample);
  const ids = new Set(list.map(task => task.id));
  tasks = [...list, ...samples];
  selectedIds.forEach(id => { if (!ids.has(id)) selectedIds.delete(id); });
  saveTasks(true);
  updateOverdueTasks();
  applyFilterAndSearch();
  if (selecting) updateActionButtons();
  checkNotifications();
}

// Sends every change the server doesn't have yet, in parts
async function syncPush(keys, code) {
  const known = syncRead('syncKnown', {});
  const deleted = syncRead('syncDeleted', {});
  const entries = [];
  tasks.forEach(task => {
    if (!task.sample && known[task.id] !== task.updatedAt) entries.push({ id: task.id, at: task.updatedAt, task: { ...task } });
  });
  Object.entries(deleted).forEach(([id, at]) => {
    // A task deleted before it was ever sent needs no record on the server
    if (!(id in known)) delete deleted[id];
    else if (known[id] !== at) entries.push({ id, at, gone: true });
  });
  localStorage.setItem('syncDeleted', JSON.stringify(deleted));
  if (!entries.length) return;

  entries.forEach(entry => { if (entry.task) delete entry.task.updatedAt; });
  const sealed = await Promise.all(entries.map(entry => syncSeal(keys, entry)));
  for (let start = 0; start < sealed.length;) {
    let end = start, bytes = 0;
    while (end < sealed.length && end - start < SYNC_CHUNK_ITEMS && bytes + sealed[end].d.length < SYNC_CHUNK_BYTES) bytes += sealed[end++].d.length;
    end = Math.max(end, start + 1);
    const result = await syncCall('/sync/push', { id: keys.id, items: sealed.slice(start, end) });
    if (localStorage.getItem('syncCode') !== code) return;
    const nowKnown = syncRead('syncKnown', {});
    entries.slice(start, end).forEach(entry => { nowKnown[entry.id] = entry.at; });
    localStorage.setItem('syncKnown', JSON.stringify(nowKnown));
    // Nothing else came in between, so the next pull can start after it
    if (result.prev === Number(localStorage.getItem('syncRev'))) localStorage.setItem('syncRev', String(result.rev));
    start = end;
  }
}

// ── Turning it on and off ──

function syncStart(code) {
  ['syncRev', 'syncKnown', 'syncDeleted', 'syncLast', 'syncOffset'].forEach(key => localStorage.removeItem(key));
  localStorage.setItem('syncCode', code);
  syncProblem = '';
  renderSyncStatus();
  return runSync();
}

// A new space on the server with this device's tasks
async function turnOnSync() {
  const code = syncNewCode();
  const keys = await syncKeys(code);
  await syncCall('/sync/push', { id: keys.id, create: true, items: [] });
  await syncStart(code);
  return code;
}

// Joining checks the code is known, then merges both lists
async function joinSync(code) {
  const keys = await syncKeys(code);
  await syncCall('/sync/pull', { id: keys.id, since: Number.MAX_SAFE_INTEGER });
  const before = new Set(tasks.map(task => task.id));
  await syncStart(code);
  return tasks.filter(task => !before.has(task.id)).length;
}

// This device stops; its tasks stay, and other devices keep syncing
function turnOffSync() {
  clearTimeout(syncTimer);
  ['syncCode', 'syncRev', 'syncKnown', 'syncDeleted', 'syncLast', 'syncOffset'].forEach(key => localStorage.removeItem(key));
  syncKeysCache = null;
  setSyncState('off');
}

// ── Status ──

function setSyncState(state, problem = '') {
  syncState = state;
  syncProblem = problem;
  renderSyncStatus();
}

function syncAgo(time) {
  const seconds = (Date.now() - time) / 1000;
  if (seconds < 60) return t('sync.justNow');
  const [value, unit] = seconds < 3600 ? [seconds / 60, 'minute'] : seconds < 86400 ? [seconds / 3600, 'hour'] : [seconds / 86400, 'day'];
  const format = new Intl.RelativeTimeFormat(currentLang === 'ar' ? 'ar-u-nu-latn' : 'en', { numeric: 'auto' });
  return formatDigits(format.format(-Math.floor(value), unit));
}

// Shown in the menu row and the dialog
function syncStatusText() {
  const last = Number(localStorage.getItem('syncLast'));
  if (syncState === 'syncing') return t('sync.status.syncing');
  if (syncState === 'offline') return t('sync.status.offline');
  if (syncState === 'error') return t(`sync.problem.${syncProblem || 'server'}`);
  if (syncState === 'synced' && last) return t('sync.status.synced', { time: syncAgo(last) });
  return t('sync.status.off');
}

function renderSyncStatus() {
  const on = syncIsOn() && syncState !== 'off';
  const state = on ? syncState : 'off';
  const row = document.getElementById('btn-sync');
  row.dataset.state = state;
  document.getElementById('sync-hint').textContent = on ? syncStatusText() : t('menu.syncHint');
  document.getElementById('btn-sync-retry').hidden = state !== 'error';
  // The privacy note under Backup says where the tasks are
  const note = document.querySelector('#storage-note span');
  note.dataset.i18n = on ? 'menu.storageNoteSync' : 'menu.storageNote';
  note.textContent = t(note.dataset.i18n);
  if (syncEl) renderSyncDialog();
}

// ── The dialog ──

let syncEl = null;
let syncDialog = null;
let syncOpener = null;
let syncView = 'off';
let syncShownCode = '';
let syncBusy = false;
let syncJoinError = '';
let syncScan = null;

const syncCanScan = () => 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia;

function buildSync() {
  syncEl = document.createElement('div');
  syncEl.className = 'modal-overlay sync-overlay';
  syncEl.innerHTML = `
    <div class="modal sync-dialog" role="dialog" aria-modal="true" aria-labelledby="sync-title">
      <div class="modal-header">
        <h2 class="modal-title" id="sync-title" data-i18n="sync.title"></h2>
        <button type="button" class="icon-btn sync-close" data-i18n-title="modal.close" data-i18n-aria-label="modal.close">
          <i data-lucide="x"></i>
        </button>
      </div>

      <div class="sync-view" data-view="off">
        <div class="sync-intro">
          <span class="sync-badge" aria-hidden="true"><i data-lucide="refresh-cw"></i></span>
          <p data-i18n="sync.intro"></p>
        </div>
        <ul class="sync-facts">
          <li><i data-lucide="shield-check" aria-hidden="true"></i><span data-i18n="sync.factEncrypted"></span></li>
          <li><i data-lucide="key-round" aria-hidden="true"></i><span data-i18n="sync.factCode"></span></li>
          <li><i data-lucide="triangle-alert" aria-hidden="true"></i><span data-i18n="sync.factLose"></span></li>
        </ul>
        <p class="sync-error" role="alert"></p>
        <div class="modal-footer">
          <button type="button" class="btn-secondary" data-action="join" data-i18n="sync.join"></button>
          <button type="button" class="btn-main" data-action="on" data-i18n="sync.turnOn"></button>
        </div>
      </div>

      <div class="sync-view" data-view="join">
        <p class="sync-lead" data-i18n="sync.joinIntro"></p>
        <div class="form-group">
          <label for="sync-code-input" data-i18n="sync.codeLabel"></label>
          <input type="text" id="sync-code-input" class="sync-code-input" dir="ltr" autocomplete="off" autocapitalize="characters"
            spellcheck="false" maxlength="48" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" aria-describedby="sync-join-hint sync-join-error" />
          <span class="pref-hint" id="sync-join-hint" data-i18n="sync.joinHint"></span>
        </div>
        <button type="button" class="btn-secondary sync-scan" data-action="scan" hidden>
          <i data-lucide="scan-qr-code" aria-hidden="true"></i><span data-i18n="sync.scan"></span>
        </button>
        <div class="sync-camera" hidden>
          <video playsinline muted></video>
          <span class="sync-camera-frame" aria-hidden="true"></span>
        </div>
        <p class="sync-note" data-i18n="sync.mergeNote"></p>
        <p class="sync-error" id="sync-join-error" role="alert"></p>
        <div class="modal-footer">
          <button type="button" class="btn-secondary" data-action="back" data-i18n="sync.back"></button>
          <button type="button" class="btn-main" data-action="join-go" data-i18n="sync.joinGo"></button>
        </div>
      </div>

      <div class="sync-view" data-view="code">
        <p class="sync-lead" data-i18n="sync.codeIntro"></p>
        <div class="sync-qr"></div>
        <p class="sync-code" dir="ltr" translate="no"></p>
        <p class="info-box sync-warn">
          <i data-lucide="triangle-alert" aria-hidden="true"></i>
          <span data-i18n="sync.warn"></span>
        </p>
        <div class="modal-footer">
          <button type="button" class="btn-secondary" data-action="copy">
            <i data-lucide="copy" aria-hidden="true"></i><span data-i18n="sync.copy"></span>
          </button>
          <button type="button" class="btn-main" data-action="done" data-i18n="sync.done"></button>
        </div>
      </div>

      <div class="sync-view" data-view="on">
        <div class="sync-state" role="status">
          <span class="sync-state-icon" aria-hidden="true">
            <i data-lucide="cloud-check" data-for="synced"></i>
            <i data-lucide="refresh-cw" data-for="syncing"></i>
            <i data-lucide="cloud-off" data-for="offline"></i>
            <i data-lucide="circle-alert" data-for="error"></i>
          </span>
          <span class="sync-state-text">
            <span class="sync-state-title"></span>
            <span class="sync-state-time"></span>
          </span>
          <button type="button" class="btn-secondary sync-retry" data-action="retry" data-i18n="sync.retry"></button>
        </div>
        <ul class="sync-facts">
          <li><i data-lucide="shield-check" aria-hidden="true"></i><span data-i18n="sync.factEncrypted"></span></li>
          <li><i data-lucide="eye" aria-hidden="true"></i><span data-i18n="sync.factAnyone"></span></li>
        </ul>
        <div class="sync-actions">
          <button type="button" class="btn-secondary" data-action="show">
            <i data-lucide="qr-code" aria-hidden="true"></i><span data-i18n="sync.showCode"></span>
          </button>
          <button type="button" class="btn-secondary" data-action="off">
            <i data-lucide="power" aria-hidden="true"></i><span data-i18n="sync.turnOff"></span>
          </button>
        </div>
      </div>

      <div class="sync-view" data-view="confirm-off">
        <p class="sync-lead" data-i18n="sync.offConfirm"></p>
        <div class="modal-footer">
          <button type="button" class="btn-secondary" data-action="back" data-i18n="sync.cancel"></button>
          <button type="button" class="btn-main" data-action="off-go" data-i18n="sync.turnOff"></button>
        </div>
      </div>
    </div>`;
  document.body.append(syncEl);
  syncDialog = syncEl.querySelector('.sync-dialog');
  translatePage();
  lucide.createIcons({ root: syncEl });

  syncEl.querySelector('.sync-close').addEventListener('click', () => closeSync());
  syncEl.addEventListener('click', (e) => {
    if (e.target === syncEl) closeSync();
  });
  syncEl.addEventListener('animationend', endLeave);
  syncDialog.addEventListener('click', (e) => {
    const button = e.target.closest('[data-action]');
    if (button && !button.disabled) syncAction(button.dataset.action);
  });
  const input = syncEl.querySelector('#sync-code-input');
  input.addEventListener('input', () => {
    syncJoinError = '';
    renderSyncDialog();
  });
  input.addEventListener('blur', () => {
    const read = syncReadCode(input.value);
    if (read.code) input.value = syncGroups(read.code);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      syncAction('join-go');
    }
  });
}

function showSyncView(view) {
  if (view !== 'join') stopSyncScan();
  syncView = view;
  syncJoinError = '';
  renderSyncDialog();
  const target = view === 'join' ? syncEl.querySelector('#sync-code-input')
    : syncEl.querySelector(`[data-view="${view}"] .btn-main`) || syncEl.querySelector(`[data-view="${view}"] [data-action]`);
  target?.focus();
}

function renderSyncDialog() {
  syncEl.querySelectorAll('.sync-view').forEach(el => { el.hidden = el.dataset.view !== syncView; });
  const view = syncEl.querySelector(`[data-view="${syncView}"]`);
  view.querySelectorAll('[data-action]').forEach(button => { button.disabled = syncBusy && button.dataset.action !== 'back'; });
  syncDialog.setAttribute('aria-busy', String(syncBusy));

  if (syncView === 'off') view.querySelector('.sync-error').textContent = syncJoinError ? t(`sync.problem.${syncJoinError}`) : '';
  if (syncView === 'join') {
    const error = view.querySelector('.sync-error');
    error.textContent = syncJoinError ? t(`sync.problem.${syncJoinError}`) : '';
    view.querySelector('#sync-code-input').setAttribute('aria-invalid', String(!!syncJoinError));
    view.querySelector('.sync-scan').hidden = !syncCanScan() || !!syncScan;
  }
  if (syncView === 'code') {
    const link = `${location.origin}${location.pathname}#sync=${syncGroups(syncShownCode)}`;
    const qr = view.querySelector('.sync-qr');
    if (qr.dataset.code !== syncShownCode || qr.dataset.lang !== currentLang) {
      qr.innerHTML = qrSvg(link, t('sync.qrLabel'));
      qr.dataset.code = syncShownCode;
      qr.dataset.lang = currentLang;
    }
    view.querySelector('.sync-code').textContent = syncGroups(syncShownCode);
  }
  if (syncView === 'on') {
    const state = syncState === 'off' ? 'syncing' : syncState;
    view.dataset.state = state;
    const last = Number(localStorage.getItem('syncLast'));
    view.querySelector('.sync-state-title').textContent = t(`sync.state.${state}`);
    view.querySelector('.sync-state-time').textContent = state === 'error' ? t(`sync.problem.${syncProblem || 'server'}`)
      : last ? t('sync.lastSync', { time: syncAgo(last) }) : t('sync.never');
    view.querySelector('.sync-retry').hidden = state !== 'error';
  }
}

async function syncAction(action) {
  if (action === 'join') return showSyncView('join');
  if (action === 'back') return showSyncView(syncIsOn() ? 'on' : 'off');
  if (action === 'done') return showSyncView('on');
  if (action === 'show') {
    syncShownCode = localStorage.getItem('syncCode');
    return showSyncView('code');
  }
  if (action === 'off') return showSyncView('confirm-off');
  if (action === 'retry') return runSync();
  if (action === 'scan') return startSyncScan();
  if (action === 'copy') {
    try {
      await navigator.clipboard.writeText(syncGroups(syncShownCode));
      showToast(() => t('sync.copied'));
    } catch {
      showToast(() => t('sync.copyFailed'));
    }
    return;
  }
  if (action === 'off-go') {
    turnOffSync();
    showSyncView('off');
    showToast(() => t('sync.toast.off'));
    return;
  }
  if (action === 'on') {
    syncBusy = true;
    syncJoinError = '';
    renderSyncDialog();
    try {
      syncShownCode = await turnOnSync();
      syncBusy = false;
      showSyncView('code');
    } catch (err) {
      syncBusy = false;
      syncJoinError = err.code || 'server';
      renderSyncDialog();
    }
    return;
  }
  if (action === 'join-go') {
    const input = syncEl.querySelector('#sync-code-input');
    const read = syncReadCode(input.value);
    if (read.error) {
      syncJoinError = input.value.trim() ? read.error : 'empty';
      renderSyncDialog();
      input.focus();
      return;
    }
    syncBusy = true;
    syncJoinError = '';
    renderSyncDialog();
    try {
      const added = await joinSync(read.code);
      syncBusy = false;
      input.value = '';
      showSyncView('on');
      showToast(() => added ? t('sync.toast.joined', { count: added }) : t('sync.toast.joinedNone'));
    } catch (err) {
      syncBusy = false;
      syncJoinError = err.code === 'unknown' ? 'wrongCode' : err.code || 'server';
      renderSyncDialog();
      input.focus();
    }
  }
}

// Scanning the QR code, where the browser can read one (BarcodeDetector)
async function startSyncScan() {
  const camera = syncEl.querySelector('.sync-camera');
  const video = camera.querySelector('video');
  try {
    const detector = new BarcodeDetector({ formats: ['qr_code'] });
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    syncScan = { stream, timer: null };
    video.srcObject = stream;
    camera.hidden = false;
    renderSyncDialog();
    await video.play();
    const look = async () => {
      if (!syncScan) return;
      try {
        const found = await detector.detect(video);
        const read = found.length ? syncReadCode(found[0].rawValue) : null;
        if (read && read.code) {
          syncEl.querySelector('#sync-code-input').value = syncGroups(read.code);
          stopSyncScan();
          syncAction('join-go');
          return;
        }
      } catch {}
      if (syncScan) syncScan.timer = setTimeout(look, 300);
    };
    look();
  } catch {
    stopSyncScan();
    syncJoinError = 'camera';
    renderSyncDialog();
  }
}

function stopSyncScan() {
  if (!syncScan) return;
  clearTimeout(syncScan.timer);
  syncScan.stream.getTracks().forEach(track => track.stop());
  syncScan = null;
  if (!syncEl) return;
  const camera = syncEl.querySelector('.sync-camera');
  camera.hidden = true;
  camera.querySelector('video').srcObject = null;
  renderSyncDialog();
}

// join: a code from a scanned link, to join with
function openSync(opener, join = '') {
  if (!syncEl) buildSync();
  syncOpener = opener;
  syncBusy = false;
  syncEl.classList.remove('leaving');
  syncEl.classList.add('active');
  window.addEventListener('keydown', syncKeydown, true);
  if (join && syncIsOn()) {
    showSyncView('on');
    if (localStorage.getItem('syncCode') !== join) showToast(() => t('sync.toast.alreadyOn'));
    return;
  }
  if (join) {
    syncEl.querySelector('#sync-code-input').value = syncGroups(join);
    showSyncView('join');
    return;
  }
  showSyncView(syncIsOn() ? 'on' : 'off');
}

function closeSync(returnFocus = true) {
  if (!syncEl || !syncEl.classList.contains('active')) return;
  stopSyncScan();
  window.removeEventListener('keydown', syncKeydown, true);
  syncEl.classList.remove('active');
  playLeave(syncEl);
  if (returnFocus) restoreFocus(syncOpener, btnMenu);
}

// Esc closes the dialog (not the side menu under it), Tab stays inside
function syncKeydown(e) {
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    closeSync();
  } else if (e.key === 'Tab') {
    trapTab(e, syncDialog);
  }
}

// Redrawn with the language
function renderSync() {
  renderSyncStatus();
}

// ── When to sync ──
// When the app opens, after each change, when back online, when the tab is
// shown again, and every few minutes while it is open

document.getElementById('btn-sync-retry').addEventListener('click', () => runSync());
window.addEventListener('online', () => runSync());
window.addEventListener('offline', () => { if (syncIsOn()) setSyncState('offline'); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && Date.now() - (Number(localStorage.getItem('syncLast')) || 0) > 30000) runSync();
});
setInterval(() => {
  if (document.visibilityState === 'visible') runSync();
  else renderSyncStatus();
}, SYNC_EVERY);
// The "2 minutes ago" text stays current
setInterval(() => { if (syncIsOn() && syncState === 'synced') renderSyncStatus(); }, 30000);
// Another tab turned sync on or off
window.addEventListener('storage', (e) => {
  if (e.key !== 'syncCode') return;
  syncKeysCache = null;
  if (e.newValue === null) setSyncState('off');
  else runSync();
});

renderSyncStatus();
runSync();
