// Reminders are a private inbox preference, never an approval, assignment or scheduler job.
export type Deferral = {
  key: string;
  revision: string;
  until: number;
  event: string | null;
  waiting: number;
};
export function readDeferrals(raw: string | null): Deferral[] {
  try {
    const rows: unknown = JSON.parse(raw ?? "[]");
    if (Array.isArray(rows))
      return rows
        .slice(-300)
        .filter(
          (d): d is Deferral =>
            d != null &&
            typeof d.key === "string" &&
            typeof d.revision === "string" &&
            Number.isFinite(d.until) &&
            (d.event === null || typeof d.event === "string") &&
            Number.isSafeInteger(d.waiting) &&
            d.waiting >= 0,
        );
  } catch {
    /* an unreadable reminder must never hide a request */
  }
  return [];
}
export function wakeBy(deadline?: string) {
  const at = deadline ? Date.parse(deadline) : NaN;
  return Number.isFinite(at) ? at - 15 * 60_000 : Infinity;
}
export function isAsleep(
  state: Deferral | undefined,
  current: { revision: string; urgent: boolean; waiting: number; deadline?: string | undefined },
  pending: ReadonlySet<string>,
  now: number,
) {
  if (
    !state ||
    current.urgent ||
    state.revision !== current.revision ||
    state.waiting < current.waiting
  )
    return false;
  return (
    now < Math.min(state.until, wakeBy(current.deadline)) &&
    (!state.event || pending.has(state.event))
  );
}
