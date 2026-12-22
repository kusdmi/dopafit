import { createHash } from 'node:crypto';
import { readdir, readFile, access } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';

async function* files(root) {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else yield path;
  }
}
const diagnostic = /^(storage-diagnostics|workout-finish-test|programs-read-test|offline-workout-test)(?:[-.]|$)/;
const forbidden = /dopafitSyncTab|EXPO_PUBLIC_(?:WORKOUT_MVP|WORKOUT_TEST_API|PROGRAMS_TEST_API|OFFLINE_WORKOUT_TEST)|Local storage diagnostics|http:\/\/(?:127\.0\.0\.1|10\.0\.2\.2|localhost):8114/;

for (const directory of process.argv.slice(2).length ? process.argv.slice(2) : ['dist']) {
  const root = resolve(directory);
  let count = 0;
  for await (const path of files(root)) {
    if (diagnostic.test(basename(path))) throw new Error(`Diagnostic artifact: ${path}`);
    if (!['.html', '.js', '.json'].includes(extname(path))) continue;
    if (forbidden.test(await readFile(path, 'utf8'))) throw new Error(`Test code or loopback API in release: ${path}`);
    count++;
  }
  // Native JS exports have no HTML or worker. Web must ship the single Expo document.
  const web = await access(join(root, 'index.html')).then(() => true, () => false);
  if (web) {
    const html = await readFile(join(root, 'index.html'), 'utf8');
    if (!html.includes('lang="ru"') || !html.includes('href="/manifest.webmanifest"')) throw new Error('Incomplete SPA document');
    const worker = await readFile(join(root, 'sw.js'), 'utf8');
    const match = /^const SHELL = (.*);$/m.exec(worker);
    if (!match) throw new Error('Missing production shell catalog');
    const shell = JSON.parse(match[1]);
    if (shell.prefix !== 'dopafit-expo-shell-' || shell.entry !== '/index.html' || !shell.integrity[shell.entry]) {
      throw new Error('Not a release SPA shell');
    }
    for (const route of ['/', '/offline', '/invite', '/workout/home', '/workout/programs', '/workout/active', '/workout/workout-summary']) {
      if (!shell.routes.includes(route)) throw new Error(`Missing offline navigation: ${route}`);
    }
    const manifest = JSON.parse(await readFile(join(root, 'manifest.webmanifest'), 'utf8'));
    if (manifest.id !== '/' || manifest.start_url !== '/' || manifest.scope !== '/') throw new Error('Unexpected root PWA identity');
    for (const [path, expected] of Object.entries(shell.integrity)) {
      const body = await readFile(join(root, path.slice(1)));
      const hash = `sha256-${createHash('sha256').update(body).digest('base64')}`;
      if (hash !== expected) throw new Error(`Shell integrity mismatch: ${path}`);
    }
  }
  console.log(`Release artifacts OK: ${directory}, ${count} HTML/JS/JSON files${web ? ', exact offline shell integrity' : ''}`);
}
