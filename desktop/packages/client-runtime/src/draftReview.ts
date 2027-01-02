import { diffArrays } from "diff";

// Reordering is deliberately local to a reviewer. Even an updated answer, a
// new agent or a delayed response must not silently swap the existing columns.
export function reviewOrder<T extends { taskId: string }>(entries: readonly T[], seed: string) {
  function rank(id: string) {
    let n = 2166136261;
    for (const c of id + "|" + seed) n = Math.imul(n ^ c.charCodeAt(0), 16777619);
    return n >>> 0;
  }
  return entries
    .map((item) => ({ item, rank: rank(item.taskId) }))
    .sort((a, b) => a.rank - b.rank || a.item.taskId.localeCompare(b.item.taskId))
    .map((x) => x.item);
}
type Span = { value: string; changed: boolean; offset: number };
export type Comparison = { left: Span[]; right: Span[]; grouped: boolean; changes: number };
function split(s: string, byLine: boolean) {
  return s.match(byLine ? /[^\n]*\n|[^\n]+$/gu : /[\p{L}\p{M}]+|\p{N}+|\r?\n|[^\S\n]+|./gu) ?? [];
}
export function compareDrafts(left: string, right: string): Comparison {
  const result: Comparison = { left: [], right: [], grouped: false, changes: 0 };
  if (left === right) {
    result.left = result.right = [{ value: left, changed: false, offset: 0 }];
    return result;
  }
  // Match Unicode words, numbers and punctuation separately. Bound the work
  // on large, unrelated drafts and fall back to complete changed paragraphs.
  for (const grouped of [false, true]) {
    if (!grouped && left.length + right.length > 100_000) continue;
    const a = split(left, grouped),
      b = split(right, grouped);
    if (a.length + b.length > 48_000) continue;
    const changes = diffArrays(a, b, { maxEditLength: grouped ? 420 : 800, timeout: 22 });
    if (!changes) continue;
    let inChange = false,
      offset = 0;
    for (const part of changes) {
      const changed = part.added || part.removed;
      if (changed && !inChange) result.changes++;
      inChange = changed;
      const span = { value: part.value.join(""), changed, offset };
      offset += span.value.length;
      if (!part.added) result.left.push(span);
      if (!part.removed) result.right.push(span);
    }
    result.grouped = grouped;
    return result;
  }
  return {
    left: [{ value: left, changed: true, offset: 0 }],
    right: [{ value: right, changed: true, offset: 0 }],
    grouped: true,
    changes: 1,
  };
}
