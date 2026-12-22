import { useState, type ReactNode } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { metricKeys, metrics, type Angle, type CustomField, type MeasurementForm, type Metric } from '../../domain/measurements';
import { HomeGlyph, HomeSheet } from '../workout-mvp/home-ui';
import { control, radius, space, type } from '../workout-mvp/theme';
import { Action, Card, Copy, Divider, Field, usePalette } from '../workout-mvp/ui';
import { Disclosure, layout, MeasurementDate, MetricField } from './controls';
import { PhotoSlots, photoIcon } from './photos';

export const primaryMetrics = ['weight', 'waist', 'chest'] as const;
const extraMetrics = metricKeys.filter((metric) => !primaryMetrics.some((primary) => metric === primary));
const settings = 'M4 7h16M4 17h16m-10-13v6m4 4v6';

export function Editor({ form, editing, client, busy, status, photos, onPhoto, removePhoto, onEdit, onCancel, onSave }: {
  form: MeasurementForm; editing: boolean; client: boolean; busy: boolean; status: ReactNode;
  photos: Angle[]; onPhoto(angle: Angle): void; removePhoto(angle: Angle): void;
  onEdit(form: MeasurementForm): void; onCancel(): void; onSave(): void;
}) {
  const c = usePalette();
  const { width } = useWindowDimensions();
  const [all, setAll] = useState(false);
  const [showPhotos, setShowPhotos] = useState(false);
  const [field, setField] = useState<CustomField>();
  const standardField = (key: Metric) => <MetricField key={key} label={metrics[key][0]} unit={metrics[key][1]}
    testID={'measurement-' + key} value={form.standard[key] ?? ''} disabled={busy}
    onChange={(value) => onEdit({ ...form, standard: { ...form.standard, [key]: value } })} />;
  function changeCustom(next: CustomField & { input: string }) {
    onEdit({ ...form, custom: form.custom.map((row) => row.slot === next.slot ? next : row) });
  }
  return <View style={layout.stack}>
    <View style={layout.smallGap}>
      {client || editing ? <Copy kind="heading">{editing ? 'Редактировать замер' : 'Добавить замер'}</Copy>
        : <Text accessibilityRole="header" aria-level={2} style={[width < 380 ? type.section : type.title, { color: c.text }]}>Данные антропометрии</Text>}
      {!client && !editing && <Copy kind="muted">Введите ваши замеры в выбранную дату</Copy>}
    </View>
    <Card style={[layout.compactCard, { borderWidth: 0 }]}>
      <MeasurementDate label="Дата" value={form.date} testID="measurement-date-input" disabled={busy} long
        onChange={(date) => onEdit({ ...form, date })} />
      <Divider />
      <View style={layout.line}>{primaryMetrics.map(standardField)}</View>
    </Card>
    <Disclosure label="Дополнительные измерения" icon={settings} open={all} onPress={() => setAll(!all)}>
      <View style={layout.stack}>
        {extraMetrics.map((key, index) => index % 2 === 0 && <View key={key} style={layout.line}>
          {standardField(key)}{extraMetrics[index + 1] && standardField(extraMetrics[index + 1])}
        </View>)}
        {form.custom.map((custom, index) => index % 2 === 0 && <View key={custom.slot} style={layout.line}>
          {form.custom.slice(index, index + 2).map((value) => <View key={value.slot} style={[layout.fill, local.customRow]}>
            <MetricField label={value.name} unit={value.unit} value={value.input} testID={'measurement-custom-' + value.slot}
              disabled={busy} onChange={(input) => changeCustom({ ...value, input })} />
            <Action label={'Настроить поле ' + value.name} disabled={busy} onPress={() => setField(value)} style={local.customAction}
              adornment={<HomeGlyph path={settings} color={c.muted} size={19} />} />
          </View>)}
          {form.custom.length === index + 1 && <View style={layout.fill} />}
        </View>)}
      </View>
    </Disclosure>
    {!client && !editing && <Disclosure label="Фотографии" icon={photoIcon} open={showPhotos} onPress={() => setShowPhotos(!showPhotos)}>
      <PhotoSlots available={photos} busy={busy} draft onSelect={onPhoto} onRemove={removePhoto} />
    </Disclosure>}
    {status}
    <Action label="Сохранить замер" displayLabel="Сохранить" testID="save-measurement" tone="primary" busy={busy} onPress={onSave} />
    {editing && <Action label="Отмена" tone="quiet" disabled={busy} onPress={onCancel} />}
    {field && <HomeSheet title="Настройка поля" close={() => setField(undefined)} busy={false}>
      <Field label="Название" maxLength={50} value={field.name} onChangeText={(name) => setField({ ...field, name })} />
      <Field label="Единица измерения" maxLength={10} value={field.unit} onChangeText={(unit) => setField({ ...field, unit })} />
      <Action label="Применить" tone="primary" disabled={!field.name.trim()} onPress={() => {
        const input = form.custom.find(({ slot }) => slot === field.slot)?.input ?? '';
        changeCustom({ slot: field.slot, name: field.name.trim(), unit: field.unit.trim(), input });
        setField(undefined);
      }} />
      <Action label="Отмена" onPress={() => setField(undefined)} />
    </HomeSheet>}
  </View>;
}

const local = StyleSheet.create({
  customRow: { flexDirection: 'row', alignItems: 'flex-end', gap: space.xxs },
  customAction: { paddingHorizontal: 0, width: control.touch, borderRadius: radius.control },
});
