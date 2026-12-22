import { useLocalSearchParams, usePathname } from 'expo-router';
import { invitationCodeFromPath } from '../../src/domain/invitation';
import { InvitationLanding } from '../../src/features/invitation/landing';

export default function Invite() {
  const code = useLocalSearchParams().code;
  const path = usePathname();
  return <InvitationLanding value={code ?? invitationCodeFromPath(path)} />;
}
