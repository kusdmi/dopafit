import { useEffect, useState } from 'react';
import { AppState, Button, InputAccessoryView, Keyboard, Platform, Text, TextInput, View } from 'react-native';
import type { OfflineWorkoutFlow } from '../../../../src/data/offline-workout';
import type { PilotResult } from '../../../../src/data/local-storage';
import type { WorkoutHistoryView } from '../../../../src/data/workout-history';
import type { OfflineDraft, SlotProgress } from '../../../../src/domain/offline-workout';
import type { ProgramSlot } from '../../../../src/domain/program';
import type { WorkoutPanelProps } from '../programs-read/screen';

const messages: Record<string, string> = {
  'no-admission': 'Только чтение: нет подтверждённого допуска. Обновите снимок онлайн.',
  expired: 'Допуск истёк. Обновите снимок онлайн.',
  'clock-rollback': 'Часы переведены назад. Обновите снимок онлайн.',
  'download-unavailable': 'Скачивание недоступно.',
  'server-denied': 'Есть отказ сервера. Проверьте права и обновите снимок онлайн.',
  'stale-revision': 'Черновик изменился в другой вкладке. Проверьте текущие данные.',
  'different-active-workout': 'Уже начата тренировка другого дня или программы.',
  'legacy-active-workout': 'Сначала завершите старую тренировку в диагностике завершения.',
  'invalid-set': 'Нужны фактические повторения (1–999) и вес (0–2000).',
  'choice-locked': 'Этот вариант недоступен для выбранного упражнения.',
  'no-performed-sets': 'Запишите хотя бы один фактический подход.',
  'day-unavailable': 'В этом дне нет доступных упражнений.',
  'coordination-unavailable': 'Безопасная запись недоступна в этом браузере.',
};
const notice = (error: unknown) => (error instanceof Error && messages[error.message]) || 'Не удалось выполнить локальное действие.';

export function OfflineWorkoutPanel({ open, ...props }: WorkoutPanelProps & {
  open(access: WorkoutPanelProps['access']): Promise<OfflineWorkoutFlow>;
}) {
  const { access, color } = props;
  const [flow, setFlow] = useState<OfflineWorkoutFlow>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    let opened: OfflineWorkoutFlow | undefined;
    setFailed(false);
    void open(access).then(async (next) => {
      if (!live || !next.isCurrent()) { await next.close(); return; }
      opened = next;
      setFlow(next);
    }).catch(() => { if (live && access.isCurrent()) setFailed(true); });
    return () => { live = false; void opened?.close().catch(() => undefined); };
  }, [access, open]);
  if (flow?.access !== access || !flow.isCurrent()) return <Text style={{ color }}>
    {failed ? 'Хранилище тренировок недоступно.' : 'Открываем хранилище тренировок…'}</Text>;
  return <Pilot flow={flow} {...props} />;
}

function Pilot({ flow, program, color, authorized }: WorkoutPanelProps & { flow: OfflineWorkoutFlow }) {
  const [draft, setDraft] = useState<OfflineDraft>();
  const [loaded, setLoaded] = useState(false);
  const [dayId, setDay] = useState<string>();
  const [check, setCheck] = useState<{ program: typeof program; problem?: string }>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [history, setHistory] = useState(false);
  useEffect(() => {
    let live = true;
    void flow.resume().then((value) => {
      if (live && flow.isCurrent()) { setDraft(value); setLoaded(true); }
    }).catch((err) => { if (live && flow.isCurrent()) setError(notice(err)); });
    return () => { live = false; };
  }, [flow]);
  useEffect(() => {
    if (!program || draft || history) return;
    let live = true;
    let checking = false;
    const inspect = async () => {
      if (checking) return;
      checking = true;
      try {
        const result = await flow.inspect(program.id);
        if (live && flow.isCurrent()) setCheck({ program, problem: result.problem });
      } catch (err) {
        if (live && flow.isCurrent()) setCheck({ program, problem: notice(err) });
      } finally { checking = false; }
    };
    void inspect();
    const timer = setInterval(() => { if (AppState.currentState === 'active') void inspect(); }, 5_000);
    return () => { live = false; clearInterval(timer); };
  }, [flow, program, draft, history]);

  async function write(command: () => Promise<PilotResult>) {
    setBusy(true); setError(undefined);
    try {
      const result = await command();
      if (!flow.isCurrent()) return;
      setDraft(result.state === 'active' ? result.draft : undefined);
      if (result.state === 'finished') setHistory(true);
      setConfirmDiscard(false);
    } catch (err) {
      if (!flow.isCurrent()) return;
      setError(notice(err));
      try { const value = await flow.resume(); if (flow.isCurrent()) setDraft(value); } catch { /* Existing message is safe. */ }
    } finally { if (flow.isCurrent()) setBusy(false); }
  }
  const day = program?.days.find((d) => d.id === dayId) ?? program?.days[0];
  return <View style={{ gap: 8 }}>
    <Button title={history ? 'Открыть тренировку' : 'Локальная история'} onPress={() => setHistory(!history)} />
    {error && <Text style={{ color }} accessibilityLiveRegion="polite" testID="pilot-error">{error}</Text>}
    {history ? <History flow={flow} color={color} /> : !loaded ? <Text style={{ color }}>Читаем черновик…</Text>
      : draft ? <>
        <Text accessibilityRole="header" style={{ color, fontSize: 20 }} testID="pilot-active">Активная тренировка: {draft.day.name}</Text>
        <Text style={{ color }} testID="pilot-revision">{draft.localDate} · rev {draft.revision}</Text>
        {draft.day.slots.map((slot, i) => <Slot key={`${draft.id}:${slot.id}`} slot={slot} progress={draft.slots[i]!} color={color} disabled={busy}
          choose={(variantId) => void write(() => flow.edit(draft, { kind: 'choose', slotId: slot.id, variantId }))}
          record={(variantId, reps, weight) => write(() => flow.record(draft, slot.id, variantId, reps, weight))} />)}
        <Button title="Завершить локально" disabled={busy} onPress={() => void write(() => flow.finish(draft))} />
        <Button title="Удалить черновик" disabled={busy} onPress={() => setConfirmDiscard(!confirmDiscard)} />
        {confirmDiscard && <Button title="Подтвердить удаление черновика" disabled={busy} onPress={() => void write(() => flow.discard(draft))} />}
      </> : program ? <>
        <Text style={{ color }} testID="pilot-admission">{check?.program !== program ? 'Проверяем допуск…' : check.problem
          ? messages[check.problem] ?? check.problem : 'Локальный допуск есть'}</Text>
        {program.days.map((d) => <Button key={d.id} title={`${day?.id === d.id ? '✓ ' : ''}${d.name}`}
          testID={`pilot-day-${d.id}`} onPress={() => setDay(d.id)} />)}
        <Button title="Начать локально" disabled={busy || check?.program !== program || !!check?.problem || !day?.slots.length}
          onPress={() => { if (day) void write(() => flow.start(program.id, day.id)); }} />
      </> : <Text style={{ color }}>Откройте скачанную личную программу ниже.</Text>}
  </View>;
}

function Slot({ slot, progress, color, disabled, choose, record }: {
  slot: ProgramSlot; progress: SlotProgress; color: string; disabled: boolean;
  choose(id: string): void; record(id: string, reps: number, weight: number): Promise<void>;
}) {
  const [reps, setReps] = useState('');
  const [weight, setWeight] = useState('');
  const drop = slot.kind === 'drop_set';
  const variant = drop ? slot.variants[progress.sets.length % 2] : slot.variants.find((v) => v.id === progress.chosenVariantId);
  if (!variant) return null;
  const accessory = Platform.OS === 'ios' ? `pilot-inputs-${slot.id}` : undefined;
  return <View testID={`pilot-slot-${slot.id}`} style={{ gap: 4, paddingVertical: 6 }}>
    <Text style={{ color }}>{drop ? `Дроп-сет · раунд ${Math.floor(progress.sets.length / 2) + 1} · часть ${variant.order + 1}: ${variant.name}`
      : variant.name} · {progress.sets.length} записано{progress.completed && ' · план выполнен'}</Text>
    {drop ? slot.variants.map((v) => <Text key={v.id} style={{ color }}>Часть {v.order + 1}: {v.name}</Text>)
      : slot.variants.length > 1 && slot.variants.map((v) => <Button key={v.id} title={`Выбрать: ${v.name}`} testID={`pilot-variant-${v.id}`}
        disabled={disabled || progress.sets.length > 0 || v.id === variant.id} onPress={() => choose(v.id)} />)}
    {progress.sets.map((set) => <Text key={set.id} style={{ color }} testID="pilot-performed-set">
      {slot.variants.find((v) => v.id === set.variantId)?.name}: {set.reps} × {set.weight} кг</Text>)}
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <TextInput value={reps} onChangeText={setReps} accessibilityLabel="Повторения" keyboardType="number-pad" inputAccessoryViewID={accessory}
        testID={`pilot-reps-${slot.id}`} placeholder="Повторения" placeholderTextColor={color}
        style={{ flex: 1, color, borderColor: color, borderWidth: 1, padding: 8 }} />
      <TextInput value={weight} onChangeText={setWeight} accessibilityLabel="Вес" keyboardType="decimal-pad" inputAccessoryViewID={accessory}
        testID={`pilot-weight-${slot.id}`} placeholder="Вес" placeholderTextColor={color}
        style={{ flex: 1, color, borderColor: color, borderWidth: 1, padding: 8 }} />
    </View>
    {accessory && <InputAccessoryView nativeID={accessory}><Button title="Готово" onPress={Keyboard.dismiss} /></InputAccessoryView>}
    <Button title="Записать подход" testID={`pilot-record-${slot.id}`} disabled={disabled || !reps.trim() || !weight.trim()}
      onPress={() => { Keyboard.dismiss(); void record(variant.id, Number(reps), Number(weight.replace(',', '.'))); }} />
  </View>;
}

function History({ flow, color }: { flow: OfflineWorkoutFlow; color: string }) {
  const [rows, setRows] = useState<readonly WorkoutHistoryView[]>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!flow.isCurrent()) return;
    const observation = flow.observeHistory((value) => { setRows(value); setFailed(false); }, () => setFailed(true));
    // The standalone diagnostic still sends only while its history is open.
    const drain = flow.startDrain(() => AppState.currentState === 'active');
    const wake = () => { observation.wake(); drain.wake(); };
    const subscription = AppState.addEventListener('change', (next) => { if (next === 'active') wake(); });
    const timer = setInterval(wake, 1_000);
    wake();
    return () => { clearInterval(timer); subscription.remove(); observation.stop(); drain.stop(); };
  }, [flow]);
  return <View testID="pilot-history" style={{ gap: 4 }}>
    <Text accessibilityRole="header" style={{ color }}>История на устройстве</Text>
    {failed && <Text style={{ color }}>Не удалось обновить историю.</Text>}
    {rows?.length === 0 && <Text style={{ color }}>Нет завершённых тренировок.</Text>}
    {rows?.map((row) => <Text key={row.sessionId} testID={`pilot-history-${row.sessionId}`} style={{ color }}>
      {row.localDate} · {row.totals?.sets ?? 0} подходов · {row.delivery ?? row.integrity}
      {row.delivery === 'acked' && ` · подтверждено сервером №${row.server.seqNumber}`}
    </Text>)}
  </View>;
}
