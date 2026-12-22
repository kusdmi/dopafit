import { uuidPattern } from './identity';
import type { ProgramDay, ProgramKind, ProgramSlot } from './program';

export type ExerciseChoice = { readonly id: string; readonly name: string };
export type EditorVariant = { readonly id: string; readonly exercise: ExerciseChoice | { id: null; name: string } | null;
  readonly sets: string; readonly reps: string };
export type EditorSlot = { readonly id: string; readonly kind: ProgramSlot['kind']; readonly variants: readonly EditorVariant[] };
export type EditorDay = { readonly id: string; readonly name: string; readonly slots: readonly EditorSlot[] };
export type EditorProgram = { readonly id: string; readonly kind: ProgramKind; readonly name: string; readonly days: readonly EditorDay[] };
export type EditorSnapshot = { readonly program: EditorProgram; readonly updatedAt: string };

export const emptyProgram = (id: string): EditorProgram => ({ id, name: '', kind: 'custom', days: [] });
export const newVariant = (id: string, exercise: EditorVariant['exercise'] = null): EditorVariant => ({ id, exercise, sets: '3', reps: '10' });
export const newSlot = (kind: EditorSlot['kind'], uuid: () => string): EditorSlot => ({ kind, id: uuid(),
  variants: Array.from({ length: kind === 'drop_set' ? 2 : 1 }, () => newVariant(uuid())) });

export const mapDay = (program: EditorProgram, id: string, edit: (day: EditorDay) => EditorDay): EditorProgram =>
  ({ ...program, days: program.days.map((d) => d.id === id ? edit(d) : d) });
export const mapSlot = (day: EditorDay, id: string, edit: (slot: EditorSlot) => EditorSlot): EditorDay =>
  ({ ...day, slots: day.slots.map((s) => s.id === id ? edit(s) : s) });
export function plan(slot: EditorSlot, id: string, field: 'sets' | 'reps', value: string): EditorSlot {
  return { ...slot, variants: slot.variants.map((v) => v.id === id || (slot.kind === 'drop_set' && field === 'sets') ? { ...v, [field]: value } : v) };
}
export function choose(slot: EditorSlot, id: string, choice: ExerciseChoice, replacementId: string): EditorSlot {
  // Keep the chosen variant's identity when unchanged; never repoint a saved ID at a different exercise.
  return { ...slot, variants: slot.variants.map((v) => v.id !== id || v.exercise?.id === choice.id ? v
    : { ...v, id: v.exercise ? replacementId : v.id, exercise: choice }) };
}
export function move<T>(items: readonly T[], index: number, delta: -1 | 1): readonly T[] {
  const target = index + delta;
  if (index < 0 || index >= items.length || target < 0 || target >= items.length) return items;
  const next = [...items];
  [next[index], next[target]] = [next[target]!, next[index]!];
  return next;
}

export function fromTree(program: { id: string; kind: ProgramKind; name: string; days: readonly ProgramDay[] }): EditorProgram {
  return { id: program.id, kind: program.kind, name: program.name, days: program.days.map((day) => ({ id: day.id, name: day.name,
    slots: day.slots.map((s) => ({ id: s.id, kind: s.kind, variants: s.variants.map((v) => ({ id: v.id,
      exercise: { id: v.exerciseId, name: v.name }, sets: String(v.sets), reps: String(v.reps) })) })) })) };
}

export function copyTemplate(source: EditorProgram, uuid: () => string): EditorProgram {
  const suffix = ' (копия)';
  return { ...source, id: uuid(), name: source.name.slice(0, 255 - suffix.length) + suffix,
    days: source.days.map((day) => ({ ...day, id: uuid(), slots: day.slots.map((slot) => ({ ...slot, id: uuid(),
      variants: slot.variants.map((variant) => ({ ...variant, id: uuid() })),
    })) })),
  };
}

const count = (value: string, max: number) => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= max;
export function invalidProgram(program: EditorProgram, base?: EditorSnapshot): string | undefined {
  if (!program.name.trim() || program.name.length > 255) return 'Введите название программы (1–255 символов).';
  if (!program.days.length || program.days.length > 10) return 'Добавьте от 1 до 10 дней.';
  if (!program.days.some((d) => d.slots.length)) return 'Добавьте хотя бы одно упражнение в программу.';
  const seen = new Set<string>();
  const nodes = (ids: string[]) => ids.every((id) => {
    if (!uuidPattern.test(id) || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  if (!nodes([program.id]) || (base && program.id !== base.program.id)) return 'Некорректный идентификатор программы.';
  for (const day of program.days) {
    if (!day.name.trim() || day.name.length > 100) return 'Укажите название каждого дня (1–100 символов).';
    for (const [index, slot] of day.slots.entries()) {
      const prefix = `${day.name} · слот ${index + 1}: `;
      const old = base?.program.days.find((d) => d.id === day.id)?.slots.find((s) => s.id === slot.id);
      if (old && old.kind !== slot.kind) return prefix + 'тип сохранённого слота нельзя менять.';
      if (!slot.variants.length || slot.variants.length > 11) return prefix + 'допустимо от 1 до 11 вариантов.';
      if (slot.kind === 'drop_set' && (slot.variants.length !== 2 || Number(slot.variants[0]?.sets) !== Number(slot.variants[1]?.sets))) {
        return prefix + 'дроп-сету нужны две части с общим числом раундов.';
      }
      for (const [index, v] of slot.variants.entries()) {
        if (!v.exercise || (v.exercise.id === null ? !v.exercise.name || v.exercise.name.length > 255 : !uuidPattern.test(v.exercise.id))) {
          return prefix + 'выберите упражнения для всех вариантов.';
        }
        if (!count(v.sets, 99) || !count(v.reps, 999)) return prefix + 'подходы: целое 1–99, повторы: целое 1–999.';
        if (old?.kind === 'drop_set') {
          const prior = old.variants.findIndex((previous) => previous.id === v.id);
          const source = old.variants[prior]?.exercise;
          if (prior >= 0 && (prior !== index || source?.id !== v.exercise.id || (source?.id === null && source.name !== v.exercise.name))) {
            return prefix + 'замена части дроп-сета требует нового идентификатора.';
          }
        }
      }
      if (!nodes([slot.id, ...slot.variants.map((v) => v.id)])) return 'Повторяющийся или неверный идентификатор слота.';
    }
    if (!nodes([day.id])) return 'Повторяющийся или неверный идентификатор дня.';
  }
}

// Catalog display names are not written back for linked exercises and can change independently.
export function sameProgram(a: EditorProgram, b: EditorProgram): boolean {
  const shape = (p: EditorProgram) => [p.id, p.kind, p.name, p.days.map((d) => [d.id, d.name, d.slots.map((s) =>
    [s.id, s.kind, s.variants.map((v) => [v.id, v.exercise?.id, v.exercise?.id === null ? v.exercise.name : null, Number(v.sets), Number(v.reps)])])])];
  return JSON.stringify(shape(a)) === JSON.stringify(shape(b));
}
export const sameSnapshot = (a: EditorSnapshot, b: EditorSnapshot) => a.updatedAt === b.updatedAt && sameProgram(a.program, b.program);

/** References in a local-only active day may not be pinned in the server database yet. */
export function removesActiveReferences(base: EditorProgram, next: EditorProgram, active: ProgramDay): boolean {
  const current = base.days.find((day) => day.id === active.id);
  if (!current) return false; // An earlier external edit already removed it.
  const updated = next.days.find((day) => day.id === active.id);
  if (!updated) return true;
  return active.slots.some((slot) => {
    const oldSlot = current.slots.find((item) => item.id === slot.id);
    if (!oldSlot) return false;
    const newSlot = updated.slots.find((item) => item.id === slot.id);
    return !newSlot || slot.variants.some((v) => oldSlot.variants.some((old) => old.id === v.id)
      && !newSlot.variants.some((candidate) => candidate.id === v.id));
  });
}
