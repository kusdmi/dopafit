import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Linking, StyleSheet, View } from 'react-native';
import { EditorError, editorIssue, type ExerciseDetails, type ExerciseDifficulty, type ExerciseDraft, type ExercisePage } from '../../data/programs/editor';
import { uuidPattern } from '../../domain/identity';
import { useFresh } from '../trainer-workspace/state';
import { ExerciseHistory } from './exercise-history';
import { HomeHeader, HomeSheet } from './home-ui';
import { useRead } from './programs';
import { useWorkout } from './runtime';
import { radius, space } from './theme';
import { Action, Card, Confirmation, Copy, Empty, Field, Loading, Status, styles } from './ui';
import { programCounts, WorkoutRow } from './workout-design';

const levels: Record<ExerciseDifficulty, string> = { beginner: 'Начальная', intermediate: 'Средняя', advanced: 'Высокая' };
const catalogRoute = '/workout/exercises' as const;
const detailsRoute = (exerciseId: string) => ({ pathname: '/workout/exercise' as const, params: { exerciseId } });
const listLines = (value: string) => value.split('\n').map((line) => line.trim()).filter(Boolean);

export function ExerciseCatalogScreen() {
  const { editor, authorized } = useWorkout();
  const router = useRouter();
  const [search, setSearch] = useState('');
  const [favorites, setFavorites] = useState(false);
  const [category, setCategory] = useState<string>();
  const [panel, setPanel] = useState<'filters' | 'create'>();
  const [pages, setPages] = useState<{ first: ExercisePage; items: ExercisePage['items']; offset: number }>();
  const [moreBusy, setMoreBusy] = useState(false);
  const [moreError, setMoreError] = useState(false);
  const pageLock = useRef(false);
  const query = search.trim();
  const load = useCallback(async () => {
    if (!authorized) return;
    return editor.search(query, 0, category, favorites);
  }, [authorized, editor, query, category, favorites]);
  const { state, reload } = useFresh(editor.access, load);
  const loadCategories = useCallback(() => authorized ? editor.categories(favorites) : Promise.resolve(undefined),
    [authorized, editor, favorites]);
  const categories = useFresh(editor.access, loadCategories);
  const categoryList = authorized && categories.state.kind === 'ready' ? categories.state.value : undefined;
  const first = authorized && state.kind === 'ready' ? state.value : undefined;
  const current = pages?.first === first ? pages : undefined;
  const items = current?.items ?? first?.items ?? [];
  const offset = current?.offset ?? first?.items.length ?? 0;
  async function more() {
    if (!first || !authorized || pageLock.current) return;
    pageLock.current = true;
    setMoreBusy(true);
    setMoreError(false);
    try {
      const page = await editor.search(query, offset, category, favorites);
      if (editor.access.isCurrent()) setPages({ first, items: [...new Map([...items, ...page.items].map((item) => [item.id, item])).values()],
        offset: page.items.length ? offset + page.items.length : first.total });
    } catch { if (editor.access.isCurrent()) setMoreError(true); }
    finally { pageLock.current = false; setMoreBusy(false); }
  }
  return <>
    <HomeHeader title="Все упражнения" />
    <Field label="Поиск упражнений" value={search} maxLength={100} autoCorrect={false} placeholder="Название упражнения"
      returnKeyType="search" onChangeText={(value) => { setMoreError(false); setSearch(value); }} />
    <View style={styles.row}>
      <Action label={categoryList?.find((item) => item.id === category)?.name ?? 'Категории'} onPress={() => setPanel('filters')} style={{ flex: 1 }} />
      <Action label="Избранное" selected={favorites} onPress={() => { setCategory(undefined); setFavorites(!favorites); }} style={{ flex: 1 }} />
    </View>
    {!authorized ? <Empty title="Каталог доступен онлайн" description="Подключитесь к сети и подтвердите вход." />
      : state.kind === 'loading' ? <Loading label="Загружаем упражнения…" />
      : state.kind === 'error' ? <Empty title="Не удалось загрузить каталог"><Action label="Повторить" onPress={reload} /></Empty>
      : <>
        <Copy kind="muted">Найдено: {first?.total ?? 0}</Copy>
        {items.length === 0 && <Empty title="Упражнения не найдены" description="Измените поиск или фильтры." />}
        {items.map((item) => <WorkoutRow key={item.id} title={item.name}
          subtitle={[categoryList?.find((row) => row.id === item.category_id)?.name, levels[item.difficulty], item.ownership === 'shared' ? 'От тренера' : undefined].filter(Boolean).join(' · ')}
          href={detailsRoute(item.id)} kind={item.is_favorite ? 'star' : 'exercise'} />)}
        {!!first && offset < first.total && <Action label={moreError ? 'Повторить загрузку' : 'Показать ещё'} busy={moreBusy} onPress={() => void more()} />}
      </>}
    {authorized && <Action label="Создать упражнение" onPress={() => setPanel('create')} />}
    {panel === 'filters' && <HomeSheet title="Категории" close={() => setPanel(undefined)} busy={false}>
      <Action label="Все категории" selected={!category} onPress={() => { setCategory(undefined); setPanel(undefined); }} />
      {categories.state.kind === 'loading' && <Loading label="Загружаем категории…" />}
      {categories.state.kind === 'error' && <Action label="Повторить" onPress={categories.reload} />}
      {categoryList?.map((item) => <Action key={item.id} label={`${item.name} · ${item.exercise_count}`}
        selected={category === item.id} appearance="list" onPress={() => { setCategory(item.id); setPanel(undefined); }} />)}
    </HomeSheet>}
    {panel === 'create' && <ExerciseForm close={() => setPanel(undefined)} saved={(item) => {
      setPanel(undefined);
      router.push(detailsRoute(item.id));
    }} />}
  </>;
}

export function ExerciseDetailsScreen() {
  const { exerciseId } = useLocalSearchParams<{ exerciseId?: string }>();
  if (typeof exerciseId !== 'string' || !uuidPattern.test(exerciseId)) return <>
    <HomeHeader title="Упражнение" /><Empty title="Упражнение недоступно" />
  </>;
  return <ExerciseDetail key={exerciseId} id={exerciseId} />;
}

function ExerciseDetail({ id }: { id: string }) {
  const { editor, authorized, queries } = useWorkout();
  const router = useRouter();
  const load = useCallback(() => authorized ? editor.exercise(id) : Promise.resolve(undefined), [authorized, editor, id]);
  const { state, reload } = useFresh(editor.access, load);
  const { read: programs } = useRead(queries.list, queries);
  const result = authorized && state.kind === 'ready' ? state.value : undefined;
  const [updated, setUpdated] = useState<{ base: ExerciseDetails; value: ExerciseDetails }>();
  const item = updated && updated.base === result ? updated.value : result;
  const [showHistory, setShowHistory] = useState(false);
  const [panel, setPanel] = useState<'edit' | 'media' | 'program'>();
  const [full, setFull] = useState<string>();
  const [failedMedia, setFailedMedia] = useState<string>();
  const [remove, setRemove] = useState<'exercise' | string>();
  const [video, setVideo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const lock = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => lock.current?.abort(), []);
  async function act(work: (signal: AbortSignal) => Promise<void>) {
    if (!authorized || lock.current) return;
    const controller = new AbortController();
    lock.current = controller;
    setBusy(true); setError(undefined);
    try { await work(controller.signal); }
    catch (cause) {
      if (!controller.signal.aborted && editor.access.isCurrent()) setError(editorIssue(cause) === 'rejected'
        ? 'Проверьте формат файла или адрес видео.' : 'Действие не удалось. Перед повтором проверьте карточку.');
    } finally {
      lock.current = undefined;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <>
    <HomeHeader title="Упражнение" />
    {!authorized && <Empty title="Карточка доступна онлайн" description="Подключитесь к сети, чтобы загрузить описание и медиа." />}
    {authorized && state.kind === 'loading' && <Loading label="Загружаем упражнение…" />}
    {authorized && state.kind === 'error' && <Empty title="Упражнение недоступно"><Action label="Повторить" onPress={reload} /></Empty>}
    {error && !panel && !remove && <Copy kind="error">{error}</Copy>}
    {item && <>
      <Card>
        <View style={[styles.row, { justifyContent: 'space-between', flexWrap: 'nowrap' }]}>
          <View style={{ flex: 1 }}><Copy kind="section">{item.name}</Copy></View>
          <Action label={item.is_favorite ? 'Убрать из избранного' : 'В избранное'} selected={item.is_favorite} disabled={busy}
            onPress={() => void act(async () => {
              const saved = await editor.favorite(id, !item.is_favorite);
              if (result) setUpdated({ base: result, value: { ...item, is_favorite: saved.is_favorite } });
            })} />
        </View>
        {!!item.alt_names.length && <Copy kind="muted">Также: {item.alt_names.join(', ')}</Copy>}
        <View style={styles.row}>
          <Status tone="warning">{levels[item.difficulty]}</Status>
          {item.ownership !== 'global' && <Status tone={item.ownership === 'shared' ? 'trainer' : 'neutral'}>
            {item.ownership === 'shared' ? 'От тренера' : 'Своё'}</Status>}
        </View>
      </Card>
      {item.media.filter((media) => item.ownership === 'global' || media.kind !== 'image').sort((a, b) => a.position - b.position).map((media) => {
        const url = mediaUrl(media.url);
        if (!url) return null;
        const image = media.kind === 'gif' || media.kind === 'image';
        return <Card key={media.id} style={image ? local.mediaCard : undefined}>
          {image && failedMedia !== media.id && <Image source={{ uri: url }} accessibilityLabel={media.kind === 'gif' ? 'GIF упражнения' : 'Иллюстрация упражнения'}
            style={local.media} resizeMode="cover" onError={() => setFailedMedia(media.id)} />}
          {failedMedia === media.id ? <Action label="Повторить загрузку медиа" onPress={() => { setFailedMedia(undefined); reload(); }} />
            : <Action label={image ? media.kind === 'gif' ? 'Открыть GIF на весь экран' : 'Увеличить изображение' : 'Смотреть видео'}
              onPress={() => image ? setFull(url) : void Linking.openURL(url).catch(() => setError('Не удалось открыть видео.'))} />}
          {item.ownership === 'own' && <Action label="Удалить медиа" tone="quiet" disabled={busy} onPress={() => setRemove(media.id)} />}
        </Card>;
      })}
      {!!item.ownership && !item.media.some((media) => (item.ownership === 'global' || media.kind !== 'image') && mediaUrl(media.url)) &&
        <Copy kind="muted">Медиа пока нет.</Copy>}
      {!!(item.description || item.steps.length || item.contraindications) && <Card>
        <Copy kind="heading">Описание упражнения</Copy>
        {!!item.description && <Copy>{item.description}</Copy>}
        {!!item.steps.length && <><Copy kind="heading">Как выполнять</Copy>{item.steps.map((step, index) =>
          <Copy key={index}>{index + 1}. {step}</Copy>)}</>}
        {!!item.contraindications && <><Status tone="warning">Противопоказания</Status><Copy>{item.contraindications}</Copy></>}
      </Card>}
      <Action label={showHistory ? 'Скрыть историю выполнения' : 'История выполнения'} onPress={() => setShowHistory(!showHistory)} />
      {showHistory && <ExerciseHistory target={{ id, kind: 'exercise' }} />}
      {item.ownership === 'own' && <View style={styles.row}>
        <Action label="Изменить упражнение" onPress={() => setPanel('edit')} disabled={busy} />
        <Action label="Добавить GIF или видео" onPress={() => { setError(undefined); setPanel('media'); }} disabled={busy} />
        <Action label="Удалить упражнение" tone="quiet" onPress={() => setRemove('exercise')} disabled={busy} />
      </View>}
      <Action label="Добавить в тренировку" tone="primary" onPress={() => setPanel('program')} />
    </>}
    {remove && item?.ownership === 'own' && <HomeSheet title={remove === 'exercise' ? 'Удалить упражнение?' : 'Удалить медиа?'} busy={busy} close={() => setRemove(undefined)}>
      {error && <Copy kind="error">{error}</Copy>}
      <Action label="Удалить" tone="danger" busy={busy} onPress={() => void act(async () => {
        if (remove === 'exercise') { await editor.deleteExercise(id); router.replace(catalogRoute); }
        else { await editor.deleteMedia(id, remove); setRemove(undefined); reload(); }
      })} />
      <Action label="Отмена" disabled={busy} onPress={() => setRemove(undefined)} />
    </HomeSheet>}
    {panel === 'edit' && item && <ExerciseForm initial={item} close={() => setPanel(undefined)} saved={() => { setPanel(undefined); reload(); }} />}
    {panel === 'media' && item && <HomeSheet title="GIF или видео" busy={busy} close={() => setPanel(undefined)}>
      {editor.canPickGif() && <Action label="Выбрать GIF" disabled={busy} onPress={() => void act(async (signal) => {
        if (await editor.uploadGif(id, signal) && !signal.aborted) { setPanel(undefined); reload(); }
      })} />}
      <Field label="Ссылка на видео" value={video} onChangeText={setVideo} placeholder="https://" autoCapitalize="none" keyboardType="url" />
      {error && <Copy kind="error">{error}</Copy>}
      <Action label="Добавить видео" tone="primary" busy={busy} disabled={!mediaUrl(video.trim(), true)} onPress={() => void act(async () => {
        await editor.linkVideo(id, video.trim()); setVideo(''); setPanel(undefined); reload();
      })} />
    </HomeSheet>}
    {panel === 'program' && item && <HomeSheet title="Добавить в программу" busy={false} close={() => setPanel(undefined)}>
      {programs.kind === 'loading' && <Loading label="Загружаем программы…" />}
      {programs.kind === 'error' && <Copy kind="error">Не удалось открыть список программ.</Copy>}
      {programs.kind === 'ready' && programs.value?.entries.map((program) => <WorkoutRow key={program.id} title={program.name}
        subtitle={programCounts(program.dayCount, program.exerciseCount)}
        href={{ pathname: '/workout/editor', params: { programId: program.id, exerciseId: id } }} onPress={() => setPanel(undefined)} />)}
      <Action label="Создать программу" href={{ pathname: '/workout/editor', params: { exerciseId: id } }} onPress={() => setPanel(undefined)} />
    </HomeSheet>}
    {full && item && <HomeSheet title={item.name} busy={false} close={() => setFull(undefined)}>
      <Image source={{ uri: full }} style={local.full} resizeMode="contain" accessibilityLabel="Демонстрация упражнения" />
    </HomeSheet>}
  </>;
}

function mediaUrl(value: string, secureOnly = false) {
  try {
    const parsed = new URL(value);
    if (parsed.username || parsed.password) return;
    if (parsed.protocol === 'https:' || !secureOnly && parsed.protocol === 'http:') return parsed.href;
  } catch { return; }
}

function ExerciseForm({ initial, close, saved }: { initial?: ExerciseDetails; close(): void; saved(item: ExerciseDetails): void }) {
  const { editor, authorized } = useWorkout();
  const [draft, setDraft] = useState<ExerciseDraft>(() => ({
    name: initial?.name ?? '', category_id: initial?.category_id ?? '', difficulty: initial?.difficulty ?? 'beginner',
    description: initial?.description ?? '', alt_names: initial?.alt_names ?? [], contraindications: initial?.contraindications ?? '',
    steps: initial?.steps ?? [],
  }));
  const [aliases, setAliases] = useState(draft.alt_names.join('\n'));
  const [instructions, setInstructions] = useState(draft.steps.join('\n'));
  const [error, setError] = useState<string>();
  const [unknown, setUnknown] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const load = useCallback(() => authorized ? editor.categories() : Promise.resolve(undefined), [authorized, editor]);
  const categories = useFresh(editor.access, load);
  return <HomeSheet title={initial ? 'Редактировать упражнение' : 'Создать упражнение'} close={close} busy={busy}>
    <Field label="Название" value={draft.name} maxLength={255} editable={!busy} onChangeText={(name) => setDraft({ ...draft, name })} />
    <Copy kind="heading">Категория</Copy>
    {categories.state.kind === 'loading' && <Loading label="Загружаем категории…" />}
    {categories.state.kind === 'error' && <Action label="Повторить" onPress={categories.reload} />}
    {categories.state.kind === 'ready' && <View style={styles.row}>{categories.state.value?.map((category) => <Action key={category.id}
      disabled={busy} label={category.name} selected={draft.category_id === category.id} onPress={() => setDraft({ ...draft, category_id: category.id })} />)}</View>}
    <Copy kind="heading">Сложность</Copy>
    <View style={styles.row}>{(Object.keys(levels) as ExerciseDifficulty[]).map((difficulty) => <Action key={difficulty} label={levels[difficulty]}
      disabled={busy} selected={draft.difficulty === difficulty} onPress={() => setDraft({ ...draft, difficulty })} />)}</View>
    <Field label="Описание" multiline value={draft.description} editable={!busy} onChangeText={(description) => setDraft({ ...draft, description })} />
    <Field label="Другие названия · по одному на строку" multiline value={aliases} editable={!busy} onChangeText={setAliases} />
    <Field label="Как выполнять · по одному шагу на строку" multiline value={instructions} editable={!busy} onChangeText={setInstructions} />
    <Field label="Противопоказания" multiline value={draft.contraindications} editable={!busy}
      onChangeText={(contraindications) => setDraft({ ...draft, contraindications })} />
    {error && <Confirmation label="Ошибка сохранения"><Copy kind="error">{error}</Copy></Confirmation>}
    <Action label="Сохранить упражнение" tone="primary" busy={busy} disabled={!authorized || unknown || !draft.name.trim() || !draft.category_id}
      onPress={() => {
        if (lock.current) return;
        lock.current = true; setBusy(true); setError(undefined);
        void editor.saveExercise({ ...draft, name: draft.name.trim(), alt_names: listLines(aliases), steps: listLines(instructions) }, initial?.id)
          .then(saved, (cause) => {
            if (!editor.access.isCurrent()) return;
            if (cause instanceof EditorError && cause.issue === 'conflict') {
              setError('Сохранение отклонено. Проверьте, доступно ли создание ещё одного упражнения.');
              return;
            }
            const issue = editorIssue(cause);
            setUnknown(!initial && issue === 'request');
            setError(issue === 'rejected' ? 'Проверьте поля упражнения.' : !initial && issue === 'request'
              ? 'Не удалось подтвердить создание. Проверьте каталог перед повтором.' : 'Не удалось сохранить упражнение.');
          }).finally(() => { lock.current = false; if (editor.access.isCurrent()) setBusy(false); });
      }} />
  </HomeSheet>;
}

const local = StyleSheet.create({
  mediaCard: { padding: space.xs, overflow: 'hidden' },
  media: { width: '100%', aspectRatio: 2.2, borderRadius: radius.control },
  full: { width: '100%', height: 330, borderRadius: radius.control },
});
