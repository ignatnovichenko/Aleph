import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";

export const DESKTOP_CHECK_PREFIX = "aleph-window-check-";
export const isDesktopCheck = (id: string) => id.startsWith(DESKTOP_CHECK_PREFIX);

export type WindowCheck =
  | { readonly kind: "skip"; readonly reason?: string }
  | {
      readonly kind: "send";
      readonly content: string;
      readonly valid: () => boolean;
      readonly delivered: () => void;
    };

export interface DesktopWatchHost {
  readonly sample: (task: ScheduledTask, signal: AbortSignal) => Promise<WindowCheck>;
}

// The scheduler is also used in headless builds without Computer Use. Bind
// only the exact environment's local provider, and refuse a missing provider.
const providers = new Map<string, DesktopWatchHost>();
export function provideDesktopWatch(key: string, host: DesktopWatchHost) {
  providers.set(key, host);
  return () => {
    if (providers.get(key) === host) providers.delete(key);
  };
}
export function readDesktopWatch(key: string) {
  return providers.get(key);
}
