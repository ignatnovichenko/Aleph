import type { AuthSessionId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  BatchPlan,
  type BatchPilot,
  type BatchSummary,
  type BatchReport,
  type WorkspaceBatchRequest,
  type WorkspaceBatchResponse,
  type WorkspaceCase,
  type WorkspaceStart,
  type BatchRow,
} from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { workPaused } from "../../../../apps/server/src/agentPause.ts";
import type { TaskRepositoryShape } from "../persistence/TaskRepository.ts";
import {
  changed,
  workspaceError,
  workspaceNow,
  type makeWorkspaceLibrary,
} from "./WorkspaceLibrary.ts";
import { drainWorkspaceQueue, planChanged } from "./StandingWorkspaces.ts";
import { workspaceProof } from "./WorkspaceProof.ts";

const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const decodePlan = Schema.decodeUnknownEffect(Schema.fromJsonString(BatchPlan));
type SummaryRow = Omit<BatchSummary, "state"> & {
  state: "active" | "stopped" | "paused" | "stale";
  approved: number;
  samples: number;
};
type Entry = Omit<BatchReport["entries"][number], "pilot" | "excerpt"> & {
  pilot: number;
  revision: number | null;
  excerpt: string | null;
};
function request(projectId: ProjectId, id: string, plan: BatchPlan, row: BatchRow): WorkspaceStart {
  return {
    ...plan,
    projectId,
    id,
    ...row,
    files: [],
    assignments: plan.assignments.map((grant) => ({ ...grant, files: [] })),
  };
}

export function previewRows(rows: readonly BatchRow[], pilot: number, known: ReadonlySet<string>) {
  const seen = new Set(known);
  const selected: number[] = [];
  const duplicate: number[] = [];
  const entries = rows.map((row, i) => {
    const line = i + 1;
    const fingerprint = rowProof(row);
    const repeated = seen.has(fingerprint);
    const sample = !repeated && selected.length < pilot;
    if (repeated) duplicate.push(line);
    if (sample) selected.push(line);
    seen.add(fingerprint);
    return {
      line,
      fingerprint,
      name: row.name,
      instructions: repeated ? null : row.instructions,
      pilot: sample ? 1 : 0,
      status: repeated ? "duplicate" : "waiting",
    };
  });
  return { entries, selected, duplicate };
}
const rowProof = (row: BatchRow) =>
  workspaceProof([
    row.name.normalize("NFC").trim().toLowerCase(),
    row.instructions.normalize("NFC").trim(),
  ]);

export function makeWorkspaceBatch<R, E, E2>(
  sql: SqlClient.SqlClient,
  repository: TaskRepositoryShape,
  uuid: Effect.Effect<string>,
  library: ReturnType<typeof makeWorkspaceLibrary>,
  issue: (input: WorkspaceStart) => Effect.Effect<R, E>,
  publish: (receipt: R) => Effect.Effect<WorkspaceCase, E2>,
  path: string | undefined,
) {
  const list = Effect.fn("WorkspaceBatch.list")(function* (projectId: ProjectId, id?: string) {
    const rows =
      yield* sql<SummaryRow>`SELECT b.id,b.method_id AS methodId,b.version,b.name,b.created_at AS created,
      b.revision,b.parallel,b.pilot,b.assignments,b.state,(b.approved_at IS NOT NULL) AS approved,
      COUNT(*) AS total,
      SUM(e.status='waiting') AS waiting,
      COUNT(CASE WHEN c.phase IN ('running','review','changed') THEN 1 END) AS active,
      COUNT(CASE WHEN c.phase='review' THEN 1 END) AS review,
      COUNT(CASE WHEN c.phase='done' THEN 1 END) AS done,
      COUNT(CASE WHEN e.status IN ('duplicate','excluded') OR c.phase='cancelled' THEN 1 END) AS skipped,
      COUNT(CASE WHEN e.pilot=1 AND (e.status='waiting' OR c.phase IN ('running','review','changed')) THEN 1 END) AS samples
      FROM aleph_batches b JOIN aleph_batch_entries e ON e.batch_id=b.id
      LEFT JOIN aleph_cases c ON c.id=e.case_id AND c.project_id=b.project_id
      WHERE b.project_id=${projectId} AND (${id ?? null} IS NULL OR b.id=${id ?? null})
      GROUP BY b.id ORDER BY b.created_at DESC,b.id`;
    return rows.map(({ samples, approved, state, ...row }): BatchSummary => ({
      ...row,
      state:
        state === "stopped" || state === "stale"
          ? state
          : !row.waiting && !row.active
            ? "finished"
            : !approved && !samples && !row.done && row.waiting
              ? "incomplete"
              : state === "paused"
                ? "paused"
                : approved
                  ? "running"
                  : !samples && row.done && row.waiting
                    ? "confirm"
                    : "pilot",
    }));
  });
  const report = Effect.fn("WorkspaceBatch.report")(function* (
    { id, projectId }: WorkspaceBatchRequest,
    session: AuthSessionId,
  ) {
    const [summary] = yield* list(projectId, id);
    if (!summary) return yield* changed();
    const rows = yield* sql<Entry>`SELECT e.line,e.name,e.pilot,e.case_id AS caseId,c.revision,
      CASE WHEN c.phase!='cancelled' AND EXISTS(SELECT 1 FROM aleph_input_changes x WHERE x.case_id=c.id)
        THEN 'inputs' ELSE coalesce(c.phase,e.status) END AS status,
      CASE WHEN c.phase='running' THEN (
        SELECT t.task_id FROM aleph_case_tasks t LEFT JOIN aleph_duty d ON d.task_id=t.task_id
          WHERE t.case_id=c.id AND
          (t.task_id=c.task_id OR t.task_id IN (SELECT value FROM json_each(c.header_json,'$.groupTaskIds')))
          AND (d.phase='held' OR (SELECT r.status FROM task_agent_runs r WHERE r.task_id=t.task_id ORDER BY r.started_at DESC,r.id LIMIT 1)
            IN ('failed','stopped','interrupted')) ORDER BY t.task_id LIMIT 1
      ) END AS exceptionTask,
      CASE WHEN e.pilot=1 AND c.phase IN ('done','review')
        AND NOT EXISTS(SELECT 1 FROM aleph_input_changes x WHERE x.case_id=c.id) THEN
        substr(coalesce(json_extract(c.snapshot_json,'$.ownerReview.text'),
          CASE WHEN c.phase='done' THEN json_extract(c.snapshot_json,'$.history[#-1].result')
          ELSE json_extract(c.snapshot_json,'$.pending.result') END),1,1500)
      END AS excerpt
      FROM aleph_batch_entries e LEFT JOIN aleph_cases c ON c.id=e.case_id AND c.project_id=${projectId}
      WHERE e.batch_id=${id} ORDER BY e.line`;
    const proof = workspaceProof([
      session,
      projectId,
      id,
      summary.revision,
      rows.map((r) => [
        r.line,
        r.caseId,
        r.pilot ? r.revision : null,
        r.pilot && r.status === "inputs",
      ]),
    ]);
    return {
      summary,
      paused: workPaused(path),
      proof,
      entries: rows.map(({ pilot, revision: _version, excerpt, ...entry }) => ({
        ...entry,
        status: entry.exceptionTask ? ("failed" as const) : entry.status,
        pilot: !!pilot,
        ...(excerpt ? { excerpt } : {}),
      })),
    } satisfies BatchReport;
  });
  // A new plan always needs a new sample. The recovery path cannot
  // reissue an existing case, even after the owner stopped its handoffs.
  const unstarted = Effect.fn("WorkspaceBatch.unstarted")(function* (
    projectId: ProjectId,
    { id, revision }: NonNullable<BatchPilot["recovery"]>,
    methodId?: string,
  ) {
    const [current] = yield* list(projectId, id);
    if (
      !current ||
      (methodId && current.methodId !== methodId) ||
      current.revision !== revision ||
      !current.waiting ||
      (current.state !== "stale" && current.state !== "incomplete")
    )
      return yield* changed();
    return yield* sql<BatchRow>`SELECT name,instructions FROM aleph_batch_entries
      WHERE batch_id=${id} AND status='waiting' AND case_id IS NULL ORDER BY line`;
  });
  const preview = Effect.fn("WorkspaceBatch.preview")(function* (
    id: string,
    projectId: ProjectId,
    pilot: BatchPilot,
    session: AuthSessionId,
  ) {
    if (
      (!pilot.recovery && pilot.rows.length < 2) ||
      pilot.pilot > Math.max(1, pilot.rows.length - 1) ||
      pilot.rows.some(
        (r) => /[\u0000-\u001f]/u.test(r.name) || r.instructions.includes("\u0000"),
      ) ||
      (yield* encode(pilot.rows)).length > 1_000_000
    )
      return yield* changed();
    if (pilot.recovery) {
      const expected = yield* unstarted(projectId, pilot.recovery, pilot.plan.methodId);
      if (
        expected.length !== pilot.rows.length ||
        expected.some(
          (r, i) =>
            r.name !== pilot.rows[i]?.name || r.instructions !== pilot.rows[i]?.instructions,
        )
      )
        return yield* changed();
    }
    const stages = yield* library.plan(request(projectId, id, pilot.plan, pilot.rows[0]!), []);
    const current = stages[0]?.path[0];
    if (!current) return yield* changed();
    const keys = yield* encode(pilot.rows.map(rowProof));
    const known = yield* sql<{
      fingerprint: string;
    }>`SELECT DISTINCT e.fingerprint FROM aleph_batch_entries e
      JOIN aleph_batches b ON e.batch_id=b.id
      WHERE b.project_id=${projectId} AND b.method_id=${current.id} AND b.version=${current.version}
        AND e.fingerprint IN (SELECT value FROM json_each(${keys}))
        AND e.status IN ('waiting','started') AND e.batch_id<>${pilot.recovery?.id ?? ""}`;
    const { entries, selected, duplicate } = previewRows(
      pilot.rows,
      pilot.pilot,
      new Set(known.map((r) => r.fingerprint)),
    );
    const proof = workspaceProof([session, projectId, id, pilot, duplicate]);
    return {
      preview: { selected, duplicate, proof, paused: workPaused(path) },
      entries,
      current,
      assignments: stages.reduce((n, s) => n + 1 + (s.specialists?.length ?? 0), 0),
    };
  });
  const stop = Effect.fn("WorkspaceBatch.stop")(function* (id: string, state: "stale" | "stopped") {
    yield* sql`UPDATE aleph_batches SET state=${state},revision=revision+1 WHERE id=${id}`;
    if (state === "stopped")
      yield* sql`UPDATE aleph_batch_entries SET status='excluded',instructions=NULL
        WHERE batch_id=${id} AND status='waiting'`;
  });
  const change = Effect.fn("WorkspaceBatch.change")(function* (
    input: WorkspaceBatchRequest,
    session: AuthSessionId,
  ) {
    const { projectId, id, command } = input;
    if (
      command.kind === "row" ||
      command.kind === "recover" ||
      command.kind === "preview" ||
      command.kind === "report"
    )
      return;
    if (command.kind === "launch") {
      const [old] = yield* sql<{ proof: string }>`SELECT launch_proof AS proof FROM aleph_batches
        WHERE id=${id} AND project_id=${projectId}`;
      if (old) {
        if (old.proof !== command.proof) return yield* changed();
        return;
      }
      const { pilot } = command;
      const view = yield* preview(id, projectId, pilot, session);
      if (view.preview.proof !== command.proof || !view.preview.selected.length || workPaused(path))
        return yield* changed();
      if (pilot.recovery) yield* stop(pilot.recovery.id, "stopped");
      const plan = yield* encode(pilot.plan);
      const at = yield* workspaceNow;
      yield* sql`INSERT INTO aleph_batches(id,project_id,method_id,version,name,created_at,pilot,parallel,assignments,plan_json,launch_proof)
        VALUES(${id},${projectId},${view.current.id},${view.current.version},${pilot.name},${at},
          ${view.preview.selected.length},${pilot.parallel},${view.assignments},${plan},${command.proof})`;
      const rows = yield* encode(view.entries);
      yield* sql`INSERT INTO aleph_batch_entries(batch_id,line,name,instructions,fingerprint,pilot,status)
        SELECT ${id},json_extract(value,'$.line'),json_extract(value,'$.name'),json_extract(value,'$.instructions'),
          json_extract(value,'$.fingerprint'),json_extract(value,'$.pilot'),json_extract(value,'$.status')
        FROM json_each(${rows})`;
      return;
    }
    const before = yield* report(input, session);
    const { summary } = before;
    if (
      summary.revision !== command.revision ||
      !summary.waiting ||
      ["finished", "stopped"].includes(summary.state)
    )
      return yield* changed();
    if (command.kind === "stop") return yield* stop(id, "stopped");
    if (summary.state === "stale" || summary.state === "incomplete") return yield* changed();
    const approve = command.kind === "approve";
    if (
      approve &&
      (command.proof !== before.proof ||
        before.entries.some((e) => e.pilot && e.status === "inputs"))
    )
      return yield* changed();
    if (approve || command.kind === "resume") {
      if ((approve ? summary.state !== "confirm" : summary.state !== "paused") || workPaused(path))
        return yield* changed();
      const [row] = yield* sql<{
        plan: string;
      }>`SELECT plan_json AS plan FROM aleph_batches WHERE id=${id}`;
      if (!row) return yield* changed();
      const plan = yield* decodePlan(row.plan);
      const valid = yield* library
        .plan(request(projectId, id, plan, { name: summary.name, instructions: "" }), [])
        .pipe(Effect.catchIf(planChanged, () => Effect.succeed(null)));
      if (!valid) return yield* stop(id, "stale");
    }
    if (command.kind === "approve" || command.kind === "exclude") {
      if (
        command.proof !== before.proof ||
        (!approve && !command.exclude.length) ||
        (approve && command.exclude.length >= summary.waiting)
      )
        return yield* changed();
      const lines = yield* encode(command.exclude);
      const changedRows =
        yield* sql`UPDATE aleph_batch_entries SET status='excluded',instructions=NULL
        WHERE batch_id=${id} AND status='waiting' AND pilot=0
        AND line IN (SELECT value FROM json_each(${lines})) RETURNING line`;
      if (changedRows.length !== command.exclude.length) return yield* changed();
      if (approve) {
        const at = yield* workspaceNow;
        yield* sql`UPDATE aleph_batches SET approved_at=${at} WHERE id=${id} AND approved_at IS NULL`;
      }
    } else {
      if ((command.kind === "resume") !== (summary.state === "paused")) return yield* changed();
      yield* sql`UPDATE aleph_batches SET state=${command.kind === "pause" ? "paused" : "active"} WHERE id=${id}`;
    }
    yield* sql`UPDATE aleph_batches SET revision=revision+1 WHERE id=${id}`;
  });
  const handle = Effect.fn("WorkspaceBatch.handle")(
    function* (input: WorkspaceBatchRequest, session: AuthSessionId) {
      const { command, id, projectId } = input;
      if (command.kind === "recover") {
        const rows = yield* sql.withTransaction(
          unstarted(projectId, { id, revision: command.revision }),
        );
        return { unstarted: rows } satisfies WorkspaceBatchResponse;
      }
      if (command.kind === "row") {
        const [row] = yield* sql<BatchRow>`SELECT e.name,e.instructions FROM aleph_batch_entries e
        JOIN aleph_batches b ON e.batch_id=b.id WHERE b.id=${id} AND b.project_id=${projectId}
        AND e.line=${command.line} AND e.status='waiting'`;
        if (!row) return yield* changed();
        return { row } satisfies WorkspaceBatchResponse;
      }
      if (command.kind === "preview") {
        const view = yield* preview(id, projectId, command.pilot, session);
        return { preview: view.preview } satisfies WorkspaceBatchResponse;
      }
      const after = yield* repository.withChangeTransaction(
        change(input, session).pipe(Effect.andThen(report(input, session))),
      );
      if (command.kind !== "report") yield* repository.announceAgentsChanged;
      return { report: after } satisfies WorkspaceBatchResponse;
    },
    Effect.mapError(workspaceError),
    Effect.uninterruptible,
  );

  const next = Effect.fn("WorkspaceBatch.next")(function* () {
    if (workPaused(path)) return null;
    const [item] = yield* sql<{
      id: string;
      projectId: ProjectId;
      plan: string;
      line: number;
      name: string;
      instructions: string;
    }>`SELECT b.id,b.project_id AS projectId,b.plan_json AS plan,e.line,e.name,e.instructions
      FROM aleph_batches b JOIN aleph_batch_entries e ON e.batch_id=b.id
      WHERE b.state='active' AND e.status='waiting' AND (e.pilot=1 OR b.approved_at IS NOT NULL)
        AND (SELECT COUNT(*) FROM aleph_batch_entries sibling JOIN aleph_cases c ON sibling.case_id=c.id
          WHERE sibling.batch_id=b.id AND c.phase NOT IN ('done','cancelled')) < b.parallel
      ORDER BY b.created_at,b.id,e.line LIMIT 1`;
    if (!item) return null;
    const plan = yield* decodePlan(item.plan);
    const id = yield* uuid;
    const input = request(item.projectId, id, plan, {
      name: item.name,
      instructions: item.instructions,
    });
    const result = yield* sql.withTransaction(issue(input)).pipe(
      Effect.map((receipt) => ({ receipt })),
      Effect.catchIf(planChanged, () => Effect.as(stop(item.id, "stale"), null)),
    );
    if (!result) return { changed: true } as const;
    const written =
      yield* sql`UPDATE aleph_batch_entries SET case_id=${id},status='started',instructions=NULL
      WHERE batch_id=${item.id} AND line=${item.line} AND status='waiting' RETURNING line`;
    if (written.length !== 1) return yield* changed();
    yield* sql`UPDATE aleph_batches SET revision=revision+1 WHERE id=${item.id}`;
    return result;
  });
  const drain = drainWorkspaceQueue(
    repository,
    sql`SELECT 1 FROM aleph_batch_entries e JOIN aleph_batches b ON b.id=e.batch_id
      WHERE e.status='waiting' AND b.state='active' AND (e.pilot=1 OR b.approved_at IS NOT NULL) LIMIT 1`,
    next,
    publish,
  );
  return { list, handle, drain };
}
