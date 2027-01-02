import type { PoolMessage, PoolResult } from "@t3tools/contracts/ipc";

export type History = {
  latest: PoolResult;
  older: PoolMessage[];
  before: string | undefined;
  shortened?: boolean;
};

export function combine(a: PoolMessage[], b: PoolMessage[]) {
  const merged = new Map<string, PoolMessage>();
  for (const m of [...a, ...b]) merged.set(m.id, m);
  return Array.from(merged.values());
}

// A fresh head can displace the oldest messages of the previous head.
// Keep them only across a verified overlap. After a gap or a rollback,
// reload from the new cursor instead of stitching unrelated pages together.
export function refreshHistory(old: History | undefined, latest: PoolResult): History {
  const head = { latest, older: [], before: latest.more };
  if (!old?.older.length || !latest.more || !latest.messages?.length) return head;
  const previous = old.latest.messages ?? [];
  const first = latest.messages[0]?.id;
  const overlap = previous.findIndex((m) => m.id === first);
  if (overlap < 0) return head;
  return {
    ...old,
    latest,
    shortened: !!(old.shortened || old.latest.clipped),
    older: overlap === 0 ? old.older : combine(old.older, previous.slice(0, overlap)),
  };
}
