import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { editorIssue, type DeleteResult, type EditorIssue, type ExerciseRow, type SaveResult, type SaveState } from '../../data/programs/editor';
import { uuidPattern } from '../../domain/identity';
import { choose, mapDay, mapSlot, move, newSlot, newVariant, plan,
  type EditorProgram, type EditorSlot, type EditorSnapshot } from '../../domain/program-editor';
import { ExercisePicker } from './exercise-picker';
import { HomeHeader } from './home-ui';
import { programRoute, programsRoute, useWorkout } from './runtime';
import { Action, Card, Confirmation, Copy, Divider, Field, Loading, styles } from './ui';

const editorMessages: Record<EditorIssue | 'invalid', string> = {
  offline: 'Нет сети. Редактор не отправляет и не ставит изменения в очередь.',
  session: 'Сессия не подтверждена или истекла. Подключите аккаунт снова.',
  owner: 'Аккаунт изменился. Действие отменено.',
  denied: 'Сервер не разрешил действие. Проверьте права, доступ к программе и ограничения тарифа.',
  missing: 'Программа или выбранное упражнение больше недоступны на сервере.',
  rejected: 'Сервер отклонил изменения. Проверьте структуру, упражнения и значения плана.',
  request: 'Не удалось выполнить запрос. Автоматического повтора нет.',
  storage: 'Не удалось проверить локальную тренировку или обновить допуск.',
  'active-draft': 'Правки удаляют день или упражнение активной тренировки на этом устройстве. Завершите или удалите черновик перед такими правками.',
  invalid: 'Проверьте программу.',
};

type PickTarget = { dayId: string; slotId: string; variantId?: string };

export function EditorScreen() {
  const { programId, templateId, exerciseId } = useLocalSearchParams<{ programId?: string; templateId?: string; exerciseId?: string }>();
  const invalid = (id?: string) => id !== undefined && (typeof id !== 'string' || !uuidPattern.test(id));
  if ((programId && templateId) || invalid(programId) || invalid(templateId) || invalid(exerciseId)) return <Card>
    <Copy kind="error">Программа недоступна.</Copy><Action href={programsRoute} label="К моим программам" />
  </Card>;
  return <Editor key={`${templateId ?? programId ?? 'new'}:${exerciseId ?? ''}`} id={programId} templateId={templateId} exerciseId={exerciseId} />;
}

function Editor({ id, templateId, exerciseId }: { id?: string; templateId?: string; exerciseId?: string }) {
  const { editor, queries, authorized, online } = useWorkout();
  const router = useRouter();
  const [form, setForm] = useState(() => id || templateId ? undefined : editor.blank());
  const [base, setBase] = useState<EditorSnapshot>();
  const [save, setSave] = useState<SaveState>({ kind: 'idle' });
  const [working, setWorking] = useState<'read' | 'save' | 'download' | 'catalog' | 'delete'>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletion, setDeletion] = useState<DeleteResult>();
  const [note, setNote] = useState<string>();
  const [readError, setReadError] = useState<EditorIssue>();
  const [downloaded, setDownloaded] = useState(false);
  const [target, setTarget] = useState<PickTarget>();
  const [incoming, setIncoming] = useState<ExerciseRow>();
  const [incomingError, setIncomingError] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const ref = useRef({ live: false, locked: false });
  useEffect(() => { ref.current.live = true; return () => { ref.current.live = false; }; }, []);
  const run = useCallback(async (kind: NonNullable<typeof working>, action: (current: () => boolean) => Promise<void>) => {
    if (ref.current.locked || !editor.access.isCurrent()) return;
    ref.current.locked = true; setWorking(kind); setNote(undefined);
    const current = () => ref.current.live && editor.access.isCurrent();
    try { await action(current); }
    finally { ref.current.locked = false; if (current()) setWorking(undefined); }
  }, [editor]);
  const load = useCallback((programId: string) => run('read', async (current) => {
    try {
      if (templateId && !base) {
        const copy = await editor.fromTemplate(programId);
        if (current()) { setReadError(undefined); setForm(copy); }
      } else if (base) {
        const result = await editor.review(base);
        if (!current()) return;
        setReadError(undefined);
        if (result) setSave(result);
        else setNote('Состояние на сервере не изменилось.');
      } else {
        const latest = await editor.load(programId);
        if (!current()) return;
        setReadError(undefined); setBase(latest); setForm(latest.program);
      }
    } catch (error) {
      if (current()) setReadError(editorIssue(error));
    }
  }), [run, editor, base, templateId]);
  const sourceId = id ?? templateId;
  useEffect(() => { if (sourceId && authorized && !form && !readError) void load(sourceId); }, [sourceId, authorized, form, readError, load]);
  useEffect(() => {
    if (!exerciseId || !authorized) return;
    let live = true;
    void editor.exercise(exerciseId).then((item) => { if (live) setIncoming(item); })
      .catch(() => { if (live) setIncomingError(true); });
    return () => { live = false; };
  }, [exerciseId, editor, authorized]);

  const edit = (change: (program: EditorProgram) => EditorProgram) => {
    setForm((previous) => previous && change(previous));
    setSave({ kind: 'idle' }); setNote(undefined); setDownloaded(false);
  };
  const sync = (result: SaveResult) => {
    setSave(result);
    if (result.kind === 'saved') { setBase(result.snapshot); setForm(result.snapshot.program); setDownloaded(false); }
  };
  const pending = save.kind === 'failed' ? save.pending : undefined;
  const conflict = save.kind === 'conflict';
  const deletePending = deletion?.kind === 'failed' && deletion.pending;
  const fixed = !!working || !!pending || conflict || confirmDelete || deletePending;
  const blocked = !authorized || !!working;
  function remove(programId: string, checkOnly: boolean) {
    void run('delete', async (current) => {
      setConfirmDelete(false);
      const result = await (checkOnly ? editor.reconcileDeletion(programId) : editor.deletePersonal(programId));
      if (!current()) return;
      setDeletion(result);
      if (result.kind === 'deleted') router.replace(programsRoute);
    });
  }
  function checkServer() {
    void run('read', async (current) => {
      if (pending) {
        const result = await editor.reconcile(pending);
        if (!current()) return;
        sync(result);
        if (result.kind === 'failed' && !result.pending) setNote('Запись не подтверждена. Проверьте форму перед новой попыткой.');
      } else if (conflict && form) {
        try { const server = await editor.load(form.id); if (current()) setSave({ kind: 'conflict', server }); }
        catch (error) { if (current()) setSave({ ...save, issue: editorIssue(error) }); }
      }
    });
  }

  return <>
    <HomeHeader title="Конструктор" />
    {!authorized && <Copy kind="muted" testID="editor-connection">{editorMessages[online ? 'session' : 'offline']}</Copy>}
    {!form && working === 'read' && <Loading label="Загружаем программу…" />}
    {readError && <Copy kind="error">{editorMessages[readError]}</Copy>}
    {!form && sourceId && <Action label="Загрузить с сервера" disabled={blocked} onPress={() => void load(sourceId)} />}
    {templateId && !base && <Copy kind="muted">Вы можете посмотреть и изменить план перед сохранением. Исходный шаблон не изменится.</Copy>}
    {exerciseId && incomingError && <Copy kind="error">Не удалось проверить упражнение. Выберите его из каталога в конструкторе.</Copy>}
    {incoming && authorized && <Copy kind="muted">Выберите день для упражнения «{incoming.name}».</Copy>}
    {base && !pending && !conflict && <Card>
      {working === 'delete' && <Loading label="Проверяем удаление…" />}
      {deletion?.kind === 'failed' && <Copy kind="error" testID="editor-delete-status">{deletePending
        ? 'Удаление не подтверждено. Проверьте программу на сервере. Автоматического повтора нет.' : editorMessages[deletion.issue]}</Copy>}
      {deletion?.kind === 'exists' && <Copy>Программа ещё на сервере. Для нового старта обновите скачивание.</Copy>}
      {deletePending ? <Action label="Проверить удаление" disabled={blocked} onPress={() => remove(base.program.id, true)} />
        : confirmDelete ? <Confirmation label="Удаление программы">
          <Copy kind="heading">Удалить программу?</Copy>
          <Copy>Программа и её скачанная копия станут недоступны. Незавершённая тренировка и записи на отправку сохранятся.</Copy>
          <Action label="Подтвердить удаление" tone="danger" disabled={blocked} onPress={() => remove(base.program.id, false)} />
          <Action label="Отмена" onPress={() => setConfirmDelete(false)} />
        </Confirmation> : <Action label="Удалить программу" tone="danger" disabled={blocked} onPress={() => setConfirmDelete(true)} />}
    </Card>}
    {form && !deletePending && <>
      <Field label="Название программы" testID="editor-name" value={form.name} maxLength={255} editable={!fixed}
        onChangeText={(name) => edit((p) => ({ ...p, name }))} />
      {!form.days.length && <Copy kind="muted">Нет дней. Добавьте день и выберите упражнение из каталога.</Copy>}
      {form.days.map((day, index) => {
        const editSlot = (id: string, change: (slot: EditorSlot) => EditorSlot) => edit((p) => mapDay(p, day.id, (d) => mapSlot(d, id, change)));
        const open = !collapsed.has(day.id);
        return <Card key={day.id} testID="editor-day" style={{ borderWidth: 0 }}>
          <Action appearance="list" label={day.name || `День ${index + 1}`} tone="quiet" selected={open}
            onPress={() => setCollapsed((previous) => { const next = new Set(previous); if (open) next.add(day.id); else next.delete(day.id); return next; })} />
          {open && <>
          <Field label={`Название дня ${index + 1}`} testID="editor-day-name" value={day.name} maxLength={100} editable={!fixed}
            onChangeText={(name) => edit((p) => mapDay(p, day.id, (d) => ({ ...d, name })))} />
          <Order label="день" index={index} length={form.days.length} disabled={fixed}
            reorder={(delta) => edit((p) => ({ ...p, days: move(p.days, index, delta) }))}
            remove={() => edit((p) => ({ ...p, days: p.days.filter((d) => d.id !== day.id) }))} />
          {!day.slots.length && <Copy kind="muted">В этом дне нет упражнений.</Copy>}
          {day.slots.map((slot, position) => <View key={slot.id} style={styles.stack} testID="editor-slot">
            <Divider />
            <Copy kind="heading">{slot.kind === 'drop_set' ? 'Дроп-сет' : slot.variants[0]?.exercise?.name || 'Упражнение'}</Copy>
            <Order label="слот" index={position} length={day.slots.length} disabled={fixed}
              reorder={(delta) => edit((p) => mapDay(p, day.id, (d) => ({ ...d, slots: move(d.slots, position, delta) })))}
              remove={() => edit((p) => mapDay(p, day.id, (d) => ({ ...d, slots: d.slots.filter((s) => s.id !== slot.id) })))} />
            {slot.variants.map((v, order) => <View key={v.id} style={styles.stack} testID="editor-variant">
              <Copy>{slot.kind === 'drop_set' ? `Часть ${order + 1} из 2` : order ? `Альтернатива ${order}` : 'Основной вариант'}</Copy>
              <Action label={v.exercise ? v.exercise.name : 'Выбрать упражнение'} disabled={blocked || fixed}
                onPress={() => setTarget({ dayId: day.id, slotId: slot.id, variantId: v.id })} />
              <View style={styles.inputs}>
                {(!order || slot.kind === 'exercise') && <Field label={slot.kind === 'drop_set' ? 'Раунды' : 'Подходы'}
                  keyboardType="number-pad" value={v.sets} editable={!fixed} maxLength={3}
                  onChangeText={(value) => editSlot(slot.id, (s) => plan(s, v.id, 'sets', value))} />}
                <Field label="Повторы" keyboardType="number-pad" value={v.reps} editable={!fixed} maxLength={4}
                  onChangeText={(value) => editSlot(slot.id, (s) => plan(s, v.id, 'reps', value))} />
              </View>
              {slot.kind === 'exercise' && order > 0 && <Action label="Удалить альтернативу" tone="danger" disabled={fixed}
                onPress={() => editSlot(slot.id, (s) => ({ ...s, variants: s.variants.filter((item) => item.id !== v.id) }))} />}
            </View>)}
            {slot.kind === 'exercise' && <Action label="Добавить альтернативу" disabled={blocked || fixed || slot.variants.length >= 11}
              onPress={() => setTarget({ dayId: day.id, slotId: slot.id })} />}
          </View>)}
          <View style={styles.row}>
            <Action label="Добавить упражнение" disabled={fixed} onPress={() => edit((p) => mapDay(p, day.id,
              (d) => ({ ...d, slots: [...d.slots, newSlot('exercise', editor.uuid)] })))} />
            <Action label="Добавить дроп-сет" disabled={fixed} onPress={() => edit((p) => mapDay(p, day.id,
              (d) => ({ ...d, slots: [...d.slots, newSlot('drop_set', editor.uuid)] })))} />
          </View>
          {incoming && authorized && <Action label={`Добавить «${incoming.name}» в этот день`} disabled={fixed}
            onPress={() => {
              const slot = newSlot('exercise', editor.uuid);
              const variant = newVariant(slot.variants[0]!.id, incoming);
              edit((p) => mapDay(p, day.id, (d) => ({ ...d, slots: [...d.slots, { ...slot, variants: [variant] }] })));
              setIncoming(undefined);
            }} />}
          </>}
        </Card>;
      })}
      <Action label="Добавить день" disabled={fixed || form.days.length >= 10} onPress={() => {
        const day = { id: editor.uuid(), name: `День ${form.days.length + 1}`, slots: [] };
        edit((p) => ({ ...p, days: [...p.days, day] }));
      }} />
      <Card>
        {save.kind === 'saving' && <Loading label="Сохраняем на сервере…" />}
        {save.kind === 'failed' && <Copy kind="error" testID="editor-error">{pending?.acknowledged
          ? 'Сервер принял запись, но актуальную программу подтвердить не удалось. Проверьте её на сервере.'
          : pending ? 'Результат записи неизвестен. Проверьте программу на сервере перед новой попыткой.'
          : save.detail ?? editorMessages[save.issue]}</Copy>}
        {pending && save.kind === 'failed' && save.issue !== 'request' && <Copy kind="error">{editorMessages[save.issue]}</Copy>}
        {conflict && <>
          <Copy kind="error" testID="editor-conflict">Актуальная версия на сервере отличается. Сравните её со своей формой перед продолжением.</Copy>
          {save.issue && <Copy kind="error">{editorMessages[save.issue]}</Copy>}
          {save.server && <ServerPreview snapshot={save.server} />}
          {save.server && <Action label="Загрузить версию сервера вместо моих правок" disabled={!!working} onPress={() => {
            const server = save.server;
            if (!server) return;
            setBase(server); setForm(server.program); setSave({ kind: 'idle' }); setDownloaded(false);
          }} />}
        </>}
        {(pending || conflict) && <Action label="Проверить на сервере" disabled={blocked} onPress={checkServer} />}
        {save.kind === 'saved' && <>
          <Copy testID="editor-saved">Сохранено · версия подтверждена сервером</Copy>
          {!save.catalogRefreshed && <>
            <Copy kind="error">Программа сохранена, но список на устройстве не обновился.</Copy>
            <Action label="Обновить список" disabled={blocked} onPress={() => void run('catalog', async (current) => {
              const result = await editor.refreshCatalog(form.id);
              if (current()) { setSave({ ...save, catalogRefreshed: result === 'saved' }); if (result !== 'saved') setNote('Не удалось обновить список.'); }
            })} />
          </>}
          <Action label={working === 'download' ? 'Скачиваем…' : 'Скачать актуальную версию'} disabled={blocked || !save.catalogRefreshed}
            onPress={() => void run('download', async (current) => {
              const result = await queries.download(form.id).catch(() => 'storage-error' as const);
              if (!current()) return;
              setDownloaded(result === 'saved');
              setNote(result === 'saved' ? 'Версия скачана. Допуск к старту проверяется в программе.'
                : result === 'unavailable' ? 'Нет доступа к скачиванию.' : 'Не удалось скачать версию. Проверьте сеть и сессию.');
            })} />
          {downloaded && <Action label="Открыть скачанную программу" tone="primary" href={programRoute(form.id)} />}
        </>}
        {note && <Copy kind="muted">{note}</Copy>}
        {base && !pending && !conflict && <Action label="Перечитать с сервера" disabled={blocked} onPress={() => void load(base.program.id)} />}
        <Action label={templateId && !base ? 'Сохранить личную копию' : 'Сохранить программу'} tone="primary" disabled={blocked || fixed || (!!base && form === base.program)}
          onPress={() => void run('save', async (current) => {
            setReadError(undefined); setSave({ kind: 'saving' });
            const result = await editor.save(form, base);
            if (current()) sync(result);
          })} />
      </Card>
    </>}
    <Action href={programsRoute} label="К моим программам" />
    {target && <ExercisePicker message={(issue) => editorMessages[issue]} close={() => setTarget(undefined)} select={(exercise) => {
      const newId = editor.uuid();
      edit((p) => mapDay(p, target.dayId, (d) => mapSlot(d, target.slotId, (s) => target.variantId
        ? choose(s, target.variantId, exercise, newId) : { ...s, variants: [...s.variants, newVariant(newId, exercise)] })));
      setTarget(undefined);
    }} />}
  </>;
}

function Order({ label, index, length, disabled, reorder, remove }: {
  label: string; index: number; length: number; disabled: boolean; reorder(delta: -1 | 1): void; remove(): void;
}) {
  return <View style={styles.row}>
    <Action label={`↑ ${label}`} disabled={disabled || !index} onPress={() => reorder(-1)} />
    <Action label={`↓ ${label}`} disabled={disabled || index === length - 1} onPress={() => reorder(1)} />
    <Action label={`Удалить ${label}`} tone="danger" disabled={disabled} onPress={remove} />
  </View>;
}

function ServerPreview({ snapshot }: { snapshot: EditorSnapshot }) {
  return <View style={styles.stack} testID="editor-server">
    <Copy kind="heading">На сервере: {snapshot.program.name}</Copy>
    {snapshot.program.days.map((day) => <View key={day.id}>
      <Copy>{day.name}</Copy>
      {day.slots.map((slot) => <Copy key={slot.id} kind="muted">{slot.kind === 'drop_set' ? 'Дроп-сет: ' : ''}
        {slot.variants.map((v) => `${v.exercise?.name} · ${v.sets} × ${v.reps}`).join(' / ')}</Copy>)}
    </View>)}
  </View>;
}
