import { uuidPattern } from '../domain/identity';

type WorkDay = {
  id: string;
  slots: readonly {
    kind?: 'exercise' | 'drop_set'; id: string;
    exercises: readonly { id: string; variant_order: number; reps: number }[];
  }[];
};

type Program = { id: string; is_standard: boolean; is_received?: boolean; days: readonly WorkDay[] };
type ProgramEntry = { id: string; for_client_id?: string | null };
type Entitlements = {
  is_active: boolean;
  programs: readonly { id: string; client_id: string | null; compatible: boolean }[];
  selection: { required: boolean; program_ids: readonly string[] };
  limits: { own_programs: number };
};

export interface ProgramAccessSnapshot {
  program?: Program;
  entry?: ProgramEntry;
  entitlements?: Entitlements;
}

export function requireProgramId(id: string) {
  if (!uuidPattern.test(id)) throw new Error('Enter a valid program UUID');
}

/** Only personal, non-received programs writable under the verified session. */
export function writablePersonalProgram(id: string, { program, entry, entitlements }: ProgramAccessSnapshot) {
  const resource = entitlements?.programs.find((p) => p.id === id && p.client_id === null);
  if (!program || program.id !== id || program.is_standard || program.is_received
      || !entry || entry.for_client_id !== null || !resource || !entitlements) {
    throw new Error('Personal program is unavailable');
  }
  const personal = entitlements.programs.filter((p) => p.client_id === null);
  const pendingSelection = entitlements.selection.required
    && (personal.length > entitlements.limits.own_programs || personal.some((p) => !p.compatible));
  if (!entitlements.is_active && (!resource.compatible || pendingSelection || !entitlements.selection.program_ids.includes(id))) {
    throw new Error('Personal program is read-only');
  }
  return program;
}
