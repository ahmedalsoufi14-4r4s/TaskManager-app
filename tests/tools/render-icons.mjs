// Makes icons/icon-192.png and icon-512.png from icon.svg. Run: node tools/render-icons.mjs
import { chromium } from 'playwright-core';
import fs from 'fs';
import { REPO } from '../lib.mjs';
const svg = fs.readFileSync(REPO + 'tests/tools/icon.svg', 'utf8');
const b = await chromium.launch({ channel: 'chrome' });
for (const size of [192, 512]) {
  const p = await b.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  await p.setContent(`<html><body style="margin:0">${svg.replace('width="512" height="512"', `width="${size}" height="${size}"`)}</body></html>`);
  await p.screenshot({ path: `${REPO}icons/icon-${size}.png`, clip: { x: 0, y: 0, width: size, height: size } });
  await p.close();
}
await b.close();
