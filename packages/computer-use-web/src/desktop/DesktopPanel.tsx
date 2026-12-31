import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { useGT } from "gt-react";
import type { ExperimentalWebRightPanelSurfaceProps } from "../../../../apps/web/src/product/WebFeature.ts";
import { usePrimaryEnvironmentId } from "../../../../apps/web/src/state/environments.ts";
import { useEnvironmentScope } from "../../../../apps/web/src/state/session.ts";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";

// The application has a single computer-use coordinator and one global stop
// shortcut. Mount its controls in the thread's own native right panel.
type Host = ExperimentalWebRightPanelSurfaceProps & { element: HTMLDivElement };
const hosts = new Map<HTMLDivElement, Host>();
const listeners = new Set<() => void>();
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
};
const latest = () => [...hosts.values()].at(-1);
export const useDesktopPanel = () => useSyncExternalStore(subscribe, latest, latest);
export default function DesktopPanel(props: ExperimentalWebRightPanelSurfaceProps) {
  const node = useRef<HTMLDivElement>(null);
  const gt = useGT();
  const { threadId, environmentId, projectId } = props;
  const local = usePrimaryEnvironmentId() === environmentId;
  const allowed = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  useLayoutEffect(() => {
    const element = node.current;
    if (!element || !local || !allowed) return;
    hosts.set(element, { element, threadId, environmentId, projectId });
    listeners.forEach((f) => f());
    return () => {
      hosts.delete(element);
      listeners.forEach((f) => f());
    };
  }, [threadId, environmentId, projectId, local, allowed]);
  return local && allowed ? (
    <div ref={node} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" />
  ) : (
    <p className="p-5 text-sm text-muted-foreground">{gt`The shortcut works only on the computer running this conversation.`}</p>
  );
}
