import type { AuthSessionId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  TaskId,
  WorkspaceCase,
  TaskError,
  type DecisionImpactRequest,
  type DecisionImpactResponse,
  type ImpactResult,
  type TaskAgentRunId,
  type Task,
  type TaskAgent,
} from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type { TaskRepositoryShape } from "../persistence/TaskRepository.ts";
import type { TaskAgentServiceShape } from "../agents/TaskAgentService.ts";
import {
  changed,
  workspaceError,
  workspaceNow,
  type makeWorkspaceLibrary,
} from "./WorkspaceLibrary.ts";
import {
  buildDecisionGraph,
  actionReceipt,
  type ImpactTask,
  type ImpactArtifact,
} from "./DecisionGraph.ts";

const decodeCase = Schema.decodeUnknownEffect(Schema.fromJsonString(WorkspaceCase));
type Receipt = { saved: WorkspaceCase; jobs?: readonly { task: Task; agent: TaskAgent }[] };
type ToCorrect = { task: ImpactTask; key: string; receipt: string };
const invalid = () =>
  new TaskError({
    code: "decision_changed",
    message: "The work or a related decision changed. Refresh the impact map.",
  });

const readGraph = Effect.fn("DecisionImpact.read")(function* (
  sql: SqlClient.SqlClient,
  library: ReturnType<typeof makeWorkspaceLibrary>,
  input: DecisionImpactRequest,
) {
  const { projectId } = input;
  const methods = yield* library.methods(projectId);
  const tasks = yield* sql<ImpactTask & { clipped: number }>`SELECT t.id,t.title,
  substr(t.description,1,16000) AS description,substr(t.output,1,24000) AS output,
  (length(t.description)>16000 OR coalesce(length(t.output),0)>24000) AS clipped,
  t.status AS state,t.assignee_worker_id AS assignee,t.updated_at AS revision,t.trigger_changed_at AS "trigger",
  t.parent_task_id AS parent,d.previous AS predecessor,source.task_id AS owner,w.case_id AS caseId,
  a.name AS worker,r.agent_id AS agent,a.updated_at AS agentVersion,r.id AS run,r.status,
  r.environment_id AS environment,coalesce(r.thread_id,d.thread) AS thread,
  d.phase AS duty,d.revision AS dutyVersion,d.risk,json_extract(d.note,'$.operation') AS operation,
  json_extract(d.note,'$.effect') AS effect
  FROM tasks t LEFT JOIN aleph_duty d ON d.task_id=t.id AND d.project_id=t.project_id
  LEFT JOIN aleph_case_tasks w ON w.task_id=t.id
  LEFT JOIN task_agent_runs source ON source.id=coalesce(t.parent_run_id,t.source_run_id)
  LEFT JOIN task_agent_runs r ON r.id=(
    SELECT run.id FROM task_agent_runs run WHERE run.task_id=t.id ORDER BY run.started_at DESC,run.id LIMIT 1)
  LEFT JOIN task_agents a ON a.id=coalesce(r.agent_id,d.worker,json_extract(t.metadata_json,'$.targetAgentId'))
  WHERE t.project_id=${projectId} AND t.archived_at IS NULL AND t.id NOT LIKE 'aleph-decision:%'
  ORDER BY (lower(t.status) IN ('cancelled','done','canceled')), t.updated_at DESC,t.id LIMIT 2501`;
  const snapshots = yield* sql<{ value: string | null }>`WITH recent AS (
    SELECT id,phase,updated_at,length(CAST(snapshot_json AS BLOB)) AS bytes FROM aleph_cases
    WHERE project_id=${projectId}
    ORDER BY (phase IN ('cancelled','done')),updated_at DESC,id LIMIT 401
  ), bounded AS (
    SELECT id,SUM(bytes) OVER (ORDER BY (phase IN ('cancelled','done')),updated_at DESC,id) AS budget FROM recent
  )
  SELECT CASE WHEN b.budget<=33554432 THEN c.snapshot_json END AS value
    FROM bounded b JOIN aleph_cases c ON c.id=b.id
    ORDER BY (c.phase IN ('cancelled','done')),c.updated_at DESC,c.id`;
  const cases = yield* Effect.forEach(
    snapshots.slice(0, 400).filter((x) => x.value !== null),
    (r) => decodeCase(r.value!),
  );
  const docs = yield* sql<
    ImpactArtifact & { clipped: number }
  >`SELECT a.id,a.title,a.current_version AS version,a.source_thread_id AS source,
    a.updated_at AS updated,substr(v.content,1,65536) AS content,substr(v.data,1,16384) AS data,v.summary,
    (length(v.content)>65536 OR coalesce(length(v.data),0)>16384) AS clipped FROM artifacts a
    JOIN artifact_versions v ON v.artifact_id=a.id AND v.version=a.current_version
    WHERE a.project_id=${projectId} AND a.archived_at IS NULL ORDER BY a.updated_at DESC,a.id LIMIT 301`;
  const graph = buildDecisionGraph(input, methods, cases, tasks.slice(0, 2500), docs.slice(0, 300));
  const seen = new Set(cases.map((c) => c.id));
  // A clipped description only limits discovery. When the task list itself
  // is incomplete an unseen run could already have performed an outside action.
  if (tasks.length > 2500)
    for (const entry of graph.targets) {
      if (entry.record) entry.node = { ...entry.node, options: ["review"] };
    }
  const limited =
    tasks.length > 2500 ||
    docs.length > 300 ||
    cases.length !== snapshots.length ||
    docs.some((d) => d.clipped) ||
    tasks.some((t) => t.clipped || (t.caseId && !seen.has(t.caseId)));
  return { ...graph, limited };
});

export function makeDecisionImpact<E>(
  sql: SqlClient.SqlClient,
  repository: TaskRepositoryShape,
  agents: Pick<TaskAgentServiceShape, "correctRun" | "stopRun">,
  library: ReturnType<typeof makeWorkspaceLibrary>,
  uuid: Effect.Effect<string>,
  redo: (
    record: WorkspaceCase,
    project: ProjectId,
    note: string,
    correction?: NonNullable<WorkspaceCase["corrections"]>[number],
  ) => Effect.Effect<Receipt, E>,
  publish: (receipt: Receipt) => Effect.Effect<WorkspaceCase, TaskError>,
) {
  const commit = Effect.fn("DecisionImpact.commit")(function* (input: DecisionImpactRequest) {
    const { projectId, previous, next, changes } = input;
    if (previous === next || new Set(changes.map((c) => c.key)).size !== changes.length)
      return yield* invalid();
    const graph = yield* readGraph(sql, library, input);
    const commands = changes.map((c) => ({
      ...c,
      entry: graph.targets.find((e) => e.node.key === c.key),
    }));
    const results: ImpactResult[] = [],
      stops: TaskAgentRunId[] = [],
      correct: ToCorrect[] = [],
      jobs: Receipt[] = [];
    const overview = {
      scanned: graph.scanned,
      related: graph.targets.length,
      limited: graph.limited || graph.targets.length > 500,
      found: graph.targets.slice(0, 500).map((t) => t.node),
    };
    const now = yield* workspaceNow;
    for (const { key, proof, action, entry } of commands) {
      if (
        !entry ||
        !overview.found.some((n) => n.key === key) ||
        proof !== entry.node.proof ||
        !entry.node.options.includes(action)
      )
        return yield* invalid();
      const { node, record, method, tasks } = entry;
      const receipt = actionReceipt(input, node, action);
      const [existing] = yield* sql<{
        status: ImpactResult["status"];
        task: TaskId | null;
      }>`SELECT status,task_id AS task
       FROM aleph_decision_actions WHERE project_id=${projectId} AND receipt=${receipt}`;
      if (existing) {
        results.push({
          key,
          action,
          status: existing.status,
          ...(existing.task ? { task: existing.task } : {}),
        });
        continue;
      }
      let result: ImpactResult = { key, action, status: "recorded" };
      const message = previous + " → " + next;
      if (action === "template") {
        if (!method) return yield* invalid();
        yield* library.persist({ projectId, method }, []);
      } else if (action === "redo" || action === "propagate") {
        if (!record || record.phase !== "review" || record.pending === null)
          return yield* invalid();
        const prepared = yield* redo(
          record,
          projectId,
          message,
          action === "propagate" ? { from: record.current, previous, next, at: now } : undefined,
        );
        if (prepared.saved.phase !== "running" || !prepared.jobs?.length) return yield* changed();
        jobs.push(prepared);
      } else if (action === "pause") {
        const active = tasks.filter((t) => t.duty === "active" || t.duty === "queued");
        if (!active.length) return yield* invalid();
        for (const t of active) {
          const row =
            yield* sql`UPDATE aleph_duty SET phase=CASE WHEN phase='active' THEN 'stopping' ELSE 'held' END,
           revision=revision+1,reason='changed',updated=${now} WHERE project_id=${projectId}
           AND task_id=${t.id} AND revision=${t.dutyVersion} AND phase=${t.duty}
           AND (phase='queued' OR run_id=${t.run}) RETURNING task_id`;
          if (!row.length) return yield* invalid();
          if (t.run && t.duty === "active") stops.push(t.run);
        }
        if (active.some((t) => t.duty === "active")) result = { key, action, status: "stopping" };
      } else if (action === "correct") {
        if (tasks.length !== 1 || !tasks[0]?.run || !tasks[0].agent) return yield* invalid();
        correct.push({ task: tasks[0], key, receipt });
        // Leave an indeterminate receipt if the process exits between dispatch and acknowledgement.
        result = { key, action, status: "unknown" };
      }
      if (action === "review" || action === "pause") {
        const id = TaskId.make("aleph-decision:" + (yield* uuid));
        yield* repository.upsert({
          id,
          projectId,
          title: (node.title + " · " + message).replace(/\s+/gu, " ").slice(0, 240).trim(),
          description: [message, node.title].join("\n\n"),
          status: "To Do",
          priority: "High",
          createdBy: "user",
          assigneeAgentRunId: null,
          sourceThreadId: null,
          sourceRunId: null,
          output: null,
          tags: [],
          notBefore: null,
          metadata: { alephDecision: key },
          audience: "person",
          kind: "task",
          createdAt: now,
          updatedAt: now,
        });
        result = { ...result, task: id };
      }
      results.push(result);
      yield* sql`INSERT INTO aleph_decision_actions(project_id,receipt,target,action,status,task_id,created_at)
       VALUES(${projectId},${receipt},${key},${action},${result.status},${result.task ?? null},${now})`;
    }
    return { results, stops, jobs, correct, overview };
  });
  // The upstream correction service has an untyped transport error. Once a
  // request is sent any such failure must keep the indeterminate ledger entry.
  const steer = (...args: Parameters<TaskAgentServiceShape["correctRun"]>) =>
    // oxlint-disable-next-line effecttsgo/any-unknown-in-error-context -- CorrectRun exposes unknown. Map a failed dispatch to an uncertain receipt.
    agents.correctRun(...args).pipe(Effect.mapError(invalid));
  const stop = (id: TaskAgentRunId) =>
    // oxlint-disable-next-line effecttsgo/any-unknown-in-error-context -- The upstream stop operation exposes unknown. DutyRuntime reconciles persisted stops.
    agents.stopRun({ id }).pipe(Effect.mapError(invalid), Effect.ignore);
  const deliver = Effect.fn("DecisionImpact.deliver")(
    function* (session: AuthSessionId, input: DecisionImpactRequest, item: ToCorrect) {
      const { task: t } = item;
      if (!t.run || !t.agent || !t.agentVersion) return "changed" as const;
      const prepare = yield* steer(
        {
          step: "preview",
          projectId: input.projectId,
          taskId: t.id,
          taskUpdatedAt: t.revision,
          triggerChangedAt: t.trigger,
          agentId: t.agent,
          agentUpdatedAt: t.agentVersion,
          runId: t.run,
          text: input.previous + " → " + input.next,
        },
        session,
      );
      const result =
        prepare.status === "ready"
          ? yield* steer({ step: "confirm", ticket: prepare.ticket }, session)
          : prepare;
      return result.status === "expired" || result.status === "ready" ? "changed" : result.status;
    },
    Effect.orElseSucceed(() => "unknown" as const),
  );

  return Effect.fn("DecisionImpact.handle")(
    function* (input: DecisionImpactRequest, session: AuthSessionId) {
      const { overview, results, jobs, stops, correct } = yield* repository.withChangeTransaction(
        commit(input),
      );
      if (input.changes.length) {
        // No model dispatch or interruption before all local writes have committed. DutyRuntime
        // reconciles a persisted stop if a provider is temporarily unavailable.
        yield* Effect.forEach(stops, stop, {
          concurrency: 4,
          discard: true,
        });
        for (const job of jobs) yield* publish(job);
        for (const item of correct) {
          const status = yield* deliver(session, input, item);
          if (status === "unknown" || status === "accepted") {
            yield* sql`UPDATE aleph_decision_actions SET status=${status}
            WHERE project_id=${input.projectId} AND receipt=${item.receipt}`;
          } else {
            yield* sql`DELETE FROM aleph_decision_actions WHERE project_id=${input.projectId} AND receipt=${item.receipt}`;
          }
          const i = results.findIndex((r) => r.key === item.key);
          results[i] = { key: item.key, action: "correct", status };
        }
        yield* repository.announceAgentsChanged;
      }
      return { ...overview, results } satisfies DecisionImpactResponse;
    },
    Effect.mapError(workspaceError),
    Effect.uninterruptible,
  );
}
