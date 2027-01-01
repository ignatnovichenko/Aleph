import {
  CommandId,
  type MessageId,
  type RunId,
  type IsoDateTime,
} from "@t3tools/contracts/baseSchemas";
import {
  TaskError,
  type WorkspaceCase,
  type WorkspaceCheck,
  type WorkspaceCheckReply,
  type WorkspaceCheckRequest,
} from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type { ThreadManagementService } from "../../../../apps/server/src/extensionApi.ts";
import { changed } from "./WorkspaceLibrary.ts";

const blocked = () =>
  new TaskError({
    code: "workspace_check_chat",
    message: "Choose an available local bot chat in this project.",
  });
const noReply = () =>
  new TaskError({
    code: "workspace_check_unavailable",
    message: "This turn did not produce an unambiguous final reply. Review the original chat.",
  });
type Result = { readonly replace?: WorkspaceCase; readonly response?: WorkspaceCheckReply };

// The only chat written here is the reference. DesktopCoordinator and
// DesktopAssignment own the user's consent, the actual send and app rights.
export function makeWorkspaceDesktop(
  sql: SqlClient.SqlClient,
  threads: Pick<ThreadManagementService["Service"], "getThreadShell" | "hasAcceptedReceipt">,
) {
  return Effect.fn("WorkspaceDesktop.check")(function* (
    record: WorkspaceCase,
    { projectId, command }: WorkspaceCheckRequest,
  ): Effect.fn.Return<Result, unknown> {
    if (
      command.kind === "inspectInput" ||
      command.kind === "compare" ||
      command.kind === "removeComparison"
    )
      return yield* changed();
    const current = record.check;
    if (command.kind === "detach") {
      if (!current || command.requestId !== current.requestId) return yield* changed();
      const { check: _check, ...rest } = record;
      return { replace: rest };
    }
    const start = command.kind === "prepare" || command.kind === "bind";
    if (start && current) return yield* changed();
    const target = start ? command.target : current;
    if (!target) return yield* changed();
    const stage = record.stages[record.current]!;
    const { agentId, agentUpdatedAt, threadId, leadRevision } = target;
    const [bot] = yield* sql<{
      name: string;
      leadRevision: number | null;
    }>`SELECT a.name, l.revision AS "leadRevision"
      FROM bots b JOIN task_agents a ON a.id=b.agent_id
      LEFT JOIN aleph_lead l ON l.agent_id=b.agent_id AND l.singleton=1
      WHERE b.project_id=${projectId} AND b.agent_id=${agentId} AND b.thread_id=${threadId}
      AND a.updated_at=${agentUpdatedAt} AND a.enabled=1 AND a.run_on IS NULL AND a.archived_at IS NULL`;
    if (
      !bot ||
      (leadRevision === undefined
        ? agentId !== stage.agentId || agentUpdatedAt !== stage.agentUpdatedAt
        : bot.leadRevision !== leadRevision)
    )
      return yield* blocked();
    const chat = yield* threads.getThreadShell(threadId);
    if (
      !chat ||
      chat.projectId !== projectId ||
      chat.linkOrigin ||
      chat.delegatedFrom ||
      chat.workflowRun ||
      chat.archivedAt ||
      chat.deletedAt
    )
      return yield* blocked();
    if (command.kind === "prepare") {
      if (
        chat.pendingRuntimeRequest ||
        chat.activeRunId ||
        chat.handoffBlocked ||
        chat.runningSubagentCount ||
        chat.runtimeMode === "approval-required"
      )
        return yield* blocked();
      return {};
    }

    // Only the accepted native desktop send from this bot can identify the
    // turn. Never take a timestamp, assistant id or the latest reply on trust.
    const { requestId } = command;
    if (!(yield* threads.hasAcceptedReceipt(CommandId.make("desktop:" + requestId))))
      return yield* noReply();
    const [request] = yield* sql<{ at: IsoDateTime; runId: RunId; status: string }>`SELECT
      m.created_at AS at, r.run_id AS "runId", r.status
      FROM orchestration_v2_projection_messages m
      JOIN orchestration_v2_projection_runs r ON r.run_id=m.run_id AND r.thread_id=m.thread_id
      WHERE m.message_id=${requestId} AND m.thread_id=${threadId} AND m.role='user'
        AND json_extract(m.payload_json,'$.createdBy')='user'
        AND json_extract(m.payload_json,'$.context.guest') IS NULL
        AND json_extract(m.payload_json,'$.senderThreadId') IS NULL
        AND json_extract(m.payload_json,'$.scheduledTaskId') IS NULL
        AND json_extract(r.payload_json,'$.userMessageId')=m.message_id`;
    if (!request) return yield* noReply();
    if (command.kind === "bind") {
      if (Date.parse(request.at) < Date.parse(record.updatedAt)) return yield* changed();
      const rows = yield* sql`INSERT INTO aleph_case_checks(request_id,task_id)
        VALUES (${requestId},${record.taskId}) ON CONFLICT(request_id) DO NOTHING RETURNING request_id`;
      if (!rows.length) return yield* changed();
      const check: WorkspaceCheck = {
        ...command.target,
        agentName: bot.name,
        requestId,
        runId: request.runId,
        at: request.at,
      };
      return { replace: { ...record, check } };
    }
    if (!current || current.requestId !== requestId || current.runId !== request.runId)
      return yield* changed();
    if (request.status !== "completed") {
      if (["failed", "cancelled", "rolled_back", "interrupted"].includes(request.status))
        return yield* noReply();
      return yield* new TaskError({
        code: "workspace_check_pending",
        message: "The reply is not final yet.",
      });
    }
    // Decline steered turns, rewinds and replacements. Restrict both the
    // query and the surfaced text to the one run selected by this case.
    const [row] = yield* sql<{ messageId: MessageId; text: string }>`SELECT
        m.message_id AS "messageId",json_extract(m.payload_json,'$.text') AS text
      FROM orchestration_v2_projection_messages m
      WHERE m.thread_id=${threadId} AND m.run_id=${request.runId}
        AND m.role='assistant' AND m.streaming=0
        AND trim(json_extract(m.payload_json,'$.text'),char(9,10,13,32))<>''
        AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_messages x
          WHERE x.thread_id=m.thread_id AND x.run_id=m.run_id AND x.role='user' AND x.message_id<>${requestId})
      ORDER BY m.created_at DESC, m.message_id DESC LIMIT 1`;
    if (!row || !row.text.trim() || row.text.length > 128_000) return yield* noReply();
    // Keep browser selection offsets and the server's quote comparison aligned.
    const reply = { ...row, text: row.text.replace(/\r\n?/g, "\n") };
    if (command.kind === "attach") {
      if (
        current.quote ||
        command.quote.messageId !== reply.messageId ||
        !reply.text.includes(command.quote.text)
      )
        return yield* noReply();
      return { replace: { ...record, check: { ...current, quote: command.quote } } };
    }
    return { response: { preview: reply } };
  });
}
