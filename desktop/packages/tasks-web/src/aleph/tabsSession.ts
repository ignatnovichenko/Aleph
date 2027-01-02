import { useSyncExternalStore, useEffect } from "react";
import type { BrowserCommand, BrowserSnapshot } from "@t3tools/contracts/ipc";
import { useEnvironmentSessionId } from "../../../../apps/web/src/state/session.ts";
import { usePrimaryEnvironmentId } from "../../../../apps/web/src/state/environments.ts";
import { useTasksWebAccess } from "../environmentApi.ts";
import type { Place } from "./Station.tsx";
const blank: BrowserSnapshot = { enabled: false, tabs: [], folder: "", scope: "" };
let current = blank;
const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
};
const read = () => current;
function publish(value: BrowserSnapshot) {
  current = value;
  for (const notify of listeners) notify();
}
export async function tabCommand(command: BrowserCommand) {
  const value = await window.desktopBridge?.alephBrowser?.(command);
  if (!value) throw Error();
  publish(value);
  return value;
}
export function useTabBridge({ environmentId, projectId }: Place) {
  const session = useEnvironmentSessionId(environmentId);
  const primary = usePrimaryEnvironmentId();
  const present = useSyncExternalStore(subscribe, read, read);
  const scope = JSON.stringify([environmentId, session, projectId]);
  const local = primary === environmentId && !!window.desktopBridge?.alephBrowser;
  const here = local && present.enabled && present.scope === scope;
  return {
    local,
    here,
    scope,
    others: present.enabled && !here,
    folder: present.folder,
    tabs: here ? present.tabs : blank.tabs,
  };
}
export function BrowserHost() {
  const primary = usePrimaryEnvironmentId();
  const session = useEnvironmentSessionId(primary ?? null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the ephemeral socket attached only to the owner's current desktop session.
  useEffect(() => {
    const bridge = window.desktopBridge;
    if (!primary || !session || !bridge?.onAlephBrowser) return;
    const off = bridge.onAlephBrowser(publish);
    return () => {
      off();
      publish(blank);
      void bridge.alephBrowser?.({ kind: "disconnect" }).catch(() => {});
    };
  }, [primary, session]);
  return null;
}
export function useBridgeAccess(place: Place) {
  const access = useTasksWebAccess(place.environmentId);
  const { here } = useTabBridge(place);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a local read revocation disconnects every tab.
  useEffect(() => {
    if (here && !access.canReadAgents) void tabCommand({ kind: "disconnect" }).catch(() => {});
  }, [here, access.canReadAgents]);
  return access;
}
