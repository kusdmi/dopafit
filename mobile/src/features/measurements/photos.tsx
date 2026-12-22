import { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import type { Measurements, PrivatePhoto } from '../../data/measurements';
import { angles, photoKinds, type Angle, type Measurement } from '../../domain/measurements';
import { HomeGlyph } from '../workout-mvp/home-ui';
import { radius, space, type } from '../workout-mvp/theme';
import { Action, Copy, Loading, usePalette } from '../workout-mvp/ui';

export const photoIcon = 'M3 7h4l2-3h6l2 3h4v13H3zM15 13a3 3 0 1 1-6 0 3 3 0 0 1 6 0z';

export function PhotoSlots({ available, opened, busy, onSelect, onRemove, draft }: {
  available: readonly Angle[]; opened?: Angle; busy: boolean; onSelect(angle: Angle): void;
  onRemove(angle: Angle): void; draft?: boolean;
}) {
  const c = usePalette();
  return <View style={local.grid}>
    {photoKinds.map((angle) => {
      const exists = available.includes(angle);
      const title = exists ? draft ? 'Заменить фото' : opened === angle ? 'Закрыть фото' : 'Открыть фото' : 'Добавить фото';
      return <View key={angle} style={local.slot}>
        <Action label={title + ': ' + angles[angle]} disabled={busy} onPress={() => onSelect(angle)}
          style={[local.tile, { borderColor: c.line, backgroundColor: exists ? c.accentSoft : c.bg }]}
          adornment={<View style={local.tileContent}>
            <HomeGlyph path={exists && draft ? 'm5 12 4 4L19 6' : photoIcon} color={exists ? c.accentInk : c.muted} size={20} />
            <Text style={[type.caption, { color: exists ? c.accentInk : c.muted }]}>{draft && exists ? 'Фото выбрано' : title}</Text>
          </View>} />
        <Text style={[type.caption, { color: c.text }]}>{angles[angle]}</Text>
        {exists && <Action label={'Удалить фото: ' + angles[angle]} displayLabel="Удалить" tone="danger" disabled={busy}
          onPress={() => onRemove(angle)} />}
      </View>;
    })}
  </View>;
}

function Preview({ measurements, id, angle }: { measurements: Measurements; id: string; angle: Angle }) {
  const c = usePalette();
  const [photo, setPhoto] = useState<PrivatePhoto>();
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  useEffect(() => {
    let live = true;
    let current: PrivatePhoto | undefined;
    void measurements.photo(id, angle).then((value) => {
      if (!live || !measurements.access.isCurrent()) { value.dispose(); return; }
      current = value;
      setPhoto(value);
    }, () => { if (live && measurements.access.isCurrent()) setState('error'); });
    return () => { live = false; current?.dispose(); };
  }, [measurements, id, angle]);
  return <>
    {state === 'loading' && <Loading label="Открываем приватное фото…" />}
    {state === 'error' && <Copy kind="error">Не удалось открыть фото. Закройте его и попробуйте снова.</Copy>}
    {photo && state !== 'error' && measurements.access.isCurrent() && <Image testID="measurement-private-photo"
      accessible accessibilityLabel={`Фото прогресса: ${angles[angle]}`} source={{ uri: photo.uri, cache: 'reload' }}
      resizeMode="contain" style={[local.photo, { backgroundColor: c.inset }]} onLoad={() => setState('ready')} onError={() => setState('error')} />}
    {state === 'ready' && <Copy kind="muted" testID="measurement-photo-opened">Фото открыто: {angles[angle]}</Copy>}
  </>;
}

export function Photos({ measurements, record, busy, upload, remove }: { measurements: Measurements; record: Measurement;
  busy: boolean; upload(angle: Angle): void; remove(angle: Angle): void;
}) {
  const [preview, show] = useState<Angle>();
  return <>
    <Copy kind="heading">Фото прогресса</Copy>
    <Copy kind="muted">Только для вас. JPEG, PNG или WebP до 10 МиБ.</Copy>
    <PhotoSlots available={record.photos} opened={preview} busy={busy} onSelect={(angle) => {
      if (record.photos.includes(angle)) show(preview === angle ? undefined : angle);
      else { show(undefined); upload(angle); }
    }} onRemove={(angle) => { show(undefined); remove(angle); }} />
    {preview && record.photos.includes(preview) && <Preview key={preview} measurements={measurements} id={record.id} angle={preview} />}
  </>;
}

const local = StyleSheet.create({
  photo: { width: '100%', height: 240, borderRadius: radius.control },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: space.sm },
  slot: { width: '48.5%', minWidth: 0, gap: space.xxs },
  tile: { minHeight: 104, borderWidth: 1 },
  tileContent: { alignItems: 'center', gap: space.xs },
});
