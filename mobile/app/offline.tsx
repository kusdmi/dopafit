import { Action, Card, Copy, Frame } from '../src/features/workout-mvp/ui';

export default function OfflineInfo() {
  return <Frame form>
    <Copy kind="title">Работа без сети</Copy>
    <Card>
      <Copy>На Web оболочка доступна без сети после первой успешной загрузки и подготовки кэша.</Copy>
      <Copy>Сетевая синхронизация требует подтверждённой серверной сессии.</Copy>
    </Card>
    <Action href="/" label="На главную" />
  </Frame>;
}
