export interface ProgramVariant {
  readonly id: string;
  readonly exerciseId: string | null;
  readonly name: string;
  readonly order: number;
  readonly sets: number;
  readonly reps: number;
}

export interface ProgramSlot {
  readonly id: string;
  readonly position: number;
  readonly kind: 'exercise' | 'drop_set';
  readonly variants: readonly ProgramVariant[];
}

export interface ProgramDay {
  readonly id: string;
  readonly name: string;
  readonly position: number;
  readonly slots: readonly ProgramSlot[];
}

export type ProgramKind = 'strength' | 'functional' | 'cardio' | 'plyometric' | 'custom';

export function validSlotVariants(kind: ProgramSlot['kind'], variants: readonly ProgramVariant[]): boolean {
  const orders = new Set(variants.map((variant) => variant.order));
  if (!orders.has(0) || orders.size !== variants.length) return false;
  if (kind === 'exercise') return true;
  return variants.length === 2 && orders.has(1) && variants[0].sets === variants[1].sets;
}
