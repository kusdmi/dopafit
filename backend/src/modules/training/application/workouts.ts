import type * as M from "../domain/models/index.js";
import type { Repositories, TrainingUnitOfWork } from "../domain/ports.js";
import { average, fail, requireCard, round, validateLocalDate } from "../domain/rules.js";

export function sessionSummary(
  session: M.Session,
  current: M.PerformedSet[],
  past: M.PerformedSet[],
) {
  if (!session.finished_at) return fail("not_found", "Session not finished");
  const weights = new Map<string, { name: string; exerciseId: string | null; values: number[] }>();
  for (const set of current) {
    const key = set.exercise_id ?? `custom:${set.name}`;
    const group = weights.get(key) ?? { name: set.name, exerciseId: set.exercise_id, values: [] };
    group.values.push(set.weight);
    weights.set(key, group);
  }
  const exercises = [...weights.values()].map((group) => {
    const sessions = new Map<string, number[]>();
    if (group.exerciseId)
      for (const set of past.filter((s) => s.exercise_id === group.exerciseId)) {
        const values = sessions.get(set.session_id) ?? [];
        values.push(set.weight);
        sessions.set(set.session_id, values);
      }
    const histories = [...sessions.values()];
    const statistic = (fn: (values: number[]) => number) => {
      const value = round(fn(group.values), 2);
      return {
        value,
        delta: histories.length ? round(value - average(histories.map(fn)), 2) : null,
      };
    };
    return {
      name: group.name,
      max: statistic((v) => Math.max(...v)),
      avg: statistic(average),
      min: statistic((v) => Math.min(...v)),
    };
  });
  const ordered = current
    .map((set) => ({ at: Date.parse(set.performed_at), skipsRest: set.skips_rest_after }))
    .sort((a, b) => a.at - b.at);
  const gaps = ordered
    .slice(1)
    .flatMap((set, i) => (ordered[i]!.skipsRest ? [] : [set.at - ordered[i]!.at]));
  return {
    session_id: session.id,
    seq_number: session.seq_number,
    finished_at: session.finished_at,
    duration_seconds: Math.trunc(
      (Date.parse(session.finished_at) - Date.parse(session.started_at)) / 1000,
    ),
    avg_rest_seconds: gaps.length ? Math.trunc(average(gaps) / 1000) : null,
    exercises,
  };
}
async function summary(r: Repositories, s: M.Session, user: string) {
  const value = sessionSummary(s, await r.workouts.sets(s.id), await r.workouts.priorSets(s));
  if (r.access && !(await r.access.premium(user))) value.avg_rest_seconds = null;
  return value;
}
function journalRow(row: M.SessionJournalRow) {
  const {
    id,
    program_id,
    program_name,
    day_id,
    day_name,
    local_date,
    started_at,
    finished_at,
    seq_number,
  } = row;
  return {
    id,
    program_id,
    program_name,
    day_id,
    day_name,
    local_date,
    started_at,
    finished_at,
    seq_number,
  };
}

async function journalScope(
  r: Repositories,
  actor: M.Actor,
  client: string | null,
): Promise<M.WorkoutFilter> {
  if (!client) return { self_user_id: actor.id, trainer_client_id: null };
  const card = requireCard(actor, await r.clients.get(client), true);
  return { self_user_id: card.user_id, trainer_client_id: card.id, in_periods: true };
}

async function checkBooking(
  r: Repositories,
  actor: M.Actor,
  input: M.SessionDraft,
  card: M.ClientCard | null,
  program: M.Program,
) {
  const booking = input.calendar_event!;
  const event = await r.calendar.get(booking.id);
  if (!event) return fail("not_found", "Booking not found");
  const ownsEvent = event.owner_user_id === actor.id;
  const attendee =
    !ownsEvent && !card && event.clients.length === 1 && event.clients[0]?.user_id === actor.id
      ? event.clients[0]
      : undefined;
  if (attendee) {
    // The stable mapping is not authority after the relationship is retired.
    const current = await r.clients.get(attendee.client_id);
    if (
      !current ||
      current.trainer_id !== event.owner_user_id ||
      current.user_id !== actor.id ||
      current.status !== "active"
    )
      return fail("not_found", "Booking not found");
  } else if (
    !ownsEvent ||
    (card
      ? !event.clients.some((guest) => guest.client_id === card.id && !guest.revoked)
      : event.type !== "personal")
  )
    return fail("not_found", "Booking not found");
  const date = input.local_date ?? new Date(input.started_at).toISOString().slice(0, 10);
  const matchingProgram = attendee
    ? attendee.received_program_id === input.program_id
    : event.program_id === null || event.program_id === input.program_id;
  if (
    event.status !== "planned" ||
    event.workout_session_id ||
    event.date !== date ||
    !matchingProgram ||
    program.deleted_at ||
    Date.parse(event.updated_at) !== Date.parse(booking.expected_updated_at)
  )
    return fail("conflict", "Booking changed");
}

export class WorkoutApplication {
  constructor(private readonly uow: TrainingUnitOfWork) {}
  journal(
    actor: M.Actor,
    client: string | null,
    filters: Pick<M.WorkoutFilter, "date_from" | "date_to" | "program_id" | "day_id">,
    limit: number,
    before?: M.SessionCursor,
  ) {
    return this.uow.run(client ? [`card:${client}`] : [], async (r) => {
      const scope = await journalScope(r, actor, client);
      const rows = await r.workouts.journal({ ...scope, ...filters }, limit + 1, before);
      const items = rows.slice(0, limit).map(journalRow);
      const last = rows.length > limit ? items.at(-1)! : undefined;
      return { items, next_cursor: last ? `${last.local_date}_${last.id}` : null };
    });
  }
  detail(actor: M.Actor, client: string | null, id: string) {
    return this.uow.run(client ? [`card:${client}`] : [], async (r) => {
      const [session] = await r.workouts.journal(
        await journalScope(r, actor, client),
        1,
        undefined,
        id,
      );
      if (!session) return fail("not_found", "Session not found");
      const sets = (await r.workouts.sets(id)).map(
        ({
          id,
          slot_id,
          variant_id,
          exercise_id,
          name,
          performed_at,
          weight,
          reps,
          updated_at,
        }) => ({
          id,
          slot_id,
          variant_id,
          exercise_id,
          name,
          performed_at,
          weight,
          reps,
          updated_at,
          can_edit: !client || (session.trainer_client_id === client && exercise_id !== null),
        }),
      );
      return { ...journalRow(session), sets };
    });
  }
  exerciseHistory(actor: M.Actor, exercise: string, client: string | null) {
    return this.uow.run([], async (r) => {
      const card = client ? requireCard(actor, await r.clients.get(client), true) : null;
      const ex = await r.catalog.get(actor.id, exercise);
      if (!ex) return fail("not_found", "Exercise not found");
      const sets = await r.workouts.exerciseHistory(
        exercise,
        client ? (card?.user_id ?? null) : actor.id,
        card?.id ?? null,
      );
      const days = new Map<
        string,
        {
          set_id: string;
          weight: number;
          reps: number;
          performed_at: string;
          updated_at: string;
          can_edit: boolean;
        }[]
      >();
      for (const set of sets) {
        const entries = days.get(set.local_date) ?? [];
        entries.push({
          set_id: set.id,
          weight: set.weight,
          reps: set.reps,
          performed_at: set.performed_at,
          updated_at: set.updated_at,
          can_edit: card ? set.session_trainer_client_id === card.id : true,
        });
        days.set(set.local_date, entries);
      }
      return {
        exercise_id: ex.id,
        name: ex.name,
        days: [...days]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([date, entries]) => ({ date, entries })),
      };
    });
  }
  changeSet(
    actor: M.Actor,
    setId: string,
    client: string | null,
    patch: { weight: number; reps: number } | null,
    expectedUpdatedAt?: string,
  ) {
    return this.uow.run(
      [`workout-set:${setId}`, ...(client ? [`card:${client}`] : [])],
      async (r) => {
        const set = await r.workouts.getSet(setId);
        if (!set) return fail("not_found", "Set not found");
        const session = await r.workouts.get(set.session_id);
        if (!session || session.status !== "finished")
          return fail("not_found", "Session not found");
        if (client) {
          const card = requireCard(actor, await r.clients.get(client), true);
          if (
            session.trainer_client_id !== card.id ||
            !set.exercise_id ||
            !(await r.workouts.exerciseHistory(set.exercise_id, null, card.id)).some(
              (entry) => entry.id === set.id,
            )
          )
            return fail("not_found", "Set not found");
        } else if (session.self_user_id !== actor.id) return fail("not_found", "Set not found");
        if (
          expectedUpdatedAt !== undefined &&
          Date.parse(set.updated_at) !== Date.parse(expectedUpdatedAt)
        )
          return fail("conflict", "Set was updated");
        if (patch) await r.workouts.updateSet(setId, patch);
        else await r.workouts.deleteSet(setId);
        return { ok: true };
      },
    );
  }
  sync(actor: M.Actor, input: M.SessionDraft) {
    validateLocalDate(input);
    if (input.client_id && actor.role !== "trainer") return fail("not_found", "Client not found");
    if (input.expected_client_user_id !== undefined && !input.client_id)
      fail("validation_error", "A subject precondition requires a client card");
    return this.uow.run(
      [
        `entitlements:${actor.id}`,
        `session:${input.id}`,
        `program:${input.program_id}`,
        input.client_id ? `card:${input.client_id}` : `workouts:${actor.id}`,
        ...(input.calendar_event ? [`event:${input.calendar_event.id}`] : []),
      ],
      async (r) => {
        const card = input.client_id
          ? requireCard(actor, await r.clients.get(input.client_id), true)
          : null;
        if (
          input.expected_client_user_id !== undefined &&
          card?.user_id !== input.expected_client_user_id
        )
          return fail("conflict", "Client account changed");
        const existing = await r.workouts.get(input.id);
        if (existing) {
          if (existing.self_user_id) {
            if (existing.self_user_id !== actor.id) return fail("not_found", "Session not found");
          } else if (existing.trainer_client_id) {
            if (existing.trainer_client_id !== card?.id) {
              if (
                (await r.clients.list(actor.id)).some(
                  (owned) => owned.id === existing.trainer_client_id && owned.status === "active",
                )
              )
                return fail("conflict", "Session subject differs");
              return fail("not_found", "Session not found");
            }
          } else {
            return fail("not_found", "Session not found");
          }
          if (existing.trainer_client_id !== input.client_id)
            return fail("conflict", "Session subject differs");
          return { value: await summary(r, existing, actor.id), created: false };
        }
        const program = await r.programs.get(input.program_id);
        if (
          !program ||
          (program.owner_id !== null &&
            program.owner_id !== actor.id &&
            program.owner_id !== card?.user_id)
        )
          return fail("not_found", "Program not found");
        if (input.calendar_event) await checkBooking(r, actor, input, card, program);
        const day = program.days.find((day) => day.id === input.day_id);
        if (!day) return fail("not_found", "Day not found in program");
        // Deleted nodes remain valid for an offline session captured before a program edit.
        // Both selections and sets must still refer to the exact day/slot subtree.
        const matches = (slotId: string, variantId: string) =>
          day.slots.some(
            (slot) =>
              slot.id === slotId && slot.exercises.some((variant) => variant.id === variantId),
          );
        if (
          input.exercises.some(
            (exercise) => !matches(exercise.slot_id, exercise.chosen_variant_id),
          ) ||
          input.sets.some((set) => !matches(set.slot_id, set.variant_id))
        )
          return fail("not_found", "Exercise not found in program day");
        await r.access?.workout(actor.id, input.program_id, input.started_at, input.client_id);
        const user = input.client_id ? null : actor.id;
        const sequence = await r.workouts.nextSequence(user, input.client_id);
        await r.workouts.create(input, user, input.client_id, sequence);
        const session = (await r.workouts.get(input.id))!;
        if (input.calendar_event) {
          if (!(await r.calendar.completeBooking(input.calendar_event, session.id)))
            return fail("conflict", "Booking changed");
        } else await r.calendar.completeFromSession(session, actor.id);
        return { value: await summary(r, session, actor.id), created: true };
      },
    );
  }
  getSummary(actor: M.Actor, sessionId: string) {
    return this.uow.run([], async (r) => {
      const session = await r.workouts.get(sessionId);
      if (!session || session.status !== "finished") return fail("not_found", "Session not found");
      if (session.self_user_id) {
        if (session.self_user_id !== actor.id) return fail("not_found", "Session not found");
      } else if (session.trainer_client_id) {
        requireCard(actor, await r.clients.get(session.trainer_client_id), true);
      } else {
        return fail("not_found", "Session not found");
      }
      return summary(r, session, actor.id);
    });
  }
  history(actor: M.Actor, variant: string, client: string | null) {
    return this.uow.run([], async (r) => {
      const card = client ? requireCard(actor, await r.clients.get(client), true) : null;
      const sets = await r.workouts.history(
        variant,
        client ? (card?.user_id ?? null) : actor.id,
        card?.id ?? null,
      );
      const ref = await r.programs.variant(variant);
      if (
        ref &&
        ref.program_owner_id !== null &&
        ref.program_owner_id !== actor.id &&
        ref.program_owner_id !== card?.user_id
      )
        return fail("not_found", "Exercise not found");
      const days = new Map<
        string,
        { set_id: string; weight: number; reps: number; performed_at: string }[]
      >();
      for (const set of sets) {
        const entries = days.get(set.local_date) ?? [];
        entries.push({
          set_id: set.id,
          weight: set.weight,
          reps: set.reps,
          performed_at: set.performed_at,
        });
        days.set(set.local_date, entries);
      }
      return {
        exercise_id: ref?.exercise_id ?? null,
        name: ref?.name ?? "",
        days: [...days]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([date, entries]) => ({ date, entries })),
      };
    });
  }
}
