import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useLocale, useGT, useMessages } from "gt-react";
import { KeyboardIcon } from "lucide-react";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  ComputerUseRuntimeSnapshot,
  DesktopBoard,
  DesktopDecision,
} from "@t3tools/computer-use-contracts/rpc";
import { newMessageId } from "../../../../apps/web/src/lib/utils.ts";
import type { DesktopOpen } from "../../../../apps/web/src/lib/alephDesktop.ts";
import { readAlephConversationTitle } from "../../../../apps/web/src/alephPrincipal.ts";
import { readThreadShell } from "../../../../apps/web/src/state/entities.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";

import { useDesktopNames } from "./DesktopReview.tsx";

export function useDesktopShortcut({
  env,
  open,
  decide,
  target,
  host,
  board,
  nowMs,
}: {
  env: EnvironmentId;
  open: (target: DesktopOpen) => void;
  decide: (d: DesktopDecision, round?: number) => Promise<boolean>;
  target: DesktopOpen | undefined;
  host: ComputerUseRuntimeSnapshot | undefined;
  board: DesktopBoard | undefined;
  nowMs: number;
}) {
  const navigate = useNavigate();
  const gt = useGT();
  const m = useMessages();
  const language = useLocale().startsWith("ru") ? "ru" : "en";
  const bridge = window.desktopBridge;
  const [armed, setArmed] = useState<ThreadId>();
  const [launcher, setLauncher] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const serial = useRef(0);
  const invocation = useRef<{ messageId: string; round: number } | null>(null);
  const offered = useRef<{ round: number; id: string; until: number } | null>(null);
  const actionName = useDesktopNames();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribe to the native bar only for the conversation bound to the global shortcut
  useEffect(() => {
    if (!bridge?.onAlephBar || !armed) return;
    return bridge.onAlephBar(async (command) => {
      const threadId = armed;
      if (command.kind === "prepare") return; // routed by useDesktopReturn for this round only
      if (command.kind === "answer") {
        const offer = offered.current;
        if (
          !offer ||
          offer.id !== command.id ||
          offer.round !== command.round ||
          offer.until <= Date.now()
        )
          return;
        const ok = await decide({ kind: "respond", id: command.id, allow: command.allow });
        if (!ok && invocation.current?.round === command.round) bridge.finishAlephBar?.("failed");
        return;
      }
      if (command.kind === "conversation") {
        void navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId: env, threadId },
        });
        bridge.finishAlephBar?.("open");
        return;
      }
      if (command.kind === "pause") {
        const ok = await decide({ kind: "pause", thread: threadId });
        bridge.finishAlephBar?.(ok ? "paused" : "failed");
        return;
      }
      const { app, anchor, mode, request } = command;
      const edit = () => {
        open({ environmentId: env, threadId, app, anchor, request, mode });
        bridge.finishAlephBar?.("open");
      };
      if (command.kind === "edit") {
        edit();
        return;
      }
      if ((await bridge.getHostEnvironmentId?.().catch(() => null)) !== env) {
        bridge.finishAlephBar?.("failed");
        return;
      }
      const messageId = newMessageId();
      invocation.current = { round: command.round, messageId };
      const ok = await decide(
        {
          kind: "start",
          target: { thread: threadId, app, anchor, mode, maxActions: 10, durationMinutes: 15 },
          assignment: { request, messageId, language },
        },
        command.round,
      );
      if (!ok) edit();
    });
  }, [armed, bridge, env, open, decide, language, navigate]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- deliver or withdraw a matching pending review in the separate Electron overlay
  useEffect(() => {
    // The global control panel may see requests from other conversations, or
    // from another device using this conversation. The overlay never should.
    const launch = invocation.current;
    const session = board?.sessions.find((s) => s.thread === armed && !s.paused && s.until > nowMs);
    const item =
      session && launch && session.assignmentId === launch.messageId
        ? board?.pending.find((r) => r.thread === armed && r.until > nowMs)
        : undefined;
    const prior = offered.current;
    if (prior && prior.id === item?.id && launch?.round === prior.round) return;
    if (prior) {
      offered.current = null;
      bridge?.finishAlephBar?.({ status: "withdraw", id: prior.id, round: prior.round });
    }
    if (!launch || !session || !item) return;
    offered.current = { round: launch.round, id: item.id, until: item.until };
    bridge?.finishAlephBar?.({
      status: "review",
      round: launch.round,
      id: item.id,
      until: item.until,
      app: item.app,
      anchor: session.anchor,
      action: actionName(item.action),
      preview: item.preview,
    });
  }, [board, bridge, armed, actionName, nowMs]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- unregister the native hotkey and invalidate an outstanding registration on teardown
  useEffect(
    () => () => {
      serial.current++;
      void bridge?.setAlephBar?.(null).catch(() => undefined);
    },
    [bridge],
  );
  const toggle = useCallback(async () => {
    if (!target || !bridge?.setAlephBar || !host) return;
    const generation = ++serial.current;
    setPending(true);
    setReason("");
    try {
      const clearing = armed === target.threadId;
      if (!clearing && (await bridge.getHostEnvironmentId?.()) !== env) {
        setReason(gt`The shortcut works only on the computer running this conversation.`);
        return;
      }
      const ref = { environmentId: env, threadId: target.threadId };
      const chat = readThreadShell(ref);
      const ok = await bridge.setAlephBar(
        clearing
          ? null
          : {
              language,
              label: readAlephConversationTitle(ref, chat?.title ?? "", m) || "Aleph",
              canWrite: host.settings.mode === "control" && chat?.interactionMode !== "plan",
            },
      );
      if (generation !== serial.current) return;
      invocation.current = null;
      setArmed(ok && !clearing ? target.threadId : undefined);
      setLauncher(ok === "launcher" && !clearing);
      if (!ok) setReason(gt`The shortcut is unavailable or already used by another app.`);
    } catch {
      setReason(gt`Could not register the desktop shortcut.`);
    } finally {
      setPending(false);
    }
  }, [armed, bridge, env, gt, host, language, m, target]);

  if (!bridge?.setAlephBar || !target) return null;
  const here = armed === target.threadId;
  return (
    <div className="space-y-2 border-t pt-4">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[13px] font-medium">
          <KeyboardIcon className="size-3.5" />
          {launcher && here ? gt`Aleph menu` : "Ctrl + Alt + Space"}
        </span>
        <Button
          size="xs"
          variant="outline"
          disabled={pending || (!here && !host?.settings.enabled)}
          onClick={() => void toggle()}
        >
          {here ? gt`Disable shortcut` : armed ? gt`Move shortcut here` : gt`Use in other apps`}
        </Button>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {here && launcher
          ? gt`The global shortcut is unavailable. Use the Aleph quick action in your application menu, or run aleph --aleph-quick. Use aleph --aleph-pause to stop input.`
          : here
            ? gt`The shortcut opens this chat over the active app. Ctrl + Alt + K pauses input. It stays bound until you turn it off or restart Aleph.`
            : gt`Call this chat from another app. Review the app name and title before sending. No screen capture on launch.`}
      </p>
      {reason ? (
        <p role="alert" className="text-xs text-destructive">
          {reason}
        </p>
      ) : null}
    </div>
  );
}
