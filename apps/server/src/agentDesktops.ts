import * as NodeOS from "node:os";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Linux cgroup accounting is exposed via /proc and /sys.
import * as NodeFS from "node:fs";
import type { ScreenApp } from "../../../packages/computer-use-contracts/src/screens.ts";

// This is the boundary between two optional server features. A missing
// computer-use extension must never turn a worker into a host operator.
export const workerScreen = (thread: string) =>
  /^task-agent-(?:team|workspace)-(?:desk|duty)-/.test(thread);
export interface DesktopDemand {
  thread: string;
  previous: string | null;
  name: string;
  agentId: string;
  taskId: string;
  app: ScreenApp;
  supervised: boolean;
}
export interface DesktopLease {
  open(request: DesktopDemand): Promise<void>;
  release(): void;
}
export interface DesktopPool {
  capacity(): DesktopCapacity;
  reserve(previous: string | null): DesktopLease | undefined;
  has(thread: string): boolean;
  touched(thread: string): boolean;
  pause(thread: string): Promise<void>;
  finish(thread: string): void;
}
const pools = new Map<string, DesktopPool>();
export function provideDesktops(key: string, pool: DesktopPool) {
  pools.set(key, pool);
  return () => {
    if (pools.get(key) === pool) pools.delete(key);
  };
}
export const desktopsFor = (key?: string) => (key ? pools.get(key) : undefined);

const mib = 1024 * 1024;
function read(path: string) {
  try {
    return NodeFS.readFileSync(path, "utf8").trim();
  } catch {
    return "";
  }
}
function bound(value: string) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : Infinity;
}
export type DesktopCapacity = ReturnType<typeof desktopCapacity>;
// Admission control only. We never evict a running app if available memory
// falls. Account for other sessions and for the process's Linux cgroup.
export function desktopCapacity(busy: number, pending: number, available: boolean) {
  const hostMem = read("/proc/meminfo");
  const cap = bound(read("/sys/fs/cgroup/memory.max"));
  const used = Number(read("/sys/fs/cgroup/memory.current")) || 0;
  const total = Math.min(NodeOS.totalmem(), cap);
  const free = Math.max(
    0,
    Math.min(
      Number(hostMem.match(/MemAvailable:\s+(\d+)/)?.[1]) * 1024 || NodeOS.freemem(),
      cap - used,
    ),
  );
  const [quota, period] = read("/sys/fs/cgroup/cpu.max").split(" ");
  const cores = Math.max(
    1,
    Math.floor(
      Math.min(NodeOS.availableParallelism(), bound(quota ?? "") / (Number(period) || 100000)),
    ),
  );
  // Leave the user headroom for their interactive desktop and the model client.
  const reserve = Math.min(1536 * mib, total * 0.22);
  const perDesktop = 640 * mib;
  const max = available
    ? Math.max(0, Math.min(cores, Math.floor((total - reserve) / perDesktop)))
    : 0;
  const remaining = Math.max(
    0,
    Math.min(max - busy - pending, Math.floor((free - reserve) / perDesktop) - pending),
  );
  return { busy, pending, max, remaining, cores, freeMiB: Math.floor(free / mib) };
}
