import type { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  CorrectionPreview,
  CorrectRunInput,
  CorrectRunResult,
} from "@t3tools/tasks-contracts/v1";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

import {
  ActiveSteer,
  activeSteerIds,
  providerTurnCapabilities,
  type ActiveSteerTarget,
  type ThreadManagementService,
} from "../../../../apps/server/src/extensionApi.ts";

interface Preview {
  readonly sessionId: AuthSessionId;
  readonly input: CorrectionPreview;
  readonly target: ActiveSteerTarget;
  readonly expires: number;
}

export type CorrectRun = (
  input: CorrectRunInput,
  sessionId: AuthSessionId,
) => Effect.Effect<CorrectRunResult, unknown>;

export function makeCorrectRun(
  sql: SqlClient.SqlClient,
  threads: ThreadManagementService["Service"],
  crypto: SecureRandom.SecureRandom["Service"],
  withThreadLock: <A, E>(id: ThreadId, work: Effect.Effect<A, E>) => Effect.Effect<A, E>,
): CorrectRun {
  const previews = new Map<string, Preview>();

  // Read once for preview and again inside the transaction that accepts the steer.
  const assignment = Effect.fn("TaskAgentService.correctionAssignment")(function* (
    input: CorrectionPreview,
  ) {
    const [row] = yield* sql<{ threadId: string; notBefore: string | null }>`
      SELECT r.thread_id AS "threadId", t.not_before AS "notBefore"
      FROM tasks t JOIN task_agent_runs r ON r.task_id = t.id AND r.id = t.assignee_worker_id
      JOIN task_agents a ON a.id = r.agent_id
      WHERE t.id = ${input.taskId} AND t.project_id = ${input.projectId}
        AND t.audience = 'agent' AND t.kind = 'task' AND t.archived_at IS NULL
        AND t.updated_at = ${input.taskUpdatedAt} AND t.trigger_changed_at = ${input.triggerChangedAt}
        AND lower(trim(t.status)) NOT IN ('done','cancelled','canceled','failed','blocked',
          'needs you','needs input','needs review','to verify')
        AND r.id = ${input.runId} AND r.completed_at IS NULL AND r.status = 'running'
        AND r.environment_id IS NULL AND r.remote_stop IS NULL
        AND r.id = (SELECT id FROM task_agent_runs WHERE task_id = t.id
          ORDER BY started_at DESC, id ASC LIMIT 1)
        AND a.id = ${input.agentId} AND a.updated_at = ${input.agentUpdatedAt}
        AND a.enabled = 1 AND a.archived_at IS NULL AND a.run_on IS NULL
        AND (a.project_id IS NULL OR a.project_id = t.project_id)
        AND NOT EXISTS (
          SELECT 1 FROM bots b WHERE b.agent_id = a.id AND NOT EXISTS (
            SELECT 1 FROM json_each(b.allowed_projects_json) WHERE value = t.project_id
          )
        )`;
    if (!row) return null;
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    if (row.notBefore !== null && !(Date.parse(row.notBefore) <= now)) return null;
    return ThreadId.make(row.threadId);
  });

  const prepare = Effect.fn("TaskAgentService.previewCorrection")(function* (
    input: CorrectionPreview,
    sessionId: AuthSessionId,
  ) {
    if (input.text.startsWith("/")) return { status: "unsupported" } as const;
    const threadId = yield* assignment(input);
    if (!threadId) return { status: "changed" } as const;
    const projection = yield* threads.getThreadRecords(
      threadId,
      ["runs", "providerThreads", "providerSessions", "providerTurns", "runtimeRequests"],
      {
        runStatuses: ["running"],
        runningProviderTurnsOnly: true,
        runtimeRequestStatuses: ["pending"],
      },
    );
    const run = projection.runs[0];
    const attemptId = run?.activeAttemptId;
    const turn = projection.providerTurns.find((item) => item.runAttemptId === attemptId);
    if (projection.runtimeRequests.length) return { status: "waiting" } as const;
    if (
      projection.thread.projectId !== input.projectId ||
      projection.thread.archivedAt !== null ||
      projection.thread.deletedAt !== null ||
      projection.runs.length !== 1 ||
      !run ||
      !attemptId ||
      turn?.status !== "running"
    )
      return { status: "changed" } as const;
    const turns = providerTurnCapabilities(projection, run);
    if (!turns?.supportsActiveSteering || turns.activeSteeringInterruptsTools === true)
      return { status: "unsupported" } as const;

    const ticket = yield* crypto.uuidV4();
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    for (const [key, preview] of previews) {
      if (preview.expires > now && previews.size < 512) break;
      previews.delete(key);
    }
    previews.set(ticket, {
      sessionId,
      input,
      expires: now + 5 * 60_000,
      target: {
        projectId: input.projectId,
        threadId,
        runId: run.id,
        attemptId,
        providerTurnId: turn.id,
      },
    });
    return { status: "ready", ticket } as const;
  });

  const confirm = Effect.fn("TaskAgentService.confirmCorrection")(function* (
    ticket: string,
    sessionId: AuthSessionId,
  ) {
    const preview = previews.get(ticket);
    if (!preview || preview.sessionId !== sessionId) return { status: "expired" } as const;
    // Consume before yielding so duplicate clicks and transport retries cannot dispatch twice.
    previews.delete(ticket);
    const { target, input, expires } = preview;
    const ids = activeSteerIds(ticket);
    const stillAssigned = Effect.gen(function* () {
      const now = DateTime.toEpochMillis(yield* DateTime.now);
      return now < expires && (yield* assignment(input)) === target.threadId;
    }).pipe(Effect.orElseSucceed(() => false));
    return yield* withThreadLock(
      target.threadId,
      Effect.gen(function* () {
        if (DateTime.toEpochMillis(yield* DateTime.now) >= expires)
          return { status: "expired" } as const;
        if (!(yield* stillAssigned)) return { status: "changed" } as const;
        return yield* threads
          .dispatch({
            type: "message.dispatch",
            ...ids,
            threadId: target.threadId,
            text: input.text,
            attachments: [],
            dispatchMode: { type: "steer_active", targetRunId: target.runId },
            createdBy: "user",
            creationSource: "server",
          })
          .pipe(
            Effect.provideService(ActiveSteer, { ...ids, ...target, stillAssigned }),
            Effect.as({ status: "accepted" } as const),
            Effect.catch((error) =>
              Effect.succeed({
                status:
                  error._tag === "OrchestratorCommandPreviouslyRejectedError" ||
                  error._tag === "OrchestratorCommandRejectedError" ||
                  error._tag === "ThreadManagementProviderInstanceDisabledError"
                    ? "changed"
                    : "unknown",
              } as const),
            ),
          );
      }),
    );
  });

  return (input, sessionId) =>
    input.step === "preview" ? prepare(input, sessionId) : confirm(input.ticket, sessionId);
}
