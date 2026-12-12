// Lokalny serwer (npm start) — to samo API co na Netlify, dane w pliku data/rezerwacje.json.
import http from 'node:http';
import { existsSync, statSync, createReadStream } from 'node:fs';
import { join, extname, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { buildApi } from './lib/app.js';
import { fileStorage } from './lib/storage.js';

const ROOT = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3100);
if (!process.env.OWNER_PASSWORD || process.env.OWNER_PASSWORD.length < 8) {
  console.warn('Uwaga: brak OWNER_PASSWORD (min. 8 znaków) w .env — panel właściciela nie zadziała.');
}
const handle = buildApi(fileStorage(process.env.DATA_FILE || join(ROOT, 'data/rezerwacje.json')));

const PUBLIC = join(ROOT, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const PAGES = { '/': 'index.html', '/rezerwacja': 'index.html', '/panel': 'panel.html' };

function serveStatic(res, pathname) {
  const rel = PAGES[pathname.replace(/\/$/, '') || '/'] || pathname;
  const file = normalize(join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC) || !existsSync(file) || !statSync(file).isFile()) return false;
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
  createReadStream(file).pipe(res);
  return true;
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) {
      const hasBody = !['GET', 'HEAD'].includes(req.method);
      const request = new Request(url, {
        method: req.method,
        headers: req.headers,
        body: hasBody ? Readable.toWeb(req) : undefined,
        duplex: hasBody ? 'half' : undefined,
      });
      const response = await handle(request);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    if (req.method === 'GET' && serveStatic(res, url.pathname)) return;
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Nie znaleziono');
  } catch (e) {
    console.error(e);
    res.writeHead(500);
    res.end('Błąd serwera');
  }
}).listen(PORT, () => {
  console.log(`Rezerwacje:  http://localhost:${PORT}/`);
  console.log(`Panel:       http://localhost:${PORT}/panel`);
});
