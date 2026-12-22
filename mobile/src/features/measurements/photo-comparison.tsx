import { useCallback, useContext, useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import type { Measurements, PrivatePhoto } from '../../data/measurements';
import { angles, dateLabel, photoKinds, type Angle } from '../../domain/measurements';
import { russianCountForm } from '../../domain/russian-plural';
import { AccountRouteContext } from '../account-settings/shared';
import { AnalyticsSelector, AnalyticsToggle, AnalyticsToggles, premiumAnalytics } from '../analytics/analytics-ui';
import { useFresh } from '../trainer-workspace/state';
import { HomeSheet } from '../workout-mvp/home-ui';
import { radius, space, usePalette } from '../workout-mvp/theme';
import { Action, Card, Copy, Empty, Loading } from '../workout-mvp/ui';
import { layout } from './controls';

type Side = 'first' | 'second';
const names = { first: 'Было', second: 'Стало' };
const titleDate = (date: string) => new Date(date + 'T12:00:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });

export function PhotoComparison({ measurements }: { measurements: Measurements }) {
  const account = useContext(AccountRouteContext)?.account;
  const [angle, setAngle] = useState<Angle>('front');
  const [chosen, setChosen] = useState<Partial<Record<Side, string>>>({});
  const [side, setSide] = useState<Side>();
  const loadDates = useCallback(() => measurements.photoDates(angle), [measurements, angle]);
  const range = useFresh(measurements.access, loadDates);
  const loadTier = useCallback(() => account ? account.read('subscription') : Promise.resolve(undefined), [account]);
  const tier = useFresh(measurements.access, loadTier);
  const limited = tier.state.kind === 'ready' && tier.state.value?.is_active === false;
  const dates = range.state.kind === 'ready' ? range.state.value : undefined;
  const first = chosen.first && dates?.includes(chosen.first) ? chosen.first : undefined;
  const second = chosen.second && dates?.includes(chosen.second) ? chosen.second : undefined;
  const choices = side === 'first' ? dates?.filter((date) => !second || date < second) : dates?.filter((date) => !first || date > first);

  return <>
    <View style={layout.smallGap}>
      <Copy kind="section">Сравнение фото прогресса</Copy>
      {limited && <Action label="Фото за всю историю" href={premiumAnalytics} tone="accent" />}
    </View>
    <AnalyticsToggles label="Ракурс">{photoKinds.map((value) => <AnalyticsToggle key={value} label={angles[value]}
      selected={angle === value} stretch onPress={() => {
        if (angle !== value) { setAngle(value); setChosen({}); setSide(undefined); }
      }} />)}</AnalyticsToggles>
    <View style={layout.line}>
      {(['first', 'second'] as const).map((value) => {
        const date = value === 'first' ? first : second;
        return <AnalyticsSelector key={value} label={names[value]} value={date ? dateLabel(date) : 'Выберите дату'}
          disabled={!dates || dates.length < 2} open={() => setSide(value)} />;
      })}
    </View>
    {range.state.kind === 'loading' && <Loading label="Загружаем доступные даты…" />}
    {range.state.kind === 'error' && <Empty title="Не удалось загрузить даты фото"><Action label="Повторить" onPress={range.reload} /></Empty>}
    {dates && dates.length < 2 && <Empty title={dates.length ? 'Для сравнения нужны два фото' : 'Нет фото для этого ракурса'}
      description="Добавьте фотографии в своих замерах или выберите другой ракурс." />}
    {first && second && first < second && <Pair key={[angle, first, second].join(':')}
      measurements={measurements} angle={angle} first={first} second={second} />}
    {side && <HomeSheet title={'Выберите дату «' + names[side] + '»'} close={() => setSide(undefined)} busy={false}>
      {choices?.map((date) => <Action key={date} label={titleDate(date)} appearance="list" selected={chosen[side] === date} onPress={() => {
        setChosen({ ...chosen, [side]: date }); setSide(undefined);
      }} />)}
      {!choices?.length && <Copy kind="muted">Для этого периода нет подходящих фото. Измените вторую дату.</Copy>}
      {!!chosen[side] && <Action label="Сбросить дату" onPress={() => { setChosen({ ...chosen, [side]: undefined }); setSide(undefined); }} />}
    </HomeSheet>}
  </>;
}

function Pair({ measurements, angle, first, second }: { measurements: Measurements; angle: Angle; first: string; second: string }) {
  const load = useCallback(() => measurements.comparePhotos(angle, first, second), [measurements, angle, first, second]);
  const { state, reload } = useFresh(measurements.access, load);
  if (state.kind === 'loading') return <Loading label="Подбираем фотографии…" />;
  if (state.kind === 'error') return <Empty title="Не удалось открыть сравнение" description="Проверьте даты и доступ к фотографиям.">
    <Action label="Повторить сравнение" onPress={reload} />
  </Empty>;
  const days = Math.round((Date.parse(second) - Date.parse(first)) / 86400000);
  const day = russianCountForm(days, 'день', 'дня', 'дней');
  return <>
    <View style={[layout.line, styles.photos]}>
      <Photo measurements={measurements} id={state.value.firstId} angle={angle} side="first" retry={reload} />
      <Photo measurements={measurements} id={state.value.secondId} angle={angle} side="second" retry={reload} />
    </View>
    <Card>
      <Copy kind="muted">Период сравнения · {days} {day}</Copy>
      <Copy>{dateLabel(first)} — {dateLabel(second)}</Copy>
    </Card>
  </>;
}

function Photo({ measurements, id, angle, side, retry }: {
  measurements: Measurements; id: string; angle: Angle; side: Side; retry(): void;
}) {
  const c = usePalette();
  const [photo, setPhoto] = useState<PrivatePhoto>();
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true;
    let owned: PrivatePhoto | undefined;
    setPhoto(undefined); setLoaded(false); setError(false);
    void measurements.photo(id, angle).then((value) => {
      if (!live || !measurements.access.isCurrent()) { value.dispose(); return; }
      owned = value;
      setPhoto(value);
    }, () => { if (live) setError(true); });
    return () => { live = false; owned?.dispose(); };
  }, [measurements, id, angle]);
  return <View style={[layout.fill, styles.tile, { backgroundColor: c.inset }]}>
    {photo && !error && <Image source={{ uri: photo.uri, cache: 'reload' }} accessibilityLabel={'Фото прогресса, ' + names[side]}
      testID={'comparison-photo-' + side} style={styles.image} resizeMode="contain" onLoad={() => setLoaded(true)} onError={() => setError(true)} />}
    {!loaded && !error && <View style={styles.load}><Loading label="Загружаем фото…" /></View>}
    {error && <View style={styles.load}><Action label={'Повторить фото «' + names[side] + '»'} onPress={retry} /></View>}
  </View>;
}

const styles = StyleSheet.create({
  photos: { alignItems: 'stretch' },
  tile: { aspectRatio: 0.8, borderRadius: radius.panel, overflow: 'hidden' },
  image: { width: '100%', height: '100%' },
  load: { ...StyleSheet.absoluteFill, padding: space.xs, justifyContent: 'center', alignItems: 'center' },
});
