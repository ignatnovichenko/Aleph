import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import {
  DirectionBrief,
  TaskError,
  type TaskId,
  type TaskAgentRunId,
  type TaskAgentId,
  type Task,
  type TeamDecisionScope,
} from "@t3tools/tasks-contracts/v1";
import type { ActiveLead } from "./LeadInvocation.ts";

const rejected = () =>
  new TaskError({
    message:
      "No eligible open factual question for this turn. Never relay an approval or a new decision. Leave the task for the owner.",
  });
const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(DirectionBrief));

/** Resolves a narrow grant from the real source wake or a direct owner turn.
 * Never send a caller's string. The owner supplied every eligible reply.
 * A new run or a moved source invalidates the appointment and question. */
export const resolveInquiry = Effect.fn("TeamRelay.inquiry")(function* (
  sql: SqlClient.SqlClient,
  lead: ActiveLead,
  taskId: TaskId,
) {
  const rows = yield* sql<{
    brief: string;
    teamRun: string;
    question: string;
    runId: TaskAgentRunId;
    updatedAt: Task["updatedAt"];
    agentId: TaskAgentId;
  }>`
    SELECT d.brief_json AS brief,w.run_id AS teamRun,t.output AS question,x.id AS runId,
      t.updated_at AS updatedAt,w.agent_id AS agentId
    FROM aleph_shared_chats b JOIN aleph_lead l ON l.agent_id=b.agent_id
    JOIN task_agents a ON a.id=b.agent_id AND a.enabled=1 AND a.archived_at IS NULL
    JOIN orchestration_v2_projection_runs turn ON turn.thread_id=b.thread_id AND turn.status='running'
    JOIN orchestration_v2_projection_provider_threads p ON p.thread_id=turn.thread_id AND p.provider_thread_id=turn.provider_thread_id
    JOIN orchestration_v2_projection_messages m ON m.thread_id=turn.thread_id AND m.run_id=turn.run_id
      AND m.message_id=json_extract(turn.payload_json,'$.userMessageId')
    JOIN aleph_team_work w ON w.task_id=${taskId}
    JOIN aleph_team_runs r ON r.id=w.run_id AND r.phase='specialists'
    JOIN aleph_directions d ON d.id=r.direction_id AND d.version=r.version AND d.archived=0
      AND d.project_id=b.project_id AND d.lead_revision=l.revision
    JOIN tasks t ON t.id=w.task_id AND t.project_id=d.project_id AND t.archived_at IS NULL
    JOIN task_agent_runs x ON x.id=(SELECT q.id FROM task_agent_runs q WHERE q.task_id=t.id ORDER BY q.started_at DESC,q.id DESC LIMIT 1)
    JOIN task_agents u ON u.id=w.agent_id AND u.updated_at=w.agent_updated_at AND u.enabled=1 AND u.archived_at IS NULL
    JOIN bots worker ON worker.agent_id=u.id AND worker.project_id=t.project_id
    WHERE b.thread_id=${lead.threadId} AND b.agent_id=${lead.agentId} AND b.project_id=${lead.projectId}
      AND l.revision=${lead.revision} AND p.provider_session_id=${lead.providerSessionId} AND p.provider_instance_id=${lead.providerInstanceId}
      AND json_extract(m.payload_json,'$.context.guest') IS NULL AND json_extract(m.payload_json,'$.scheduledTaskId') IS NULL
      AND ((m.role='user' AND json_extract(m.payload_json,'$.createdBy')='user' AND json_extract(m.payload_json,'$.senderThreadId') IS NULL)
        OR (json_extract(m.payload_json,'$.createdBy')='agent' AND m.message_id='message:task-source-wake:'||x.source_wake_batch_id))
      AND json_extract(r.receipt_json,'$.budgetHold') IS NULL
      AND t.output GLOB '@lead *' AND length(t.output) BETWEEN 7 AND 1800 AND lower(trim(t.status)) IN ('needs you','needs input')
      AND t.assignee_worker_id IS NULL AND t.trigger_changed_at<=x.completed_at AND t.audience='agent' AND t.kind='task'
      AND x.environment_id IS NULL AND x.agent_id=w.agent_id AND x.status='completed' AND x.remote_stop IS NULL
      AND EXISTS(SELECT 1 FROM json_each(worker.allowed_projects_json) WHERE value=t.project_id)
      AND NOT EXISTS(SELECT 1 FROM aleph_owner_answers h WHERE h.task_id=t.id)`;
  const row = rows[0];
  if (!row || rows.length !== 1) return yield* rejected();
  const brief = yield* decode(row.brief);
  const facts = brief.sharedFacts;
  if (!facts?.length) return yield* rejected();
  const scope: TeamDecisionScope = {
    projectId: lead.projectId,
    agentId: lead.agentId,
    leadRevision: lead.revision,
    teamRun: row.teamRun,
  };
  return {
    scope,
    facts,
    askBefore: brief.askBefore,
    recipient: {
      taskId,
      agentId: row.agentId,
      runId: row.runId,
      updatedAt: row.updatedAt,
      question: row.question,
    },
  };
});
