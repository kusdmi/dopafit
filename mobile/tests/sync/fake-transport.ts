import type { RevisionSnapshot, StorageOwner } from '../../src/data/local-storage';
import type { SyntheticRequest, SyntheticTransport, TransportResult } from '../../src/sync/transport';

type Step = (commit: () => TransportResult) => TransportResult | Promise<TransportResult>;

/** In-memory fixture only. Sharing one instance simulates a server surviving client restarts. */
export class FakeTransport implements SyntheticTransport {
  readonly calls: SyntheticRequest[] = [];
  readonly #entities = new Map<string, RevisionSnapshot>();
  readonly #receipts = new Map<string, { fingerprint: string; receipt: RevisionSnapshot }>();
  readonly #steps = new Map<string, Step[]>();
  effects = 0;

  constructor(readonly owner: StorageOwner) {}

  seed(entityId: string, snapshot: RevisionSnapshot) { this.#entities.set(entityId, { ...snapshot }); }
  read(entityId: string) { return this.#entities.get(entityId); }
  script(operationId: string, ...steps: Step[]) { this.#steps.set(operationId, steps); }

  async send(request: SyntheticRequest): Promise<TransportResult> {
    this.calls.push(request);
    const commit = (): TransportResult => {
      const { operationId, entityId, base, payload, replay } = request;
      const fingerprint = JSON.stringify([entityId, payload.label, base?.revision, base?.label, replay]);
      const existing = this.#receipts.get(operationId);
      if (existing) return existing.fingerprint === fingerprint
        ? { kind: 'confirmed', receipt: existing.receipt } : { kind: 'rejected' };
      const current = this.#entities.get(entityId) ?? { revision: 0, label: '' };
      if (current.revision !== (base?.revision ?? 0)) return { kind: 'version_conflict', remote: current };
      const receipt = { revision: current.revision + 1, label: payload.label };
      this.#entities.set(entityId, receipt);
      this.effects++;
      if (replay === 'safe') this.#receipts.set(operationId, { fingerprint, receipt });
      return { kind: 'confirmed', receipt };
    };
    const step = this.#steps.get(request.operationId)?.shift();
    return step ? step(commit) : commit();
  }
}