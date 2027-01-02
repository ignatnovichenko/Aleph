import { CODEX_CLOUD_MANAGED_MODEL } from "@t3tools/contracts/providerInstance";
import type { Task, TaskAgent, TaskAgentRun, TaskId } from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import * as Clock from "effect/Clock";
import * as Option from "effect/Option";
import type * as SqlClient from "effect/sql/SqlClient";
import type { TaskRepositoryShape } from "../persistence/TaskRepository.ts";
import type { TaskAgentServiceShape } from "./TaskAgentService.ts";
import { workPaused } from "../../../../apps/server/src/agentPause.ts";
import { workspaceRunAllowed } from "../workspaces/WorkspaceGuard.ts";
import { agentRunModes } from "./runModes.ts";
import {
  dutyTask,
  dutyNow,
  invalidDuty,
  makeDutyStore,
  noteOf,
  assignmentOf,
  type DutyAdmission,
  type DutyRow,
} from "./Duty.ts";

export function makeDutyRuntime(
  sql: SqlClient.SqlClient,
  repository: TaskRepositoryShape,
  agents: Pick<TaskAgentServiceShape, "scheduleTaskChanged"> & {
    stopRun: (input: {
      id: TaskAgentRun["id"];
    }) => Effect.Effect<Option.Option<TaskAgentRun>, ReturnType<typeof invalidDuty>>;
  },
  uuid: Effect.Effect<string>,
  settingsPath?: string,
) {
  const store = makeDutyStore(sql, repository, uuid, settingsPath);
  const retryAt = new Map<TaskId, number>();
  const hold = Effect.fn("Duty.hold")(function* (row: DutyRow, reason: string) {
    yield* sql`UPDATE aleph_duty SET phase='held',reason=${reason},updated=${yield* dutyNow},revision=revision+1
    WHERE task_id=${row.task_id} AND phase='queued' AND revision=${row.revision}`.pipe(
      Effect.tap(() => repository.preparation?.announce([row.task_id]) ?? Effect.void),
    );
  });
  const admit = Effect.fn("Duty.admit")(function* (task: Task, agent: TaskAgent) {
    if (!dutyTask(task.id) && !task.id.startsWith("aleph-case:")) return null;
    const [row] = yield* sql<DutyRow>`SELECT * FROM aleph_duty WHERE task_id=${task.id}`;
    if (!row) return dutyTask(task.id) ? ("wait" as const) : null;
    if (row.phase !== "queued" || row.worker !== agent.id || row.project_id !== task.projectId)
      return "wait" as const;
    if (
      row.worker_version !== agent.updatedAt ||
      row.task_version !== task.updatedAt ||
      agent.runOn !== null
    ) {
      yield* hold(row, "changed");
      return "wait" as const;
    }
    const a = assignmentOf(row);
    if (
      agent.config.modelSelection.model === CODEX_CLOUD_MANAGED_MODEL &&
      (a.app !== "none" || a.supervised)
    ) {
      yield* hold(row, "unavailable");
      return "wait" as const;
    }
    if (a.app === "none") return { row } as DutyAdmission;
    const pool = store.pool();
    if (!pool || !pool.capacity().max) {
      yield* hold(row, "unavailable");
      return "wait" as const;
    }
    if (row.previous_thread && !pool.has(row.previous_thread)) {
      yield* hold(row, "lost");
      return "wait" as const;
    }
    const lease = yield* Effect.acquireRelease(
      Effect.sync(() => pool.reserve(row.previous_thread)),
      (lease) => Effect.sync(() => lease?.release()),
    );
    if (!lease) return "wait" as const;
    return { row, lease } as DutyAdmission;
  });
  const bind = Effect.fn("Duty.bind")(function* (
    duty: DutyAdmission,
    run: TaskAgentRun,
    name: string,
  ) {
    const { row, lease } = duty;
    const a = assignmentOf(row);
    const [current] = yield* sql`SELECT 1 FROM aleph_duty WHERE task_id=${row.task_id}
      AND run_id=${run.id} AND phase='active' AND thread=${run.threadId}`;
    if (!current) return false;
    if (a.app !== "none") {
      if (!lease) return false;
      const app = a.app;
      yield* Effect.tryPromise({
        try: () =>
          lease.open({
            thread: run.threadId,
            name: name.slice(0, 80).trim(),
            taskId: row.task_id,
            app,
            previous: row.previous_thread,
            agentId: run.agentId,
            supervised: a.supervised,
          }),
        catch: () =>
          invalidDuty(
            "Unable to start the assigned display. Check installed applications and memory.",
          ),
      });
    }
    return true;
  });
  const end = Effect.fn("Duty.end")(function* (row: DutyRow, run: TaskAgentRun) {
    const pool = store.pool();
    const a = assignmentOf(row);
    const note = noteOf(row);
    const task = Option.getOrNull(yield* repository.getById({ id: row.task_id }));
    if (!task) return;
    // A compared draft is the deliverable. Only ordinary handover notes use the short summary.
    const comparison = row.request_key.startsWith("variants-");
    const [summary] = yield* sql<{
      plan: string | null;
      answer: string | null;
      unsafe: number;
      started: number;
    }>`SELECT
      (SELECT substr(group_concat(summary,char(10)),1,3500) FROM (
        SELECT json_extract(s.value,'$.status')||': '||json_extract(s.value,'$.text') AS summary
        FROM (SELECT payload_json FROM orchestration_v2_projection_plans
          WHERE thread_id=${run.threadId} AND kind='todo_list' AND status!='superseded'
          ORDER BY rowid DESC LIMIT 1) p,json_each(p.payload_json,'$.steps') s
      )) AS plan,
      (SELECT substr(json_extract(m.payload_json,'$.text'),1,${comparison ? 64000 : 4000}) FROM orchestration_v2_projection_messages m
       WHERE m.thread_id=${run.threadId} AND role='assistant' ORDER BY created_at DESC LIMIT 1) AS answer,
      EXISTS(SELECT 1 FROM orchestration_v2_projection_messages m WHERE m.thread_id=${run.threadId} AND role='user') AS started,
      EXISTS(SELECT 1 FROM orchestration_v2_projection_turn_items i WHERE thread_id=${run.threadId}
        AND i.type NOT IN ('user_message','assistant_message','reasoning','proposed_plan','todo_list',
        'system_notice','error','checkpoint','file_search','web_search','compaction')
        AND NOT(i.type='dynamic_tool' AND coalesce(json_extract(i.payload_json,'$.toolName'),'')='bot_work_checkpoint')
        ) AS unsafe`;
    const answer = task.output?.trim();
    const output = (comparison ? answer : answer?.slice(0, 4000)) || summary?.answer || "";
    const plan = summary?.plan || "";
    const lost = a.app !== "none" && !pool?.has(run.threadId);
    // A worker cannot clear a side-effect warning by asserting success.
    // Unknown tools and missing display evidence always require a person.
    const touched = pool?.touched(run.threadId) ?? false;
    // A disconnected observer cannot tell whether the job is still running in Cloud.
    const uncertain =
      note?.effect === "pending" ||
      note?.effect === "unknown" ||
      (run.modelSelection.model === CODEX_CLOUD_MANAGED_MODEL && run.status !== "completed");
    const risk =
      !!summary?.unsafe || touched || lost || uncertain || note?.effect === "confirmed" || !summary;
    const completed =
      row.phase === "active" &&
      run.status === "completed" &&
      !uncertain &&
      ["done", "to verify", "verified", "complete", "completed"].includes(
        task.status.trim().toLowerCase(),
      );
    const reason = completed
      ? "done"
      : row.phase === "stopping"
        ? "stopped"
        : uncertain
          ? "uncertain"
          : lost
            ? "lost"
            : run.status === "completed"
              ? "review"
              : run.status;
    if (!completed && pool?.has(run.threadId))
      yield* Effect.promise(() => pool.pause(run.threadId).catch(() => undefined));
    const [held] =
      yield* sql<DutyRow>`UPDATE aleph_duty SET phase=${completed ? "complete" : "held"},
      reason=${reason},revision=revision+1,updated=${yield* dutyNow},risk=${!completed && risk ? 1 : 0},output=${output},plan=${plan}
      WHERE task_id=${row.task_id} AND phase=${row.phase} AND revision=${row.revision} AND run_id=${run.id}
      RETURNING *`;
    if (!held) return;
    if (completed) {
      if (repository.preparation) yield* repository.preparation.announce([row.task_id]);
      pool?.finish(run.threadId);
      return;
    }
    // No unattended retries after an operator stop, blocked turn, tool use,
    // a changed task or role, loss of a display, or a previous failover.
    if (
      !workPaused(settingsPath) &&
      !row.workspace &&
      row.phase === "active" &&
      a.automatic &&
      a.backup &&
      !risk &&
      !row.previous &&
      !task.archivedAt &&
      (run.status === "failed" || run.status === "interrupted") &&
      !["done", "cancelled", "canceled", "needs you", "blocked"].includes(
        task.status.toLowerCase(),
      ) &&
      (summary?.started === 0 || note?.effect === "none" || !summary?.answer)
    ) {
      const to = a.backup;
      yield* repository
        .withChangeTransaction(
          store.handover(held, to, false, "", note?.next || a.instructions, true),
        )
        .pipe(Effect.catch(() => Effect.void));
    }
    if (repository.preparation) yield* repository.preparation.announce([row.task_id]);
  });
  const inspect = Effect.fn("Duty.inspect")(function* (row: DutyRow) {
    const id = row.run_id;
    if (!id) return;
    const run = Option.getOrNull(yield* repository.getAgentRunById({ id }));
    if (!run) return;
    if (run.completedAt !== null) yield* end(row, run);
    else if (row.phase === "stopping") yield* agents.stopRun({ id });
  });

  // Piggyback on Up's existing reconciliation tick. Only changed terminal
  // rows require projections. No background model calls or per-agent timers.
  const tick = Effect.gen(function* () {
    // Closing a case invalidates both parked and pending work. Do not
    // give a cancelled stage to a worker just because a screen freed up.
    const orphaned = yield* sql<DutyRow>`SELECT d.* FROM aleph_duty d
      LEFT JOIN aleph_cases c ON c.id=d.request_key AND c.project_id=d.project_id
      WHERE d.workspace=1 AND d.phase IN ('queued','active','held','stopping')
      AND (c.phase IS NULL OR c.phase IN ('cancelled','changed','done') OR (
        d.task_id!=c.task_id AND NOT EXISTS (
          SELECT 1 FROM json_each(c.header_json,'$.groupTaskIds') g WHERE g.value=d.task_id
        ) AND NOT EXISTS (
          SELECT 1 FROM aleph_parked_work p WHERE p.task_id=d.task_id AND p.resume=0
        )
      )) AND d.phase!='stopping' LIMIT 32`;
    for (const row of orphaned) {
      const stop = !!row.run_id && row.phase === "active";
      if (row.phase === "stopping") continue;
      const changed =
        yield* sql`UPDATE aleph_duty SET phase=${stop ? "stopping" : "closed"}, reason='case_end',
          updated=${yield* dutyNow}, revision=revision+1 WHERE task_id=${row.task_id} AND revision=${row.revision} RETURNING task_id`;
      if (changed.length && !stop) {
        const thread = row.thread ?? row.previous_thread;
        if (thread) store.pool()?.finish(thread);
      }
    }
    const terminal =
      yield* sql<DutyRow>`SELECT d.* FROM aleph_duty d JOIN task_agent_runs r ON r.id=d.run_id
      WHERE d.phase IN ('queued','active','stopping') AND (r.completed_at IS NOT NULL OR d.phase='stopping') LIMIT 40`;
    for (const row of terminal)
      yield* inspect(row).pipe(
        Effect.catch(() =>
          Effect.logWarning("Could not reconcile a staff assignment", { taskId: row.task_id }),
        ),
      );
    if (workPaused(settingsPath)) return;
    const pool = store.pool();
    const capacity = pool?.capacity();
    let remaining = capacity?.remaining ?? 0;
    // A long wait for GUI resources must not block screen-free work, nor
    // the transfer of an already allocated desktop.
    const waiting = yield* sql<DutyRow>`SELECT * FROM aleph_duty
       WHERE phase IN ('queued','active','stopping') AND phase='queued'
       AND NOT EXISTS (SELECT 1 FROM aleph_parked_work p WHERE p.task_id=aleph_duty.task_id AND p.resume=0)
       AND (workspace=0 OR NOT EXISTS(
         SELECT 1 FROM aleph_task_input_changes x WHERE x.task_id=aleph_duty.task_id
       )) AND (
         ${remaining > 0 || !capacity?.max ? 1 : 0} OR previous_thread IS NOT NULL OR json_extract(assignment,'$.app')='none'
       ) ORDER BY priority DESC,seq ASC LIMIT 128`;
    if (!waiting.length) {
      retryAt.clear();
      return;
    }
    const now = yield* Clock.currentTimeMillis;
    for (const [id, expires] of retryAt) if (expires < now) retryAt.delete(id);
    for (const row of waiting) {
      if (retryAt.has(row.task_id)) continue;
      const a = assignmentOf(row);
      if (a.app !== "none" && !row.previous_thread && remaining <= 0 && capacity?.max) continue;
      const worker = yield* store.localWorker(row.project_id, a.worker);
      const task = Option.getOrNull(yield* repository.getById({ id: row.task_id }));
      if (
        !worker ||
        !task ||
        task.updatedAt !== row.task_version ||
        task.archivedAt ||
        task.status !== "To Do" ||
        (row.workspace && !(yield* workspaceRunAllowed(sql, task.id, row.worker, false)))
      ) {
        // A revocable input hold is not a failed handover. Let the next
        // normal queue tick resume it after the owner has decided.
        if (
          row.workspace &&
          (yield* sql`SELECT 1 FROM aleph_task_input_changes x
          WHERE x.task_id=${row.task_id} LIMIT 1`).length
        )
          continue;
        yield* hold(row, "changed");
        continue;
      }

      if (a.app !== "none" && !row.previous_thread) remaining--;
      retryAt.set(task.id, now + 5000);
      yield* agents.scheduleTaskChanged({
        task,
        reason: "created",
        startCeiling: agentRunModes(worker.config),
      });
    }
  }).pipe(
    Effect.catch(() => Effect.logWarning("Staff dispatch is paused until the next recovery pass.")),
  );
  return { admit, bind, tick };
}
