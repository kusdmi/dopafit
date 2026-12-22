import { useLocalSearchParams } from 'expo-router';
import { InvitationLanding } from '../../src/features/invitation/landing';

export default function InviteCode() {
  return <InvitationLanding value={useLocalSearchParams().code} />;
}
