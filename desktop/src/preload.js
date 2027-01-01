// The only bridge between the page and the desktop app, and only on the
// app's own pages (main.js passes their address). The page never gets
// Electron itself, just these calls, and main.js checks who sent each one.
const { contextBridge, ipcRenderer } = require('electron');

const flag = process.argv.find(arg => arg.startsWith('--awwal-scope='));
const scope = flag ? flag.slice('--awwal-scope='.length) : '';

// A listener for messages from the app; returns a function that removes it
function listen(channel, callback) {
  const handler = (event, data) => callback(data);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

if (scope && location.href.startsWith(scope)) {
  contextBridge.exposeInMainWorld('awwalDesktop', {
    // The page is ready; its language names the tray menu
    hello: lang => ipcRenderer.send('awwal:hello', { lang: String(lang) }),
    // { id, title, body, complete, snooze }: a Windows notification
    notify: reminder => ipcRenderer.invoke('awwal:notify', reminder),
    closeReminder: id => ipcRenderer.send('awwal:close-reminder', String(id)),
    // When the next reminder comes (ms since 1970), 0 for none
    wakeAt: at => ipcRenderer.send('awwal:wake-at', Number(at) || 0),
    // { at, title, body }: Send a test reminder
    testReminder: test => ipcRenderer.invoke('awwal:test', test),
    openNotificationSettings: () => ipcRenderer.send('awwal:notification-settings'),
    // { type: open | complete | snooze, id } from a notification
    onReminder: callback => listen('awwal:reminder', callback),
    // reminder (one is due), resume (after sleep) or tray (time to pull)
    onWake: callback => listen('awwal:wake', callback),
    // new-task (the tray menu)
    onCommand: callback => listen('awwal:command', callback),
  });
}
