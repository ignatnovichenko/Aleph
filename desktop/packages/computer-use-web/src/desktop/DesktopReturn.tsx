import { useState, useRef, useCallback, useEffect } from "react";
import { useGT } from "gt-react";
import { useNavigate } from "@tanstack/react-router";
import { ArrowUpRightIcon, XIcon } from "lucide-react";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { DesktopDecision, DesktopReply } from "@t3tools/computer-use-contracts/rpc";
import type { ComputerUseWebRpcClient } from "../rpc/computerUseRpcClient.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";

import { openWorkIntake } from "../../../../apps/web/src/lib/alephDesktop.ts";
type Start = Extract<DesktopDecision, { kind: "start" }>;
type Result = {
  thread: string;
  app: string;
  reply: DesktopReply;
  request: string;
  round: number | undefined;
};

// Only the initiating device follows its own request. A late reply cannot
// replace the next answer or appear in an unrelated panel after a switch.
export function useDesktopReturn(api: ComputerUseWebRpcClient | undefined, env: EnvironmentId) {
  const gt = useGT();
  const navigate = useNavigate();
  const turns = useRef(new Map<string, string>());
  const [results, setResults] = useState<Result[]>([]);
  // Retain the single latest quick-bar reply for "Use in workspace" even after
  // the transient in-app notification has faded. Never cover another editor's actions.
  const [barResult, setBarResult] = useState<Result | null>(null);
  const [reading, setReading] = useState(false);
  useEffect(() => {
    const active = turns.current;
    setResults([]);
    setBarResult(null);
    return () => active.clear();
  }, [env]);
  const follow = useCallback(
    async ({ assignment, target }: Start, round?: number) => {
      if (!assignment || !api) return;
      const { app, thread, durationMinutes } = target;
      const { messageId } = assignment;
      turns.current.set(thread, messageId);
      setResults((old) => old.filter((item) => item.thread !== thread));
      if (round !== undefined) {
        setBarResult(null);
        window.desktopBridge?.finishAlephBar?.({ status: "sent", round });
      }
      const expires = Date.now() + durationMinutes * 60_000;
      while (turns.current.get(thread) === messageId) {
        // A server-side wait wakes on completion. No model or screenshots.
        const reply: DesktopReply = await api
          .desktopReply(thread, messageId)
          .catch(() => ({ status: "check" as const }));
        if (turns.current.get(thread) !== messageId) return;
        if (reply.status === "active" && Date.now() < expires) continue;
        turns.current.delete(thread);
        if (round !== undefined)
          window.desktopBridge?.finishAlephBar?.({
            round,
            status: reply.status === "active" ? "paused" : reply.status,
            ...(reply.text ? { text: reply.text } : {}),
          });
        if (reply.status === "ready" || reply.status === "check") {
          const result = { app, thread, reply, round, request: assignment.request };
          if (round !== undefined) setBarResult(result);
          setResults((old) => [...old, result]);
        }
        return;
      }
    },
    [api],
  );
  const [visible, setVisible] = useState(false);
  const next = results[0];
  useEffect(() => {
    if (!next || visible || reading) return;
    const timer = setTimeout(() => setResults((old) => old.filter((item) => item !== next)), 12000);
    return () => clearTimeout(timer);
  }, [next, visible, reading]);
  const dismiss = () => {
    setReading(false);
    setResults((old) => old.slice(1));
    setVisible(false);
  };
  const prepare = useCallback(
    (entry: Result) => {
      if (!entry.reply.text || entry.reply.status !== "ready") return false;
      const got = openWorkIntake({
        environmentId: env,
        threadId: ThreadId.make(entry.thread),
        app: entry.app,
        request: entry.request,
        answer: entry.reply.text,
      });
      if (got) {
        setResults((old) => old.filter((item) => item !== entry));
        setBarResult((old) => (old === entry ? null : old));
        setReading(false);
        setVisible(false);
      }
      return got;
    },
    [env],
  );
  useEffect(() => {
    if (!results.length && !barResult) return;
    return window.desktopBridge?.onAlephBar?.((command) => {
      if (command.kind !== "prepare") return;
      const item =
        results.find((r) => r.round === command.round) ??
        (barResult?.round === command.round ? barResult : null);
      if (!item) return;
      if (!prepare(item))
        void navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId: env, threadId: ThreadId.make(item.thread) },
        });
      window.desktopBridge?.finishAlephBar?.("open");
    });
  }, [results, barResult, prepare, navigate, env]);
  const notice = next ? (
    <section
      key={next.thread}
      onPointerEnter={() => setReading(true)}
      onPointerLeave={() => setReading(false)}
      onFocus={() => setReading(true)}
      onBlur={() => setReading(false)}
      className="fixed end-4 bottom-24 z-40 w-96 max-w-[calc(100vw-2rem)] space-y-2 rounded-2xl border bg-popover p-3 text-sm text-popover-foreground shadow-md"
    >
      <div className="flex items-center gap-1">
        <button
          type="button"
          className="min-w-0 flex-1 truncate text-start text-sm font-medium"
          aria-expanded={visible}
          disabled={!next.reply.text}
          onClick={() => setVisible((v) => !v)}
        >
          <bdi>{next.app}</bdi> ·{" "}
          {next.reply.text
            ? visible
              ? gt`Hide reply`
              : gt`Show reply`
            : gt`Check the conversation`}
          {results.length > 1 ? ` +${results.length - 1}` : null}
        </button>
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            void navigate({
              to: "/$environmentId/$threadId",
              params: { environmentId: env, threadId: ThreadId.make(next.thread) },
            });
            dismiss();
          }}
        >
          {gt`Open chat`}
          <ArrowUpRightIcon />
        </Button>
        <Button size="xs" variant="ghost" aria-label={gt`Dismiss`} onClick={dismiss}>
          <XIcon />
        </Button>
      </div>
      {visible && next.reply.status === "ready" && next.reply.text && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            if (!prepare(next))
              void navigate({
                to: "/$environmentId/$threadId",
                params: { environmentId: env, threadId: ThreadId.make(next.thread) },
              });
          }}
        >{gt`Use in a workspace or team`}</Button>
      )}
      {visible && next.reply.text ? (
        <p className="max-h-60 overflow-y-auto whitespace-pre-wrap wrap-anywhere" dir="auto">
          {next.reply.text}
        </p>
      ) : null}
    </section>
  ) : null;
  return { follow, notice };
}
