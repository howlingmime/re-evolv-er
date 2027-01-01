// Zero-dependency static server for local development.
// Usage: node serve.js  (PORT env var optional, default 5173)
// Listens on 127.0.0.1 only; set HOST (e.g. 0.0.0.0) to reach it from elsewhere.
import http from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream';

const ROOT = resolve(process.cwd());
// a filesystem root already ends in the separator
const INSIDE = ROOT.endsWith(sep) ? ROOT : ROOT + sep;
const PORT = Number(process.env.PORT) || 5173;
const HOST = process.env.HOST || '127.0.0.1';
// Say localhost where it works: saved progress belongs to that origin.
const SHOWN = ['127.0.0.1', '0.0.0.0', '::'].includes(HOST) ? 'localhost'
  : HOST.includes(':') ? `[${HOST}]` : HOST;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

http.createServer((req, res) => {
  let url, path;
  try {
    url = new URL(req.url, 'http://x');
    path = decodeURIComponent(url.pathname);
  } catch { res.writeHead(400); return res.end('Bad request'); }
  if (path.endsWith('/')) path += 'index.html';
  const file = normalize(join(ROOT, path));
  if (file !== ROOT && !file.startsWith(INSIDE)) { res.writeHead(403); return res.end('Forbidden'); }
  let st;
  try { st = statSync(file); } catch { res.writeHead(404); return res.end('Not found'); }
  if (st.isDirectory()) {
    // Redirect with the still-encoded path: a decoded one can hold characters a
    // header rejects, and a leading // would send the browser to another host.
    res.writeHead(302, { Location: url.pathname.replace(/^\/+/, '/') + '/' });
    return res.end();
  }
  res.writeHead(200, {
    'Content-Type': MIME[extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': st.size,
    'Cache-Control': 'no-store',
  });
  // A file that can't be read drops this response, not the server.
  pipeline(createReadStream(file), res, () => {});
}).listen(PORT, HOST, () => {
  console.log(`Re-Evolver dev server: http://${SHOWN}:${PORT}/  (Ctrl+C to stop)`);
});
