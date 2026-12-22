// Loopback preview for the single-document export. Deployment smoke uses Caddy/Hono instead.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';

const root = resolve(process.argv[2] ?? 'dist');
const port = Number(process.argv[3] ?? 4188);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid loopback preview port');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.wasm': 'application/wasm' };

createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
    if (!['GET', 'HEAD'].includes(req.method) || /^\/api(?:\/|$)/.test(path) || path.includes('\\')) {
      res.writeHead(404).end('Not Found');
      return;
    }
    const wantsPage = req.headers.accept?.includes('text/html') && !path.replace(/\/$/, '').split('/').at(-1)?.includes('.')
      && !/^\/(?:assets|_expo|icons)(?:\/|$)/.test(path);
    const file = wantsPage || path === '/' ? resolve(root, 'index.html') : resolve(root, `.${path}`);
    if (!file.startsWith(`${root}${sep}`)) throw new Error('Not a static file');
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch { res.writeHead(404).end('Not Found'); }
}).listen(port, '127.0.0.1', () => console.log(`Expo preview: http://localhost:${port}`));
