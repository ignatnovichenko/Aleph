// The recorder holds compressed images only. Repeated samples share the
// previous image, retaining elapsed time and events even on a static screen.
export type Frame<E> = { at: number; image: string; events: readonly E[] };
export const historyMs = 5 * 60_000;
const budget = 32 * 1024 * 1024;
export function appendFrame<E>(
  previous: readonly Frame<E>[],
  sample: Frame<E>,
): readonly Frame<E>[] {
  const last = previous.at(-1);
  if (last && sample.at <= last.at) return previous;
  const image = last?.image === sample.image ? last.image : sample.image;
  const updated = [...previous, { ...sample, image }];
  let used = 0;
  let start = updated.length;
  while (start > 0) {
    const row = updated[start - 1]!;
    if (row.at < sample.at - historyMs || updated.length - start >= 600) break;
    if (row.image !== updated[start]?.image) used += row.image.length;
    if (used > budget) break;
    start--;
  }
  return updated.slice(start);
}
export function frameAt<E>(samples: readonly Frame<E>[], at: number) {
  let lo = 0,
    hi = samples.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (samples[mid]!.at <= at) lo = mid + 1;
    else hi = mid;
  }
  return samples[Math.max(0, lo - 1)];
}

// Several tool operations can be reported with one frame. Preserve each
// action as a stop, but never invent intermediate screenshots.
export function actionStops<E>(frames: readonly Frame<E>[]) {
  return frames.flatMap((row) => row.events.map((event) => ({ at: row.at, event })));
}
export function actionNeighbours<E extends { seq: number }>(
  steps: readonly { at: number; event: E }[],
  at: number | null,
  seq?: number,
) {
  const pos = at === null ? -1 : steps.findIndex((s) => s.at === at && s.event.seq === seq);
  if (pos >= 0) return { previous: steps[pos - 1], next: steps[pos + 1], pos };
  const firstLater = at === null ? -1 : steps.findIndex((s) => s.at > at);
  const previous = steps[(firstLater < 0 ? steps.length : firstLater) - 1];
  return { previous, next: firstLater < 0 ? undefined : steps[firstLater], pos };
}
