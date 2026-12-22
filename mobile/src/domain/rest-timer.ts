export const restDurationMs = 60_000;
export type RestTimer = { readonly kind: 'running'; readonly deadline: number; readonly startedAt?: number }
  | { readonly kind: 'paused'; readonly remainingMs: number };
export type RestTimerAction = 'start' | 'pause' | 'reset';

export function restRemaining(timer: RestTimer | undefined, now: number) {
  if (!timer) return restDurationMs;
  if (timer.kind === 'paused') return timer.remainingMs;
  // A clock before the current run cannot give a trustworthy remainder.
  // Fail closed instead of waiting for the clock to catch up to the deadline.
  // Infer the earliest possible start for preview drafts with only a deadline.
  if (now < (timer.startedAt ?? timer.deadline - restDurationMs)) return 0;
  return Math.max(0, timer.deadline - now);
}

export function nextRestTimer(timer: RestTimer | undefined, action: RestTimerAction, now: number): RestTimer | undefined {
  if (!Number.isSafeInteger(now) || now < 0 || now > Number.MAX_SAFE_INTEGER - restDurationMs) throw new Error('invalid-timer');
  const remainingMs = restRemaining(timer, now);
  switch (action) {
    case 'reset': return undefined;
    case 'pause': return timer?.kind === 'running' ? { kind: 'paused', remainingMs } : timer;
    case 'start': return timer?.kind === 'running' && remainingMs ? timer
      : { kind: 'running', startedAt: now, deadline: now + (remainingMs || restDurationMs) };
    default: throw new Error('invalid-timer');
  }
}
