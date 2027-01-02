import type { RunId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2PlanArtifact,
  OrchestrationV2PlanStep,
  OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import { latestExecutedRun } from "@t3tools/shared/orchestrationV2ThreadError";
import { msg, type Msg } from "gt-i18n";
import type { ThreadOutline } from "./models.ts";

type Report = Extract<OrchestrationV2PlanArtifact, { readonly kind: "todo_list" }>;

export const PLAN_PHASE = {
  current: msg("In progress"),
  next: msg("Up next"),
  waiting: msg("Waiting"),
  incomplete: msg("Unfinished plan"),
  stopped: msg("Stopped"),
  failed: msg("Run failed"),
  saved: msg("Last reported plan"),
  complete: msg("All steps marked done"),
} as const;

export const PLAN_STEP = {
  completed: msg("Completed"),
  running: msg("Running"),
  pending: msg("Not started"),
  waiting: msg("Waiting"),
  last: msg("Last in progress"),
} as const;

type PlanNote = {
  readonly label: Msg | string;
  readonly lines: readonly string[];
};

export type AgentPlanView = {
  readonly key: string;
  readonly plan: Report;
  readonly phase: keyof typeof PLAN_PHASE;
  readonly done: number;
  readonly active: number;
  readonly focus: OrchestrationV2PlanStep | undefined;
  readonly next: OrchestrationV2PlanStep | undefined;
  readonly notes: readonly PlanNote[];
};

/** Run order isn't ordinal order after a held queue is released. Only an explicit
 * continuation can inherit the previous report, and then only as a saved snapshot.
 * In particular, a new prompt with no plan must not revive another task's progress. */
function ancestry(runs: readonly OrchestrationV2Run[]) {
  const relevant = runs.filter((run) => run.status !== "rolled_back");
  const latest = latestExecutedRun(relevant);
  const lineage = new Map<RunId | null, number>();
  let byId: Map<RunId, OrchestrationV2Run> | undefined;
  let cursor: OrchestrationV2Run | null = latest;
  while (cursor && !lineage.has(cursor.id)) {
    lineage.set(cursor.id, lineage.size);
    if (cursor.freshContext) break;
    const source: RunId | undefined =
      cursor.manualContinuationOfRunId ??
      cursor.restartContinuationOfRunId ??
      cursor.usageLimitContinuationOfRunId;
    if (!source) break;
    byId ??= new Map(relevant.map((run) => [run.id, run]));
    cursor = byId.get(source) ?? null;
  }
  // Some provider-native child threads have a single runless turn.
  if (!runs.length) lineage.set(null, 0);
  return { latest, lineage };
}

function notesFor(plan: Report): readonly PlanNote[] {
  const result: PlanNote[] = [];
  const details = plan.details;
  const change = details?.lastChange?.trim();
  const explanation = plan.explanation?.trim();
  if (change) result.push({ label: msg("Why the plan changed"), lines: [change] });
  if (details?.added?.length) result.push({ label: msg("Added steps"), lines: details.added });
  if (details?.removed?.length)
    result.push({ label: msg("Removed steps"), lines: details.removed });
  if (details?.reordered) result.push({ label: msg("Step order changed"), lines: [] });
  if (details?.previouslyCompleted?.length) {
    result.push({
      label: msg("Completed in earlier versions"),
      lines: details.previouslyCompleted,
    });
  }
  if (explanation && explanation !== change) {
    result.push({ label: msg("Agent note"), lines: [explanation] });
  }
  return result;
}

export function planStepState(
  view: AgentPlanView,
  step: OrchestrationV2PlanStep,
): keyof typeof PLAN_STEP {
  if (step.status === "completed") return "completed";
  if (step.waitingReason) return "waiting";
  if (step.status === "pending") return "pending";
  return view.phase === "current" ? "running" : "last";
}

/** Display only what an agent reported. A completed provider turn or a completed
 * todo_list *item* does not mean any particular action succeeded. */
export function deriveAgentPlan(
  projection: Pick<ThreadOutline, "thread" | "plans" | "runs"> | null,
  stale: boolean,
): AgentPlanView | null {
  if (!projection?.plans.length) return null;
  const { latest, lineage } = ancestry(projection.runs);
  let nearest = Infinity;
  let plan: Report | undefined;
  for (const candidate of projection.plans) {
    if (
      candidate.kind !== "todo_list" ||
      candidate.threadId !== projection.thread.id ||
      candidate.status === "draft" ||
      candidate.status === "superseded"
    )
      continue;
    const rank = lineage.get(candidate.reportedByRunId ?? candidate.runId);
    if (rank === undefined || rank > nearest) continue;
    // A snapshot may carry several lists for one turn, in plan ID order.
    if (
      rank === nearest &&
      plan?.details?.updatedAt &&
      candidate.details?.updatedAt &&
      Date.parse(plan.details.updatedAt) > Date.parse(candidate.details.updatedAt)
    )
      continue;
    nearest = rank;
    plan = candidate;
  }
  if (!plan?.steps.length) return null;
  const done = plan.steps.filter((step) => step.status === "completed").length;
  const running = plan.steps.filter((step) => step.status === "running" && !step.waitingReason);
  const pending = plan.steps.find((step) => step.status === "pending" && !step.waitingReason);
  const waiting = plan.steps.find((step) => step.status !== "completed" && step.waitingReason);
  let phase: AgentPlanView["phase"];
  if (stale || nearest > 0 || !latest) phase = "saved";
  else if (latest.status === "failed") phase = "failed";
  else if (latest.status === "cancelled" || latest.status === "interrupted") phase = "stopped";
  else if (done === plan.steps.length) phase = "complete";
  else if (latest.status === "completed" || plan.status === "completed") phase = "incomplete";
  else if (latest.status === "waiting") phase = "waiting";
  else if (latest.status !== "running") phase = "saved";
  else if (running.length) phase = "current";
  else if (pending) phase = "next";
  else phase = "waiting";

  const focus =
    phase === "waiting" ? (waiting ?? running[0] ?? pending) : (running[0] ?? pending ?? waiting);
  return {
    // The provider may replace a list with a new ID at each update. Keep the
    // disclosure open while the same run reports, never across different work.
    key: JSON.stringify([plan.threadId, latest?.id ?? plan.id]),
    plan,
    phase,
    done,
    active: phase === "current" ? running.length : 0,
    focus,
    next: phase === "current" ? pending : undefined,
    notes: notesFor(plan),
  };
}
