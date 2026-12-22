import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const workerSource = new URL('../src/platform/pwa/worker.js', import.meta.url);
const registrationSource = new URL('../src/platform/pwa/register.js', import.meta.url);
const digest = (body) => createHash('sha256').update(body).digest('base64');

async function listFiles(out, directory) {
  return (await Promise.all((await readdir(join(out, directory), { withFileTypes: true })).map((entry) => {
    const path = `${directory}/${entry.name}`;
    return entry.isDirectory() ? listFiles(out, path) : [path];
  }))).flat().sort();
}

export async function preparePwa(out, { diagnostic = false } = {}) {
  // The release uses a single document at an exact URL. Cache installation does
  // not depend on ingress treating a non-navigation request as a SPA fallback.
  const entry = diagnostic ? undefined : '/index.html';
  const productPages = diagnostic
    ? (await listFiles(out, 'workout')).filter((file) => file.endsWith('.html') && !file.includes('['))
    : (await listFiles(fileURLToPath(new URL('../app/', import.meta.url)), 'workout'))
      .map((file) => file.replace(/\/\([a-z-]+\)(?=\/)/g, ''))
      .filter((file) => /^workout\/[a-z-]+\.tsx$/.test(file)).map((file) => file.replace(/\.tsx$/, '.html'));
  const workoutRoutes = Object.fromEntries(productPages.map((file) => [`/${file.slice(0, -5)}`, file]));
  const pages = diagnostic ? { '/': 'index.html', '/offline': 'offline.html', ...workoutRoutes,
    '/workout-finish-test': 'workout-finish-test.html', '/programs-read-test': 'programs-read-test.html',
    '/offline-workout-test': 'offline-workout-test.html' } : { [entry]: 'index.html' };
  const routes = diagnostic ? Object.keys(pages) : ['/', '/offline', '/invite', ...Object.keys(workoutRoutes)];
  const prefix = diagnostic ? 'dopafit-dev-auth-shell-' : 'dopafit-expo-shell-';
  const worker = diagnostic ? '/auth-preview-worker.js' : '/sw.js';
  const register = diagnostic ? '/auth-preview-register.js' : '/pwa-register.js';
  const tag = `<script src="${register}" defer></script>`;
  const registration = `const SHELL = ${JSON.stringify({ worker })};
`
    + (diagnostic ? 'if (["localhost", "127.0.0.1"].includes(location.hostname)) {\n' : '')
    + await readFile(registrationSource, 'utf8') + (diagnostic ? '}\n' : '');
  const files = new Map([[register, registration]]);
  if (!diagnostic) files.set('/manifest.webmanifest', await readFile(join(out, 'manifest.json')));
  const runtime = new Set();
  const integrity = {};
  for (const [route, file] of Object.entries(pages)) {
    const html = await readFile(join(out, file), 'utf8');
    if (html.includes(tag) || !html.includes('</body>')) throw new Error(`Expected fresh Expo HTML: ${file}`);
    const linked = [...html.matchAll(/\b(?:src|href)="(\/_expo\/static\/[\w./-]+\.(?:js|css|woff2|wasm))"/g)].map((match) => match[1]);
    if (!linked.some((path) => path.endsWith('.js'))) throw new Error(`Expo runtime not linked: ${file}`);
    for (const path of linked) runtime.add(path);
    const document = diagnostic ? html : html.replace(/(<html\b[^>]*\blang=")[^"]+("[^>]*>)/, '$1ru$2').replace('</head>',
      '<meta name="color-scheme" content="light dark" />'
      + '<link rel="manifest" href="/manifest.webmanifest" />'
      + '<link rel="apple-touch-icon" href="/icons/icon-192.png" /></head>');
    if (!diagnostic && document === html) throw new Error('Expected fresh Expo SPA document');
    const page = document.replace('</body>', `${tag}</body>`);
    files.set(file, page);
    integrity[route] = `sha256-${digest(page)}`;
  }
  // Metro may load chunks and bundled fonts/images not linked from each HTML.
  for (const file of await listFiles(out, '_expo/static')) {
    if (!/^_expo\/static\/js\/(?:ios|android)\//.test(file) && /\.(?:js|css|woff2|wasm)$/.test(file)) runtime.add(`/${file}`);
  }
  for (const file of await listFiles(out, 'assets')) runtime.add(`/${file}`);
  const assets = [...runtime, '/favicon.ico', '/manifest.json', '/icons/icon-192.png', '/icons/icon-512.png', register,
    ...(!diagnostic ? ['/manifest.webmanifest'] : [])].sort();
  for (const path of assets) {
    integrity[path] = `sha256-${digest(files.get(path) ?? await readFile(join(out, path)))}`;
  }
  const source = await readFile(workerSource, 'utf8');
  const catalog = { prefix, routes, entry, assets, integrity };
  const version = createHash('sha256').update(JSON.stringify(catalog)).update(source).digest('hex');
  for (const [file, body] of files) await writeFile(join(out, file), body);
  // Publish last. The host must serve the same bytes (no HTML rewriting).
  await writeFile(join(out, worker), `const SHELL = ${JSON.stringify({ ...catalog, version })};
${source}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await preparePwa(resolve(process.argv[2] ?? 'dist'));
}
