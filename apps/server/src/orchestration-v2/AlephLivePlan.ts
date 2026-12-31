import type {
  OrchestrationV2PlanArtifact,
  OrchestrationV2PlanDetails,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";

type TodoListPlan = Extract<OrchestrationV2PlanArtifact, { readonly kind: "todo_list" }>;

// Providers may number by position, regenerate all ids, or repeat the same
// sentence. Compare occurrences for the user-visible diff, not array offsets.
const stepKeys = (steps: TodoListPlan["steps"]) => {
  const counts = new Map<string, number>();
  return steps.map((step) => {
    const text = step.text.trim().replace(/\s+/gu, " ");
    const count = (counts.get(text) ?? 0) + 1;
    counts.set(text, count);
    return `${count}:${text}`;
  });
};

function revisedDetails(
  plan: TodoListPlan,
  previous: TodoListPlan | undefined,
  at: string,
): OrchestrationV2PlanDetails {
  const prior = previous?.details;
  const goal = plan.details?.goal?.trim() || prior?.goal;
  const author = plan.details?.author?.trim() || prior?.author;
  const common = { ...(goal ? { goal } : {}), ...(author ? { author } : {}) };
  if (!previous) return { ...common, revision: 1, updatedAt: at };
  const oldKeys = stepKeys(previous.steps);
  const keys = stepKeys(plan.steps);
  const oldSet = new Set(oldKeys);
  const current = new Set(keys);
  const added = plan.steps.filter((_, i) => !oldSet.has(keys[i]!)).map((s) => s.text);
  const removedSteps = previous.steps.filter((_, i) => !current.has(oldKeys[i]!));
  const removed = removedSteps.map((s) => s.text);
  const retained = oldKeys.filter((key) => current.has(key));
  const reordered = keys.filter((key) => oldSet.has(key)).some((key, i) => retained[i] !== key);
  const changed = added.length > 0 || removed.length > 0 || reordered || goal !== prior?.goal;
  const reason = plan.explanation?.trim();
  const statusChanged =
    previous.status !== plan.status ||
    plan.steps.some((step, i) => {
      const was = previous.steps[i];
      return !was || was.status !== step.status || was.waitingReason !== step.waitingReason;
    });
  const completed = new Set(plan.steps.filter((s) => s.status === "completed").map((s) => s.text));
  // Retain a small record for the panel even when a provider rewrites its
  // entire checklist. The original snapshots remain in Up's thread events.
  const previouslyCompleted = [
    ...new Set([
      ...(prior?.previouslyCompleted ?? []),
      ...previous.steps.filter((step) => step.status === "completed").map((step) => step.text),
    ]),
  ]
    .filter((text) => !completed.has(text))
    .slice(-80);
  // Moving a step to another state is progress, not a rewrite. A reopened
  // step can still have been completed before, even with no wording changes.
  if (!changed)
    return {
      ...prior,
      ...common,
      revision: prior?.revision ?? 1,
      ...(previouslyCompleted.length || prior?.previouslyCompleted?.length
        ? { previouslyCompleted }
        : {}),
      updatedAt: statusChanged || !prior?.updatedAt ? at : prior.updatedAt,
    };
  return {
    ...common,
    revision: (prior?.revision ?? 1) + 1,
    updatedAt: at,
    added,
    removed,
    reordered,
    previouslyCompleted,
    ...(reason && reason !== previous.explanation?.trim() ? { lastChange: reason } : {}),
  };
}

export function withPlanStepDurations(
  plan: TodoListPlan,
  previous: TodoListPlan | undefined,
  occurredAt: DateTime.Utc,
): TodoListPlan {
  const occurredAtIso = DateTime.formatIso(occurredAt);
  const occurredAtMs = DateTime.toEpochMillis(occurredAt);
  const before = previous?.steps ?? [];
  const previousById = new Map(before.map((step) => [step.id, step]));
  const beforeKeys = stepKeys(before);
  const oldByText = new Map(beforeKeys.map((key, i) => [key, before[i]]));
  const keys = stepKeys(plan.steps);
  // Provider step IDs may be positional. Changed text must not inherit another task's timing.
  const previousStep = (step: TodoListPlan["steps"][number], index: number) => {
    const prior = previousById.get(step.id);
    return prior?.text === step.text ? prior : oldByText.get(keys[index]!);
  };
  const hasNewCompletion = plan.steps.some((step, i) => {
    const prior = previousStep(step, i);
    return step.status === "completed" && prior?.status !== "completed";
  });
  let fallbackCompletionConsumed = false;

  return {
    ...plan,
    details: revisedDetails(plan, previous, occurredAtIso),
    steps: plan.steps.map((step, i) => {
      const prior = previousStep(step, i);
      const baseStep = {
        id: step.id,
        text: step.text,
        status: step.status,
        ...(step.status !== "completed" && step.waitingReason?.trim()
          ? { waitingReason: step.waitingReason.trim() }
          : {}),
      };
      if (step.status === "completed") {
        if (prior?.status === "completed") {
          return {
            ...baseStep,
            ...(prior.durationMs === undefined ? {} : { durationMs: prior.durationMs }),
          };
        }
        const durationAnchorAt =
          prior?.status === "running" || !fallbackCompletionConsumed
            ? prior?.durationAnchorAt
            : occurredAtIso;
        fallbackCompletionConsumed = true;
        const anchorMs =
          durationAnchorAt === undefined ? occurredAtMs : Date.parse(durationAnchorAt);
        const durationMs = Number.isFinite(anchorMs) ? Math.max(0, occurredAtMs - anchorMs) : 0;
        return {
          ...baseStep,
          ...(durationMs > 0 ? { durationMs } : {}),
        };
      }
      if (step.status === "running") {
        return {
          ...baseStep,
          durationAnchorAt:
            prior?.status === "running" ? (prior.durationAnchorAt ?? occurredAtIso) : occurredAtIso,
        };
      }
      return {
        ...baseStep,
        durationAnchorAt:
          hasNewCompletion || prior?.status !== "pending"
            ? occurredAtIso
            : (prior.durationAnchorAt ?? occurredAtIso),
      };
    }),
  };
}
