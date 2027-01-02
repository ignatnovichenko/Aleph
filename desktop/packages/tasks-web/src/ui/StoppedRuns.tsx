import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";
import { REASONS } from "../aleph/stopMessages.ts";
import { ListChecksIcon, MailOpenIcon } from "lucide-react";
import { useState } from "react";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import type { ScopedTaskListItem } from "@t3tools/tasks-client/state/taskPages";
import type { TasksWebRpcClient } from "@t3tools/tasks-client/rpc";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { statusGroupKey } from "@t3tools/tasks-client/taskStatusGroups";

import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { toastManager } from "../../../../apps/web/src/components/ui/toast.tsx";
import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
} from "../../../../apps/web/src/components/ui/tooltip.tsx";
import { useLocalStorage } from "../../../../apps/web/src/hooks/useLocalStorage.ts";
import { SidebarSectionHeader } from "../../../../apps/web/src/sidebarProjects/SidebarSectionHeader.tsx";
import type { ScopedTaskAgent } from "../state/index.ts";
import { listedOf, mergeSeen, skippedStops } from "./cloudroom/pick.ts";
import { taskRunPresentation } from "./taskRunPresentation.ts";
import { ResumeStop, type StopSelection } from "./ResumeStop.tsx";

type Stop = NonNullable<ScopedTaskListItem["latestStop"]>;

const Seen = Schema.Record(Schema.String, Schema.Number);
const EMPTY: Record<string, number> = {};
const CLOSED = new Set(["done", "cancelled", "canceled"]);
const DECISIONS = new Set(["needs you", "needs input", "to verify", "needs review"]);

function snapshot(task: ScopedTaskListItem, stop: Stop) {
  // A retry can finish in the same millisecond. Its run id must still be a new receipt.
  const id = JSON.stringify([task.environmentId, task.projectId, task.id, stop.runId]);
  const decision = DECISIONS.has(statusGroupKey(task.status));
  return { id, stoppedAt: Date.parse(stop.completedAt), task, stop, decision };
}

export function StoppedRuns(props: {
  readonly tasks: readonly ScopedTaskListItem[];
  readonly agents: readonly ScopedTaskAgent[];
  readonly onOpen: (task: ScopedTaskListItem) => void;
  readonly getClient: (id: EnvironmentId) => TasksWebRpcClient | null;
  readonly canMutateEnvironment: (id: EnvironmentId) => boolean;
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [open, setOpen] = useState(true);
  const [limit, setLimit] = useState(3);
  const [selection, setSelection] = useState<StopSelection | null>(null);
  const [seen, setSeen] = useLocalStorage("aleph:tasks:seen-stops", EMPTY, Seen);
  const pending = props.tasks.flatMap((task) => {
    if (!task.latestStop || task.archivedAt !== null || CLOSED.has(statusGroupKey(task.status)))
      return [];
    const row = snapshot(task, task.latestStop);
    return row.decision || row.stoppedAt > (seen[row.id] ?? 0) ? [row] : [];
  });
  if (pending.length === 0 && !selection) return null;
  pending.sort((a, b) => Number(b.decision) - Number(a.decision) || b.stoppedAt - a.stoppedAt);
  const label = gt`Mark this attempt as seen`;
  const review = gt`Review this attempt`;

  function markSeen(row: ReturnType<typeof snapshot>) {
    const at = Date.now();
    const listed = listedOf([row], [row.id]);
    const marked = skippedStops({ at, listed }, at);
    setSeen((current) => mergeSeen(current, marked, at));
    const toast = toastManager.add({
      type: "info",
      title: gt`Marked as seen on this device`,
      actionProps: {
        children: gt`Undo`,
        onClick: () => {
          toastManager.close(toast);
          setSeen((current) => {
            if (current[row.id] !== marked[row.id]) return current;
            const restored = { ...current };
            delete restored[row.id];
            return restored;
          });
        },
      },
    });
  }

  return (
    <>
      {selection ? (
        <ResumeStop
          selection={selection}
          tasks={props.tasks}
          agents={props.agents}
          onOpenThread={props.onOpenThread}
          onOpen={props.onOpen}
          writable={props.canMutateEnvironment(selection.task.environmentId)}
          readable={props.getClient(selection.task.environmentId) !== null}
          onClose={() => setSelection(null)}
        />
      ) : null}
      {pending.length > 0 ? (
        <section className="min-w-0 border-b border-border pb-2">
          <SidebarSectionHeader
            title={gt`New interruptions`}
            open={open}
            onToggle={() => setOpen(!open)}
            detail={<span className="ms-auto tabular-nums">{pending.length}</span>}
          />
          {open ? (
            <ul className="min-w-0">
              {pending.slice(0, limit).map((row) => {
                const { task, stop } = row;
                const agent = props.agents.find(
                  (item) => item.environmentId === task.environmentId && item.id === stop.agentId,
                );
                const state = taskRunPresentation(
                  task.latestRunStatus ?? undefined,
                  false,
                  task.status,
                );
                const reason = m(stop.reason ? REASONS[stop.reason] : state?.label);
                return (
                  <li key={row.id} className="flex items-center gap-1">
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 cursor-pointer flex-col rounded-lg px-2 py-1 text-left text-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={() => props.onOpen(task)}
                    >
                      <span className="flex w-full items-baseline gap-2">
                        <span className="min-w-0 flex-1 truncate font-medium">{task.title}</span>
                        <time
                          className="shrink-0 text-xs text-muted-foreground"
                          dateTime={stop.completedAt}
                        >
                          {formatRelativeTimeLabel(stop.completedAt, m)}
                        </time>
                      </span>
                      <span className="line-clamp-2 text-xs text-muted-foreground">
                        <span className={state?.className}>{reason}</span>
                        {row.decision ? ` · ${task.status}` : null}
                        {agent ? ` · ${agent.name}` : null}
                        {task.projectName ? ` · ${task.projectName}` : null}
                      </span>
                    </button>
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            variant="ghost-muted"
                            size="icon-sm"
                            aria-label={review}
                            disabled={!props.getClient(task.environmentId)}
                            onClick={() => {
                              const client = props.getClient(task.environmentId);
                              if (client)
                                setSelection({
                                  task,
                                  stop,
                                  agent,
                                  reason: reason ?? task.status,
                                  client,
                                });
                            }}
                          />
                        }
                      >
                        <ListChecksIcon aria-hidden />
                      </TooltipTrigger>
                      <TooltipPopup>{review}</TooltipPopup>
                    </Tooltip>
                    {row.decision ? null : (
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              variant="ghost-muted"
                              size="icon-sm"
                              aria-label={label}
                              onClick={() => markSeen(row)}
                            />
                          }
                        >
                          <MailOpenIcon aria-hidden />
                        </TooltipTrigger>
                        <TooltipPopup>{label}</TooltipPopup>
                      </Tooltip>
                    )}
                  </li>
                );
              })}
              {pending.length > limit ? (
                <li>
                  <Button variant="ghost" size="xs" onClick={() => setLimit(limit + 10)}>
                    {gt`Show more`}
                  </Button>
                </li>
              ) : null}
            </ul>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
