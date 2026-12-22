import type { OutboxOperation } from '../data/local-storage';

/** A replacement occupies the original FIFO slot without changing either command's envelope.
 * Resolve in reverse insertion order: replacements are always appended atomically with the link.
 */
export function queueSlots(queue: readonly OutboxOperation[]) {
  const effective = new Map<string, OutboxOperation>();
  for (let i = queue.length - 1; i >= 0; i--) {
    const op = queue[i];
    const replacement = op.delivery.state === 'cancelled' && op.delivery.replacementId;
    const target = replacement ? effective.get(replacement) : op;
    if (!target) throw new Error('Invalid outbox replacement link');
    effective.set(op.operationId, target);
  }
  const ordered = [...new Set(queue.map((op) => effective.get(op.operationId)!))];
  return { ordered, effective };
}

export const Gate = { Ready: 0, Waiting: 1, Blocked: 2 } as const;
type Gate = typeof Gate[keyof typeof Gate];

/** Build explicit ACK edges and implicit aggregate FIFO edges. A cancelled command
 * with no replacement frees its aggregate slot but never satisfies an ACK edge.
 */
export function dependencyGates({ ordered, effective }: ReturnType<typeof queueSlots>) {
  const edges = new Map<OutboxOperation, (OutboxOperation | undefined)[]>();
  const previous = new Map<string, OutboxOperation>();
  for (const op of ordered) {
    const parents = op.dependencies.map((id) => effective.get(id));
    const preceding = previous.get(op.entityId);
    if (preceding) parents.push(preceding);
    edges.set(op, parents);
    if (op.delivery.state !== 'acked' && op.delivery.state !== 'cancelled') previous.set(op.entityId, op);
  }

  const memo = new Map<OutboxOperation, Gate>();
  const visiting = new Set<OutboxOperation>();
  function gate(op: OutboxOperation): Gate {
    const cached = memo.get(op);
    if (cached !== undefined) return cached;
    if (visiting.has(op)) return Gate.Blocked; // cycles (including self edges) cannot produce an ACK
    visiting.add(op);
    let result: Gate = Gate.Ready;
    for (const parent of edges.get(op) ?? []) {
      if (!parent) {
        result = Gate.Blocked;
        break;
      }
      switch (parent.delivery.state) {
        case 'acked': continue;
        case 'cancelled':
        case 'unknown_outcome':
        case 'workout_exists':
        case 'conflict':
          result = Gate.Blocked;
          break;
        default:
          if ((parent.delivery.state === 'blocked' && parent.delivery.reason !== 'dependency')
              || gate(parent) === Gate.Blocked) result = Gate.Blocked;
          else result = Gate.Waiting;
      }
      if (result === Gate.Blocked) break;
    }
    visiting.delete(op);
    memo.set(op, result);
    return result;
  }
  return gate;
}
