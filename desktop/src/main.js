// Awwal for Windows. The window shows the web app from its own address, so
// web updates arrive without a new package. Closing the window hides it to
// the tray, where the page keeps running so reminders keep coming (as
// Windows notifications, notify.js); Quit in the tray menu ends it.
const { app, BrowserWindow, Menu, Tray, ipcMain, shell, session, screen, powerMonitor, nativeTheme } = require('electron');
const path = require('path');
const settings = require('./settings');
const notify = require('./notify');
const { getStartup, setStartup, startedAtLogin } = require('./startup');
const { texts } = require('./texts');

const APP_URL = 'https://ahmedalsoufi14-4r4s.github.io/TaskManager-app/';
// Tests point the app at a local copy, with their own data folder and a
// faster tray pace. A packaged app never reads these.
const TEST = !app.isPackaged && process.env.AWWAL_TEST === '1';
const START_URL = (TEST && process.env.AWWAL_URL) || APP_URL;
const SCOPE = new URL('./', START_URL);
const APP_ID = 'com.ahmedalsoufi.awwal';
// Fixed, so notification buttons and clicks reach the app after a restart
// too (the Store package names the same one in its manifest)
const TOAST_ACTIVATOR = '{2D864AF9-8518-47D0-AD26-57C547BB001C}';
// In the tray with sync on, changes from other devices are pulled this
// often (the Worker counts every pull, see the README)
const TRAY_PULL = (TEST && Number(process.env.AWWAL_TRAY_PULL_MS)) || 5 * 60 * 1000;
const ASSETS = path.join(__dirname, '..', 'assets');

if (TEST && process.env.AWWAL_USER_DATA) app.setPath('userData', process.env.AWWAL_USER_DATA);
// A closed console (the app started from a script that has ended) must
// not turn a warning into an error box
for (const stream of [process.stdout, process.stderr]) stream?.on?.('error', () => {});
app.enableSandbox();
app.setToastActivatorCLSID?.(TOAST_ACTIVATOR);

let win = null;
let tray = null;
let trayMenu = null;
let quitting = false;
let pageReady = false;
let pendingCommand = null;
let startup = { on: false, blocked: false };

// Only the app's own pages: same origin and under /TaskManager-app/
function isOurs(url) {
  try {
    const u = new URL(url);
    return u.origin === SCOPE.origin && (u.pathname + '/').startsWith(SCOPE.pathname);
  } catch {
    return false;
  }
}

// Other links open in the default browser (web and mail only)
function openOutside(url) {
  try {
    if (['https:', 'http:', 'mailto:'].includes(new URL(url).protocol)) shell.openExternal(url);
  } catch {}
}

const lang = () => settings.get('lang', app.getPreferredSystemLanguages().some(l => l.startsWith('ar')) ? 'ar' : 'en');

// ── Security ──
// Every page (the window, anything it tries to open) may only navigate
// within the app's address; new windows open outside.
app.on('web-contents-created', (event, contents) => {
  contents.on('will-attach-webview', e => e.preventDefault());
  contents.on('will-navigate', (e, url) => {
    if (isOurs(url)) return;
    e.preventDefault();
    openOutside(url);
  });
  contents.on('will-redirect', (e, url) => {
    if (!isOurs(url)) e.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: 'deny' };
  });
});

// Notifications, microphone (voice input), camera (sync QR) and the
// clipboard (copy the sync code), for the app's own pages only
const ALLOWED = new Set(['notifications', 'media', 'clipboard-read', 'clipboard-sanitized-write']);

function secureSession(ses) {
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    const url = details.requestingUrl || contents.getURL();
    if (!ALLOWED.has(permission) || !isOurs(url)) return callback(false);
    if (permission === 'media') return callback((details.mediaTypes || []).every(type => type === 'audio' || type === 'video'));
    callback(true);
  });
  ses.setPermissionCheckHandler((contents, permission, origin, details) => {
    const url = details.requestingUrl || contents?.getURL() || origin;
    return ALLOWED.has(permission) && isOurs(url);
  });
  ses.setDevicePermissionHandler(() => false);
  // Tests save downloads (backups) to their folder; the app asks where
  if (TEST && process.env.AWWAL_DOWNLOADS) {
    ses.on('will-download', (e, item) => item.setSavePath(path.join(process.env.AWWAL_DOWNLOADS, item.getFilename())));
  }
}

// Messages only from the app's own page in the window's main frame
function fromApp(event) {
  const frame = event.senderFrame;
  return !!win && !win.isDestroyed() && event.sender === win.webContents && !!frame && frame === win.webContents.mainFrame && isOurs(frame.url);
}

function send(channel, data) {
  if (win && !win.isDestroyed() && isOurs(win.webContents.getURL())) win.webContents.send(channel, data);
}

// ── Window ──

// The saved size and place, if it is still on a screen
function savedBounds() {
  const saved = settings.get('window', null);
  const fits = saved && screen.getAllDisplays().some(({ workArea: a }) =>
    saved.x < a.x + a.width - 80 && saved.x + saved.width > a.x + 80 && saved.y >= a.y - 10 && saved.y < a.y + a.height - 80);
  return fits ? { x: saved.x, y: saved.y, width: saved.width, height: saved.height } : { width: 1200, height: 820 };
}

function rememberBounds() {
  // A hidden window can say it is maximized when it is not
  if (!win || win.isDestroyed() || win.isMinimized() || !win.isVisible()) return;
  settings.set('window', { ...win.getNormalBounds(), maximized: win.isMaximized() });
}

function createWindow(visible) {
  win = new BrowserWindow({
    ...savedBounds(),
    minWidth: 380,
    minHeight: 560,
    show: false,
    title: 'Awwal',
    icon: path.join(ASSETS, 'icon.ico'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#100d1c' : '#f7f6fb',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      navigateOnDragDrop: false,
      spellcheck: false,
      additionalArguments: [`--awwal-scope=${SCOPE.href}`],
    },
  });
  if (visible) win.once('ready-to-show', showWindow);

  let boundsTimer = null;
  const later = () => {
    clearTimeout(boundsTimer);
    boundsTimer = setTimeout(rememberBounds, 400);
  };
  ['resize', 'move', 'maximize', 'unmaximize'].forEach(name => win.on(name, later));

  // Closing hides to the tray; the first time, a notice says so
  win.on('close', (e) => {
    rememberBounds();
    if (quitting) return;
    e.preventDefault();
    win.hide();
    if (!settings.get('trayNotice', false)) {
      settings.set('trayNotice', true);
      const t = texts(lang());
      notify.showNotice('awwal-tray', t.trayTitle, t.trayBody);
    }
  });

  const contents = win.webContents;
  // The first start without a connection (the service worker serves the
  // app offline after that): a page with Retry
  contents.on('did-fail-load', (e, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === -3 || !isOurs(url)) return;
    showOffline();
  });
  contents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) pageReady = false;
  });
  contents.on('render-process-gone', (e, details) => {
    if (details.reason !== 'clean-exit' && !quitting) setTimeout(() => win && !win.isDestroyed() && win.loadURL(START_URL), 1000);
  });
  contents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const key = input.key.toLowerCase();
    const reload = key === 'f5' || (input.control && key === 'r');
    if (reload) {
      e.preventDefault();
      if (isOurs(contents.getURL())) contents.reload();
      else win.loadURL(START_URL);
    } else if (input.control && ['=', '+', '-', '0'].includes(key)) {
      e.preventDefault();
      const level = contents.getZoomLevel();
      contents.setZoomLevel(key === '0' ? 0 : Math.max(-3, Math.min(4, level + (key === '-' ? -0.5 : 0.5))));
    } else if (!app.isPackaged && input.control && input.shift && key === 'i') {
      contents.toggleDevTools();
    }
  });
  win.loadURL(START_URL);
}

function showOffline() {
  pageReady = false;
  win.loadFile(path.join(__dirname, 'offline.html'), { query: { lang: lang(), url: START_URL } });
}

function showWindow() {
  if (!win || win.isDestroyed()) return;
  const saved = settings.get('window', null);
  if (!win.isVisible() && saved?.maximized) win.maximize();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// A command for the page, sent once it is ready
function command(name) {
  showWindow();
  if (pageReady) send('awwal:command', name);
  else pendingCommand = name;
}

// ── Tray ──

function buildTrayMenu() {
  const t = texts(lang());
  trayMenu = Menu.buildFromTemplate([
    { id: 'open', label: t.open, click: showWindow },
    { id: 'new', label: t.newTask, click: () => command('new-task') },
    { type: 'separator' },
    {
      id: 'startup', label: t.startup, type: 'checkbox', checked: startup.on,
      click: async (item) => {
        startup = await setStartup(item.checked);
        buildTrayMenu();
      },
    },
    { type: 'separator' },
    { id: 'quit', label: t.quit, click: quit },
  ]);
  tray.setContextMenu(trayMenu);
  tray.setToolTip(t.tooltip);
}

function createTray() {
  tray = new Tray(path.join(ASSETS, 'tray.ico'));
  tray.on('click', showWindow);
  buildTrayMenu();
}

function quit() {
  quitting = true;
  settings.save();
  app.quit();
}

// ── Messages from the page (preload.js) ──

ipcMain.on('awwal:hello', (event, data) => {
  if (!fromApp(event)) return;
  pageReady = true;
  const next = data && (data.lang === 'ar' || data.lang === 'en') ? data.lang : null;
  if (next && next !== settings.get('lang')) {
    settings.set('lang', next);
    buildTrayMenu();
  }
  if (pendingCommand) {
    send('awwal:command', pendingCommand);
    pendingCommand = null;
  }
});
ipcMain.handle('awwal:notify', (event, data) => fromApp(event) && !!data && typeof data === 'object' && notify.showReminder(data));
ipcMain.on('awwal:close-reminder', (event, id) => {
  if (fromApp(event) && typeof id === 'string') notify.closeReminder(id);
});
ipcMain.on('awwal:wake-at', (event, at) => {
  if (fromApp(event)) notify.wakeAt(Number(at));
});
ipcMain.handle('awwal:test', (event, data) => fromApp(event) && !!data && typeof data === 'object' && notify.scheduleTest(data));
ipcMain.on('awwal:notification-settings', (event) => {
  if (fromApp(event)) shell.openExternal('ms-settings:notifications');
});

// ── Start ──

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // A second start (Start menu, taskbar) shows the running app
  app.on('second-instance', (event, argv) => {
    if (!startedAtLogin(argv)) showWindow();
  });

  app.whenReady().then(() => {
    settings.load();
    // The Store package has its own identity for notifications
    if (!process.windowsStore) app.setAppUserModelId(TEST ? process.execPath : APP_ID);
    Menu.setApplicationMenu(null);
    secureSession(session.defaultSession);
    notify.setup({ send, reveal: showWindow });
    createTray();
    // Started with Windows: in the tray only
    createWindow(!startedAtLogin(process.argv));
    getStartup().then(state => {
      startup = state;
      buildTrayMenu();
    });

    // After sleep or unlocking: reminders that came due meanwhile, at once
    const wake = () => {
      notify.armWake();
      send('awwal:wake', 'resume');
    };
    powerMonitor.on('resume', wake);
    powerMonitor.on('unlock-screen', wake);
    // In the tray: other devices' changes every few minutes (the page
    // pulls only when sync is on and it is hidden)
    setInterval(() => {
      if (win && !win.isDestroyed() && !(win.isVisible() && !win.isMinimized())) send('awwal:wake', 'tray');
    }, TRAY_PULL);

    if (TEST) {
      global.__awwal = {
        get win() { return win; },
        get tray() { return tray; },
        get trayMenu() { return trayMenu; },
        get pageReady() { return pageReady; },
        notify, settings, getStartup, setStartup, showOffline, TRAY_PULL, START_URL,
      };
    }
  });

  app.on('before-quit', () => {
    quitting = true;
    settings.save();
  });
  // The app lives in the tray; only Quit ends it
  app.on('window-all-closed', () => {
    if (quitting) app.quit();
  });
}
