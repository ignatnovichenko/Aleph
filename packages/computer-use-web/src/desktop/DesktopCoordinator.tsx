import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDesktopPanel } from "./DesktopPanel.tsx";
import { Sheet, SheetTitle, SheetPopup } from "../../../../apps/web/src/components/ui/sheet.tsx";
import { useGT } from "gt-react";
import { MonitorIcon, PauseIcon, XIcon } from "lucide-react";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  DesktopBoard,
  DesktopDecision,
  ComputerUseRuntimeSnapshot,
} from "@t3tools/computer-use-contracts/rpc";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import {
  useEnvironmentSessionId,
  useEnvironmentScope,
} from "../../../../apps/web/src/state/session.ts";
import { usePrimaryEnvironmentId } from "../../../../apps/web/src/state/environments.ts";
import { readThreadShell } from "../../../../apps/web/src/state/entities.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  Dialog,
  DialogPopup,
  DialogTitle,
} from "../../../../apps/web/src/components/ui/dialog.tsx";
import { onDesktopControl, type DesktopOpen } from "../../../../apps/web/src/lib/alephDesktop.ts";
import { useComputerUseApi } from "../settings/useComputerUseApi.ts";
import { useDesktopReturn } from "./DesktopReturn.tsx";
import { useDesktopShortcut } from "./useDesktopShortcut.tsx";
import { DesktopForm } from "./DesktopForm.tsx";
import { DesktopReview } from "./DesktopReview.tsx";

export default function DesktopCoordinator() {
  const env = usePrimaryEnvironmentId();
  const sessionId = useEnvironmentSessionId(env);
  const canAct = useEnvironmentScope(env, AuthOrchestrationOperateScope);
  return env && canAct ? <Desk key={JSON.stringify([env, sessionId])} env={env} /> : null;
}

function Desk({ env }: { env: EnvironmentId }) {
  const gt = useGT();
  const api = useComputerUseApi();
  const { follow, notice } = useDesktopReturn(api, env);
  const [board, setBoard] = useState<DesktopBoard>();
  const [host, setHost] = useState<ComputerUseRuntimeSnapshot>();
  const pane = useDesktopPanel();
  type Target = DesktopOpen & { panel?: HTMLDivElement };
  const [target, setTarget] = useState<Target>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [hidden, setHidden] = useState("");
  const sequence = useRef(0);
  const mounted = useRef(true);
  const rev = useRef(0);
  const open = useCallback(
    (t: Target) => {
      if (!api || t.environmentId !== env) return;
      const id = ++sequence.current;
      setError("");
      setHost(undefined);
      setTarget(t);
      void api.snapshot().then(
        (state) => {
          if (id === sequence.current) setHost(state.computerUse);
        },
        (cause: unknown) => {
          if (id === sequence.current)
            setError(cause instanceof Error ? cause.message : String(cause));
        },
      );
    },
    [api, env],
  );
  useEffect(() => onDesktopControl(open), [open]);
  const external = !!target && !target.panel;
  useEffect(() => {
    if (external) return;
    if (pane?.environmentId === env) {
      open({ environmentId: env, threadId: pane.threadId, panel: pane.element });
    } else {
      sequence.current++;
      setTarget(undefined);
    }
  }, [open, pane, external, env]);
  useEffect(() => {
    if (!api) return;
    let cancelled = false;
    let retry: number | undefined;
    mounted.current = true;
    // A held request wakes on an approval, action or pause. There is no
    // high-frequency stream of app screenshots, and no work for the model.
    const watch = async (cursor?: string) => {
      const generation = rev.current;
      try {
        const b = await api.desktopBoard(cursor);
        if (cancelled) return;
        if (generation !== rev.current) {
          void watch();
          return;
        }
        if (cursor !== b.cursor) setBoard(b);
        void watch(b.cursor);
      } catch {
        if (!cancelled) {
          setBoard(undefined);
          retry = window.setTimeout(() => void watch(), 15_000);
        }
      }
    };
    void watch();
    return () => {
      cancelled = true;
      mounted.current = false;
      window.clearTimeout(retry);
    };
  }, [api]);

  const decide = useCallback(
    async (decision: DesktopDecision, round?: number) => {
      if (!api) return false;
      const current = ++rev.current;
      setBusy(true);
      setError("");
      try {
        const data = await api.desktopDecide(decision);
        if (!mounted.current || current !== rev.current) return false;
        setBoard(data);
        if (decision.kind === "start" && decision.assignment) void follow(decision, round);
        if (
          decision.kind === "start" &&
          decision.assignment &&
          round === undefined &&
          target?.threadId === decision.target.thread
        ) {
          target.onSent?.(decision.assignment.messageId);
        }
        if (decision.kind === "start" || decision.kind === "release") {
          setTarget((last) => (last?.panel ? last : undefined));
          setHidden("");
        }
        return true;
      } catch (cause) {
        if (current === rev.current)
          setError(cause instanceof Error ? cause.message : String(cause));
        return false;
      } finally {
        if (current === rev.current) setBusy(false);
      }
    },
    [api, target, follow],
  );
  const pending = board?.pending[0];
  const shortcut = useDesktopShortcut({
    env,
    open,
    decide,
    target,
    host,
    board,
  });
  const session = board?.sessions.find((item) => item.thread === target?.threadId);
  const active = board?.sessions.filter((s) => !s.paused && s.until > Date.now()) ?? [];
  const current = active.find((item) => board?.recent[0]?.thread === item.thread) ?? active[0];
  const lastChange = current ? current.thread + current.until : "";
  const threadName = (thread: string) =>
    readThreadShell({ environmentId: env, threadId: ThreadId.make(thread) })?.title ??
    gt`Conversation`;
  const controls =
    target &&
    (host ? (
      <DesktopForm
        key={JSON.stringify([target.threadId, session?.until])}
        shortcut={shortcut}
        target={target}
        host={host}
        session={session}
        recent={board?.recent.filter((item) => item.thread === target.threadId) ?? []}
        busy={busy}
        error={error}
        decide={(d) => void decide(d)}
      />
    ) : (
      <p className="p-5 text-sm text-muted-foreground">{error || gt`Checking connection…`}</p>
    ));
  return (
    <>
      {target?.panel ? (
        pane?.element === target.panel ? (
          createPortal(controls, target.panel)
        ) : null
      ) : target ? (
        <Sheet
          open
          onOpenChange={(v) => {
            if (!v && !busy) {
              sequence.current++;
              setTarget(undefined);
              setError("");
            }
          }}
        >
          <SheetPopup side="right">
            <SheetTitle className="sr-only">{gt`Work in an app`}</SheetTitle>
            {controls}
          </SheetPopup>
        </Sheet>
      ) : null}
      {pending ? (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v && !busy) void decide({ kind: "respond", id: pending.id, allow: false });
          }}
        >
          <DialogPopup bottomStickOnMobile className="sm:max-w-md" showCloseButton={false}>
            <DialogTitle className="sr-only">{gt`Review desktop input`}</DialogTitle>
            <DesktopReview
              key={pending.id}
              item={pending}
              chat={threadName(pending.thread)}
              busy={busy}
              onDecide={(allow) => void decide({ kind: "respond", id: pending.id, allow })}
              onStop={() => void decide({ kind: "pause", thread: pending.thread })}
            />
            {error ? (
              <p role="alert" className="p-3 text-xs text-destructive">
                {error}
              </p>
            ) : null}
          </DialogPopup>
        </Dialog>
      ) : current && hidden !== lastChange && !target ? (
        <div className="fixed end-4 top-[calc(3.5rem+env(safe-area-inset-top))] z-40 flex max-w-[calc(100vw-2rem)] items-center gap-2 rounded-xl border bg-popover p-2 text-sm text-popover-foreground shadow-md">
          <button
            className="flex min-w-0 items-center gap-2 px-1 text-start"
            onClick={() => open({ environmentId: env, threadId: ThreadId.make(current.thread) })}
          >
            <MonitorIcon className="size-4 shrink-0" />
            <span className="min-w-0">
              <span className="block max-w-48 truncate font-medium">
                {current.app}
                {active.length > 1 ? ` +${active.length - 1}` : ""}
              </span>
              <span className="block max-w-48 truncate text-xs text-muted-foreground">
                {threadName(current.thread)}
              </span>
            </span>
          </button>
          <Button
            size="xs"
            variant="outline"
            aria-label={gt`Pause desktop input`}
            onClick={() => void decide({ kind: "pause", thread: current.thread })}
          >
            <PauseIcon className="size-3.5" />
            {gt`Pause`}
          </Button>
          <button
            aria-label={gt`Hide desktop status`}
            className="p-1 text-muted-foreground hover:text-foreground"
            onClick={() => setHidden(lastChange)}
          >
            <XIcon className="size-3.5" />
          </button>
        </div>
      ) : null}
      {!pending && (!target || target.panel) ? notice : null}
      {!pending && !target && error ? (
        <button
          className="fixed end-4 top-20 z-50 max-w-sm rounded-lg border bg-background p-3 text-xs text-destructive"
          onClick={() => setError("")}
        >
          {error}
        </button>
      ) : null}
    </>
  );
}
