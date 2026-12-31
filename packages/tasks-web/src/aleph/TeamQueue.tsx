import { useState } from "react";
import { useGT } from "gt-react";
import { PauseIcon, PlayIcon } from "lucide-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { BOTS_RPC_METHODS, type LeadScope, TaskAgentRunId } from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";
import { Member, type Specialists } from "./DirectionTeam.tsx";
import type { RunReview } from "./directionState.ts";

interface Props {
  review: RunReview;
  scope: LeadScope;
  specialists: Specialists;
  environmentId: EnvironmentId;
  reload: () => void;
}

export function TeamQueue({ review, scope, specialists, environmentId, reload }: Props) {
  const gt = useGT();
  const access = useTasksWebAccess(environmentId);
  const canWrite =
    useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.changeTeamQueue) &&
    access.canMutateAgents;
  const [picked, setPicked] = useState<TaskAgentRunId[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const { run, rows } = review;
  const held = !!run.queuePausedAt;
  const active = rows.flatMap(({ task, entry }) =>
    task?.assigneeAgentRunId ? [{ id: TaskAgentRunId.make(task.assigneeAgentRunId), entry }] : [],
  );
  const waiting = rows.filter(
    ({ entry, task, status }) =>
      !entry.taskId ||
      (status === "work" && task && !task.assigneeAgentRunId && !task.latestRunStatus),
  ).length;
  const pickedActive = picked.filter((id) => active.some((row) => row.id === id));
  const changed = pickedActive.length !== picked.length;
  if (review.stale || run.accepted || (!held && !active.length && !waiting && !notice)) return null;
  const apply = async (pause: boolean) => {
    if (!canWrite || busy || changed) return;
    setBusy(true);
    setNotice("");
    try {
      const result = await readTasksWebClient(environmentId).bots.changeTeamQueue({
        ...scope,
        teamRun: run.id,
        pause,
        revision: run.queueRevision ?? 0,
        stop: pause ? picked : [],
      });
      setNotice(
        result.pending.length
          ? gt`The queue is paused. Some stops are unconfirmed. Open the selected tasks before continuing.`
          : !pause
            ? gt`Queue resumed. Interrupted tasks must be reviewed individually.`
            : picked.length
              ? gt`Queue paused. Review stopped tasks before restarting them.`
              : gt`Queue paused. Active tasks can finish.`,
      );
      setPicked([]);
      setOpen(false);
    } catch {
      setNotice(
        gt`Check the current queue before trying again. A team or source may have changed.`,
      );
    } finally {
      setBusy(false);
      reload();
    }
  };
  return (
    <section className="space-y-2 border-y py-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{held ? gt`Queue paused` : gt`Team queue`}</span>
        <span className="text-muted-foreground tabular-nums">
          {gt`Working`} · {active.length} &nbsp; {gt`Waiting`} · {waiting}
        </span>
        {canWrite && (!held || active.length > 0 || open) ? (
          <Button
            className="ms-auto"
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setOpen(!open);
              setPicked([]);
              setNotice("");
            }}
          >
            {!open ? <PauseIcon className="size-3.5" /> : null}
            {open ? gt`Cancel` : held ? gt`Interrupt selected runs` : gt`Pause team…`}
          </Button>
        ) : null}
        {canWrite && held && !open ? (
          <Button
            className="ms-auto"
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => void apply(false)}
          >
            <PlayIcon className="size-3.5" />
            {gt`Resume queue`}
          </Button>
        ) : null}
      </div>
      {held ? (
        <p className="leading-relaxed text-muted-foreground">{gt`New starts and handovers are paused. Resuming only schedules work that has never started. It does not repeat interrupted actions.`}</p>
      ) : null}
      {open ? (
        <>
          <p className="leading-relaxed">{gt`New assignments will wait. Select a specialist only if you also want to interrupt their current attempt. Changes already made will stay in place.`}</p>
          {active.length ? (
            <div className="max-h-44 overflow-auto">
              {active.map(({ id, entry }) => (
                <label
                  key={id}
                  className="flex items-center gap-2 rounded-md p-1.5 hover:bg-accent"
                >
                  <input
                    type="checkbox"
                    checked={picked.includes(id)}
                    disabled={busy}
                    onChange={(e) =>
                      setPicked(e.target.checked ? [...picked, id] : picked.filter((s) => s !== id))
                    }
                  />
                  <Member id={entry.agentId} specialists={specialists} />
                  <span className="truncate text-muted-foreground">{entry.instruction}</span>
                </label>
              ))}
            </div>
          ) : null}
          {changed ? (
            <button
              type="button"
              className="text-destructive underline"
              onClick={() => setPicked(pickedActive)}
            >
              {gt`Some runs ended. Update the selection.`}
            </button>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            {active.length > 1 ? (
              <Button
                variant="ghost"
                size="xs"
                disabled={busy}
                onClick={() =>
                  setPicked(picked.length === active.length ? [] : active.map((row) => row.id))
                }
              >
                {picked.length === active.length ? gt`Clear selection` : gt`Select active runs`}
              </Button>
            ) : null}
            <Button
              size="xs"
              disabled={busy || changed || (held && !picked.length)}
              onClick={() => void apply(true)}
            >
              {picked.length ? (
                <>
                  {gt`Pause and interrupt`} · {picked.length}
                </>
              ) : (
                gt`Pause new starts only`
              )}
            </Button>
          </div>
        </>
      ) : null}
      {notice ? (
        <p role="status" className="text-muted-foreground">
          {notice}
        </p>
      ) : null}
    </section>
  );
}
