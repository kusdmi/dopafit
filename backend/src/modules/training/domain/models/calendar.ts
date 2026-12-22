// Calendar domain: personal and client bookings/events.
import type { Day, Id, Instant } from "./shared.js";

export interface Event {
  id: Id;
  owner_user_id: Id;
  owner_name: string;
  program_id: Id | null;
  program_name: string | null;
  date: Day;
  time: string;
  type: "personal" | "with_clients";
  status: "planned" | "completed" | "cancelled";
  workout_session_id: Id | null;
  updated_at: Instant;
  clients: {
    client_id: Id;
    name: string;
    revoked: boolean;
    user_id: Id | null;
    received_program_id: Id | null;
  }[];
}
export interface WorkoutBooking {
  id: Id;
  expected_updated_at: Instant;
}
export interface EventDraft {
  program_id: Id | null;
  date: Day;
  time: string;
  client_ids: Id[];
}
export interface EventChanges {
  program_id?: Id | null;
  date?: Day | null;
  time?: string | null;
  client_ids?: Id[] | null;
  status?: Event["status"] | null;
}
