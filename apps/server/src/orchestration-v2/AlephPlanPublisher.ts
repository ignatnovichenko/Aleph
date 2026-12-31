import { PlanId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { OrchestrationV2PlanArtifact } from "@t3tools/contracts/orchestrationV2";
import type { IdAllocatorV2 } from "@t3tools/provider-core/server/IdAllocator";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type { EventSinkV2Shape } from "./EventSink.ts";
import type { ProjectionStoreV2Shape } from "./ProjectionStore.ts";
import { withPlanStepDurations } from "./AlephLivePlan.ts";

interface PlanReport {
  readonly goal: string;
  readonly expectedUpdate: number;
  readonly explanation?: string | null | undefined;
  readonly steps: readonly {
    readonly id: string;
    readonly text: string;
    readonly status: "pending" | "running" | "completed";
    readonly waitingReason?: string | null | undefined;
  }[];
}
interface BoundReport {
  readonly threadId: ThreadId;
  readonly providerInstanceId: ProviderInstanceId;
  readonly providerSessionId: string;
  readonly author: string;
  readonly report: PlanReport;
}
type Todo = Extract<OrchestrationV2PlanArtifact, { kind: "todo_list" }>;
const normalize = (report: PlanReport) =>
  report.steps.map((step) => ({
    id: step.id.trim(),
    text: step.text.trim(),
    status: step.status,
    ...(step.waitingReason?.trim() ? { waitingReason: step.waitingReason.trim() } : {}),
  }));

/** Fallback for an authenticated bot without native structured plan events.
 * No writable thread, run ID, timestamps or success claims come from the tool.
 * The tool call is already a timeline item. Only its checklist is persisted. */
export function makeAgentPlanPublisher(
  store: Pick<ProjectionStoreV2Shape, "getRunningTurnContext" | "getRunChecklist">,
  sink: Pick<EventSinkV2Shape, "write">,
  ids: Pick<IdAllocatorV2["Service"], "allocate">,
) {
  return Effect.fn("Aleph.publishAgentPlan")(function* (input: BoundReport) {
    const { threadId, report } = input;
    const steps = normalize(report);
    if (
      !report.goal.trim() ||
      !steps.length ||
      steps.some((s) => !s.id || !s.text || (s.status === "completed" && s.waitingReason)) ||
      new Set(steps.map((s) => s.id)).size !== steps.length
    ) {
      return {
        accepted: false,
        reason:
          "Use distinct non-empty step ids, text and goal. A completed step cannot still wait.",
      };
    }
    const current = store.getRunningTurnContext(threadId).pipe(
      Effect.map(({ run, providerThread }) => {
        if (
          !run?.rootNodeId ||
          !run.activeAttemptId ||
          run.status !== "running" ||
          run.providerInstanceId !== input.providerInstanceId ||
          !providerThread ||
          providerThread.appThreadId !== threadId ||
          providerThread.id !== run.providerThreadId ||
          providerThread.providerSessionId !== input.providerSessionId ||
          providerThread.providerInstanceId !== input.providerInstanceId
        )
          return null;
        return { run, root: run.rootNodeId };
      }),
    );
    const active = yield* current;
    if (!active) return { accepted: false, reason: "Only the active bot turn can report a plan." };
    const { run, root } = active;
    const planId = PlanId.make(`aleph-live:${run.id}`);
    const lookup = store.getRunChecklist(threadId, run.id, planId);
    const prior = yield* lookup;
    if (prior && (prior.kind !== "todo_list" || prior.id !== planId)) {
      return {
        accepted: false,
        reason: "The provider is already publishing a plan. Keep using its native plan tool.",
      };
    }
    const previous = prior?.kind === "todo_list" ? prior : undefined;
    const count = previous?.details?.reportNumber ?? 0;
    const goal = report.goal.trim();
    const explanation = report.explanation?.trim() || undefined;
    if (
      previous &&
      previous.details?.goal === goal &&
      previous.explanation === explanation &&
      previous.steps.length === steps.length &&
      previous.steps.every(
        (s, i) =>
          s.id === steps[i]?.id &&
          s.text === steps[i]?.text &&
          s.status === steps[i]?.status &&
          s.waitingReason === steps[i]?.waitingReason,
      )
    ) {
      return { accepted: true, update: count, unchanged: true };
    }
    if (count !== report.expectedUpdate)
      return {
        accepted: false,
        reason: "The plan has already changed. Reconcile this snapshot before updating.",
        update: count,
        steps: previous?.steps.map(({ id, text, status, waitingReason }) => ({
          id,
          text,
          status,
          waitingReason,
        })),
      };
    const at = yield* DateTime.now;
    const plan: Todo = {
      id: planId,
      kind: "todo_list",
      threadId,
      runId: run.id,
      reportedByRunId: run.id,
      nodeId: root,
      steps,
      status: steps.every((s) => s.status === "completed") ? "completed" : "active",
      details: { goal, author: input.author },
      ...(explanation ? { explanation } : {}),
    };
    const enriched = withPlanStepDurations(plan, previous, at);
    const update = count + 1;
    const stored = yield* sink.write({
      onlyIf: Effect.gen(function* () {
        const owner = yield* current;
        if (
          !owner ||
          owner.run.id !== run.id ||
          owner.run.activeAttemptId !== run.activeAttemptId ||
          owner.root !== root
        )
          return false;
        const latest = yield* lookup;
        return latest === undefined
          ? count === 0
          : latest.kind === "todo_list" &&
              latest.id === planId &&
              latest.details?.reportNumber === count;
      }).pipe(Effect.orElseSucceed(() => false)),
      events: [
        {
          id: yield* ids.allocate.event({ threadId }),
          type: "plan.updated",
          threadId,
          runId: run.id,
          nodeId: root,
          occurredAt: at,
          payload: { ...enriched, details: { ...enriched.details, reportNumber: update } },
        },
      ],
    });
    return stored.length
      ? { accepted: true, update, revision: enriched.details?.revision }
      : {
          accepted: false,
          reason: "The run or plan changed during the update. Do not retry on a new turn.",
        };
  });
}
