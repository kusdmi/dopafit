import { uuidPattern } from './identity';

export type AccountRole = 'trainer' | 'client';
export type LinkStatus = 'pending' | 'accepted' | 'declined' | 'cancelled';
export type RelationshipStatus = 'active' | 'archived' | 'unlinked';
export type LinkRequest = { id: string; direction: 'incoming' | 'outgoing'; status: LinkStatus; sender?: string; createdAt?: string };
export type LinkedClient = { id: string; status: RelationshipStatus; name?: string };
export type RosterClient = LinkedClient & {
  accountId: string | null; workoutCount: number; lastActivity?: string; hasInjuries: boolean;
};
export type ClientCard = LinkedClient & { accountId: string | null; start: string; end: string | null;
  phone: string | null; injuries: string | null; note: string | null };
export type ClientForm = { name: string; phone: string | null; injuries: string | null; start?: string };
export type CardCommand = { kind: 'create'; form: ClientForm; note: string }
  | { kind: 'edit'; card: ClientCard; form: ClientForm }
  | { kind: 'note'; card: ClientCard; note: string }
  | { kind: 'archive' | 'unarchive' | 'unlink'; card: ClientCard };

export function sameCard(a: ClientCard, b: ClientCard) {
  return a.id === b.id && a.status === b.status && a.accountId === b.accountId && a.name === b.name
    && a.phone === b.phone && a.injuries === b.injuries && a.note === b.note && a.start === b.start && a.end === b.end;
}
export const confirmedClients = <T extends LinkedClient>(clients: readonly T[]) => clients.filter((c) => c.status === 'active');
export type TrainerLink = { id: string; name: string; since?: string; phone?: string };
export type AssignmentSource = { id: string; name: string; updatedAt: string };

export function canDecide(request: LinkRequest) {
  return request.direction === 'incoming' && request.status === 'pending';
}

export function canAssign(role: AccountRole, client?: LinkedClient) {
  return role === 'trainer' && client?.status === 'active';
}

export function isAssignmentSource(p: { id: string; standard: boolean; received?: boolean; forClient?: string | null; updatedAt: string }) {
  return uuidPattern.test(p.id) && p.standard === false && p.received === false && p.forClient === null
    && Number.isFinite(Date.parse(p.updatedAt));
}
