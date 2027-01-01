// Makes the desktop app's icons from icon.svg (the web app's icon):
//   desktop/build/appx/*.png   every Store package logo, at every scale and
//                              target size Windows asks for
//   desktop/build/icon.ico     the app and installer icon
//   desktop/assets/tray.ico    the tray icon; icon.ico, icon-256.png the
//                              window and notification icons
//   ../Awwal-store-listing/store-logos   optional Partner Center logos
// Run: node tools/render-desktop-icons.mjs
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';
import { REPO } from '../lib.mjs';

const svg = fs.readFileSync(REPO + 'tests/tools/icon.svg', 'utf8');
const inner = svg.slice(svg.indexOf('>') + 1, svg.lastIndexOf('</svg>'));
const APPX = REPO + 'desktop/build/appx';
const ASSETS = REPO + 'desktop/assets';
const LISTING = path.resolve(REPO, '..', 'Awwal-store-listing', 'store-logos');
fs.rmSync(APPX, { recursive: true, force: true });
[APPX, ASSETS, LISTING].forEach(dir => fs.mkdirSync(dir, { recursive: true }));

// The icon, square, optionally with rounded corners (taskbar, tray, files)
const square = (round = false) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  ${round ? '<defs><clipPath id="r"><rect width="512" height="512" rx="112" /></clipPath></defs><g clip-path="url(#r)">' : '<g>'}${inner}</g></svg>`;

// A wide tile: the same background and waves across the width, the card in
// the middle
function wide(w, h) {
  const W = 512 * w / h;
  const pad = (W - 512) / 2;
  const waves = y => `M-768 ${y} Q-640 ${y - 40} -512 ${y} T-256 ${y} T0 ${y} T256 ${y} T512 ${y} T768 ${y} T1024 ${y} T1280 ${y} V512 H-768Z`;
  const body = inner
    .replace('<rect width="512" height="512" fill="#2e1f6b" />', `<rect x="${-pad}" width="${W}" height="512" fill="#2e1f6b" />`)
    .replace(/<path d="M0 392[^"]*"/, `<path d="${waves(392)}"`)
    .replace(/<path d="M0 432[^"]*"/, `<path d="${waves(432).replace(/-40/g, '-28')}"`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-pad} 0 ${W} 512">${body}</svg>`;
}

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ deviceScaleFactor: 1 });

async function render(markup, width, height = width) {
  await page.setViewportSize({ width, height });
  await page.setContent(`<html><body style="margin:0;background:transparent">${markup.replace('<svg ', `<svg width="${width}" height="${height}" `)}</body></html>`);
  return page.screenshot({ clip: { x: 0, y: 0, width, height }, omitBackground: true });
}

const SCALES = [100, 125, 150, 200, 400];
const at = (base, scale) => Math.round(base * scale / 100);

// Tiles and logos: [name, width, height, markup]
const logos = [
  ['StoreLogo', 50, 50, square()],
  ['Square44x44Logo', 44, 44, square()],
  ['Square150x150Logo', 150, 150, square()],
  ['SmallTile', 71, 71, square()],
  ['LargeTile', 310, 310, square()],
  ['Wide310x150Logo', 310, 150, null],
];
for (const [name, w, h, markup] of logos) {
  for (const scale of SCALES) {
    const W = at(w, scale), H = at(h, scale);
    fs.writeFileSync(`${APPX}/${name}.scale-${scale}.png`, await render(markup || wide(W, H), W, H));
  }
}
// The taskbar, Start list and file icons: exact pixel sizes, plated and not
for (const size of [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 256]) {
  fs.writeFileSync(`${APPX}/Square44x44Logo.targetsize-${size}.png`, await render(square(), size));
  const round = await render(square(true), size);
  fs.writeFileSync(`${APPX}/Square44x44Logo.targetsize-${size}_altform-unplated.png`, round);
  fs.writeFileSync(`${APPX}/Square44x44Logo.targetsize-${size}_altform-lightunplated.png`, round);
}

// An .ico holding PNGs (Windows Vista and later)
function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, png }, i) => {
    const entry = 6 + 16 * i;
    header.writeUInt8(size >= 256 ? 0 : size, entry);
    header.writeUInt8(size >= 256 ? 0 : size, entry + 1);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(png.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map(image => image.png)]);
}
// Rendered one at a time (one page)
async function sequential(sizes) {
  const list = [];
  for (const size of sizes) list.push({ size, png: await render(square(true), size) });
  return ico(list);
}
const appIco = await sequential([16, 20, 24, 32, 40, 48, 64, 128, 256]);
fs.writeFileSync(REPO + 'desktop/build/icon.ico', appIco);
fs.writeFileSync(`${ASSETS}/icon.ico`, appIco);
fs.writeFileSync(`${ASSETS}/tray.ico`, await sequential([16, 20, 24, 32, 40, 48]));
fs.writeFileSync(`${ASSETS}/icon-256.png`, await render(square(true), 256));

// Partner Center's optional Store logos (1:1, 300 and 1080)
fs.writeFileSync(`${LISTING}/store-logo-300.png`, await render(square(), 300));
fs.writeFileSync(`${LISTING}/box-art-1080.png`, await render(square(), 1080));

await browser.close();
console.log(`${fs.readdirSync(APPX).length} Store assets, icons and Store logos written`);
