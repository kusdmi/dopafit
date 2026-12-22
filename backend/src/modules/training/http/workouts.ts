import { z } from "@hono/zod-openapi";
import type { WorkoutApplication } from "../application/workouts.js";
import * as s from "./schemas.js";
import { actor, id, nullableString } from "./shared.js";
import {
  endpoint,
  endpointResponse,
  type Endpoint,
  type EndpointPolicy,
  OkResponse,
} from "../../../endpoint.js";

/** Every operation is behind a token and hides sessions or variants the caller cannot read. */
const workoutsPolicy = {
  security: [{ HTTPBearer: [] }],
  tags: ["workouts"],
  errors: [401, 404, 422],
} satisfies EndpointPolicy;

const journalQuery = z.object({
  client_id: z.string().uuid().optional(),
  date_from: z.string().date().optional(),
  date_to: z.string().date().optional(),
  program_id: z.string().uuid().optional(),
  day_id: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25).optional(),
  cursor: z
    .string()
    .refine((value) => {
      const [date, uuid, extra] = value.split("_");
      return (
        extra === undefined &&
        z.string().date().safeParse(date).success &&
        z.string().uuid().safeParse(uuid).success
      );
    })
    .optional(),
});

const setQuery = z.object({
  client_id: z.string().uuid().optional(),
  expected_updated_at: z.string().datetime({ offset: true }).optional(),
});

/**
 * Workout sessions: offline-first sync, durable summary and per-exercise history.
 *
 * Each entry pairs the route with the handler that implements it, so an operationId, a path
 * and a body schema are named once and cannot drift between two files.
 */
export function workoutsEndpoints(workouts: WorkoutApplication): Endpoint[] {
  const sync = async (
    principal: ReturnType<typeof actor>,
    draft: z.infer<typeof s.SessionSyncRequest>,
  ) => {
    const result = await workouts.sync(principal, {
      id: draft.id,
      program_id: draft.program_id,
      day_id: draft.day_id,
      client_id: draft.client_id ?? null,
      expected_client_user_id: draft.expected_client_user_id,
      calendar_event: draft.calendar_event,
      started_at: draft.started_at,
      finished_at: draft.finished_at,
      local_date: draft.local_date ?? null,
      exercises: draft.exercises.map((e) => ({
        slot_id: e.slot_id,
        chosen_variant_id: e.chosen_variant_id,
        is_completed: e.is_completed,
      })),
      sets: draft.sets.map((set) => ({
        id: set.id,
        slot_id: set.slot_id,
        variant_id: set.variant_id,
        weight: set.weight,
        reps: set.reps,
        performed_at: set.performed_at,
      })),
    });
    return endpointResponse(result.value, result.created ? 201 : 200);
  };
  return [
    endpoint({
      ...workoutsPolicy,
      method: "get",
      path: "/api/v1/workouts/sessions",
      operationId: "workouts_list_sessions",
      summary: "List finished workout sessions independently of the calendar",
      query: journalQuery,
      ok: s.SessionJournalPage,
      handler: (i) => {
        const { cursor, limit, client_id, ...filters } = journalQuery.parse(i.query);
        const [local_date, sessionId] = cursor?.split("_") ?? [];
        return workouts.journal(
          actor(i),
          client_id ?? null,
          filters,
          limit ?? 25,
          local_date && sessionId ? { local_date, id: sessionId } : undefined,
        );
      },
    }),
    endpoint({
      ...workoutsPolicy,
      method: "get",
      path: "/api/v1/workouts/sessions/{session_id}",
      operationId: "workouts_get_session",
      summary: "Get a finished workout session and its latest performed sets",
      query: z.object({ client_id: z.string().uuid().optional() }),
      params: z.object({ session_id: z.string().uuid() }),
      ok: s.SessionJournalDetail,
      handler: (i) =>
        workouts.detail(actor(i), nullableString(i.query.client_id), id(i, "session_id")),
    }),
    endpoint({
      ...workoutsPolicy,
      method: "get",
      path: "/api/v1/workouts/history/by-exercise/{exercise_id}",
      operationId: "workouts_catalog_exercise_history",
      summary: "Catalog Exercise History",
      query: z.object({ client_id: z.string().uuid().optional() }),
      params: z.object({ exercise_id: z.string().uuid() }),
      ok: s.CatalogExerciseHistoryOut,
      handler: async (i) =>
        workouts.exerciseHistory(actor(i), id(i, "exercise_id"), nullableString(i.query.client_id)),
    }),
    endpoint({
      ...workoutsPolicy,
      method: "patch",
      path: "/api/v1/workouts/sets/{set_id}",
      operationId: "workouts_update_set",
      summary: "Update Performed Set",
      errors: [401, 404, 409, 422],
      query: setQuery,
      params: z.object({ set_id: z.string().uuid() }),
      body: s.WorkoutSetUpdate,
      ok: OkResponse,
      handler: async (i) =>
        workouts.changeSet(
          actor(i),
          id(i, "set_id"),
          nullableString(i.query.client_id),
          i.body,
          nullableString(i.query.expected_updated_at) ?? undefined,
        ),
    }),
    endpoint({
      ...workoutsPolicy,
      method: "delete",
      path: "/api/v1/workouts/sets/{set_id}",
      operationId: "workouts_delete_set",
      summary: "Delete Performed Set",
      errors: [401, 404, 409, 422],
      query: setQuery,
      params: z.object({ set_id: z.string().uuid() }),
      ok: OkResponse,
      handler: async (i) =>
        workouts.changeSet(
          actor(i),
          id(i, "set_id"),
          nullableString(i.query.client_id),
          null,
          nullableString(i.query.expected_updated_at) ?? undefined,
        ),
    }),
    endpoint({
      ...workoutsPolicy,
      method: "post",
      path: "/api/v1/workouts/sessions/sync",
      errors: [401, 403, 404, 409, 422],
      operationId: "workouts_sync_session",
      summary: "Sync Session",
      body: s.SessionSyncRequest,
      ok: s.SessionSummaryOut,
      okDescription: "Idempotent replay of an already-synced session",
      created: { schema: s.SessionSummaryOut },
      handler: (i) => sync(actor(i), i.body),
    }),
    endpoint({
      ...workoutsPolicy,
      method: "post",
      path: "/api/v1/workouts/sessions/sync/scoped",
      errors: [401, 403, 404, 409, 422],
      operationId: "workouts_sync_scoped_session",
      summary: "Sync a trainer recording or an explicitly booked session",
      body: s.ScopedSessionSyncRequest,
      ok: s.SessionSummaryOut,
      okDescription: "Existing UUID; not a creation receipt",
      created: { schema: s.SessionSummaryOut },
      handler: (i) => sync(actor(i), i.body),
    }),
    endpoint({
      ...workoutsPolicy,
      method: "get",
      path: "/api/v1/workouts/sessions/{session_id}/summary",
      operationId: "workouts_get_session_summary",
      summary: "Get Session Summary",
      params: z.object({ session_id: z.string().uuid() }),
      ok: s.SessionSummaryOut,
      handler: async (i) => workouts.getSummary(actor(i), id(i, "session_id")),
    }),
    endpoint({
      ...workoutsPolicy,
      method: "get",
      path: "/api/v1/workouts/history/by-variant/{variant_id}",
      operationId: "workouts_exercise_history",
      summary: "Exercise History",
      query: z.object({ client_id: z.union([z.string().uuid(), z.null()]).optional() }),
      params: z.object({ variant_id: z.string().uuid() }),
      ok: s.ExerciseHistoryOut,
      handler: async (i) =>
        workouts.history(actor(i), id(i, "variant_id"), nullableString(i.query.client_id)),
    }),
  ];
}
