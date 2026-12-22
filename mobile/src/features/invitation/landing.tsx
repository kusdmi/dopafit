import { Redirect } from 'expo-router';
import { useEffect, useState } from 'react';
import { invitationCode } from '../../domain/invitation';
import { Action, Brand, Card, Copy, Frame } from '../workout-mvp/ui';

export function InvitationLanding({ value }: { value: unknown }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  // Static Web pages have no request query at export time. Wait for the
  // hydrated router before deciding the link is invalid or redirecting.
  if (!mounted) return <Frame><Copy kind="title">Приглашение DopaFit</Copy></Frame>;
  const code = invitationCode(value);
  if (code) {
    return <Redirect href={{ pathname: '/workout/programs', params: { invite: code } }} />;
  }
  return <Frame form><Brand /><Card variant="raised">
    <Copy kind="title">Приглашение DopaFit</Copy>
    <Copy kind="error">Ссылка приглашения недействительна.</Copy>
    <Action href="/" label="На главную" />
  </Card></Frame>;
}
