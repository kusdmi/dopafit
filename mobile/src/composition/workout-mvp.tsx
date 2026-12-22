import { useEffect, useState } from 'react';
import { WorkoutSession } from '../features/workout-mvp/runtime';
import { Action, Card, Copy, Frame, Loading } from '../features/workout-mvp/ui';
import { CaptchaHost } from './captcha-host';
import { openPersonalWorkout } from './personal-workout';

export default function WorkoutMvp({ open = openPersonalWorkout }: { open?: typeof openPersonalWorkout }) {
  const [wiring, setWiring] = useState<Awaited<ReturnType<typeof openPersonalWorkout>>>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    let opened: typeof wiring;
    void open().then(async (value) => {
      if (!live) { await value.close(); return; }
      opened = value;
      setWiring(value);
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; void opened?.close().catch(() => undefined); };
  }, [attempt, open]);
  return wiring ? <><CaptchaHost /><WorkoutSession wiring={wiring} /></> : <Frame>
    {failed ? <Card><Copy kind="error">Не удалось открыть DopaFit. Попробуйте снова.</Copy>
      <Action label="Повторить" onPress={() => { setFailed(false); setAttempt((n) => n + 1); }} />
    </Card> : <Loading label="Подготавливаем тренировки…" />}
  </Frame>;
}
