import {
  useState,
  useEffect,
  useRef,
  useEffectEvent,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { PauseCircleIcon, PlayIcon, CircleAlertIcon, SquareIcon } from "lucide-react";
import { useGT } from "gt-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { BOTS_RPC_METHODS, type WorkControl, type WorkState } from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { usePrimaryEnvironmentId } from "../../../../apps/web/src/state/environments.ts";
import { readTasksWebClient } from "../environmentApi.ts";

// The inbox and board use the entire viewport. The pause controls must occupy
// space in the current page rather than intercept clicks on a floating layer.
const currentPane = () => document.querySelector<HTMLElement>('main[data-slot="sidebar-inset"]');
function observePane(notify: () => void) {
  let previous = currentPane();
  const observer = new MutationObserver(() => {
    const pane = currentPane();
    if (pane !== previous) {
      previous = pane;
      notify();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return () => observer.disconnect();
}
function PauseStrip({ children }: { readonly children: ReactNode }) {
  const pane = useSyncExternalStore(observePane, currentPane, () => null);
  const strip = (
    <aside
      role="status"
      className={
        "no-drag max-h-[38vh] shrink-0 overflow-y-auto border-t border-amber-500/30 bg-popover text-xs text-popover-foreground " +
        (pane ? "order-last" : "fixed inset-x-0 bottom-0 z-[90]")
      }
    >
      <div className="mx-auto w-fit max-w-full space-y-2 px-3 py-2">{children}</div>
    </aside>
  );
  return pane ? createPortal(strip, pane) : strip;
}
const signal = "aleph-pause-work";
let pulsePaused = false;
const pauseObservers = new Set<() => void>();
function observePause(listener: () => void) {
  pauseObservers.add(listener);
  return () => {
    pauseObservers.delete(listener);
  };
}
const checkPause = () => pulsePaused;
export function usePauseStatus() {
  return useSyncExternalStore(observePause, checkPause, checkPause);
}
export function PauseButton({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const primary = usePrimaryEnvironmentId();
  const allowed = useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.workControl);
  if (!allowed || environmentId !== primary) return null;
  const title = gt`Pause all work on this computer`;
  return (
    <Button
      size="icon-sm"
      variant="ghost"
      title={title + " · Ctrl+Alt+Shift+K"}
      aria-label={title}
      onClick={() => window.dispatchEvent(new Event(signal))}
    >
      <PauseCircleIcon />
    </Button>
  );
}
export function PauseHost() {
  const primary = usePrimaryEnvironmentId();
  return primary ? <Control key={primary} environmentId={primary} /> : null;
}
function Control({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const allowed = useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.workControl);
  const [state, set] = useState<WorkState>();
  const [pending, wait] = useState<WorkControl["kind"]>();
  const [error, warn] = useState(false);
  const [confirmed, confirm] = useState("");
  const lock = useRef<WorkControl["kind"] | null>(null);
  const sequence = useRef(0);
  async function send(input: WorkControl) {
    if (!allowed) return;
    if (lock.current && (input.kind !== "pause" || lock.current === "pause")) return;
    const epoch = ++sequence.current;
    lock.current = input.kind;
    wait(input.kind);
    if (input.kind !== "status") confirm("");
    try {
      const info = await readTasksWebClient(environmentId).bots.workControl(input);
      if (epoch !== sequence.current) return;
      set(info);
      warn(false);
    } catch {
      if (epoch === sequence.current && (input.kind !== "status" || state?.receipt)) warn(true);
    } finally {
      if (sequence.current === epoch) {
        lock.current = null;
        wait(undefined);
      }
    }
  }
  const poll = useEffectEvent(() => {
    if (!document.hidden) void send({ kind: "status" });
  });
  const pause = useEffectEvent(() => {
    void send({ kind: "pause" });
  });
  const checking = state === undefined || error;
  const active = !!state?.active || !!state?.stopping;
  const paused = !!state?.receipt;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one listener per primary host. A global key can stop but never resume.
  useEffect(() => {
    if (!allowed) return;
    const listener = () => pause();
    const key = (e: KeyboardEvent) => {
      if (e.code === "KeyK" && e.ctrlKey && e.altKey && e.shiftKey && !e.metaKey && !e.repeat) {
        e.preventDefault();
        e.stopPropagation();
        listener();
      }
    };
    const update = () => poll();
    window.addEventListener(signal, listener);
    window.addEventListener("keydown", key, true);
    const off = window.desktopBridge?.onAlephStopWork?.(listener);
    document.addEventListener("visibilitychange", update);
    window.addEventListener("focus", update);
    update();
    // On cold start the desktop can mount before the primary RPC is ready.
    // Retry quickly until we know if a previous pause is still in effect.
    const timer = setInterval(update, checking ? 1200 : active ? 1600 : paused ? 8000 : 45000);
    return () => {
      off?.();
      clearInterval(timer);
      window.removeEventListener(signal, listener);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [allowed, checking, active, paused]);
  const busy = pending === "pause" || pending === "resume";
  const receipt = state?.receipt;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the native strip in sync with this single, authoritative control feed.
  useEffect(() => {
    pulsePaused = paused;
    for (const notify of pauseObservers) notify();
  }, [paused]);
  if (!allowed || (!busy && !receipt && !error)) return null;
  return (
    <PauseStrip>
      <div className="flex flex-wrap items-center gap-2">
        <PauseCircleIcon className="ms-1 size-4 shrink-0 text-amber-600" />
        <span className="me-1 font-medium">
          {pending === "pause"
            ? gt`Stopping agents…`
            : pending === "resume"
              ? gt`Resuming queue…`
              : receipt
                ? gt`All projects paused`
                : gt`Pause not confirmed`}
        </span>
        {active && (
          <span>
            {gt`Waiting for stops`} · {state?.active}
          </span>
        )}
        {!busy && (!receipt || active || error || !!state?.unconfirmed) && (
          <Button size="sm" variant="outline" onClick={() => void send({ kind: "pause" })}>
            <SquareIcon />
            {gt`Retry stop`}
          </Button>
        )}
        {receipt && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy || active || error || !!state?.unconfirmed}
            onClick={() => {
              if (confirmed === receipt) void send({ kind: "resume", receipt });
              else confirm(receipt);
            }}
          >
            <PlayIcon />
            {confirmed === receipt ? gt`Confirm resume` : gt`Resume queue`}
          </Button>
        )}
        {confirmed === receipt && (
          <Button size="sm" variant="ghost" onClick={() => confirm("")}>{gt`Cancel`}</Button>
        )}
      </div>
      {error && (
        <p className="flex gap-2 px-1 text-destructive">
          <CircleAlertIcon className="size-4" />
          {gt`The server did not confirm the change. Check the connection.`}
        </p>
      )}
      {!!state?.unconfirmed && (
        <p className="px-1 text-amber-600">
          {gt`Some stops are unconfirmed. Check linked computers.`} · {state.unconfirmed}
        </p>
      )}
      {confirmed === receipt && (
        <p className="max-w-[53ch] px-1 pb-1 leading-relaxed text-muted-foreground">{gt`Pending assignments and schedules can start again. Review interrupted work separately. Desktops stay under your control.`}</p>
      )}
    </PauseStrip>
  );
}
