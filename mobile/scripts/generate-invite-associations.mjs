import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

// Requires stable values from the signed releases, not Expo Go or debug builds.
const { expo } = JSON.parse(await readFile(new URL('../app.json', import.meta.url), 'utf8'));
const team = process.env.DOPAFIT_IOS_TEAM_ID;
const fingerprints = process.env.DOPAFIT_ANDROID_CERT_SHA256?.split(',').map((value) => value.trim().toUpperCase());
if (!process.argv[2] || !team || !/^[A-Z0-9]{10}$/.test(team) || !fingerprints?.length
    || fingerprints.some((value) => !/^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(value))) {
  throw new Error('Supply an output directory, DOPAFIT_IOS_TEAM_ID and DOPAFIT_ANDROID_CERT_SHA256 (comma-separated SHA-256 certificates).');
}
const directory = join(resolve(process.argv[2]), '.well-known');
await mkdir(directory, { recursive: true });
const write = (name, data) => writeFile(join(directory, name), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
await write('apple-app-site-association', {
  applinks: { details: [{ appIDs: [team + '.' + expo.ios.bundleIdentifier], components: [{ '/': '/invite/*' }] }] },
});
await write('assetlinks.json', [{ relation: ['delegate_permission/common.handle_all_urls'], target: {
  namespace: 'android_app', package_name: expo.android.package, sha256_cert_fingerprints: [...new Set(fingerprints)],
} }]);
