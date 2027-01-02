import { encodeBrief } from "../persistence/AlephFields.ts";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import {
  DirectionBrief,
  DirectionRun,
  TaskError,
  type RefreshDirection,
  type StartDirection,
  type TaskAgentId,
  changedSources,
} from "@t3tools/tasks-contracts/v1";
import { replacementOptions, teamInputHolds } from "./TeamInputs.ts";
import { teamTaskCurrent } from "./TeamRunGuard.ts";

type Part = DirectionRun["assignments"][number];
export type Keep = {
  previous: NonNullable<DirectionRun["previous"]>;
  carry: ReadonlyMap<TaskAgentId, Part>;
};
const readBrief = Schema.decodeUnknownEffect(Schema.fromJsonString(DirectionBrief));
const readRun = Schema.decodeUnknownEffect(Schema.fromJsonString(DirectionRun));
const invalid = () =>
  new TaskError({
    code: "team_changed",
    message: "Sources, team or accepted result changed. Review the direction again.",
  });

// Caller holds the transaction through the new work claims. A replay from a
// second client will no longer find this run at the current direction version.
export const planRefresh = Effect.fn("TeamRuns.planRefresh")(function* (
  sql: SqlClient.SqlClient,
  input: RefreshDirection,
) {
  const [row] = yield* sql<{ id: string; receipt: string; brief: string; version: number }>`
    SELECT d.id,d.version,r.receipt_json AS receipt,d.brief_json AS brief
    FROM aleph_team_runs r JOIN aleph_directions d ON d.id=r.direction_id AND d.version=r.version
    WHERE r.id=${input.teamRun} AND r.phase='coordinator' AND d.archived=0
      AND d.project_id=${input.projectId} AND d.lead_revision=${input.leadRevision}`;
  if (!row) return yield* invalid();
  const run = yield* readRun(row.receipt);
  const old = yield* readBrief(row.brief);
  const { accepted } = run;
  if (
    !accepted ||
    !old.team ||
    run.queuePausedAt ||
    run.budgetHold ||
    input.sources.some((t) => t.runId !== null || t.stopId !== null)
  )
    return yield* invalid();
  const replacements = input.replacements ?? [];
  const swaps = new Map(replacements.map((r) => [r.previous, r.source.id]));
  if (replacements.length) {
    const options = yield* replacementOptions(
      sql,
      input.projectId,
      old.tasks.map((t) => t.id),
    );
    for (const choice of replacements) {
      const live = options.get(choice.previous);
      const next = input.sources.find((t) => t.id === choice.source.id);
      if (
        !live ||
        !next ||
        live.caseId !== choice.caseId ||
        live.step !== choice.step ||
        live.revision !== choice.revision ||
        live.source.id !== next.id ||
        live.source.updatedAt !== choice.source.updatedAt ||
        live.source.updatedAt !== next.updatedAt ||
        live.label !== choice.label
      )
        return yield* invalid();
    }
  }
  const plan = changedSources(old.tasks, input.sources, run, old.team.leadId, replacements);
  if (
    !plan ||
    plan.redo.size !== input.redo.length ||
    new Set(input.redo).size !== plan.redo.size ||
    input.redo.some((id) => !plan.redo.has(id))
  )
    return yield* invalid();
  const lead = run.assignments.find((a) => a.agentId === old.team?.leadId);
  if (!lead || lead.taskId !== accepted.taskId) return yield* invalid();
  // Already-accepted means the saved output and every reference the
  // coordinator actually used still exist at their approved versions.
  const [exact] = yield* sql`SELECT 1 FROM tasks t JOIN task_agent_runs x ON t.id=x.task_id
    WHERE t.id=${accepted.taskId} AND t.project_id=${input.projectId} AND t.archived_at IS NULL
      AND x.id=${accepted.runId} AND x.agent_id=${lead.agentId} AND x.status='completed'
      AND t.assignee_worker_id IS NULL AND t.updated_at=${accepted.version}
      AND lower(trim(t.status))='done' AND length(trim(t.output))>0
      AND x.id=(SELECT l.id FROM task_agent_runs l WHERE l.task_id=t.id ORDER BY l.started_at DESC,l.id DESC LIMIT 1)`;
  if (
    !exact ||
    !(yield* teamTaskCurrent(
      sql,
      { id: accepted.taskId, projectId: input.projectId },
      { id: lead.agentId, updatedAt: lead.agentUpdatedAt },
      // This operation only validates the old receipt. start() checks
      // every replacement source again before issuing any new work.
      "refreshAccepted",
    ))
  )
    return yield* invalid();
  const approved = new Map(lead.received?.map((ref) => [ref.taskId, ref]));
  const carry = new Map<TaskAgentId, Part>();
  for (const assignment of run.assignments) {
    if (plan.redo.has(assignment.agentId)) continue;
    const evidence = assignment.taskId ? approved.get(assignment.taskId) : null;
    if (!evidence) return yield* invalid();
    carry.set(assignment.agentId, {
      ...assignment,
      reused: { runId: evidence.runId, version: evidence.version },
    });
  }
  if (
    (yield* teamInputHolds(
      sql,
      input.projectId,
      [...carry.values()].flatMap((a) => (a.taskId ? [a.taskId] : [])),
    )).size
  )
    return yield* invalid();
  const at = DateTime.formatIso(yield* DateTime.now);
  const brief: DirectionBrief = {
    ...old,
    tasks: input.sources,
    ...(old.preparation && swaps.size
      ? {
          preparation: {
            ...old.preparation,
            assignments: old.preparation.assignments.map((a) => ({
              ...a,
              sourceIds: a.sourceIds.map((id) => swaps.get(id) ?? id),
            })),
          },
        }
      : {}),
  };
  // Every other term (including access, thresholds and approved roles) stays
  // unchanged. The ordinary launch path rechecks source versions and bots.
  const [next] = yield* sql<{ version: number }>`UPDATE aleph_directions SET version=version+1,
    updated_at=${at},brief_json=${yield* encodeBrief(brief)} WHERE id=${row.id}
    AND version=${row.version} AND lead_revision=${input.leadRevision} AND archived=0 RETURNING version`;
  if (!next) return yield* invalid();
  const start: StartDirection = {
    agentId: input.agentId,
    projectId: input.projectId,
    leadRevision: input.leadRevision,
    id: row.id,
    expectedVersion: next.version,
    assignments: run.assignments.map(
      ({ agentId, agentUpdatedAt, instruction, after, sourceIds, review }) => ({
        agentId,
        agentUpdatedAt,
        instruction,
        after,
        sourceIds: sourceIds?.map((t) => swaps.get(t) ?? t),
        review,
      }),
    ),
  };
  return {
    start,
    keep: {
      previous: {
        id: run.id,
        taskId: accepted.taskId,
        version: accepted.version,
        at: accepted.at,
        changed: [...plan.changed],
      },
      carry,
    } satisfies Keep,
  };
});
