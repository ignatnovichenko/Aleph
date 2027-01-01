import type { ProjectId, ThreadId, MessageId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { TaskError, type TaskAgentId } from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

export type ActiveLead = {
  agentId: TaskAgentId;
  projectId: ProjectId;
  threadId: ThreadId;
  revision: number;
  providerSessionId: string;
  providerInstanceId: ProviderInstanceId;
};
const noTurn = () =>
  new TaskError({
    message: "Only the current lead responding directly to the project owner may prepare work.",
  });

// Resolve the real owner message from the active provider session, never
// from a tool parameter or the newest text in a busy conversation.
const ownerTurn = Effect.fn("LeadInvocation.requireTurn")(function* (
  sql: SqlClient.SqlClient,
  lead: ActiveLead,
  specialist: boolean,
) {
  const rows = yield* sql<{
    id: string;
    messageId: MessageId;
    request: string;
  }>`SELECT r.run_id AS id, m.message_id AS messageId, json_extract(m.payload_json,'$.text') AS request
    FROM aleph_shared_chats b JOIN aleph_lead l ON l.singleton=1
    JOIN task_agents a ON a.id=b.agent_id AND a.enabled=1 AND a.archived_at IS NULL
    JOIN orchestration_v2_projection_runs r ON r.thread_id=b.thread_id AND r.status='running'
    JOIN orchestration_v2_projection_provider_threads p ON p.thread_id=r.thread_id
     AND p.provider_thread_id=json_extract(r.payload_json,'$.providerThreadId')
    JOIN orchestration_v2_projection_messages m ON m.thread_id=r.thread_id AND m.run_id=r.run_id
     AND m.message_id=json_extract(r.payload_json,'$.userMessageId')
    WHERE b.thread_id=${lead.threadId} AND b.agent_id=${lead.agentId} AND b.project_id=${lead.projectId}
     AND l.revision=${lead.revision} AND p.provider_session_id=${lead.providerSessionId}
     AND ${
       specialist
         ? sql`l.agent_id IS NOT b.agent_id AND EXISTS (
          SELECT 1 FROM aleph_workspace_access g
          WHERE g.project_id=b.project_id AND g.agent_id=b.agent_id
          AND g.agent_updated_at=a.updated_at AND g.revoked_at IS NULL
        )`
         : sql`l.agent_id=b.agent_id`
     }
     AND p.provider_instance_id=${lead.providerInstanceId} AND m.role='user'
     AND json_extract(m.payload_json,'$.createdBy')='user'
     AND json_extract(m.payload_json,'$.context.guest') IS NULL
     AND json_extract(m.payload_json,'$.senderThreadId') IS NULL
     AND json_extract(m.payload_json,'$.scheduledTaskId') IS NULL`;
  if (rows.length !== 1) return yield* noTurn();
  return rows[0]!;
});

// Separate entry points: no generic grant or caller-provided override
// may substitute for a lead appointment in the team and coordination tools.
export const requireLeadTurn = (sql: SqlClient.SqlClient, lead: ActiveLead) =>
  ownerTurn(sql, lead, false);
export const requireWorkspaceTurn = (sql: SqlClient.SqlClient, bot: ActiveLead) =>
  ownerTurn(sql, bot, true);
