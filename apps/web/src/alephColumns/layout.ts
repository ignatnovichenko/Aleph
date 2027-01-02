import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useSyncExternalStore } from "react";
import { MOST } from "./geometry";

const storage = "aleph:columns:v1";
export type Layout = { keys: string[]; shares: number[] };
const listeners = new Set<() => void>();
function restore(): Layout | null {
  try {
    const raw = window.sessionStorage.getItem(storage);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<Layout>;
    const keys = value.keys;
    if (
      !Array.isArray(keys) ||
      keys.length < 2 ||
      keys.length > MOST ||
      keys.some((k) => typeof k !== "string" || !parseScopedThreadKey(k)) ||
      new Set(keys).size !== keys.length
    )
      return null;
    const shares = keys.map((_, i) => {
      const part = value.shares?.[i];
      return part && part > 0 && Number.isFinite(part) && part <= 100000 ? part : 1;
    });
    return { keys, shares };
  } catch {
    return null;
  }
}
let layout = import.meta.env.VITE_ALEPH_DISTRIBUTION === "1" ? restore() : null;
function save(value: Layout | null) {
  layout = value;
  try {
    if (value) window.sessionStorage.setItem(storage, JSON.stringify(value));
    else window.sessionStorage.removeItem(storage);
  } catch {
    /* A private window can still split its view. */
  }
  for (const listener of listeners) listener();
}
export const leaveColumns = () => save(null);
export function useColumns(origin: ScopedThreadRef | null) {
  const view = useSyncExternalStore(
    subscribe,
    () => layout,
    () => null,
  );
  return origin && view?.keys.includes(scopedThreadKey(origin)) ? view : null;
}
function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

// Only addresses and proportions are remembered. Each chat owns its actual
// thread, files, pending approvals, drafts and configured swarm.
export function joinColumn(origin: ScopedThreadRef, added: ScopedThreadRef, replace?: string) {
  const first = scopedThreadKey(origin);
  const next = scopedThreadKey(added);
  const existing = layout?.keys.includes(first) ? layout : null;
  const keys = existing?.keys.slice() ?? [first];
  if (keys.includes(next)) return false;
  const index = replace ? keys.indexOf(replace) : -1;
  if (index !== -1) keys[index] = next;
  else if (keys.length < MOST) keys.push(next);
  else return false;
  save({
    keys,
    shares: index === -1 ? keys.map(() => 1) : (existing?.shares ?? keys.map(() => 1)),
  });
  return true;
}

export function removeColumn(dismiss: string, current: string) {
  if (!layout) return null;
  const i = layout.keys.indexOf(dismiss);
  if (i < 0) return null;
  const keys = layout.keys.filter((k) => k !== dismiss);
  const shares = layout.shares.filter((_, index) => index !== i);
  const next = keys[Math.min(i, keys.length - 1)];
  save(keys.length > 1 ? { keys, shares } : null);
  return current === dismiss && next ? parseScopedThreadKey(next) : null;
}

export function resizeColumns(snapshot: Layout, shares: number[]) {
  if (layout === snapshot && shares.length === snapshot.keys.length)
    save({ keys: snapshot.keys, shares });
}
