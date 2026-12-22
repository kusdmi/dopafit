/** Select a Russian noun form for a whole-number count without Intl.PluralRules. */
export function russianCountForm(count: number, one: string, few: string, many: string): string {
  if (!Number.isInteger(count)) return many;
  const value = Math.abs(count);
  const last = value % 10;
  const lastTwo = value % 100;
  if (lastTwo >= 11 && lastTwo <= 14) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}
