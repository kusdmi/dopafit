export type JournalFilter = { from?: string; to?: string };
export type ExerciseHistorySet = { id: string; date: string; weight: number; reps: number; acknowledged: boolean };
export type JournalEntry = {
  id: string; programId: string; programName: string; dayId: string; dayName: string;
  date: string; startedAt: string; finishedAt: string; sequence: number;
};
export type JournalPage = { items: JournalEntry[]; next: string | null };
export type JournalSet = {
  id: string; slotId: string; variantId: string; exerciseId: string | null; name: string;
  performedAt: string; weight: number; reps: number; updatedAt: string; canEdit: boolean;
};
export type HistoricalEdit = { set: JournalSet; values: { weight: number; reps: number } | null };
export type JournalDetail = JournalEntry & { sets: JournalSet[] };
export type AnalyticsRange = { from: string; to: string; limited: boolean };
export type TrainingFilter = { from: string; to: string; programId?: string; dayId?: string; exerciseId?: string };
export type TrainingPoint = { date: string; weight: number | null; reps: number | null; sets: number | null };
export type TrainingSeries = { points: TrainingPoint[]; total: number; weight: number | null; reps: number | null };
export type TrainingAnalytics = TrainingSeries & { range: AnalyticsRange;
  exercises: (TrainingSeries & { id: string; name: string })[] };
