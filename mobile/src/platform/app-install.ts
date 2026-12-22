import type { InstallResult, InstallState } from '../data/account-settings';

const installed: InstallState = { platform: 'native', installed: true, canPrompt: false };
export const initialInstallSnapshot = () => installed;
export const installSnapshot = initialInstallSnapshot;
export function subscribeInstall(_listener: () => void): () => void { return () => {}; }
export async function promptAppInstall(): Promise<InstallResult> { return 'unavailable'; }
