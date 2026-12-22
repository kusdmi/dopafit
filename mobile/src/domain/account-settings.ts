export type Gender = 'male' | 'female' | null;
export type LoginMethod = 'code' | 'password' | 'two_factor';
export type AccountTheme = 'system' | 'light' | 'dark';

export type ProfileFields = {
  first_name: string;
  last_name: string | null;
  middle_name: string | null;
  birth_date: string | null;
  gender: Gender;
  city: string | null;
  injuries: string | null;
};

export function profileChanges(previous: ProfileFields, draft: ProfileFields) {
  const next: ProfileFields = {
    first_name: draft.first_name.trim(), last_name: draft.last_name?.trim() || null,
    middle_name: draft.middle_name?.trim() || null, birth_date: draft.birth_date?.trim() || null,
    gender: draft.gender, city: draft.city?.trim() || null, injuries: draft.injuries?.trim() || null,
  };
  if (!next.first_name || [next.first_name, next.last_name, next.middle_name].some((name) => (name?.length ?? 0) > 255)) {
    return { error: 'Укажите имя. Каждая часть имени — не более 255 символов.' } as const;
  }
  if (next.birth_date) {
    const date = new Date(`${next.birth_date}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(next.birth_date) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== next.birth_date) {
      return { error: 'Укажите действительную дату в формате ГГГГ-ММ-ДД.' } as const;
    }
  }
  const patch: Partial<ProfileFields> = {};
  function changed<K extends keyof ProfileFields>(key: K) {
    if (draft[key] !== previous[key] && next[key] !== previous[key]) patch[key] = next[key];
  }
  for (const key of Object.keys(next) as (keyof ProfileFields)[]) changed(key);
  return { patch } as const;
}

export function validNewPassword(value: string) {
  return value.length >= 8 && value.length <= 32 && /[a-z]/.test(value) && /[A-Z]/.test(value) && /[0-9]/.test(value);
}

export const notificationKeys = ['push_enabled', 'workout_reminders', 'measurement_reminders', 'progress_updates',
  'weekly_reports', 'motivational', 'new_features'] as const;
export type NotificationPreference = typeof notificationKeys[number];
