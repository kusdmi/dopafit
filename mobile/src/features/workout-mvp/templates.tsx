import { ReadStatus, useFresh } from '../trainer-workspace/state';
import { View } from 'react-native';
import { useWorkout } from './runtime';
import { Action, Copy, Empty } from './ui';
import { programCounts, ProgramsTabs, WorkoutRow } from './workout-design';

export function TemplatesScreen() {
  const { authorized, online } = useWorkout();
  return <>
    <Copy kind="title">Программы</Copy>
    <ProgramsTabs selected="standard" />
    {authorized ? <Templates /> : <Copy>{online ? 'Войдите снова для доступа к шаблонам.' : 'Без сети шаблоны недоступны.'}</Copy>}
    <WorkoutRow title="Все упражнения" subtitle="Каталог и избранное" kind="exercise" href="/workout/exercises" />
  </>;
}

function Templates() {
  const { editor } = useWorkout();
  const { state, reload } = useFresh(editor.access, editor.templates);
  return <>
    <ReadStatus state={state} label="Загружаем шаблоны…" />
    {state.kind === 'error' && <Action label="Повторить" onPress={reload} />}
    {state.kind === 'ready' && (state.value.length ? state.value.map((row) => <View key={row.id} testID={`template-${row.id}`}>
      <WorkoutRow href={{ pathname: '/workout/program', params: { templateId: row.id } }} label="Посмотреть шаблон"
        title={row.name} subtitle={programCounts(row.dayCount, row.exerciseCount)} />
    </View>) : <Empty title="Нет стандартных программ." />)}
  </>;
}
