import { resolve } from 'node:path';
import { preparePwa } from './prepare-pwa.mjs';

// Only invoked by the isolated local diagnostic preview, never by export:web.
await preparePwa(resolve(process.argv[2] ?? '.expo/auth-offline-preview'), { diagnostic: true });
