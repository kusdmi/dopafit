import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState, Text, View } from 'react-native';
import { MeasurementError, type MeasurementClient, type MeasurementCommand, type MeasurementErrorKind, type PickedPhoto } from '../../data/measurements';
import { angles, dateLabel, measurementForm, metricKeys, metrics, validateMeasurement,
  type Angle, type CustomField, type Measurement, type MeasurementForm } from '../../domain/measurements';
import { HomeGlyph, HomeSheet } from '../workout-mvp/home-ui';
import { progressRoute, useWorkout } from '../workout-mvp/runtime';
import { type, usePalette } from '../workout-mvp/theme';
import { Action, Card, Copy, Divider, Empty, Loading, Status, styles, useScrollToTop } from '../workout-mvp/ui';
import { layout } from './controls';
import { Editor, primaryMetrics } from './editor';
import { Photos } from './photos';
import { Progress, quantity } from './progress';

const messages: Record<MeasurementErrorKind, string> = {
  unavailable: 'Не удалось получить данные с сервера. Проверьте связь и обновите список.',
  forbidden: 'Данные недоступны. Проверьте доступ и активность связи.',
  invalid: 'Сервер отклонил данные. Проверьте введённые значения или формат файла.',
  ambiguous: 'Результат не подтверждён. Запрос не будет повторён автоматически. Проверьте обновлённую историю.',
  'date-conflict': 'На эту дату уже есть замер. Выберите другую дату или откройте существующий замер для правки.',
  changed: 'Запись изменилась на сервере. Проверьте обновлённую историю перед правкой.',
  busy: 'Дождитесь окончания предыдущей операции.',
  offline: 'Для этого действия нужна связь и вход в аккаунт.',
  retired: 'Доступ изменился. Проверьте вход и обновите историю.',
  format: 'Выберите фото в формате JPEG, PNG или WebP.',
  size: 'Файл пуст, превышает 10 МиБ или не помещается в лимит сервера.',
  'photo-unconfirmed': 'Этот ракурс уже отправлялся, но результат не подтверждён. Повтор заблокирован в текущей сессии. Проверьте историю.',
  picker: 'Не удалось открыть выбор файла на этой платформе.',
};
const errorKind = (error: unknown) => error instanceof MeasurementError ? error.kind : 'unavailable';
const recordDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });

type History = { items: Measurement[]; total: number; offset: number };
type Edit = { form: MeasurementForm; record?: Measurement };
type Removal = { record: Measurement; angle?: Angle };
type Notice = { text: string; error?: boolean };

function blankForm(fields: CustomField[], record?: Measurement) {
  const full = [1, 2, 3].map((slot) => fields.find((field) => field.slot === slot) ?? { slot, name: 'Свой замер ' + slot, unit: '' });
  return measurementForm(full, record);
}

function RecordMetrics({ record, expanded }: { record: Measurement; expanded: boolean }) {
  const c = usePalette();
  const values = metricKeys.flatMap((key) => record[key] === null ? []
    : [{ key: String(key), name: metrics[key][0], value: quantity(record[key]!, metrics[key][1]) }]);
  values.push(...record.custom.map(({ slot, name, unit, value }) => ({ key: 'custom-' + slot, name, value: quantity(value, unit) })));
  const primary = values.filter(({ key }) => primaryMetrics.some((metric) => metric === key));
  const shown = primary.length ? primary : values.slice(0, 3);
  const rest = values.filter((value) => !shown.includes(value));
  return <>
    <View style={layout.line}>{shown.map(({ key, name, value }) => <View key={key} style={[layout.fill, layout.smallGap]}>
      <Text style={[type.caption, { color: c.muted }]}>{name}</Text>
      <Text accessibilityLabel={name + ': ' + value} style={[type.label, { color: c.text }]}>{value}</Text>
    </View>)}</View>
    {expanded && rest.length > 0 && <><Divider />{rest.map(({ key, name, value }) => <Copy key={key}>{name}: {value}</Copy>)}</>}
  </>;
}

export function OnlineMeasurements({ chart, client, ready, onDraft, onPending }: {
  chart: boolean; client?: MeasurementClient; ready: boolean; onDraft(value: boolean): void; onPending(value: boolean): void;
}) {
  const { measurements } = useWorkout();
  const c = usePalette();
  const scrollToTop = useScrollToTop();
  const [history, setHistory] = useState<History>();
  const [fields, setFields] = useState<CustomField[]>();
  const [loadError, setLoadError] = useState<MeasurementErrorKind>();
  const [fieldsError, setFieldsError] = useState<MeasurementErrorKind>();
  const [reading, setReading] = useState(true);
  const [version, setVersion] = useState(0);
  const [pending, setPending] = useState<string>();
  const [notice, setNotice] = useState<Notice>();
  const [edit, setEdit] = useState<Edit>();
  const [selected, setSelected] = useState<string>();
  const [removal, setRemoval] = useState<Removal>();
  const [conflict, setConflict] = useState<Measurement>();
  const files = useRef(new Map<Angle, PickedPhoto>());
  const [photos, setPhotos] = useState<Angle[]>([]);
  const lifetime = useRef<AbortController>(null);
  const writing = useRef(false);
  const loadingMore = useRef(false);
  const readVersion = useRef(0);
  const clientId = client?.id;
  const accountId = client?.accountId;

  useLayoutEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => {
      controller.abort();
      files.current.forEach((photo) => photo.dispose());
      files.current.clear();
      onDraft(false); onPending(false);
    };
  }, [measurements]);

  const current = (signal?: AbortSignal) => !!signal && !signal.aborted && measurements.access.isCurrent();
  function reload() {
    readVersion.current++;
    setHistory(undefined); setLoadError(undefined); setReading(true);
    setFieldsError(undefined);
    setVersion((n) => n + 1);
  }

  useLayoutEffect(() => {
    const ticket = ++readVersion.current;
    setHistory(undefined); setLoadError(undefined); setReading(true);
    if (!ready) return;
    const signal = lifetime.current?.signal;
    const target = clientId !== undefined && accountId !== undefined ? { id: clientId, accountId } : undefined;
    const valid = () => current(signal) && ticket === readVersion.current;
    void measurements.list(0, clientId, target).then((page) => {
      if (!valid()) return;
      setHistory({ ...page, offset: page.items.length }); setReading(false);
    }, (error) => {
      if (!valid()) return;
      setLoadError(errorKind(error)); setReading(false);
    });
    if (!chart) void measurements.fields(target).then((value) => {
      if (valid()) { setFields(value); setFieldsError(undefined); }
    }, (error) => { if (valid()) setFieldsError(errorKind(error)); });
    return () => { readVersion.current++; };
  }, [ready, measurements, clientId, accountId, chart, version]);

  useEffect(() => {
    if (!ready || !clientId) return;
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') reload(); });
    return () => sub.remove();
  }, [ready, clientId]);

  function clearDraft() {
    setEdit(undefined); setConflict(undefined);
    files.current.forEach((photo) => photo.dispose());
    files.current.clear(); setPhotos([]);
    onDraft(false);
  }

  async function more() {
    if (!history || loadingMore.current || reading || writing.current || !ready) return;
    const signal = lifetime.current?.signal;
    if (!current(signal)) return;
    const ticket = readVersion.current;
    loadingMore.current = true;
    setReading(true); setLoadError(undefined);
    try {
      const page = await measurements.list(history.offset, clientId, client);
      if (!current(signal) || ticket !== readVersion.current) return;
      const known = new Set(history.items.map(({ id }) => id));
      if (page.total !== history.total || page.items.some(({ id }) => known.has(id)) || (!page.items.length && history.offset < page.total)) {
        reload();
        return;
      }
      setHistory({ items: [...history.items, ...page.items], total: page.total, offset: history.offset + page.items.length });
      setReading(false);
    } catch (error) {
      if (!current(signal) || ticket !== readVersion.current) return;
      if (client || errorKind(error) === 'forbidden') setHistory(undefined);
      setLoadError(errorKind(error)); setReading(false);
    } finally { loadingMore.current = false; }
  }

  async function act(label: string, work: (signal: AbortSignal) => Promise<void>, reconcile = false) {
    const signal = lifetime.current?.signal;
    if (!ready || writing.current || !signal || !current(signal)) return;
    writing.current = true;
    onPending(true);
    setNotice(undefined); setPending(label);
    try { await work(signal); }
    catch (error) {
      if (!current(signal)) return;
      const kind = errorKind(error);
      setNotice({ text: messages[kind], error: true });
      if (reconcile && ['ambiguous', 'changed', 'forbidden', 'photo-unconfirmed'].includes(kind)) {
        clearDraft(); setRemoval(undefined); reload();
      }
    } finally {
      writing.current = false;
      if (current(signal)) { setPending(undefined); onPending(false); }
    }
  }

  function openEditor(record: Measurement, discard = false) {
    if (!fields || writing.current) return;
    if (edit && !discard && edit.record?.id !== record.id) {
      setConflict(record);
      return;
    }
    clearDraft();
    setSelected(undefined); setRemoval(undefined); setNotice(undefined);
    setEdit({ form: blankForm(fields, record), record });
    scrollToTop();
  }

  function pick(angle: Angle) {
    void act('Открываем выбор фото…', async (signal) => {
      const photo = await measurements.pickPhoto(signal);
      if (!photo) return;
      if (!current(signal)) { photo.dispose(); return; }
      files.current.get(angle)?.dispose();
      files.current.set(angle, photo);
      setPhotos([...files.current.keys()]);
      onDraft(true);
    });
  }

  function clearPhoto(angle: Angle) {
    files.current.get(angle)?.dispose();
    files.current.delete(angle);
    setPhotos([...files.current.keys()]);
    onDraft(!!edit || files.current.size > 0);
  }

  function save(form: MeasurementForm) {
    const result = validateMeasurement(form);
    if ('error' in result) { setNotice({ text: result.error, error: true }); return; }
    const command: MeasurementCommand = edit?.record ? { kind: 'update', record: edit.record, draft: result.draft, client }
      : { kind: 'create', draft: result.draft, client };
    void act('Сохраняем замер…', async (signal) => {
      let id: string | void;
      try { id = await measurements.execute(command); }
      catch (error) {
        if (errorKind(error) !== 'date-conflict' || !current(signal)) throw error;
        const existing = await measurements.findByDate(form.date, client);
        if (!current(signal)) return;
        if (existing) setConflict(existing);
        throw error;
      }
      if (!current(signal)) return;
      const failures: string[] = [];
      if (id && !client && files.current.size) {
        setPending('Загружаем фото…');
        for (const [angle, file] of files.current) {
          if (!current(signal)) return;
          try { await measurements.uploadPicked(id, angle, file, signal); }
          catch (error) { failures.push(angles[angle] + ' — ' + messages[errorKind(error)]); }
        }
        if (!current(signal)) return;
        setSelected(id);
      }
      clearDraft();
      setNotice({ text: failures.length ? 'Замер сохранён. ' + failures.join(' ') : 'Замер сохранён.', error: failures.length > 0 });
      reload();
    }, true);
  }

  function remove() {
    if (!removal || client) return;
    const { record, angle } = removal;
    void act('Удаляем…', async (signal) => {
      await measurements.execute(angle ? { kind: 'delete-photo', record, angle } : { kind: 'delete', record });
      if (!current(signal)) return;
      setRemoval(undefined);
      if (!angle) setSelected(undefined);
      setNotice({ text: angle ? 'Фото удалено.' : 'Замер удалён.' }); reload();
    }, true);
  }

  function upload(record: Measurement, angle: Angle) {
    void act('Открываем выбор фото…', async (signal) => {
      const success = await measurements.selectAndUpload(record, angle, signal, () => {
        if (current(signal)) setPending('Загружаем фото…');
      });
      if (!current(signal) || !success) return;
      setNotice({ text: 'Фото загружено.' }); reload();
    }, true);
  }

  const status = <>
    {!!notice && <Status testID="measurement-notice" tone={notice.error ? 'error' : 'success'} announce>{notice.text}</Status>}
    {!!pending && <Loading label={pending} />}
  </>;
  if (!ready) return null;
  const hasAccess = loadError !== 'forbidden' && fieldsError !== 'forbidden';
  const form = !chart && fields && hasAccess ? edit?.form ?? blankForm(fields) : undefined;
  const inRecord = !!history?.items.some(({ id }) => id === selected);
  const statusInForm = !!form && !inRecord;
  return <>
    {!!loadError && <Status tone="error" announce>{messages[loadError]}</Status>}
    {!!fieldsError && fieldsError !== loadError && <Status tone="error" announce>{messages[fieldsError]}</Status>}
    {form && <Editor key={edit?.record?.id ?? 'new'} form={form} editing={!!edit?.record} client={!!client}
      busy={!!pending || (!!client && !history)} status={statusInForm ? status : null} photos={photos} onPhoto={pick}
      removePhoto={clearPhoto} onEdit={(updated) => { setEdit({ form: updated, record: edit?.record }); onDraft(true); }}
      onSave={() => save(form)} onCancel={() => { clearDraft(); setNotice(undefined); }} />}
    {!statusInForm && !inRecord && status}
    {reading && <Loading label="Читаем историю замеров…" />}
    {history && hasAccess && (chart ? <Progress history={history.items} partial={history.offset < history.total} client={client} /> : <>
      <View style={styles.header}>
        <Copy kind="heading">История записей</Copy>
        <Action href={progressRoute(clientId)} label="Открыть динамику" displayLabel="Посмотреть динамику"
          disabled={!!pending} tone="accent" style={{ backgroundColor: c.accentSoft }}
          adornment={<View style={layout.line}>
            <Text style={[type.caption, layout.strong, { color: c.accentInk }]}>Посмотреть динамику</Text>
            <HomeGlyph path="m9 6 6 6-6 6" color={c.accentInk} size={16} />
          </View>} />
      </View>
      {!history.items.length && <Empty title="Пока нет замеров." />}
      {history.items.map((record) => {
        const expanded = selected === record.id;
        return <Card key={record.id} style={layout.compactCard} testID={'measurement-row-' + record.id}>
          <Action label={expanded ? 'Закрыть замер' : 'Открыть замер'} tone="quiet" appearance="list" disabled={!!pending} expanded={expanded}
            onPress={() => { setSelected(expanded ? undefined : record.id); setRemoval(undefined); }}
            adornment={<View style={[layout.line, layout.adornment]}>
              <Text style={[type.label, layout.fill, { color: c.accentInk }]}>{recordDate.format(new Date(record.date + 'T12:00:00')).replace(/\s*г\.$/, '')}</Text>
              <HomeGlyph path={expanded ? 'm6 15 6-6 6 6' : 'm9 6 6 6-6 6'} color={c.muted} size={16} />
            </View>} />
          <RecordMetrics record={record} expanded={expanded} />
          {expanded && <>
            <View style={styles.row}>
              <Action label="Изменить замер" disabled={!fields || !!pending || !!removal || reading} onPress={() => openEditor(record)} />
              {!client && <Action label="Удалить замер" tone="danger" disabled={!!pending || !!removal || reading} onPress={() => setRemoval({ record })} />}
            </View>
            {status}
            {!client && <Photos measurements={measurements} record={record} busy={!!pending || !!removal || reading}
              upload={(angle) => upload(record, angle)} remove={(angle) => setRemoval({ record, angle })} />}
          </>}
        </Card>;
      })}
    </>)}
    {history && history.offset < history.total && <Action label="Загрузить более ранние замеры" disabled={reading || !!pending || !!removal} onPress={() => void more()} />}
    <Action label="Обновить замеры" tone="quiet" onPress={reload} disabled={!!pending || reading || !!removal} />
    {conflict && <HomeSheet title="Открыть существующий замер?" close={() => setConflict(undefined)} busy={!!pending}>
      <Copy>Запись за {dateLabel(conflict.date)} откроется для редактирования. Введённые данные и выбранные файлы будут сброшены.</Copy>
      <Action label="Открыть для правки" tone="primary" onPress={() => openEditor(conflict, true)} />
      <Action label="Продолжить текущий замер" onPress={() => setConflict(undefined)} />
    </HomeSheet>}
    {removal && <HomeSheet title={removal.angle ? 'Удалить фото: ' + angles[removal.angle] + '?' : 'Удалить замер за ' + dateLabel(removal.record.date) + '?'}
      close={() => setRemoval(undefined)} busy={!!pending}>
      {!removal.angle && <Copy>Фотографии этого замера также будут удалены.</Copy>}
      {status}
      <Action label="Подтвердить удаление" tone="danger" disabled={!!pending} onPress={remove} />
      <Action label="Не удалять" disabled={!!pending} onPress={() => setRemoval(undefined)} />
    </HomeSheet>}
  </>;
}
