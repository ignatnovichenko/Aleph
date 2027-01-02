import type {
  PoolBridge,
  PoolMachine,
  PoolRequest,
  PoolResult,
  PoolRow,
  PoolState,
} from "@t3tools/contracts/ipc";
import { useEffect, useState, useSyncExternalStore } from "react";

export type Located = { machine: PoolMachine; row: PoolRow; archived: boolean };
type Page = { rows: PoolRow[]; more?: string; partial?: boolean; scope?: string; paged?: boolean };

// Local load tests showed higher tail latency above 75 devices. Keep every
// host discoverable, stream rows as they arrive, and stagger larger scans.
const parallelReads = 12;
const scanBatch = 75;
type Snapshot = {
  state: PoolState;
  pages: Map<string, Page>;
  loading: boolean;
  archived: boolean;
  issues: Set<string>;
};
const empty = (): Snapshot => ({
  state: { phase: "off" },
  pages: new Map(),
  loading: false,
  archived: false,
  issues: new Set(),
});

export const poolKey = (c: Located) =>
  ["pool", c.machine.id, c.row.profile, c.row.project, c.row.thread].join(":");
export const poolMachineKey = (m: PoolMachine, local: string) => (m.local ? local : "pool:" + m.id);

export async function callPool(
  bridge: PoolBridge | undefined,
  request: PoolRequest,
): Promise<PoolResult> {
  if (!bridge) return { error: "unavailable" };
  try {
    return (await bridge(request)) ?? { error: "offline" };
  } catch {
    return { error: request.query.op === "send" ? "uncertain" : "offline" };
  }
}

function merge(old: PoolRow[], added: PoolRow[]) {
  const items = new Map<string, PoolRow>();
  for (const r of [...old, ...added]) items.set(r.profile + ":" + r.thread, r);
  return Array.from(items.values());
}

// This model lives only while All Conversations is open. It never writes
// remote conversations to the local history, search index or browser storage.
export class PoolIndex {
  private snapshot = empty();
  private readonly listeners = new Set<() => void>();
  private alive = false;
  private generation = 0;
  private check = 0;
  private changedAt = 0;
  private lastRoster = "";
  private timer: number | undefined;
  private frame: number | undefined;
  readonly bridge: PoolBridge | undefined;
  constructor(bridge: PoolBridge | undefined) {
    this.bridge = bridge;
  }
  get = () => this.snapshot;
  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => {
      this.listeners.delete(notify);
    };
  };
  private update(patch: Partial<Snapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const notify of this.listeners) notify();
  }
  start = () => {
    if (!this.bridge) return;
    this.alive = true;
    const show = () => {
      if (!document.hidden) void this.refresh();
    };
    document.addEventListener("visibilitychange", show);
    void this.refresh();
    return () => {
      this.alive = false;
      ++this.check;
      ++this.generation;
      window.clearTimeout(this.timer);
      if (this.frame !== undefined) cancelAnimationFrame(this.frame);
      this.frame = undefined;
      document.removeEventListener("visibilitychange", show);
    };
  };
  async refresh(command: PoolRequest = { query: { op: "status" } }) {
    if (!this.alive) return;
    const serial = ++this.check;
    window.clearTimeout(this.timer);
    const r = await callPool(this.bridge, command);
    if (!this.alive || serial !== this.check) return r.error;
    const state =
      r.state ??
      (command.query.op === "status" || command.query.op === "connect"
        ? { phase: "failed" }
        : this.snapshot.state);
    if (state.phase !== "ready") {
      ++this.generation;
      this.lastRoster = "";
      this.changedAt = 0;
      this.update({ ...empty(), state });
    } else {
      const machines = state.machines ?? [];
      const key = JSON.stringify([state.configRevision, machines]);
      const changed = this.lastRoster !== key;
      this.lastRoster = key;
      this.update({ state });
      if (
        changed ||
        command.query.op !== "status" ||
        (!this.snapshot.loading &&
          Date.now() - this.changedAt > (machines.length > 40 ? 40000 : 14000))
      ) {
        void this.load("head");
      }
    }
    if (state.phase !== "off") {
      this.timer = window.setTimeout(
        () => {
          if (!document.hidden) void this.refresh();
        },
        state.phase === "connecting" || state.phase === "login" ? 1800 : 8000,
      );
    }
    return r.error;
  }
  async load(mode: "head" | "more" | "reset", only?: ReadonlySet<string>) {
    const start = this.snapshot;
    if (!this.alive || start.state.phase !== "ready" || (start.loading && mode === "more")) return;
    const generation = ++this.generation;
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
    const live = () => this.alive && generation === this.generation;
    const machines = (start.state.machines ?? []).filter(
      (m) => m.online && (!start.archived || m.owner),
    );
    const pending = machines.filter(
      (m) => (!only || only.has(m.id)) && (mode !== "more" || start.pages.get(m.id)?.more),
    );
    const pages = new Map<string, Page>();
    const issues = mode === "more" ? new Set(start.issues) : new Set<string>();
    if (mode !== "reset")
      for (const m of machines) {
        const old = start.pages.get(m.id);
        if (old) pages.set(m.id, old);
      }
    const paint = (loading: boolean) => {
      if (!live()) return;
      if (this.frame !== undefined) cancelAnimationFrame(this.frame);
      this.frame = undefined;
      this.update({ pages: new Map(pages), issues: new Set(issues), loading });
    };
    paint(true);
    let i = 0;
    let gap: Promise<void> | undefined;
    const worker = async () => {
      while (live()) {
        if (i > 0 && i < pending.length && i % scanBatch === 0) {
          gap ??= new Promise<void>((resolve) => window.setTimeout(resolve, 180));
          const wait = gap;
          await wait;
          if (!live()) return;
          if (wait === gap) gap = undefined;
        }
        const m = pending[i++];
        if (!m) return;
        const previous = pages.get(m.id);
        const cursor = mode === "more" ? previous?.more : undefined;
        const r = await callPool(this.bridge, {
          host: m.id,
          query: { op: "list", archived: start.archived, ...(cursor ? { cursor } : {}) },
        });
        if (!live()) return;
        if (r.error) {
          if (r.error !== "denied" && (m.owner || !!previous)) issues.add(m.id);
          if (r.error === "denied" || !m.owner) pages.delete(m.id);
          if (r.error === "expired" && previous && m.owner)
            pages.set(m.id, { rows: previous.rows });
        } else {
          const prior = previous?.rows ?? [];
          // A change of grant invalidates every cached page from this host.
          const sameScope = !!r.revision && previous?.scope === r.revision;
          const buffered = mode === "head" && sameScope && previous?.paged && !r.partial;
          pages.set(m.id, {
            ...(r.revision ? { scope: r.revision } : {}),
            paged: mode === "more" || !!buffered,
            rows:
              (mode === "more" && sameScope) || buffered
                ? merge(prior, r.rows ?? [])
                : (r.rows ?? []),
            ...(buffered
              ? previous?.more
                ? { more: previous.more }
                : {}
              : r.more
                ? { more: r.more }
                : {}),
            ...(r.partial ? { partial: true } : {}),
          });
          if (r.partial) issues.add(m.id);
          else issues.delete(m.id);
        }
        if (this.frame === undefined) this.frame = requestAnimationFrame(() => paint(true));
      }
    };
    await Promise.all(Array.from({ length: Math.min(parallelReads, pending.length) }, worker));
    if (live()) {
      this.changedAt = Date.now();
      paint(false);
    }
  }
  toggleArchive() {
    this.update({ archived: !this.snapshot.archived, pages: new Map() });
    void this.load("reset");
  }
}

export function usePool(bridge: PoolBridge | undefined) {
  const [index] = useState(() => new PoolIndex(bridge));
  const entry = useSyncExternalStore(index.subscribe, index.get);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the device index current only for the lifetime of this dialog
  useEffect(index.start, [index]);
  return { index, ...entry };
}
