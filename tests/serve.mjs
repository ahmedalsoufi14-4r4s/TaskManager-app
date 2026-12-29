// Serves the repo under /TaskManager-app/ like GitHub Pages does
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PREFIX = '/TaskManager-app/';
const PORT = Number(process.argv[2] || 8765);
const TYPES = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain',
  '.json': 'application/json', '.md': 'text/markdown',
};

http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/TaskManager-app') { res.writeHead(301, { Location: PREFIX }); return res.end(); }
  if (!url.startsWith(PREFIX)) { res.writeHead(404); return res.end('not found'); }
  let file = path.join(ROOT, url.slice(PREFIX.length));
  if (!file.startsWith(path.normalize(ROOT))) { res.writeHead(403); return res.end(); }
  if (url.endsWith('/')) file = path.join(file, 'index.html');
  // Test hook: the stand-in smart search worker (written by lib.mjs)
  if (url === PREFIX + 'semantic-worker-mock.js') file = path.join(ROOT, 'tests', 'out', 'semantic-worker-mock.js');
  // Test hook: serve a different sw.js to simulate a new deployment
  // (one file per port, so a run on another port is never affected)
  const override = `sw-override-${PORT}.js`;
  if (url === PREFIX + 'sw.js' && fs.existsSync(override)) file = override;
  if (process.env.LOG) console.log(req.method, url);
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}).listen(PORT, () => console.log(`serving on http://localhost:${PORT}${PREFIX}`));
