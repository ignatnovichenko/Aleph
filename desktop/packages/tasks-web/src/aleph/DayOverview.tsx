import { useState } from "react";
import { useGT, useMessages } from "gt-react";
import { ArrowUpRightIcon, ChevronRightIcon } from "lucide-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { LeadDirection, LeadScope } from "@t3tools/tasks-contracts/v1";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { toastManager } from "../../../../apps/web/src/components/ui/toast.tsx";
import {
  readLocalStorageValue,
  useLocalStorage,
} from "../../../../apps/web/src/hooks/useLocalStorage.ts";
import { useOpenTask } from "../ui/openTask.ts";
import { taskRunPresentation } from "../ui/taskRunPresentation.ts";
import { Deadline } from "./PreparedBrief.tsx";
import { DirectionList } from "./DirectionBoard.tsx";
import { type DirectionSnapshot, sortedDirections } from "./directionState.ts";
import { Checkpoint, checkpointKey, daySnapshot, type DayRow } from "./daySnapshot.ts";
import { useDirectionStatus } from "./useDirectionStatus.ts";

function DayGroup({
  title,
  rows,
  onPick,
}: {
  readonly title: string;
  readonly rows: readonly DayRow[];
  readonly onPick: (item: DayRow) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const statusLabel = useDirectionStatus();
  const [expanded, setExpanded] = useState(false);
  if (!rows.length) return null;
  const visible = expanded ? rows : rows.slice(0, 3);
  return (
    <section>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">
          {title} · {rows.length}
        </h3>
        {rows.length > 3 ? (
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? gt`Show less` : gt`Show all`}
          </Button>
        ) : null}
      </div>
      <ul className="-mx-2 divide-y divide-border/60">
        {visible.map((row) => {
          const { direction, task, previousStatus } = row;
          const stopped = task?.latestStop
            ? taskRunPresentation(task.latestRunStatus ?? undefined, false, task.status)
            : null;
          const current = task
            ? statusLabel(task.status)
            : row.sourcesChanged
              ? gt`Sources changed`
              : direction.run?.phase === "stale"
                ? gt`Handover stopped`
                : direction.run?.queuePausedAt
                  ? gt`Queue paused`
                  : direction.run?.budgetHold
                    ? gt`Waiting for a budget decision`
                    : !direction.assigned
                      ? gt`With you`
                      : direction.run?.phase === "specialists"
                        ? gt`Specialists assigned`
                        : direction.run?.phase === "coordinator"
                          ? gt`Assigned to team lead`
                          : gt`With your lead`;
          return (
            <li key={row.key}>
              <button
                type="button"
                className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => onPick(row)}
              >
                <span className="min-w-0 flex-1 space-y-0.5">
                  <span className="line-clamp-2 text-sm wrap-anywhere" dir="auto">
                    {task?.title ?? direction.brief.goal}
                  </span>
                  {direction.proposed ? (
                    <span className="block text-xs text-muted-foreground">{gt`Lead’s proposal`}</span>
                  ) : null}
                  <Deadline
                    deadline={direction.brief.deadline}
                    urgent={direction.brief.priority === "urgent"}
                  />
                  {task ? (
                    <span className="block truncate text-xs text-muted-foreground" dir="auto">
                      {row.instruction ?? direction.brief.goal}
                    </span>
                  ) : null}
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                    {row.changed && !previousStatus ? (
                      <span className="font-medium text-foreground">
                        {row.changed === "new" ? gt`New` : gt`Updated`}
                      </span>
                    ) : null}
                    {row.leadResult ? <span>{gt`Team lead’s task`}</span> : null}
                    {previousStatus ? <span>{statusLabel(previousStatus)} →</span> : null}
                    <bdi
                      className={
                        row.lane === "issue" ? "text-destructive wrap-anywhere" : "wrap-anywhere"
                      }
                    >
                      {current}
                    </bdi>
                    {stopped && current !== m(stopped.label) ? (
                      <span className={stopped.className}>{m(stopped.label)}</span>
                    ) : null}
                    {row.unavailable ? (
                      <span className="text-destructive">
                        {gt`Unavailable tasks`} · {row.unavailable}
                      </span>
                    ) : null}
                    {task?.priority ? (
                      <bdi className="max-w-32 truncate" dir="auto">
                        {task.priority}
                      </bdi>
                    ) : null}
                  </span>
                </span>
                <span className="inline-flex max-w-1/3 shrink-0 items-center gap-1 text-xs text-muted-foreground">
                  {task ? (
                    <>
                      {row.lane === "review" ? gt`Review result` : gt`Open task`}
                      <ArrowUpRightIcon aria-hidden className="size-3.5 shrink-0" />
                    </>
                  ) : (
                    <>
                      {gt`View direction`}
                      <ChevronRightIcon aria-hidden className="size-3.5 shrink-0" />
                    </>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function DayOverview({
  environmentId,
  scope,
  sessionId,
  snapshot,
  onClose,
  onPick,
}: {
  readonly environmentId: EnvironmentId;
  readonly sessionId: string | null;
  readonly scope: LeadScope;
  readonly snapshot: DirectionSnapshot;
  readonly onClose: () => void;
  readonly onPick: (direction: LeadDirection) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { open } = useOpenTask();
  const directions = sortedDirections(snapshot);
  const key = sessionId ? checkpointKey(environmentId, sessionId, scope) : "aleph:day:unavailable";
  const [stored, setStored] = useLocalStorage(key, null, Checkpoint);
  const previous = sessionId ? stored : null;
  const { rows, lanes, updates, tasks, removed, markedDone } = daySnapshot(
    directions,
    key,
    previous,
  );
  const show = (row: DayRow) => {
    if (!row.task || (row.lane === "decision" && row.instruction)) return onPick(row.direction);
    onClose();
    open(environmentId, row.task.id);
  };
  if (!directions.length && !removed)
    return <DirectionList directions={directions} onPick={onPick} />;
  const mark = () => {
    if (!sessionId) return;
    const at = new Date().toISOString();
    // An older tab must not silently overwrite another tab's newer mark.
    setStored((current) => (current?.at === previous?.at ? { at, rows } : current));
    if (readLocalStorageValue(key, null, Checkpoint)?.at !== at)
      toastManager.add({
        type: "error",
        title: gt`Could not save this view. Check the latest changes.`,
      });
  };
  return (
    <div className="space-y-4">
      {directions.length &&
      !lanes.decision.length &&
      !lanes.issue.length &&
      !lanes.review.length ? (
        <p className="text-sm text-muted-foreground">
          {tasks
            ? gt`No tasks currently ask for a decision or review, and no interruptions are reported.`
            : gt`No linked tasks or team assignments yet.`}
        </p>
      ) : null}
      <DayGroup title={gt`Decisions needed`} rows={lanes.decision} onPick={show} />
      <DayGroup title={gt`Needs attention`} rows={lanes.issue} onPick={show} />
      <DayGroup title={gt`Review results`} rows={lanes.review} onPick={show} />
      <DayGroup
        title={previous ? gt`Other changes` : gt`Team results`}
        rows={lanes.change}
        onPick={show}
      />
      <div className="flex flex-wrap items-center justify-between gap-2 border-y border-border/60 py-2">
        <div className="min-w-32 flex-1 text-xs leading-relaxed text-muted-foreground">
          {previous ? (
            <p>
              {gt`Changes since last mark`} · {updates + removed} ·{" "}
              <time dateTime={previous.at}>{formatRelativeTimeLabel(previous.at, m)}</time>
            </p>
          ) : null}
          {removed ? (
            <p>
              {gt`No longer in this view`} · {removed}
            </p>
          ) : null}
          <p>
            {sessionId
              ? gt`Marking this view on this device leaves questions open and never accepts results.`
              : gt`Changes cannot be tracked without an identified session.`}
          </p>
        </div>
        {sessionId && (!previous || updates + removed > 0) ? (
          <Button size="sm" variant="outline" onClick={mark}>
            {previous ? gt`Mark all changes seen` : gt`Track changes from now`}
          </Button>
        ) : null}
      </div>
      <section>
        <h3 className="text-sm font-medium">
          {gt`Directions`} · {directions.length}
        </h3>
        {markedDone ? (
          <p className="text-xs text-muted-foreground">{gt`Done is a task status. Owner acceptance is separate.`}</p>
        ) : null}
        <DirectionList directions={directions} onPick={onPick} />
      </section>
    </div>
  );
}
