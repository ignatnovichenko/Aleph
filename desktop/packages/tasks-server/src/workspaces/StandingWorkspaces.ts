import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  TaskError,
  TaskId,
  needsWorkspaceReview,
  standingInput,
  type StandingWorkspace,
  type StandingWorkspaceRequest,
  type StandingReport,
  type WorkspaceLookup,
  type WorkspaceStart,
  type WorkspaceCase,
  type Task,
} from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as DateTime from "effect/DateTime";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Option from "effect/Option";
import type { TaskRepositoryShape } from "../persistence/TaskRepository.ts";
import {
  changed,
  workspaceError,
  workspaceNow,
  type makeWorkspaceLibrary,
} from "./WorkspaceLibrary.ts";

const isTaskError = Schema.is(TaskError);
export const planChanged = (error: unknown) =>
  isTaskError(error) &&
  ["workspace_changed", "workspace_files", "workspace_graph", "workspace_skill"].includes(
    error.code ?? "",
  );

type Inputs = Pick<WorkspaceStart, "projectId" | "methodId" | "assignments" | "versions">;
type RuleRow = Omit<StandingWorkspace, "method"> & { methodJson: string };
const unavailable = () =>
  new TaskError({
    code: "standing_unavailable",
    message: "Check the intake label, open places and expiration date.",
  });

function binding(projectId: ProjectId, source: WorkspaceCase): Inputs {
  const versions = new Map<string, number>();
  for (const step of source.stages) for (const ref of step.path) versions.set(ref.id, ref.version);
  return {
    projectId,
    methodId: source.method.id,
    versions: Array.from(versions, ([id, version]) => ({ id, version })),
    assignments: source.stages.map(({ agentId, agentUpdatedAt, receivePrevious }) => ({
      agentId,
      agentUpdatedAt,
      receivePrevious,
      files: [],
    })),
  };
}

// A source is an unscheduled, person-owned planner task created through the
// app, never an agent task, a backfill, a routine, or an MCP task_create.
function sourceData(task: Task) {
  if (
    task.audience !== "person" ||
    task.kind !== "task" ||
    task.createdBy !== "user" ||
    task.status !== "To Do" ||
    task.sourceThreadId ||
    task.sourceRunId ||
    task.parentTaskId ||
    task.rootThreadId ||
    task.parentRunId ||
    task.notBefore ||
    task.archivedAt ||
    task.assigneeAgentRunId ||
    task.tags.length ||
    task.output !== null
  )
    return null;
  return standingInput(task.title);
}

export function makeStandingWorkspaces<R, ERead, EIssue, EPublish>(
  sql: SqlClient.SqlClient,
  repository: TaskRepositoryShape,
  uuid: Effect.Effect<string>,
  library: ReturnType<typeof makeWorkspaceLibrary>,
  read: (input: WorkspaceLookup) => Effect.Effect<WorkspaceCase, ERead>,
  issue: (
    input: WorkspaceStart,
    intake: NonNullable<WorkspaceCase["intake"]>,
  ) => Effect.Effect<R, EIssue>,
  publish: (receipt: R) => Effect.Effect<WorkspaceCase, EPublish>,
) {
  const list = Effect.fn("StandingWorkspaces.list")(function* (projectId: ProjectId, id?: string) {
    const now = yield* workspaceNow;
    const rows = yield* sql<RuleRow>`SELECT r.id,r.label,r.source_case AS source,
        json_extract(c.header_json,'$.method') AS "methodJson", r.enabled_at AS "enabledAt",
        r.expires_at AS "expiresAt", r.run_limit AS "limit",r.parallel,r.revision,
        CASE WHEN r.state IN ('active','paused') AND r.expires_at <= ${now}
         THEN 'expired' ELSE r.state END AS state,
        COUNT(e.case_id) AS started,
        COUNT(CASE WHEN a.phase IN ('running','review','changed') THEN 1 END) AS "open",
        COUNT(CASE WHEN e.status='waiting' THEN 1 END) AS waiting,
        COUNT(CASE WHEN e.status NOT IN ('started','waiting') THEN 1 END) AS skipped
      FROM aleph_standing r JOIN aleph_cases c ON c.id=r.source_case AND c.project_id=r.project_id
      LEFT JOIN aleph_intake e ON e.rule_id=r.id
      LEFT JOIN aleph_cases a ON a.id=e.case_id AND a.project_id=r.project_id
      WHERE r.project_id=${projectId} AND (${id ?? null} IS NULL OR r.id=${id ?? null})
      GROUP BY r.id ORDER BY r.enabled_at DESC,r.id`;
    return rows.map(({ methodJson, ...r }): StandingWorkspace => ({
      ...r,
      method: JSON.parse(methodJson) as StandingWorkspace["method"],
      ...(r.state === "expired" || r.state === "stale"
        ? { waiting: 0, skipped: r.skipped + r.waiting }
        : {}),
    }));
  });
  const get = Effect.fn("StandingWorkspaces.get")(function* ({ id, projectId }: WorkspaceLookup) {
    const [rule] = yield* list(projectId, id);
    if (!rule) return yield* changed();
    return rule;
  });
  const report = Effect.fn("StandingWorkspaces.report")(function* (input: WorkspaceLookup) {
    const rule = yield* get(input);
    const source = yield* read({ projectId: input.projectId, id: rule.source });
    const entries = yield* sql<StandingReport["entries"][number]>`SELECT
        e.task_id AS "taskId",e.created_at AS at,e.case_id AS "caseId", json_extract(c.header_json,'$.phase') AS phase,
        CASE WHEN e.status='waiting' AND ${rule.state} IN ('expired','stale')
          THEN 'cancelled' ELSE e.status END AS status,
        CASE WHEN e.case_id IS NOT NULL THEN json_extract(c.header_json,'$.name')
          WHEN e.status='waiting' AND t.audience='person' THEN t.title END AS name
      FROM aleph_intake e LEFT JOIN tasks t ON e.task_id=t.id AND t.project_id=${input.projectId}
      LEFT JOIN aleph_cases c ON c.id=e.case_id AND c.project_id=${input.projectId}
      WHERE e.rule_id=${input.id} ORDER BY e.seq DESC`;
    return {
      rule,
      steps: source.stages.map((s) => ({
        name: s.name,
        agent: [s.agentName, ...(s.specialists ?? []).map((p) => p.agentName)].join(", "),
        review: needsWorkspaceReview(s),
        previous: s.receivePrevious,
      })),
      entries,
    } satisfies StandingReport;
  });
  const stop = Effect.fn("StandingWorkspaces.stop")(function* (
    id: string,
    state: "stale" | "revoked" | "expired",
  ) {
    yield* sql`UPDATE aleph_standing SET state=${state},revision=revision+1 WHERE id=${id}`;
    yield* sql`UPDATE aleph_intake SET status='cancelled' WHERE rule_id=${id} AND status='waiting'`;
  });
  const admit = Effect.fn("StandingWorkspaces.admit")(function* (task: Task, expected?: string) {
    const source = sourceData(task);
    if (!source) return false;
    const at = yield* workspaceNow;
    const invalid = source.name.length > 160 || task.description.length > 4000;
    const rows =
      yield* sql`INSERT INTO aleph_intake(rule_id,task_id,created_at,source_version,status)
      SELECT r.id,${task.id},${at},${task.triggerChangedAt},${invalid ? "invalid" : "waiting"}
      FROM aleph_standing r WHERE r.project_id=${task.projectId} AND r.label=${source.label}
        AND (${expected ?? null} IS NULL OR r.id=${expected ?? null})
        AND r.state='active' AND r.expires_at>${at}
        AND (SELECT COUNT(*) FROM aleph_intake WHERE rule_id=r.id AND status IN ('waiting','started')) < r.run_limit
      ON CONFLICT DO NOTHING RETURNING seq`;
    return rows.length > 0;
  });
  // This is invoked exclusively from the authenticated native create RPC.
  // Never infer a human origin from client-controlled fields like createdBy.
  const capture = <E>(id: TaskId, create: Effect.Effect<Task, E>) =>
    repository
      .withChangeTransaction(
        Effect.gen(function* () {
          const [old] = yield* sql`SELECT 1 FROM tasks WHERE id=${id}`;
          const task = yield* create;
          if (!old) yield* admit(task);
          return task;
        }),
      )
      .pipe(Effect.mapError(workspaceError));
  const command = Effect.fn("StandingWorkspaces.command")(function* (
    input: StandingWorkspaceRequest,
  ) {
    const { id, projectId, command: request } = input;
    if (request.kind === "report") return;
    if (request.kind === "enable") {
      const [existing] = yield* sql`SELECT 1 FROM aleph_standing WHERE id=${id}`;
      if (existing) return yield* changed();
      const source = yield* read({ projectId, id: request.source });
      if ((yield* sql`SELECT 1 FROM aleph_input_changes WHERE case_id=${source.id} LIMIT 1`).length)
        return yield* changed();
      if (
        request.parallel > request.limit ||
        source.revision !== request.sourceRevision ||
        source.phase !== "done"
      )
        return yield* changed();
      yield* library.plan(
        {
          ...binding(projectId, source),
          id,
          name: source.method.name,
          instructions: "",
          files: [],
        },
        [],
      );
      const now = yield* DateTime.now;
      const at = DateTime.formatIso(now);
      const expiresAt = DateTime.formatIso(DateTime.add(now, { days: request.days }));
      const expired = yield* sql<{ id: string }>`SELECT id FROM aleph_standing
        WHERE project_id=${projectId} AND label=${request.label}
          AND state IN ('active','paused') AND expires_at<=${at}`;
      for (const row of expired) yield* stop(row.id, "expired");
      const rows = yield* sql`INSERT INTO aleph_standing
          (id,project_id,label,source_case,enabled_at,expires_at,run_limit,parallel)
        VALUES(${id},${projectId},${request.label},${request.source},${at},${expiresAt},
          ${request.limit},${request.parallel}) ON CONFLICT DO NOTHING RETURNING id`;
      if (!rows.length) return yield* unavailable();
      return;
    }
    const rule = yield* get(input);
    if (rule.revision !== request.revision || !["active", "paused"].includes(rule.state))
      return yield* changed();
    if (request.kind === "revoke") return yield* stop(id, "revoked");
    if (request.kind === "submit") {
      if (rule.state !== "active" || rule.started + rule.waiting >= rule.limit)
        return yield* unavailable();
      const at = yield* workspaceNow;
      const taskId = TaskId.make(`aleph-request:${request.requestId}`);
      const old = yield* sql`SELECT 1 FROM tasks WHERE id=${taskId}`;
      if (old.length) return yield* changed();
      const task = yield* repository.upsert({
        id: taskId,
        title: `[${rule.label}] ${request.name}`,
        description: request.description,
        projectId,
        status: "To Do",
        output: null,
        priority: null,
        tags: [],
        metadata: null,
        createdBy: "user",
        createdAt: at,
        updatedAt: at,
        kind: "task",
        audience: "person",
        sourceThreadId: null,
        sourceRunId: null,
        notBefore: null,
        assigneeAgentRunId: null,
        actor: { type: "person" },
      });
      if (!(yield* admit(task, id))) return yield* unavailable();
      return;
    }
    if ((request.kind === "resume") !== (rule.state === "paused")) return yield* changed();
    if (request.kind === "resume") {
      const source = yield* read({ projectId, id: rule.source });
      yield* library.plan(
        {
          ...binding(projectId, source),
          id,
          name: source.method.name,
          instructions: "",
          files: [],
        },
        [],
      );
    }
    yield* sql`UPDATE aleph_standing SET state=${request.kind === "pause" ? "paused" : "active"},
                  revision=revision+1 WHERE id=${id}`;
  });
  const handle = Effect.fn("StandingWorkspaces.handle")(
    function* (input: StandingWorkspaceRequest) {
      const result = yield* repository.withChangeTransaction(
        command(input).pipe(Effect.andThen(report(input))),
      );
      if (input.command.kind !== "report") yield* repository.announceAgentsChanged;
      return result;
    },
    Effect.mapError(workspaceError),
    Effect.uninterruptible,
  );

  type Ready = {
    id: string;
    projectId: ProjectId;
    taskId: TaskId;
    sourceVersion: string;
    label: string;
    source: string;
    expires: string;
  };
  // A single atomic release at a time. Waiting for the owner's decision
  // occupies a place, just like running or interrupted work.
  const next = Effect.fn("StandingWorkspaces.next")(function* () {
    const now = yield* workspaceNow;
    const [item] = yield* sql<Ready>`SELECT r.id,r.project_id AS "projectId",r.label,
         r.source_case AS source,r.expires_at AS expires,e.task_id AS "taskId",
         e.source_version AS "sourceVersion"
      FROM aleph_intake e JOIN aleph_standing r ON r.id=e.rule_id
      WHERE e.status='waiting' AND r.state='active' AND (
        r.expires_at<=${now} OR
        (SELECT COUNT(*) FROM aleph_intake siblings JOIN aleph_cases c ON c.id=siblings.case_id
          WHERE siblings.rule_id=r.id AND c.phase NOT IN ('done','cancelled')) < r.parallel
      ) ORDER BY e.seq LIMIT 1`;
    if (!item) return null;
    if (item.expires <= now) {
      yield* stop(item.id, "expired");
      return { changed: true } as const;
    }
    const option = yield* repository.getById({ id: item.taskId });
    const task = Option.getOrNull(option);
    const data = task && sourceData(task);
    if (
      !task ||
      !data ||
      task.projectId !== item.projectId ||
      data.label !== item.label ||
      task.triggerChangedAt !== item.sourceVersion ||
      data.name.length > 160 ||
      task.description.length > 4000
    ) {
      yield* sql`UPDATE aleph_intake SET status='changed' WHERE task_id=${item.taskId}`;
      return { changed: true } as const;
    }
    const source = yield* read({ projectId: item.projectId, id: item.source });
    const id = yield* uuid;
    const input: WorkspaceStart = {
      ...binding(item.projectId, source),
      id,
      name: data.name,
      instructions: task.description,
      files: [],
    };
    // Never recover with an edited method or a newly configured bot. A
    // transaction error rolls back both the native Up task and the receipt.
    const attempt = yield* sql
      .withTransaction(issue(input, { id: item.id, taskId: item.taskId, label: item.label }))
      .pipe(
        Effect.map((receipt) => ({ receipt })),
        Effect.catchIf(planChanged, () => Effect.as(stop(item.id, "stale"), null)),
      );
    if (!attempt) return { changed: true } as const;
    const rows = yield* sql`UPDATE aleph_intake SET case_id=${id},status='started'
      WHERE task_id=${task.id} AND status='waiting' RETURNING seq`;
    if (rows.length !== 1) return yield* changed();
    yield* sql`UPDATE aleph_standing SET state='spent',revision=revision+1 WHERE id=${item.id}
      AND (SELECT COUNT(*) FROM aleph_intake WHERE rule_id=${item.id} AND status='started') >= run_limit`;
    return attempt;
  });
  const drain = drainWorkspaceQueue(
    repository,
    sql`SELECT 1 FROM aleph_intake WHERE status='waiting' LIMIT 1`,
    next,
    publish,
  );
  return { handle, capture, list, drain };
}

// Both finite lists and ongoing requests feed the native task stream. A
// commit emits the next wakeup, so a busy queue yields after a few cases.
export const drainWorkspaceQueue = Effect.fn("Workspaces.drainQueue")(function* <R, E, E2, E3>(
  repository: TaskRepositoryShape,
  pending: Effect.Effect<readonly unknown[], E>,
  next: () => Effect.Effect<{ receipt: R } | { changed: true } | null, E2>,
  publish: (receipt: R) => Effect.Effect<WorkspaceCase, E3>,
) {
  if (!(yield* pending).length) return;
  for (let i = 0; i < 10; i++) {
    const active = yield* Effect.gen(function* () {
      const current = yield* repository.withChangeTransaction(next());
      if (!current) return false;
      if ("receipt" in current) yield* publish(current.receipt);
      else yield* repository.announceAgentsChanged;
      return true;
    }).pipe(Effect.uninterruptible);
    if (!active) break;
  }
});
