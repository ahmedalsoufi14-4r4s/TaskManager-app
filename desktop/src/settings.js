// A few values kept between runs in settings.json (user data folder):
// the window's size and place, the app's language, and whether the tray
// notice was shown. Written a moment after a change.
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

let file = null;
let values = {};
let timer = null;

function load() {
  file = path.join(app.getPath('userData'), 'settings.json');
  try {
    values = JSON.parse(fs.readFileSync(file, 'utf8')) || {};
  } catch {
    values = {};
  }
}

function get(key, fallback) {
  return key in values ? values[key] : fallback;
}

function set(key, value) {
  values[key] = value;
  clearTimeout(timer);
  timer = setTimeout(save, 500);
}

function save() {
  clearTimeout(timer);
  if (!file) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(values, null, 2));
  } catch {}
}

module.exports = { load, get, set, save };
