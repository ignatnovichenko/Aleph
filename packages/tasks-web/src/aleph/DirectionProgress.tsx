import { useEffect, useState } from "react";
import { useGT, useMessages } from "gt-react";
import { ArrowUpRightIcon } from "lucide-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  type DirectionTask,
  type LeadScope,
  type TaskAgentId,
  captureDirectionTask,
  matchesDirectionTask,
  sameTaskStatus,
} from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { readTasksWebClient } from "../environmentApi.ts";
import { useOpenTask } from "../ui/openTask.ts";
import { taskRunPresentation } from "../ui/taskRunPresentation.ts";
import { mayHaveResult, visibleTask, type RunReview } from "./directionState.ts";
import { ReviewResult } from "./ReviewResult.tsx";
import { TeamQueue } from "./TeamQueue.tsx";
import { TeamDecisions } from "./TeamDecisions.tsx";
import { LiveTeamPlan } from "./TeamPlan.tsx";
import { Member, type Specialists } from "./DirectionTeam.tsx";
import { useDirectionStatus } from "./useDirectionStatus.ts";

interface ResultProps {
  readonly environmentId: EnvironmentId;
  readonly scope: LeadScope;
  readonly agentId: TaskAgentId;
  readonly task: DirectionTask;
}

// A changed list row remounts this preview. Don't read every worker's output
// just to refresh the list or display a task's current status.
async function readResult({ environmentId, scope, agentId, task }: ResultProps) {
  const client = readTasksWebClient(environmentId);
  const [page, attempts] = await Promise.all([
    client.tasks.items({ ids: [task.id] }),
    client.agents.searchRuns({ taskId: task.id, limit: 1 }),
  ]);
  const result = page.tasks[0];
  const attempt = attempts.runs[0];
  if (
    !result ||
    !attempt ||
    !visibleTask(result, scope) ||
    !matchesDirectionTask(result, captureDirectionTask(task)) ||
    !mayHaveResult(result) ||
    !attempt.completedAt ||
    attempt.status !== "completed" ||
    attempt.agentId !== agentId ||
    attempt.taskId !== task.id
  )
    return null;
  const text = result.output?.trim();
  if (!text) return null;
  return { text, runId: attempt.id, remote: attempt.remoteEnvironmentId !== null };
}

function ResultPreview(
  props: ResultProps & {
    readonly parts: readonly DirectionTask[];
    readonly open: () => void;
    run: RunReview["run"];
    reload: () => void;
  },
) {
  const gt = useGT();
  const [text, setText] = useState<Awaited<ReturnType<typeof readResult>>>();
  const [basis] = useState<ResultProps>(() => ({
    environmentId: props.environmentId,
    task: props.task,
    agentId: props.agentId,
    scope: props.scope,
  }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetch the full native result only for the selected, versioned task preview.
  useEffect(() => {
    let disposed = false;
    void readResult(basis)
      .catch(() => null)
      .then((value) => {
        if (!disposed) setText(value);
      });
    return () => {
      disposed = true;
    };
  }, [basis]);
  return (
    <section className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h4 className="font-medium">
          {sameTaskStatus(props.task.status, "To Verify")
            ? gt`The team lead’s result needs your review`
            : gt`Team lead’s result`}
        </h4>
        <Button size="sm" variant="outline" onClick={props.open}>
          {sameTaskStatus(props.task.status, "To Verify")
            ? gt`Review result`
            : gt`Open result task`}
          <ArrowUpRightIcon />
        </Button>
      </div>
      {text ? (
        <ReviewResult {...props} result={text} />
      ) : (
        <p role="status" className="text-xs text-muted-foreground">
          {text === undefined
            ? gt`Loading…`
            : gt`Preview unavailable. Open the task to check the latest result.`}
        </p>
      )}
    </section>
  );
}

export function DirectionProgress({
  review,
  sourcesOnHold,
  specialists,
  environmentId,
  scope,
  onClose,
  onOpenChat,
  reloadDirection,
}: {
  readonly review: RunReview;
  readonly sourcesOnHold: boolean;
  readonly specialists: Specialists;
  readonly environmentId: EnvironmentId;
  readonly scope: LeadScope;
  readonly onClose: () => void;
  readonly onOpenChat: () => void;
  readonly reloadDirection: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const statusLabel = useDirectionStatus();
  const { open } = useOpenTask();
  const showTask = (task: DirectionTask) => {
    onClose();
    open(environmentId, task.id);
  };
  const { run, team, rows, stale } = review;
  const result = rows.find((row) => row.leader)?.task;
  return (
    <section className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h3 className="font-medium wrap-anywhere" dir="auto">
          {team.name}
        </h3>
        <Button variant="ghost" size="sm" onClick={onOpenChat}>{gt`Open chat`}</Button>
      </div>
      {stale ? (
        <p role="alert" className="text-destructive">
          {gt`Automatic handover stopped after a change. Check the tasks below before starting a revised direction.`}
        </p>
      ) : !sourcesOnHold && run.phase === "coordinator" && result && mayHaveResult(result) ? (
        <ResultPreview
          key={JSON.stringify([
            environmentId,
            scope.projectId,
            scope.leadRevision,
            team.leadId,
            captureDirectionTask(result),
            result.id,
            result.updatedAt,
            result.status,
            result.latestRunStatus,
            review.rows.filter((r) => r.delivered).map((r) => r.task?.id),
          ])}
          parts={review.rows.flatMap((row) => (row.task && row.delivered ? [row.task] : []))}
          run={run}
          reload={reloadDirection}
          task={result}
          environmentId={environmentId}
          scope={scope}
          agentId={team.leadId}
          open={() => showTask(result)}
        />
      ) : null}
      <div
        className="flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums text-muted-foreground"
        role="status"
      >
        {review.decisions ? (
          <span className="font-medium text-foreground">
            {gt`Needs you`} · {review.decisions}
          </span>
        ) : null}
        {review.issues ? (
          <span className="text-destructive">
            {gt`Needs attention`} · {review.issues}
          </span>
        ) : null}
        {review.reviews ? (
          <span>
            {gt`Review results`} · {review.reviews}
          </span>
        ) : null}
        <span>
          {gt`Completed handoffs`} · {review.prepared}/{rows.length}
        </span>
      </div>
      <TeamQueue
        key={run.id}
        review={review}
        specialists={specialists}
        environmentId={environmentId}
        scope={scope}
        reload={reloadDirection}
      />
      {!sourcesOnHold && (
        <TeamDecisions
          reloadDirection={reloadDirection}
          review={review}
          specialists={specialists}
          environmentId={environmentId}
          scope={scope}
          onOpen={(id) => {
            onClose();
            open(environmentId, id);
          }}
        />
      )}
      <LiveTeamPlan run={run} specialists={specialists} review={review} />
      <ul className="max-h-80 divide-y divide-border/60 overflow-auto">
        {rows.map(({ entry, leader, task, role, status }) => {
          const runState = taskRunPresentation(
            task?.latestRunStatus ?? undefined,
            false,
            task?.status,
          );
          const waiting = !entry.taskId;
          const label = task
            ? statusLabel(task.status)
            : waiting
              ? stale
                ? gt`Not started`
                : run.queuePausedAt
                  ? gt`Queue paused`
                  : gt`Waiting for specialists`
              : gt`Unavailable task`;
          const changed =
            specialists.ready &&
            specialists.available.get(entry.agentId)?.agent.updatedAt !== entry.agentUpdatedAt;
          return (
            <li key={entry.agentId} className="py-1">
              <button
                type="button"
                className="flex w-full flex-col gap-1 rounded-md px-1 py-1.5 text-left enabled:hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                disabled={!task}
                onClick={() => {
                  if (task) showTask(task);
                }}
              >
                <span className="flex w-full flex-wrap items-center gap-1.5">
                  <Member specialists={specialists} id={entry.agentId} />
                  {entry.reused ? (
                    <span className="text-xs text-muted-foreground">{gt`Reused result`}</span>
                  ) : null}
                  {leader ? (
                    <span className="text-xs text-muted-foreground">{gt`Team lead`}</span>
                  ) : null}
                  <span className="ms-auto flex min-w-0 items-center gap-1 text-xs">
                    <bdi
                      className={
                        status === "issue" || status === "missing"
                          ? "text-destructive"
                          : status === "decision" || status === "review"
                            ? "font-semibold"
                            : "text-muted-foreground"
                      }
                    >
                      {label}
                    </bdi>
                    {task ? (
                      <ArrowUpRightIcon
                        aria-hidden
                        className="size-3.5 shrink-0 text-muted-foreground"
                      />
                    ) : null}
                  </span>
                </span>
                <span className="line-clamp-2 wrap-anywhere" dir="auto">
                  {entry.instruction}
                </span>
                {entry.after?.length ? (
                  <span className="text-xs text-muted-foreground">
                    {entry.review ? gt`Independent check` : gt`After`} ·{" "}
                    {entry.after.map((id) => specialists.names.get(id)).join(", ")}
                  </span>
                ) : null}
                {role && role !== entry.instruction ? (
                  <span className="line-clamp-2 text-xs wrap-anywhere text-muted-foreground">
                    {gt`Saved role`} · <bdi>{role}</bdi>
                  </span>
                ) : null}
                {runState &&
                task?.latestRunStatus !== "completed" &&
                runState.label !== task?.status ? (
                  <span className={"text-xs " + runState.className}>{m(runState.label)}</span>
                ) : null}
                {changed && specialists.available.has(entry.agentId) ? (
                  <span className="text-xs text-muted-foreground">{gt`Bot settings changed since launch`}</span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
