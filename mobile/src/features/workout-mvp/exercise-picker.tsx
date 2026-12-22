import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { editorIssue, type EditorIssue, type ExercisePage } from '../../data/programs/editor';
import type { ExerciseChoice } from '../../domain/program-editor';
import { useWorkout } from './runtime';
import { Action, Card, Copy, Empty, Field, Loading, Sheet, styles } from './ui';
import { WorkoutRow } from './workout-design';

type Result = { query: string; offset: number; attempt: number; page?: ExercisePage; issue?: EditorIssue };
export function ExercisePicker({ close, select, message }: {
  close(): void; select(exercise: ExerciseChoice): void; message(issue: EditorIssue): string;
}) {
  const { editor, authorized, online } = useWorkout();
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result>();
  const query = search.trim();
  useEffect(() => {
    if (!authorized) return;
    setResult(undefined);
    let live = true;
    const timer = setTimeout(() => {
      void editor.search(query, offset).then(
        (page) => { if (live && editor.access.isCurrent()) setResult({ query, offset, attempt, page }); },
        (error) => { if (live && editor.access.isCurrent()) setResult({ query, offset, attempt, issue: editorIssue(error) }); },
      );
    }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [editor, authorized, query, offset, attempt]);
  const read = result?.query === query && result.offset === offset && result.attempt === attempt ? result : undefined;
  const page = read?.page;
  return <Sheet close={close} scrollKey={`${offset}`}>
      <View style={styles.row}><Action label="Вернуться в редактор" tone="quiet" onPress={close} /></View>
      <Copy kind="title">Все упражнения</Copy>
      <Card>
        <Field label="Поиск упражнения" testID="editor-exercise-search" value={search} maxLength={100}
          onChangeText={(value) => { setSearch(value); setOffset(0); }} autoCorrect={false} returnKeyType="search" />
        {!authorized && <Copy kind="error">{message(online ? 'session' : 'offline')}</Copy>}
        {authorized && !read && <Loading label="Загружаем упражнения…" />}
        {authorized && read?.issue && <>
          <Copy kind="error">{message(read.issue)}</Copy>
          <Action label="Повторить поиск" onPress={() => setAttempt((n) => n + 1)} />
        </>}
        {authorized && page && <>
          {!page.items.length && <Empty title="Упражнения не найдены." description="Попробуйте другое название." />}
          <Copy kind="muted">Найдено: {page.total}</Copy>
          {page.items.map((exercise) => <WorkoutRow key={exercise.id} title={exercise.name} kind={exercise.is_favorite ? 'star' : 'exercise'}
            testID={`editor-pick-${exercise.id}`} onPress={() => select(exercise)} />)}
          <View style={styles.row}>
            {offset > 0 && <Action label="Предыдущие" onPress={() => setOffset((n) => Math.max(0, n - 25))} />}
            {page.items.length > 0 && offset + page.items.length < page.total && <Action label="Ещё упражнения" onPress={() => setOffset((n) => n + 25)} />}
          </View>
        </>}
      </Card>
  </Sheet>;
}
