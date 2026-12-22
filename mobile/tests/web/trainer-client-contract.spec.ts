import { expect, test } from '@playwright/test';
import { TrainerClientFlow, type ConnectionsSource } from '../../src/data/trainer-client';
import type { LocalAccess } from '../../src/data/session';

const owner = { apiEnvironment: 'https://fixture.invalid', userId: '7bdaae70-9f8f-4eb1-8dc4-593af3e84381' };
const cardId = 'bd2ef3a1-7178-46bb-8361-c17410db836e';
const program = { id: 'fe1fe661-4b53-4943-b936-17997e6fe8da', name: 'Source', updatedAt: '2026-02-01T15:00:00Z' };
const copy = '10eb063a-950d-4cf1-8b72-3ebd54951e80';
const assignment = { kind: 'assign', clientId: cardId, program } as const;

function fixture(overrides?: Partial<ConnectionsSource>) {
  let current = true;
  let selected = true;
  let online = true;
  const access: LocalAccess = { owner, isCurrent: () => current };
  const source: ConnectionsSource = {
    role: async () => 'trainer', requests: async () => [], trainer: async () => null,
    clients: async () => [{ id: cardId, status: 'active' }], programs: async () => [program],
    cancel: async () => undefined,
    invite: async () => {}, decide: async () => {}, unlink: async () => {}, assign: async () => copy,
    ...overrides,
  };
  const create = (permitOwner = owner) => new TrainerClientFlow(access, () => ({ owner: permitOwner, current: () => current, source }),
    () => online, async () => { if (!selected) throw new Error('selection superseded'); });
  return { create, retire: () => { current = false; }, switchSelection: () => { selected = false; }, goOffline: () => { online = false; } };
}

test('wrong owner, offline, non-trainer and archived card never reach assignment', async () => {
  let writes = 0;
  const assign = async () => { writes++; return copy; };
  const f = fixture({ assign });
  expect(await f.create({ ...owner, apiEnvironment: 'https://other.invalid' }).execute(assignment)).toEqual({ kind: 'forbidden' });
  f.goOffline();
  expect(await f.create().execute(assignment)).toEqual({ kind: 'offline' });
  expect(await fixture({ assign, role: async () => 'client' }).create().execute(assignment)).toEqual({ kind: 'forbidden' });
  expect(await fixture({ assign, clients: async () => [{ id: cardId, status: 'archived' }] }).create().execute(assignment)).toEqual({ kind: 'revoked' });
  expect(writes).toBe(0);
});

test('only a pending incoming request can be declined', async () => {
  let writes = 0;
  const decide: ConnectionsSource['decide'] = async (id, action) => {
    expect([id, action]).toEqual([cardId, 'decline']);
    writes++;
  };
  const decline = { kind: 'decline', id: cardId } as const;
  const outgoing = fixture({ requests: async () => [{ id: cardId, direction: 'outgoing', status: 'pending' }], decide });
  expect(await outgoing.create().execute(decline)).toEqual({ kind: 'revoked' });
  const incoming = fixture({ requests: async () => [{ id: cardId, direction: 'incoming', status: 'pending' }], decide });
  expect(await incoming.create().execute(decline)).toEqual({ kind: 'success' });
  expect(writes).toBe(1);
});

test('assignment single flight; late write result cannot publish a copy after logout', async () => {
  const started = Promise.withResolvers<void>();
  const response = Promise.withResolvers<string>();
  const f = fixture({ assign: () => { started.resolve(); return response.promise; } });
  const flow = f.create();
  const first = flow.execute(assignment);
  await started.promise;
  expect(await flow.execute(assignment)).toEqual({ kind: 'pending' });
  f.retire();
  response.resolve(copy);
  expect(await first).toEqual({ kind: 'retired' });
});

test('an authoritative selection change fences a delayed relationship read even before notification', async () => {
  const started = Promise.withResolvers<void>();
  const response = Promise.withResolvers<Awaited<ReturnType<ConnectionsSource['clients']>>>();
  const f = fixture({ clients: () => { started.resolve(); return response.promise; } });
  const pending = f.create().read();
  await started.promise;
  f.switchSelection();
  response.resolve([{ id: cardId, status: 'active', name: 'Old owner client' }]);
  await expect(pending).rejects.toMatchObject({ kind: 'retired' });
});
