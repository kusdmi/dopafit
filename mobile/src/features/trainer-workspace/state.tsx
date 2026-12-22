import { useFocusEffect } from 'expo-router';
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import type { LocalAccess } from '../../data/session';
import { ConnectionError } from '../../data/trainer-client';
import { useWorkout } from '../workout-mvp/runtime';
import { Card, Copy, Loading } from '../workout-mvp/ui';

type State<T> = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; value: T };
const messages: Record<ConnectionError['kind'], string> = {
  forbidden: 'Недостаточно прав или действие ограничено тарифом.',
  'client-limit': 'Достигнут лимит клиентов по текущему тарифу.',
  revoked: 'Активная связь или запись недоступна.',
  conflict: 'Данные изменились. Проверьте обновлённые данные перед повтором.',
  rejected: 'Сервер отклонил запрос. Проверьте введённые данные.',
  unavailable: 'Не удалось получить данные с сервера. Обновите экран.',
  retired: 'Доступ изменился. Проверьте связь и войдите снова.',
  offline: 'Данные доступны только онлайн.',
  ambiguous: 'Результат не подтверждён. Запрос не будет повторён автоматически. Проверьте данные на сервере перед новым действием.',
};
const message = (e: unknown) => messages[e instanceof ConnectionError ? e.kind : 'unavailable'];

export function useFresh<T>(access: LocalAccess, load: () => Promise<T>, pollMs?: number, refreshOnFocus = false) {
  const generation = useRef(0);
  const mounted = useRef(false);
  const [state, setState] = useState<State<T>>({ kind: 'loading' });
  const invalidate = useCallback(() => {
    generation.current++;
    setState({ kind: 'loading' });
  }, []);
  const current = useCallback(() => mounted.current && access.isCurrent(), [access]);
  const reload = useCallback(() => {
    invalidate();
    const ticket = generation.current;
    void load().then((value) => {
      if (current() && ticket === generation.current) setState({ kind: 'ready', value });
    }, (error) => {
      if (current() && ticket === generation.current) setState({ kind: 'error', message: message(error) });
    });
  }, [load, current, invalidate]);
  useLayoutEffect(() => {
    mounted.current = true;
    if (!refreshOnFocus) reload();
    const sub = AppState.addEventListener('change', (next) => { if (next === 'active') reload(); });
    const timer = pollMs && setInterval(() => {
      if (AppState.currentState === 'active') reload();
    }, pollMs);
    return () => { mounted.current = false; generation.current++; sub.remove(); if (timer) clearInterval(timer); };
  }, [reload, pollMs, refreshOnFocus]);
  useFocusEffect(useCallback(() => {
    if (!refreshOnFocus) return;
    reload();
    return () => { generation.current++; };
  }, [refreshOnFocus, reload]));
  return { state, reload, invalidate, current };
}

export function useServerAction(fresh: Pick<ReturnType<typeof useFresh>, 'current' | 'reload' | 'invalidate'>) {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [noticeKind, setNoticeKind] = useState<ConnectionError['kind']>();
  async function run(work: () => Promise<void>, reconcile?: (failure: unknown) => boolean) {
    if (lock.current || !fresh.current()) return;
    lock.current = true;
    setBusy(true); setNotice(undefined); setNoticeKind(undefined); fresh.invalidate();
    let failure: unknown;
    try { await work(); }
    catch (e) {
      failure = e;
      if (fresh.current()) {
        setNotice(message(e));
        if (e instanceof ConnectionError) setNoticeKind(e.kind);
      }
    }
    finally {
      lock.current = false;
      if (fresh.current()) {
        setBusy(false);
        if (!reconcile?.(failure)) fresh.reload();
      }
    }
  }
  return { run, busy, notice, noticeKind };
}

export function ServerScreen({ title, children }: { title: string; children: ReactNode }) {
  const { online, authorized, trainerWorkspace } = useWorkout();
  return <>
    <Copy kind="title">{title}</Copy>
    {!authorized ? <Card><Copy>{online ? 'Войдите снова для доступа к кабинету.'
      : 'Без сети данные кабинета недоступны. Изменения не ставятся в очередь.'}</Copy></Card>
      : trainerWorkspace.access.isCurrent() && children}
  </>;
}

export function ReadStatus({ state, label }: { state: State<unknown>; label: string }) {
  return state.kind === 'loading' ? <Loading label={label} /> : state.kind === 'error'
    ? <Card><Copy kind="error">{state.message}</Copy></Card> : null;
}
