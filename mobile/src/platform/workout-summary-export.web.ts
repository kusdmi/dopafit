import type { WorkoutSummaryExport } from '../data/workout-history';

export const exportWorkoutSummary: WorkoutSummaryExport = async ({ title, caption, lines }, current) => {
  const canvas = document.createElement('canvas');
  const width = 960;
  const margin = 60;
  canvas.width = width;
  canvas.height = 240 + lines.length * 52;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('workout-summary-export');
  context.fillStyle = '#111214';
  context.fillRect(0, 0, width, canvas.height);
  context.fillStyle = '#FF7003';
  context.font = '700 26px Manrope, sans-serif';
  context.fillText('DopaFit', margin, 64);
  context.fillStyle = '#F6F6F7';
  context.font = '700 42px Manrope, sans-serif';
  context.fillText(title, margin, 132, width - margin * 2);
  context.font = '400 26px Manrope, sans-serif';
  context.fillText(caption, margin, 182, width - margin * 2);
  for (const [index, line] of lines.entries()) {
    context.fillText(line, margin, 242 + index * 52, width - margin * 2);
  }
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => value ? resolve(value) : reject(new Error('workout-summary-export')), 'image/png'));
  if (!current()) return 'cancelled';
  const file = new File([blob], 'dopafit-workout.png', { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return 'shared'; }
    catch (error) { if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled'; }
  }
  if (!current()) return 'cancelled';
  const url = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.download = file.name;
  anchor.href = url;
  anchor.hidden = true;
  document.body.append(anchor);
  try { anchor.click(); } finally { anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1_000); }
  return 'saved';
};
