import { useEffect, useRef, useState } from 'react';
import { Keyboard, View } from 'react-native';
import type { OnboardingProfile } from '../../data/account';
import type { Session } from '../../data/session';
import { AccessChoices, AccessForm, AccessNotice } from './access-ui';
import { Action, Copy, Field, styles, useScrollToTop } from './ui';

function isoDate(value: string) {
  const parts = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(value);
  return parts ? [parts[3], parts[2], parts[1]].join('-') : value;
}

function birthDateIsValid(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return false;
  const now = new Date();
  const bound = (age: number) => Date.UTC(now.getUTCFullYear() - age, now.getUTCMonth(), now.getUTCDate());
  return date.getTime() >= bound(120) && date.getTime() <= bound(10);
}
function number(value: string) {
  return /^\d+(?:[.,]\d+)?$/.test(value.trim()) ? Number(value.trim().replace(',', '.')) : NaN;
}

export function Onboarding({ session, profile, canSend, canCheck, uncertain, back }: {
  session: Session; profile: OnboardingProfile; canSend: boolean; canCheck: boolean; uncertain: boolean; back(): void;
}) {
  const [gender, setGender] = useState(profile.gender);
  const [birthDate, setBirthDate] = useState(profile.birth_date ?? '');
  const [weight, setWeight] = useState('');
  const [height, setHeight] = useState('');
  const [clients, setClients] = useState(profile.clients_per_month?.toString() ?? '');
  const [trainerStep, setTrainerStep] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const locked = useRef(false);
  const scrollToTop = useScrollToTop();
  useEffect(() => { scrollToTop(); }, [trainerStep, scrollToTop]);
  const trainer = profile.role === 'trainer';
  const kg = number(weight);
  const cm = number(height);
  const count = trainer && clients.trim() ? number(clients) : null;
  const parsedDate = isoDate(birthDate);
  const valid = gender && birthDateIsValid(parsedDate) && kg >= 20 && kg <= 300 && cm >= 100 && cm <= 250;
  const validCount = count === null || Number.isInteger(count) && count >= 0 && count <= 1000;

  async function run(task: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true; setBusy(true); setError(undefined); Keyboard.dismiss();
    try { await task(); }
    finally { locked.current = false; setBusy(false); }
  }

  function submit() {
    if (uncertain) {
      if (!canCheck) return;
      void run(async () => {
        await session.revalidate();
        const state = session.snapshot();
        if (state.server === 'authorized' && !state.onboardingUncertain && state.onboardingPending) {
          setError('Сервер ещё не подтвердил настройку. Можно отправить данные повторно.');
        }
      });
      return;
    }
    if (!valid || !gender || !canSend) return;
    if (trainer && !trainerStep) { setTrainerStep(true); return; }
    if (!validCount) return;
    void run(async () => {
      const result = await session.finishOnboarding({ gender, birth_date: parsedDate, height: cm, weight: kg,
        ...(trainer && { clients_per_month: count }) });
      if (result === 'invalid') setError('Сервер не принял данные профиля. Проверьте поля.');
      if (result === 'unavailable') setError('Нет подтверждённой сессии. Проверьте подключение или войдите снова.');
      if (result === 'pending') setError('Сервер ещё не подтвердил настройку. Можно отправить данные повторно.');
    });
  }

  return <AccessForm testID="account-onboarding" step={3} title={trainerStep ? 'Клиенты в месяц' : 'Расскажите о себе'}
    hint={trainerStep ? 'Укажите среднее количество клиентов, с которыми вы работаете за месяц.' : undefined}
    back={busy || uncertain ? undefined : trainerStep ? () => { setTrainerStep(false); setError(undefined); } : back}>
    {trainerStep ? <Field label="Клиентов в месяц" testID="onboarding-clients" keyboardType="number-pad"
      value={clients} onChangeText={setClients} editable={!busy} placeholder="Например, 15" invalid={!validCount} /> : <>
      <AccessChoices<'female' | 'male'> label="Пол" options={[{ value: 'female', label: 'Женский' }, { value: 'male', label: 'Мужской' }]}
        value={gender} onChange={setGender} disabled={busy} />
      <Field label="Дата рождения" testID="onboarding-birth" value={birthDate} onChangeText={setBirthDate} editable={!busy}
        placeholder="ДД.ММ.ГГГГ" keyboardType="numbers-and-punctuation" maxLength={10}
        invalid={birthDate.length === 10 && !birthDateIsValid(parsedDate)} />
      {birthDate.length === 10 && !birthDateIsValid(parsedDate) && <Copy kind="error">Дата должна соответствовать возрасту от 10 до 120 лет.</Copy>}
      <View style={styles.inputs}>
        <Field label="Вес, кг" testID="onboarding-weight" keyboardType="decimal-pad" value={weight} onChangeText={setWeight} editable={!busy} />
        <Field label="Рост, см" testID="onboarding-height" keyboardType="decimal-pad" value={height} onChangeText={setHeight} editable={!busy} />
      </View>
      {!!weight && !(kg >= 20 && kg <= 300) && <Copy kind="error">Вес должен быть от 20 до 300 кг.</Copy>}
      {!!height && !(cm >= 100 && cm <= 250) && <Copy kind="error">Рост должен быть от 100 до 250 см.</Copy>}
    </>}
    {trainerStep && !validCount && <Copy kind="error">Введите целое число от 0 до 1000.</Copy>}
    <Action label={trainer && !trainerStep ? 'Продолжить' : 'Завершить'} tone="primary" busy={busy}
      disabled={busy || (uncertain ? !canCheck : !valid || !canSend || (trainerStep && !validCount))} onPress={submit} />
    {!canSend && <AccessNotice>Для сохранения профиля нужна связь с сервером.</AccessNotice>}
    {uncertain && !busy && <Copy kind="error">Не удалось проверить сохранение. Нажмите «Завершить», чтобы проверить статус.</Copy>}
    {error && !uncertain && <Copy kind="error">{error}</Copy>}
  </AccessForm>;
}
