// Web/default entry point. Metro substitutes index.native.ts on iOS and Android.
export { openIndexedDbStorage as openLocalStorage, openExistingLocalStorage } from './indexed-db';
