import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useLayoutEffect, useSyncExternalStore } from "react";
import { useRightPanelStore } from "../rightPanelStore";

const subscribers = new Set<() => void>();
let state: "cold" | "visible" | "hidden" = "cold";
function subscribe(notify: () => void) {
  subscribers.add(notify);
  return () => {
    subscribers.delete(notify);
  };
}
const snapshot = () => state;
export function useBrowserVisibility() {
  return useSyncExternalStore(subscribe, snapshot);
}
export function toggleBrowser() {
  state = state === "visible" ? "hidden" : "visible";
  for (const notify of subscribers) notify();
}
export function minimizeBrowser() {
  if (state !== "visible") return false;
  toggleBrowser();
  return true;
}

/** One right-hand surface at a time. Leave the thread's selected document,
 * open tabs and saved sizes alone. An explicit panel action gets priority. */
export function usePersonalBrowserPane(ref: ScopedThreadRef | null, disabled: boolean) {
  const visible = useBrowserVisibility() === "visible" && !disabled;
  const key = ref && scopedThreadKey(ref);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- yield this slot when a user opens an artifact or another existing surface
  useLayoutEffect(() => {
    if (!visible || !key) return;
    return useRightPanelStore.subscribe((next, prev) => {
      if (
        next.userActionRevisionByThreadKey[key] !== prev.userActionRevisionByThreadKey[key] &&
        next.closeRevisionByThreadKey[key] === prev.closeRevisionByThreadKey[key] &&
        next.byThreadKey[key]?.isOpen
      )
        minimizeBrowser();
    });
  }, [visible, key]);
  return visible;
}
