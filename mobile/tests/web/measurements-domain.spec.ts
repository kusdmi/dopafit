import { expect, test } from '@playwright/test';
import { MeasurementError, Measurements, type MeasurementsSource } from '../../src/data/measurements';
import { chartPoints, localDate, measurementForm, measurementSeries, metricKeys, validateMeasurement,
  type Measurement, type Values } from '../../src/domain/measurements';
import { russianCountForm } from '../../src/domain/russian-plural';

test('Russian integer counts select the same noun forms as Intl.PluralRules', () => {
  const plural = new Intl.PluralRules('ru');
  for (let count = 0; count <= 125; count++) {
    expect(russianCountForm(count, 'one', 'few', 'many')).toBe(plural.select(count));
  }
});

const id = '816265bd-6a1a-49eb-9e70-a93543992e0b';
const empty = Object.fromEntries(metricKeys.map((key) => [key, null])) as Values;
const measure = (date: string, weight: number | null, custom: Measurement['custom'] = []): Measurement =>
  ({ ...empty, id, date, weight, custom, photos: [], updatedAt: `${date}T18:00:00Z` });

test('dates are local calendar labels; formats and DB precision are validated before submitting', () => {
  expect(localDate(new Date(2025, 0, 2, 0, 7))).toBe('2025-01-02');
  const form = measurementForm([]);
  for (const date of ['2025-02-29', '2025-12-32', '2025-4-01', '2025-03-01T01:00:00Z']) {
    expect(validateMeasurement({ ...form, date })).toHaveProperty('error');
  }
  const date = '2024-02-29';
  for (const weight of ['9999.99', '-1', '1e2', '1,2.3', '1 kg']) {
    expect(validateMeasurement({ ...form, date, standard: { weight } })).toHaveProperty('error');
  }
  expect(validateMeasurement({ ...form, date, standard: { weight: ' 0 ', waist: '9999,9' } })).toHaveProperty('draft', {
    ...empty, weight: 0, waist: 9999.9, date, custom: [],
  });
});

test('chart sorts by calendar date, skips missing values, keeps zero and never mixes custom units', () => {
  const custom = (value: number, unit: string) => [{ slot: 1, name: 'Test', unit, value }];
  const recent = measure('2025-05-05', 77.5, custom(500, 'г'));
  const early = measure('2025-05-01', 0);
  const rows = [recent, measure('2025-05-03', null, custom(1, 'кг')), early, measure('2025-05-02', 70, custom(2, 'кг'))];
  const [weight, kilograms, grams] = measurementSeries(rows);
  expect(weight.latest?.value).toBe(77.5);
  expect(weight.previous?.value).toBe(70);
  expect(weight.delta).toBe(7.5);
  expect(chartPoints(weight.points).map((p) => p.x)).toEqual([0, 0.25, 1]);
  expect(chartPoints(grams.points)).toEqual([{ x: 0.5, y: 0.5 }]);
  expect(grams.previous).toBeUndefined();
  expect(kilograms.delta).toBe(-1);
  expect(measurementForm(custom(1, 'кг'), recent).custom).toEqual([{ slot: 1, name: 'Test', unit: 'г', input: '500' }]);
  expect(rows[0]).toBe(recent);
});

test('bytes and picker copies from a retired owner are disposed, not published or sent', async () => {
  let current = true;
  let byteDisposals = 0;
  let fileDisposals = 0;
  let uploads = 0;
  const scope = { owner: { apiEnvironment: 'https://localhost', userId: id }, isCurrent: () => current };
  let start!: () => void;
  const bytesStarted = new Promise<void>((resolve) => { start = resolve; });
  let finish!: () => void;
  const held = new Promise<void>((resolve) => { finish = resolve; });
  const source = {
    photo: async () => { start(); await held; return { uri: 'local-test-placeholder', dispose: () => { byteDisposals++; } }; },
    upload: async () => { uploads++; },
  } as unknown as MeasurementsSource;
  const flow = new Measurements(scope, () => ({ current: scope.isCurrent, source }), async () => {}, async () => {
    current = false;
    return { file: new Blob([], { type: 'image/png' }), dispose: () => { fileDisposals++; } };
  }, () => id);
  const reading = flow.photo(id, 'front');
  await bytesStarted;
  const signal = new AbortController().signal;
  expect(await flow.selectAndUpload(measure('2025-05-02', 70), 'front', signal, () => {})).toBe(false);
  finish();
  await expect(reading).rejects.toEqual(new MeasurementError('retired'));
  expect({ byteDisposals, fileDisposals, uploads }).toEqual({ byteDisposals: 1, fileDisposals: 1, uploads: 0 });
});
