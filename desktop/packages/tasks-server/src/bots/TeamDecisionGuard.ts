import type {
  LeadScope,
  ReviewedStop,
  Task,
  TaskAgent,
  TaskAgentRun,
  TaskAgentRunId,
} from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { teamTaskCurrent } from "./TeamRunGuard.ts";

/** Internal and server-derived. The public resumeRun RPC accepts ReviewedStop only.
 * A decision must not turn a failed run, a pending tool approval, or an arbitrary
 * worker message into group consent. */
export type ReviewedDecision = Omit<ReviewedStop, "status"> & {
  readonly status: "completed";
  readonly scope: LeadScope;
  readonly teamRun: string;
  readonly batch: string;
  readonly question: string;
  readonly answer: string;
  readonly revision?: { readonly excerpt: string };
};
export type ReviewedContinuation = ReviewedStop | ReviewedDecision;

export function currentQuestion(
  task: Task,
  run: TaskAgentRun,
  agent: TaskAgent,
  now: number,
  reviewed: ReviewedDecision,
) {
  return (
    task.id === reviewed.taskId &&
    task.audience === "agent" &&
    task.kind === "task" &&
    task.archivedAt === null &&
    task.assigneeAgentRunId === null &&
    (reviewed.revision ? ["to verify", "done"] : ["needs you", "needs input"]).includes(
      task.status.trim().toLowerCase(),
    ) &&
    task.output === reviewed.question &&
    task.projectId === reviewed.scope.projectId &&
    (task.notBefore === null || Date.parse(task.notBefore) <= now) &&
    run.status === "completed" &&
    run.id === reviewed.runId &&
    run.remoteEnvironmentId === null &&
    !!run.completedAt &&
    !run.remoteStop &&
    run.taskId === task.id &&
    run.agentId === agent.id &&
    agent.enabled &&
    agent.archivedAt === null &&
    agent.runOn === null &&
    (agent.projectId === null || agent.projectId === task.projectId) &&
    Date.parse(agent.updatedAt) <= Date.parse(run.startedAt) &&
    Date.parse(task.triggerChangedAt) <= Date.parse(run.completedAt)
  );
}

// Recheck the team, lead, source versions and permissions both in the claim
// transaction and immediately before the authorized turn is accepted by Up.
export const decisionScopeCurrent = (sql: SqlClient.SqlClient, d: ReviewedDecision) =>
  Effect.gen(function* () {
    if (
      !(yield* teamTaskCurrent(
        sql,
        { id: d.taskId, projectId: d.projectId },
        { id: d.agentId, updatedAt: d.agentUpdatedAt },
      ))
    )
      return false;
    const [match] =
      yield* sql`SELECT 1 FROM aleph_team_work w JOIN aleph_team_runs r ON r.id=w.run_id
      JOIN aleph_directions task ON task.id=r.direction_id AND task.version=r.version
      JOIN aleph_lead l ON l.revision=task.lead_revision
      JOIN task_agents a ON a.id=l.agent_id AND a.enabled=1 AND a.archived_at IS NULL
      JOIN bots b ON b.agent_id=w.agent_id
      WHERE w.task_id=${d.taskId} AND w.run_id=${d.teamRun}
        AND (${d.revision ? 1 : 0}=0 OR (r.phase='coordinator' AND json_extract(task.brief_json,'$.team.leadId')=w.agent_id
          AND json_extract(r.receipt_json,'$.accepted.runId') IS NOT ${d.runId}))
        AND l.agent_id=${d.scope.agentId} AND l.revision=${d.scope.leadRevision}
        AND (${d.batch.startsWith("lead-note:") ? 1 : 0}=0 OR (
          r.phase='specialists' AND json_extract(r.receipt_json,'$.budgetHold') IS NULL
          AND ${d.question} GLOB '@lead *'
          AND EXISTS(SELECT 1 FROM json_each(task.brief_json,'$.sharedFacts') WHERE value=${d.answer})
          AND NOT EXISTS(SELECT 1 FROM aleph_owner_answers h WHERE h.task_id=w.task_id AND h.question_run!=${d.runId})))
        AND EXISTS(SELECT 1 FROM json_each(b.allowed_projects_json) WHERE value=${d.projectId})
        AND NOT EXISTS(SELECT 1 FROM json_each(r.receipt_json, '$.assignments') a
          JOIN json_each(a.value, '$.received') input
          WHERE json_extract(input.value,'$.taskId')=w.task_id)`;
    return !!match;
  });

export const reserveAnswer = (
  sql: SqlClient.SqlClient,
  d: ReviewedDecision,
  continuation: TaskAgentRunId,
  when: string,
) =>
  sql`INSERT INTO aleph_owner_answers (question_run,continuation,task_id,batch_id,question,answer,created_at)
    VALUES (${d.runId},${continuation},${d.taskId},${d.batch},${d.revision?.excerpt ?? d.question},${d.answer},${when})`;
