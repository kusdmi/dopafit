import { useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { InputAccessoryView, Keyboard, Platform, Text, View, type TextInput } from 'react-native';
import { dropRounds, nextDropPart, type OfflineDraft, type PerformedSet, type SlotProgress } from '../../domain/offline-workout';
import { performedTotals } from '../../domain/personal-workout';
import type { ProgramSlot } from '../../domain/program';
import { activeDraftRoute, DraftProblem, historyRoute, programsRoute, useWorkout } from './runtime';
import { ExerciseHistoryLink } from './exercise-history';
import { HomeGlyph, HomeHeader, HomeSheet } from './home-ui';
import { RestTimerCard } from './rest-timer';
import { Action, Card, Confirmation, Copy, Divider, Field, formatVolume, Loading, Status, styles, usePalette } from './ui';
import { radius, space, type } from './theme';

export function ActiveScreen() {
  const { draft, busy } = useWorkout();
  const { draftId } = useLocalSearchParams<{ draftId?: string }>();
  const current = typeof draftId === 'string' ? draft.entries?.find((row) => row.id === draftId)
    : draftId === undefined ? draft.draft ?? (draft.entries?.length === 1 ? draft.entries[0] : undefined) : undefined;
  return <>
    <DraftProblem />
    {(draft.entries?.length ?? 0) > 1 && <Card>
      <Copy kind="heading">Активные тренировки</Copy>
      {draft.entries?.map((row) => <Action key={row.id} href={activeDraftRoute(row)} disabled={busy || draft.kind !== 'ready'}
        selected={current?.id === row.id} testID={`resume-draft-${row.id}`} label={`${row.subject ? 'За клиента' : 'Личная'} · ${row.day.name}`} />)}
    </Card>}
    {current ? <Draft key={current.id} draft={current} blocked={draft.kind !== 'ready'} /> : draft.kind === 'ready' && !draft.entries?.length && <Card>
      <Copy kind="title">Нет активной тренировки</Copy>
      <Copy>Выберите день в скачанной программе или откройте завершённые тренировки.</Copy>
      <Action href={programsRoute} replace label="К списку программ" tone="primary" />
      <Action href={historyRoute} replace label="К истории" />
    </Card>}
  </>;
}

type Input = { reps: string; weight: string };
const blank: Input = { reps: '', weight: '' };
type SetForm = { kind: 'edit'; id: string; input: Input } | { kind: 'delete'; id: string; revision: number };

function Draft({ draft, blocked }: { draft: OfflineDraft; blocked: boolean }) {
  const { flow, write, busy } = useWorkout();
  const [confirm, setConfirm] = useState<{ action: 'discard' | 'finish'; revision: number }>();
  // Only uncommitted text lives here. The workout snapshot is never edited in React.
  const [inputs, setInputs] = useState<Record<string, Input>>({});
  const [form, setForm] = useState<SetForm>();
  const [position, setPosition] = useState(0);
  const confirmation = !blocked && confirm?.revision === draft.revision ? confirm.action : undefined;
  const recorded = draft.slots.flatMap((slot) => slot.sets);
  const activeForm = form && recorded.some((set) => set.id === form.id) && (form.kind === 'edit' || form.revision === draft.revision)
    ? form : undefined;
  const { sets, reps, volumeKg } = performedTotals(recorded);
  const unsaved = Object.values(inputs).some(({ reps, weight }) => reps.trim() || weight.trim());
  const incomplete = draft.slots.some((slot) => !slot.completed);
  const disabled = blocked || busy;
  const current = draft.day.slots[position];
  const progress = draft.slots[position];
  function finish() {
    if ((incomplete || unsaved) && confirmation !== 'finish') { setConfirm({ action: 'finish', revision: draft.revision }); return; }
    setConfirm(undefined);
    void write(() => flow.finish(draft), undefined, draft.id);
  }
  return <>
    <HomeHeader title={draft.day.name} subtitle={draft.subject ? 'Тренировка за клиента' : 'Личная тренировка'}
      trailing={<WorkoutClock startedAt={draft.startedAt} />} />
    {draft.subject && <Status tone="trainer" testID="client-workout-scope">Запись тренером за клиента</Status>}
    <View style={[styles.row, { justifyContent: 'space-between', flexWrap: 'nowrap' }]}>
      <Action label="Предыдущее" disabled={disabled || position === 0 || !!confirmation || !!activeForm}
        style={{ flex: 1, paddingHorizontal: space.xxs }} onPress={() => { Keyboard.dismiss(); setPosition(position - 1); }} />
      <Copy kind="muted">{position + 1} / {draft.day.slots.length}</Copy>
      <Action label="Следующее" disabled={disabled || position >= draft.day.slots.length - 1 || !!confirmation || !!activeForm}
        style={{ flex: 1, paddingHorizontal: space.xxs }} onPress={() => { Keyboard.dismiss(); setPosition(position + 1); }} />
    </View>
    {current && progress && <Exercise key={current.id} slot={current} progress={progress}
      draft={draft} disabled={disabled || !!confirmation} input={inputs[current.id] ?? blank} form={activeForm} setForm={setForm}
      change={(value) => setInputs((prev) => ({ ...prev, [current.id]: { ...(prev[current.id] ?? blank), ...value } }))} />}
    <View style={styles.stack}>
      {!sets && <Copy kind="muted">Запишите хотя бы один подход, чтобы завершить тренировку.</Copy>}
      {busy && <Loading label="Сохраняем изменения…" />}
      {!confirmation && <>
        <Action label="Завершить тренировку" disabled={disabled || !sets || !!activeForm} onPress={finish} />
        <Action label="Удалить черновик" tone="quiet" disabled={disabled || !!activeForm} onPress={() => setConfirm({ action: 'discard', revision: draft.revision })} />
      </>}
      {confirmation === 'finish' && <Confirmation label="Завершение тренировки">
        <Copy>{incomplete ? 'Не весь план выполнен. ' : ''}{unsaved ? 'Введённые, но не записанные данные будут потеряны. ' : ''}
          Сохранятся только записанные подходы. Завершить тренировку?</Copy>
        <Action label="Завершить с записанными подходами" tone="primary" disabled={disabled} onPress={finish} />
      </Confirmation>}
      {confirmation === 'discard' && <Confirmation label="Удаление черновика">
        <Copy>Записанные подходы этой тренировки будут удалены с устройства. Отменить удаление после подтверждения нельзя.</Copy>
        <Action label="Подтвердить удаление" tone="danger" disabled={disabled} onPress={() => {
          setConfirm(undefined);
          void write(() => flow.discard(draft));
        }} />
      </Confirmation>}
      {confirmation && <Action label="Продолжить запись" onPress={() => setConfirm(undefined)} />}
    </View>
    <View style={[styles.row, { justifyContent: 'space-between' }]}>
      <Copy kind="muted" testID="mvp-draft-date">{draft.localDate}</Copy>
      <Copy kind="muted" testID="mvp-active-totals">Локально: {sets} подх. · {reps} повт. · {formatVolume(volumeKg)} кг × повт.</Copy>
    </View>
  </>;
}

function WorkoutClock({ startedAt }: { startedAt: string }) {
  const c = usePalette();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1_000));
  return <Text accessibilityLabel="Прошедшее время" style={[type.label, { color: c.accentInk, backgroundColor: c.surface,
    padding: space.xs, borderRadius: radius.control, fontVariant: ['tabular-nums'] }]}>
    {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
  </Text>;
}

function Exercise({ slot, progress, draft, disabled, input, change, form, setForm }: {
  slot: ProgramSlot; progress: SlotProgress; draft: OfflineDraft; disabled: boolean;
  input: Input; change(value: Partial<Input>): void; form?: SetForm; setForm(value?: SetForm): void;
}) {
  const { flow, write } = useWorkout();
  const palette = usePalette();
  const repsAccessory = Platform.OS === 'ios' ? `mvp-keyboard-reps-${slot.id}` : undefined;
  const weightAccessory = Platform.OS === 'ios' ? `mvp-keyboard-weight-${slot.id}` : undefined;
  const weightInput = useRef<ComponentRef<typeof TextInput>>(null);
  const [details, showDetails] = useState(false);
  const { reps, weight } = input;
  const drop = slot.kind === 'drop_set';
  const part = drop ? nextDropPart(slot, progress.sets) : undefined;
  const variant = drop ? part?.variant : slot.variants.find((v) => v.id === progress.chosenVariantId);
  const rounds = drop ? dropRounds(progress.sets) : [];
  const roundBySet = new Map(rounds.flatMap(({ parts }, i) => parts.map(({ id }) => [id, i + 1] as const)));
  const gaps = rounds.filter((round) => round.parts.length === 1).length;
  const recordDisabled = disabled || !!form;
  if (!variant) return null;
  const canRecord = !recordDisabled && !!reps.trim() && !!weight.trim();
  function record() {
    if (!canRecord || !variant) return;
    Keyboard.dismiss();
    void write(() => flow.record(draft, slot.id, variant.id, Number(reps), parseWeight(weight)), () => change(blank));
  }
  return <View style={styles.stack} testID={`mvp-slot-${slot.id}`}>
    <Card style={{ borderWidth: 0 }}>
    <Copy kind="heading">{drop ? 'Дроп-сет' : variant.name || 'Упражнение'}</Copy>
    {drop && <>
      <Status tone="warning" testID="mvp-drop-part">Раунд {part?.round} · часть {variant.order + 1} из 2</Status>
      {slot.variants.map((v) => <View key={v.id} style={{ padding: space.xs, borderRadius: radius.chip,
        backgroundColor: v.id === variant.id ? palette.accentSoft : palette.inset }}>
        <Text style={[type.label, { color: v.id === variant.id ? palette.accentInk : palette.text }]}>{v.order + 1}. {v.name} · {v.reps} повт.</Text>
      </View>)}
      {gaps > 0 && <Copy kind="muted">Неполных раундов: {gaps}</Copy>}
    </>}
    {progress.completed && <Status tone="success">Упражнение выполнено</Status>}
    {!drop && slot.variants.length > 1 && <>
      {slot.variants.map((v) => {
        const selected = v.id === variant.id;
        return <Action key={v.id} selected={selected} label={v.name || 'Упражнение'} disabled={recordDisabled || selected}
          style={{ backgroundColor: selected ? palette.accentSoft : palette.inset }}
          adornment={<View style={[styles.row, { width: '100%' }]}>
            <View style={{ flex: 1 }}>
              <Text style={[type.caption, { color: selected ? palette.accentInk : palette.muted }]}>{v.order === 0 ? 'Основное' : 'Альтернатива'}</Text>
              <Text style={[type.label, { color: palette.text }]}>{v.name || 'Упражнение'}</Text>
            </View>
            {selected && <HomeGlyph path="m5 12 4 4L19 6" color={palette.accentInk} />}
          </View>}
          onPress={() => void write(() => flow.edit(draft, { kind: 'choose', slotId: slot.id, variantId: v.id }))} />;
      })}
    </>}
    </Card>
    <RestTimerCard draft={draft} sets={drop ? rounds.length - gaps : progress.sets.length}
      planned={variant.sets} reps={variant.reps} drop={drop} disabled={recordDisabled} />
    <Card style={{ borderWidth: 0 }}>
    <Copy kind="heading">Записать подход</Copy>
    {progress.sets.map((set, i) => {
      const v = slot.variants.find((v) => v.id === set.variantId);
      const round = roundBySet.get(set.id);
      const edit = form?.id === set.id ? form : undefined;
      return <View key={set.id} testID={`mvp-set-${set.id}`} style={styles.stack}>
        <Divider />
        <Copy testID="mvp-performed-set">{i + 1}. {(drop || slot.variants.length > 1 && set.variantId !== variant.id) && `${v?.name || 'Часть'} · `}{set.reps} повт. × {set.weight} кг</Copy>
        {round !== undefined && <Copy kind="muted">Раунд {round} · часть {(v?.order ?? 0) + 1}</Copy>}
        {!edit && <View style={styles.row}>
          <Action label="Изменить подход" tone="quiet" disabled={recordDisabled} onPress={() => setForm(editForm(set))} />
          <Action label="Удалить подход" tone="quiet" disabled={recordDisabled} onPress={() => setForm({ kind: 'delete', id: set.id, revision: draft.revision })} />
        </View>}
        {edit?.kind === 'edit' && <>
          <View style={styles.inputs}>
            <Field label="Новые повторы" testID="mvp-edit-reps" value={edit.input.reps}
              keyboardType={Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'number-pad'} returnKeyType="done"
              editable={!disabled} onChangeText={(reps) => setForm({ ...edit, input: { ...edit.input, reps } })} />
            <Field label="Новый вес, кг" testID="mvp-edit-weight" value={edit.input.weight}
              keyboardType={Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'decimal-pad'} returnKeyType="done"
              editable={!disabled} onChangeText={(weight) => setForm({ ...edit, input: { ...edit.input, weight } })} />
          </View>
          <Action label="Сохранить подход" tone="primary" disabled={disabled || !edit.input.reps.trim() || !edit.input.weight.trim()} onPress={() => {
            Keyboard.dismiss();
            void write(() => flow.updateSet(draft, slot.id, set.id, Number(edit.input.reps), parseWeight(edit.input.weight)), () => setForm());
          }} />
        </>}
        {edit?.kind === 'delete' && <>
          <Copy>{drop ? 'Удалить эту часть дроп-сета? Остальные части останутся в своих раундах.' : 'Удалить записанный подход?'}</Copy>
          <Action label="Подтвердить удаление подхода" tone="danger" disabled={disabled} onPress={() => {
            setForm();
            void write(() => flow.deleteSet(draft, slot.id, set.id));
          }} />
        </>}
        {edit && <Action label="Отмена" disabled={disabled} onPress={() => { Keyboard.dismiss(); setForm(); }} />}
      </View>;
    })}
    <View style={styles.inputs}>
      <Field label="Вес, кг" inputRef={weightInput} testID={`mvp-weight-${slot.id}`} value={weight} onChangeText={(text) => change({ weight: text })}
        keyboardType="decimal-pad" inputAccessoryViewID={weightAccessory} editable={!recordDisabled}
        returnKeyType="done" submitBehavior="submit" onSubmitEditing={record} />
      <Field label="Повторы" testID={`mvp-reps-${slot.id}`} value={reps} onChangeText={(text) => change({ reps: text })}
        keyboardType="number-pad" inputAccessoryViewID={repsAccessory} editable={!recordDisabled}
        returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => weightInput.current?.focus()} />
    </View>
    {[repsAccessory, weightAccessory].map((id) => id && <InputAccessoryView key={id} nativeID={id} backgroundColor={palette.bg}>
      <View style={styles.row}>
        {id === repsAccessory && <Action label="К полю веса" tone="quiet" onPress={() => weightInput.current?.focus()} />}
        <Action label="Готово" onPress={Keyboard.dismiss} />
      </View>
    </InputAccessoryView>)}
    <Action label="Записать подход" displayLabel="Добавить" testID={`mvp-record-${slot.id}`} tone="primary" disabled={!canRecord} onPress={record} />
    </Card>
    <View style={styles.row}>
      <ExerciseHistoryLink variant={variant} disabled={recordDisabled} from="active" draftId={draft.subject ? draft.id : undefined}
        clientId={draft.subject?.cardId} displayLabel="История выполнения" />
      <Action label="Детали упражнения" disabled={recordDisabled} onPress={() => showDetails(true)} />
    </View>
    {details && <HomeSheet title={variant.name || 'Упражнение'} close={() => showDetails(false)} busy={false}>
      <Copy>{variant.sets} {drop ? 'кр.' : 'подх.'} · {variant.reps} повт.</Copy>
      {variant.exerciseId && <Action label="Карточка упражнения" href={{ pathname: '/workout/exercise', params: { exerciseId: variant.exerciseId } }}
        onPress={() => showDetails(false)} />}
    </HomeSheet>}
  </View>;
}

const parseWeight = (weight: string) => Number(weight.replace(',', '.'));
function editForm(set: PerformedSet): SetForm {
  return { kind: 'edit', id: set.id, input: { reps: String(set.reps), weight: String(set.weight) } };
}
