// Adapted from Pulse, packages/overlay/src/columns.ts, revision a7fd233.
// Copyright (c) 2026 TheDudeCommits. MIT, see third-party-licenses/aleph/Pulse.txt.
export const MOST = 3;
export const LEAST = 284;
/** Whole pixels that fill `total`, by these shares and never below `least`. */
export function widthsOf(total: number, shares: number[], least = LEAST): number[] {
  const { length } = shares;
  if (total <= least * length)
    return round(
      shares.map(() => total / length),
      total,
    );
  const held = new Set<number>();
  for (;;) {
    const room = total - held.size * least;
    const sum = shares.reduce((all, share, index) => (held.has(index) ? all : all + share), 0);
    const widths = shares.map((share, index) => (held.has(index) ? least : (room * share) / sum));
    const short = widths.findIndex((width, index) => !held.has(index) && width < least);
    if (short < 0) return round(widths, total);
    held.add(short);
  }
}
/** What rounding takes from one column goes to the next, so the last one ends at the edge. */
function round(widths: number[], total: number): number[] {
  let end = 0;
  let before = 0;
  return widths.map((width, index) => {
    end += width;
    const at = index === widths.length - 1 ? total : Math.round(end);
    const whole = at - before;
    before = at;
    return whole;
  });
}

/** Moves the edge between column `at` and the next one. The others keep their width. */
export function moveEdge(widths: number[], at: number, by: number, least = LEAST): number[] {
  const left = widths[at];
  const right = widths[at + 1];
  if (left === undefined || right === undefined) return widths;
  const step = Math.max(Math.min(0, least - left), Math.min(Math.max(0, right - least), by));
  return widths.map((width, index) =>
    index === at ? width + step : index === at + 1 ? width - step : width,
  );
}
