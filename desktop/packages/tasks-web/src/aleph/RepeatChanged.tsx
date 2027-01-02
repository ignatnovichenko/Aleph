import { useState } from "react";
import { useGT } from "gt-react";
import { SourceDiff } from "../workspaces/SourceDiff.tsx";
import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  GitCompareArrowsIcon,
  ChevronRightIcon,
} from "lucide-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  BOTS_RPC_METHODS,
  captureDirectionTask,
  changedSources,
  previewWorkspaceText,
  type DirectionReplacement,
  type LeadDirection,
  type LeadScope,
  type TaskId,
} from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";
import { useOpenTask } from "../ui/openTask.ts";
import { Member, type Specialists } from "./DirectionTeam.tsx";
import type { Review, RunReview } from "./directionState.ts";

interface Props {
  original: LeadDirection;
  review: Review;
  work: RunReview;
  scope: LeadScope;
  specialists: Specialists;
  environmentId: EnvironmentId;
  reload: () => void;
  onClose: () => void;
}

function CompareSuccessor({
  environmentId,
  scope,
  option,
  previous,
  open,
}: {
  environmentId: EnvironmentId;
  scope: LeadScope;
  option: DirectionReplacement;
  previous: string;
  open: (id: TaskId) => void;
}) {
  const gt = useGT();
  const [values, set] = useState<"loading" | "failed" | ReturnType<typeof previewWorkspaceText>>();
  const client = useTasksWebAccess(environmentId);
  const load = async () => {
    if (values && values !== "failed") {
      set(undefined);
      return;
    }
    set("loading");
    try {
      const answer = await readTasksWebClient(environmentId).tasks.items({
        ids: [option.previous, option.source.id],
      });
      const value = (id: TaskId, stamp: string) =>
        answer.tasks.find(
          (t) =>
            t.id === id &&
            t.projectId === scope.projectId &&
            t.kind === "task" &&
            t.audience === "agent" &&
            !t.archivedAt &&
            t.updatedAt === stamp,
        )?.output;
      const before = value(option.previous, previous);
      const after = value(option.source.id, option.source.updatedAt);
      set(before && after ? previewWorkspaceText(before, after) : "failed");
    } catch {
      set("failed");
    }
  };
  return (
    <div className="space-y-2 py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <bdi className="font-medium wrap-anywhere">
          {option.step + 1}. {option.label}
        </bdi>
        {client.canReadTasks && (
          <button
            type="button"
            className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
            disabled={values === "loading"}
            aria-expanded={!!values}
            onClick={() => void load()}
          >
            <GitCompareArrowsIcon className="size-3.5" />
            {values === "loading"
              ? gt`Loading…`
              : values && values !== "failed"
                ? gt`Hide comparison`
                : gt`Compare versions`}
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
        <button
          type="button"
          className="inline-flex items-center gap-1 text-muted-foreground hover:underline"
          onClick={() => open(option.previous)}
        >
          {gt`Earlier result`}
          <ArrowUpRightIcon className="size-3" />
        </button>
        <ArrowRightIcon className="size-3.5 text-muted-foreground" />
        <button
          type="button"
          className="inline-flex items-center gap-1 hover:underline"
          onClick={() => open(option.source.id)}
        >
          {gt`New approved result`}
          <ArrowUpRightIcon className="size-3" />
        </button>
      </div>
      {values === "failed" ? (
        <p role="alert">{gt`Could not load these versions. Refresh the case.`}</p>
      ) : typeof values === "object" ? (
        <SourceDiff preview={values} />
      ) : null}
    </div>
  );
}

// Based solely on source references and declared dependencies. Never infer
// agreement or discarding an earlier decision from the content of a document.
export function RepeatChanged({
  original,
  review,
  work,
  scope,
  specialists,
  environmentId,
  reload,
  onClose,
}: Props) {
  const gt = useGT();
  const client = useTasksWebAccess(environmentId);
  const canLaunch =
    useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.refreshDirection) &&
    client.canMutateAgents;
  const [signature, inspect] = useState("");
  const [busy, pending] = useState(false);
  const [error, setError] = useState(false);
  const { open } = useOpenTask();
  const see = (id: TaskId) => {
    onClose();
    open(environmentId, id);
  };
  const { run, team } = work;
  const previous = run.previous;
  const replacements = original.inputHold?.replacements ?? [];
  const byId = new Map(replacements.map((s) => [s.previous, s]));
  const count = original.brief.tasks.filter(
    (s) => byId.has(s.id) || review.rows.some((r) => r.reference.id === s.id && r.changed),
  ).length;
  if (!previous && !count) return null;
  const current = new Map(review.rows.map((row) => [row.reference.id, row.task]));
  const sources = original.brief.tasks.flatMap((source) => {
    const swap = byId.get(source.id);
    if (swap) return [swap.source];
    const task = current.get(source.id);
    return task ? [captureDirectionTask(task)] : [];
  });
  const plan = changedSources(original.brief.tasks, sources, run, team.leadId, replacements);
  const final = work.rows.find((r) => r.leader)?.task;
  const stale =
    !specialists.ready ||
    run.assignments.some(
      (a) => specialists.available.get(a.agentId)?.agent.updatedAt !== a.agentUpdatedAt,
    );
  const blocked =
    original.inputHold?.reason === "review" ||
    original.brief.tasks.some((s) => original.inputHold?.tasks.includes(s.id) && !byId.has(s.id)) ||
    sources.some((s) => s.runId !== null || s.stopId !== null);
  const ready =
    plan &&
    canLaunch &&
    !blocked &&
    !stale &&
    !work.stale &&
    !run.queuePausedAt &&
    !run.budgetHold &&
    run.accepted &&
    final?.id === run.accepted.taskId &&
    final.updatedAt === run.accepted.version;
  const stamp = JSON.stringify([run.id, sources, replacements, original.inputHold?.token]);
  const viewing = signature === stamp;
  const apply = async () => {
    if (!plan || !viewing || !ready || busy) return;
    pending(true);
    setError(false);
    try {
      await readTasksWebClient(environmentId).bots.refreshDirection({
        ...scope,
        teamRun: run.id,
        sources,
        ...(replacements.length ? { replacements } : {}),
        redo: [...plan.redo.keys()],
      });
      inspect("");
    } catch {
      setError(true);
    } finally {
      pending(false);
      reload();
    }
  };
  return (
    <section className="space-y-2 py-1 text-xs">
      {previous ? (
        <button
          className="flex items-center gap-1 text-muted-foreground hover:text-foreground"
          onClick={() => see(previous.taskId)}
        >
          {gt`Previous accepted result`} · {new Date(previous.at).toLocaleDateString()}
          <ChevronRightIcon className="size-3.5" />
        </button>
      ) : null}
      {count ? (
        <div className="space-y-2 rounded-lg border p-3">
          <div className="flex flex-wrap items-center justify-between gap-1 font-medium">
            <span>
              {gt`Sources changed`} · {count}
            </span>
            {plan ? (
              <Button
                variant="outline"
                size="xs"
                onClick={() => {
                  inspect(viewing ? "" : stamp);
                  setError(false);
                }}
                disabled={busy}
              >
                {viewing ? gt`Hide impact` : gt`See affected work`}
              </Button>
            ) : null}
          </div>
          {!plan ? (
            <p>{gt`Some sources are unavailable. Review the brief before continuing.`}</p>
          ) : viewing ? (
            <>
              {replacements.length > 0 && (
                <div className="aleph-reveal divide-y divide-border/60">
                  <p className="pb-2 text-[13px] leading-relaxed">{gt`The team can use newly approved answers from the same steps. Only the listed assignments will be repeated.`}</p>
                  {replacements.map((option) => (
                    <CompareSuccessor
                      key={option.previous + option.source.id + option.revision}
                      environmentId={environmentId}
                      scope={scope}
                      option={option}
                      previous={
                        original.brief.tasks.find((s) => s.id === option.previous)!.updatedAt
                      }
                      open={see}
                    />
                  ))}
                </div>
              )}
              <ul className="max-h-24 overflow-auto">
                {[...plan.changed]
                  .filter((id) => !byId.has(id))
                  .map((id) => (
                    <li key={id}>
                      <button
                        className="flex max-w-full items-center gap-1 p-1 text-start underline-offset-2 hover:underline"
                        onClick={() => see(id)}
                      >
                        <span className="truncate">{current.get(id)?.title}</span>
                        <ChevronRightIcon className="size-3.5 shrink-0" />
                      </button>
                    </li>
                  ))}
              </ul>
              <p className="leading-relaxed text-muted-foreground">{gt`Based on the sources you shared and the order of work. Check for connections outside this plan.`}</p>
              <div className="max-h-48 divide-y divide-border/60 overflow-auto border-y">
                {run.assignments.map((a) => {
                  const why = plan.redo.get(a.agentId);
                  return (
                    <div
                      key={a.agentId}
                      className="flex flex-wrap items-center justify-between gap-1 py-1.5"
                    >
                      <Member specialists={specialists} id={a.agentId} />
                      <span className={why ? "font-medium" : "text-muted-foreground"}>
                        {why === "consolidate"
                          ? gt`Update final result`
                          : why === "source"
                            ? gt`Uses changed sources`
                            : why === "dependency"
                              ? gt`Depends on updated work`
                              : run.accepted
                                ? gt`Keep previous result`
                                : gt`No known link`}
                      </span>
                    </div>
                  );
                })}
              </div>
              {error || signature !== stamp ? (
                <p
                  role="alert"
                  className="text-destructive"
                >{gt`Could not confirm the update. Review sources, results and bot settings again.`}</p>
              ) : null}
              {ready ? (
                <div className="space-y-2">
                  <p>{gt`The same brief, permissions and budget apply to a new run. Check its deadline. The previous result remains in Tasks.`}</p>
                  <Button size="sm" disabled={busy || error} onClick={() => void apply()}>
                    {replacements.length ? gt`Use new results and run` : gt`Run affected steps`} ·{" "}
                    {plan.redo.size}/{run.assignments.length}
                  </Button>
                </div>
              ) : (
                <p className="leading-relaxed">
                  {blocked
                    ? gt`Wait for the sources to settle before starting.`
                    : !run.accepted
                      ? gt`Selective reruns are available after acceptance. For unfinished work, pause the queue and review the brief.`
                      : gt`The result, team or access changed. Review the direction before using it again.`}
                </p>
              )}
            </>
          ) : signature ? (
            <p role="status">{gt`The sources changed again. Review the new impact.`}</p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
