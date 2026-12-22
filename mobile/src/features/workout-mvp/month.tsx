import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { localDate } from '../../domain/measurements';
import { inCalendar, monthOf, shiftMonth, type Month } from '../../domain/trainer-workspace';
import { layout, space } from './theme';
import { Action, Card, Copy } from './ui';

export function useMonth(date?: string) { return useState(() => monthOf(date ?? localDate())); }

export function MonthPicker({ period, select, busy, testID = 'account-month' }: {
  period: Month; select(next: Month): void; busy?: boolean; testID?: string;
}) {
  const name = new Date(period.year, period.month - 1, 1).toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' });
  const previous = shiftMonth(period, -1);
  const next = shiftMonth(period, 1);
  return <Card variant="quiet">
    <View style={styles.month}>
      <Action label="Предыдущий месяц" displayLabel="‹" style={styles.arrow}
        disabled={busy || !inCalendar(previous)} onPress={() => select(previous)} />
      <View style={styles.caption}><Copy kind="heading" testID={testID}>{name}</Copy></View>
      <Action label="Следующий месяц" displayLabel="›" style={styles.arrow}
        disabled={busy || !inCalendar(next)} onPress={() => select(next)} />
    </View>
  </Card>;
}

const styles = StyleSheet.create({
  month: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  caption: { flex: 1, minWidth: 0 },
  arrow: { minWidth: layout.target },
});
