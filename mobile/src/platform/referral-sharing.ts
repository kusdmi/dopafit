import * as Clipboard from 'expo-clipboard';
import qrcode from 'qrcode-generator';

export const copy = (value: string) => Clipboard.setStringAsync(value);

export function referralQr(link: string) {
  try {
    const url = new URL(link);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
    const matrix = qrcode(0, 'M');
    matrix.addData(url.href);
    matrix.make();
    const count = matrix.getModuleCount();
    let path = '';
    for (let y = 0; y < count; y++) {
      for (let x = 0; x < count; x++) if (matrix.isDark(y, x)) path += `M${x} ${y}h1v1h-1z`;
    }
    return { path, count };
  } catch { return; }
}
