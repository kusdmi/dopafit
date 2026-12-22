import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { usePalette } from '../../../../src/features/workout-mvp/theme';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { localDiagnostics } from '../../data/storage-diagnostics';

type Action = 'read' | 'write' | 'contract' | 'sync' | 'history' | 'pilot';
type CheckResult = { name: string; error?: string };
type Fixture = ReturnType<typeof localDiagnostics> & {
  storageChecks(): Promise<CheckResult[]>;
  historyChecks(): Promise<CheckResult[]>;
  pilotChecks(): Promise<CheckResult[]>;
  syncChecks(): Promise<CheckResult[]>;
  mountTabFixture?: () => () => void;
};

export default function StorageDiagnosticsScreen({ dependencies }: { dependencies: Fixture }) {
  const { action } = useLocalSearchParams<{ action?: string }>();
  const { text: foreground, bg } = usePalette();
  const [snapshot, setSnapshot] = useState<Awaited<ReturnType<Fixture['read']>>>();
  const [status, setStatus] = useState('Loading local data…');
  const [report, setReport] = useState<{ title: string; checks: CheckResult[] }>();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const initialAction = useRef(action);

  const run = useCallback(async (mode: Action) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setStatus('Working…');
    setSnapshot(undefined);
    setReport(undefined);
    let committed = false;
    try {
      if (mode === 'contract') setReport({ title: 'Contract', checks: await dependencies.storageChecks() });
      if (mode === 'sync') setReport({ title: 'Sync contract', checks: await dependencies.syncChecks() });
      if (mode === 'history') setReport({ title: 'History contract', checks: await dependencies.historyChecks() });
      if (mode === 'pilot') setReport({ title: 'Pilot contract', checks: await dependencies.pilotChecks() });
      if (mode === 'write') {
        await dependencies.write();
        committed = true;
      }
      setSnapshot(await dependencies.read());
      setStatus(committed ? 'Saved on this device' : 'Read from local storage');
    } catch (error) {
      setStatus(`${committed ? 'Saved on this device; diagnostics error' : 'Diagnostics error'}: ${String(error)}`);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, [dependencies]);

  useEffect(() => {
    // Dev-only deep links let a simulator exercise the same actions as the buttons.
    const mode = initialAction.current;
    if (mode === 'tab-fixture' && dependencies.mountTabFixture) return dependencies.mountTabFixture();
    void run(mode === 'write' || mode === 'contract' || mode === 'sync' || mode === 'history' || mode === 'pilot' ? mode : 'read');
  }, [dependencies, run]);

  const actions: [Action, string][] = [
    ['write', 'Save synthetic record'], ['read', 'Read local data'], ['contract', 'Run contract checks'],
    ['sync', 'Run sync checks'], ['history', 'Run history checks'], ['pilot', 'Run pilot checks'],
  ];
  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: bg }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text accessibilityRole="header" style={[styles.title, { color: foreground }]}>Local storage diagnostics</Text>
        <Text style={{ color: foreground }}>Developer only. Synthetic data; sync checks use a fake transport.</Text>
        {actions.map(([mode, label]) => (
          <Pressable key={mode} accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy}
            onPress={() => { void run(mode); }} style={[styles.button, { borderColor: foreground, opacity: busy ? 0.65 : 1 }]}>
            <Text style={{ color: foreground }}>{label}</Text>
          </Pressable>
        ))}
        <Text accessibilityLiveRegion="polite" style={{ color: foreground }}>{status}</Text>
        {snapshot && <>
          <Text style={{ color: foreground }}>Local records: {snapshot.records.length}</Text>
          <Text style={{ color: foreground }}>Pending operations: {snapshot.pending}</Text>
          {snapshot.records.map((record) => <Text key={record.entityId} style={{ color: foreground }}>{record.label}</Text>)}
        </>}
        {report && <Text accessibilityLiveRegion="polite" style={{ color: foreground }}>
          {report.title}: {report.checks.filter((check) => !check.error).length}/{report.checks.length} PASS
        </Text>}
        {report?.checks.map((check) => <Text key={check.name} style={{ color: foreground }}>
          {check.error ? `FAIL — ${check.name}: ${check.error}` : `PASS — ${check.name}`}
        </Text>)}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { gap: 12, padding: 24 },
  title: { fontSize: 24, fontWeight: '700' },
  button: { padding: 12, borderRadius: 8, borderWidth: 1 },
});
