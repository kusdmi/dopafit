export const metrics = {
  weight: ['Вес', 'кг'], height: ['Рост', 'см'], waist: ['Талия', 'см'], chest: ['Грудь', 'см'], hips: ['Бёдра', 'см'],
  thigh: ['Бедро', 'см'], shoulder: ['Плечи', 'см'], ankle: ['Лодыжка', 'см'], calf: ['Голень', 'см'], biceps: ['Бицепс', 'см'],
  forearm: ['Предплечье', 'см'], wrist: ['Запястье', 'см'], neck: ['Шея', 'см'],
} satisfies Record<string, [string, string]>;
export type Metric = keyof typeof metrics;
export const metricKeys = Object.keys(metrics) as Metric[];
export const angles = { front: 'Спереди', back: 'Сзади', left: 'Слева', right: 'Справа' };
export type Angle = keyof typeof angles;
export const photoKinds = Object.keys(angles) as Angle[];
export const photoMimes = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type PhotoMime = typeof photoMimes[number];
export const isPhotoMime = (type: unknown): type is PhotoMime => photoMimes.some((mime) => mime === type);
// Client cap below the server default of 50 MiB (which includes multipart overhead and is configurable).
export const photoLimit = 10 * 1024 * 1024;

export type CustomField = { slot: number; name: string; unit: string };
export type CustomValue = CustomField & { value: number };
export type Values = Record<Metric, number | null>;
export type Measurement = Values & { id: string; date: string; updatedAt: string; custom: CustomValue[]; photos: Angle[] };
export type MeasurementDraft = Values & { date: string; custom: CustomValue[] };
export type MeasurementForm = { date: string; standard: Partial<Record<Metric, string>>; custom: (CustomField & { input: string })[] };

export function localDate(now = new Date()) {
  return `${String(now.getFullYear()).padStart(4, '0')}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}
export function isMeasurementDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const instant = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(+instant) && instant.toISOString().slice(0, 10) === value;
}
export const dateLabel = (iso: string) => iso.split('-').reverse().join('.');

export function measurementForm(fields: CustomField[], record?: Measurement): MeasurementForm {
  // A historical slot can have a different name/unit; editing must not silently relabel it.
  const recorded = (record?.custom ?? []).map(({ slot, name, unit, value }) => ({ slot, name, unit, input: String(value) }));
  const others = fields.filter(({ slot }) => !recorded.some((c) => c.slot === slot));
  return {
    date: record?.date ?? localDate(),
    standard: Object.fromEntries(metricKeys.map((key) => [key, String(record?.[key] ?? '')])),
    custom: [...recorded, ...others.map(({ slot, name, unit }) => ({ slot, name, unit, input: '' }))],
  };
}

const numberText = /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:e[+-]?\d+)?$/i;
export function validateMeasurement(form: MeasurementForm): { draft: MeasurementDraft } | { error: string } {
  if (!isMeasurementDate(form.date)) return { error: 'Укажите существующую дату в формате ГГГГ-ММ-ДД.' };
  // The API permits future dates; this diary only records measurements already taken.
  if (form.date > localDate()) return { error: 'Дата замера не может быть в будущем.' };
  const values = {} as Values;
  for (const key of metricKeys) {
    const input = form.standard[key]?.trim() ?? '';
    const value = Number(input.replace(',', '.'));
    if (input && (!/^\d+(?:[.,]\d)?$/.test(input) || value > 9999.9)) {
      return { error: `${metrics[key][0]}: введите число от 0 до 9999,9 (${metrics[key][1]}), не больше одного знака после запятой.` };
    }
    values[key] = input ? value : null;
  }
  const custom: CustomValue[] = [];
  for (const { slot, name, unit, input } of form.custom) {
    const text = input.trim();
    if (!text) continue;
    const value = Number(text.replace(',', '.'));
    if (!numberText.test(text) || !Number.isFinite(value)) return { error: `${name}: введите число (${unit}).` };
    custom.push({ slot, name, unit, value });
  }
  if (!custom.length && metricKeys.every((key) => values[key] === null)) return { error: 'Заполните хотя бы один показатель.' };
  return { draft: { ...values, date: form.date, custom } };
}

export function sameMeasurementValues(a: MeasurementDraft, b: MeasurementDraft) {
  return a.date === b.date && metricKeys.every((key) => a[key] === b[key])
    && a.custom.length === b.custom.length && a.custom.every(({ slot, name, unit, value }, i) => {
      const other = b.custom[i];
      return slot === other.slot && name === other.name && unit === other.unit && value === other.value;
    });
}

export function sameMeasurement(a: Measurement, b: Measurement) {
  return a.id === b.id && a.updatedAt === b.updatedAt && sameMeasurementValues(a, b);
}

type Point = { date: string; value: number };
export type Series = { id: string; label: string; unit: string; points: Point[]; latest?: Point; previous?: Point; delta?: number };
export function measurementSeries(history: Measurement[]): Series[] {
  const sorted = [...history].sort((a, b) => a.date.localeCompare(b.date));
  const groups = new Map<string, Series>(metricKeys.map((id) => [id, { id, label: metrics[id][0], unit: metrics[id][1], points: [] }]));
  for (const row of sorted) {
    for (const id of metricKeys) {
      const value = row[id];
      if (value !== null) groups.get(id)!.points.push({ date: row.date, value });
    }
    for (const { slot, name, unit, value } of row.custom) {
      const id = JSON.stringify([slot, name, unit]);
      const group = groups.get(id) ?? { id, label: name || `Показатель ${slot}`, unit, points: [] };
      // One number per date/metric. Keep the first if a historical DTO repeats a custom slot.
      if (group.points.at(-1)?.date !== row.date) group.points.push({ date: row.date, value });
      groups.set(id, group);
    }
  }
  return [...groups.values()].filter((s) => s.points.length).map((s) => {
    const latest = s.points.at(-1);
    const previous = s.points.at(-2);
    const difference = latest && previous ? latest.value - previous.value : undefined;
    return { ...s, latest, previous, delta: Number.isFinite(difference) ? difference : undefined };
  });
}

export function chartPoints(points: Point[]) {
  if (!points.length) return [];
  const time = (p: Point) => Date.parse(`${p.date}T00:00:00Z`);
  const first = time(points[0]);
  const span = time(points.at(-1)!) - first;
  // Normalize before calculating a range so even finite extreme custom values don't overflow.
  const scale = points.reduce((max, p) => Math.max(max, Math.abs(p.value)), 1);
  const min = points.reduce((n, p) => Math.min(n, p.value / scale), Infinity);
  const max = points.reduce((n, p) => Math.max(n, p.value / scale), -Infinity);
  return points.map((point) => ({ x: span ? (time(point) - first) / span : 0.5,
    y: max === min ? 0.5 : (max - point.value / scale) / (max - min) }));
}
