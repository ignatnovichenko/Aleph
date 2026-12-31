import { availableParallelism } from "node:os";
import {
  TaskAgentId,
  sameTaskStatus,
  type Task,
  type TaskId,
  type WorkerPreparation,
  type TaskAgentRun,
  type TaskAgentRunId,
  type WorkerTurn,
} from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import * as PartitionedSemaphore from "effect/PartitionedSemaphore";
import * as Queue from "effect/Queue";
import * as Semaphore from "effect/Semaphore";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type { TaskRepositoryShape } from "../persistence/TaskRepository.ts";
import { retryOperational } from "../retryOperational.ts";
import type { TaskChangedInput } from "./TaskAgentService.ts";

// An addressed job may consult just its recipient. The authoritative team
// or case binding is checked by the repository before it creates a run.
export const addressedTask = (id: string) =>
  id.startsWith("aleph-work:") || id.startsWith("aleph-case:") || id.startsWith("aleph-duty:");
export const addressedAgent = (task: Task) => {
  const data = task.metadata;
  return data && typeof data === "object" && "botId" in data && Schema.is(TaskAgentId)(data.botId)
    ? data.botId
    : null;
};

export type Preparation =
  | { readonly kind: "change"; readonly input: TaskChangedInput }
  | { readonly kind: "recover"; readonly input: { readonly task: Task } };

// Only file copies, database reads and creation of a native thread occupy a
// preparation permit. No provider session or human approval holds one. Keep
// a second slot for independent I/O even on a single-core machine, and leave
// CPU headroom on larger machines. Up still admits each actual provider turn.
export const preparationWidth = () => Math.min(8, Math.max(2, availableParallelism() - 1));

/** Keep the original FIFO for each task, including releases and their mode
 * ceilings. Separate tasks can prepare at once. One busy team gets one turn
 * per round when another team or case joins. Every retained event consumes
 * one permit from the bounded queue, even during backoff. */
export const makeTaskPreparations = Effect.fn("TaskAgentService.makePreparations")(function* (
  sql: SqlClient.SqlClient,
  capacity: number,
  observation: TaskRepositoryShape["preparation"],
) {
  const budget = yield* Semaphore.make(capacity);
  const slots = yield* PartitionedSemaphore.make<string>({ permits: preparationWidth() });
  const ready = yield* Queue.unbounded<TaskId>();
  const mail = new Map<TaskId, Preparation[]>();
  const dirty = new Set<TaskId>();
  const wake = yield* Queue.sliding<void>(1);
  const mark = (id: TaskId) => {
    dirty.add(id);
    Queue.offerUnsafe(wake, undefined);
  };
  const observed = new Set<TaskId>();
  const observe = (id: TaskId, phase: WorkerPreparation | null) => {
    if (!observation) return;
    const task = mail.get(id)?.[0]?.input.task;
    const visible =
      phase &&
      task &&
      task.assigneeAgentRunId === null &&
      !task.archivedAt &&
      task.audience === "agent" &&
      sameTaskStatus(task.status, "To Do");
    if (visible) observed.add(id);
    else if (!observed.delete(id)) return;
    observation.set(id, visible ? phase : null);
    mark(id);
  };
  // The existing one-second recovery pass normally loads each task body,
  // worker settings and thread history separately, even to conclude "active".
  // Use one indexed snapshot for intact local first attempts. Any ambiguity,
  // cancellation, lost thread, continuation or missing v2 store takes Up's
  // original full reconciliation path. No second poller or provider probes.
  type Observed = { id: TaskId; runId: TaskAgentRunId; phase: WorkerTurn };
  let last = new Map<TaskId, Observed>();
  const remaining = Effect.fn("TaskPreparations.remaining")(function* (
    runs: readonly TaskAgentRun[],
  ) {
    const ids = runs
      .filter(
        (r) =>
          addressedTask(r.taskId) &&
          r.remoteEnvironmentId === null &&
          r.status === "running" &&
          r.continuesRunId === null,
      )
      .map((r) => r.id);
    const rows: readonly Observed[] = ids.length
      ? yield* sql<Observed>`SELECT
     w.task_id AS id,w.id AS "runId",CASE r.status
       WHEN 'running' THEN 'running' WHEN 'waiting' THEN 'waiting' ELSE 'starting' END AS phase
     FROM json_each(${JSON.stringify(ids)}) batch
     JOIN task_agent_runs w ON w.id=batch.value AND w.completed_at IS NULL AND w.status='running'
     JOIN tasks t ON t.id=w.task_id AND t.assignee_worker_id=w.id AND t.archived_at IS NULL
     JOIN task_agents a ON a.id=w.agent_id AND a.enabled=1 AND a.archived_at IS NULL
     JOIN orchestration_v2_projection_threads th ON th.thread_id=w.thread_id AND th.deleted_at IS NULL
     JOIN orchestration_v2_projection_messages m ON m.message_id='task-agent-message:'||w.id AND m.thread_id=w.thread_id
     JOIN orchestration_v2_projection_runs r ON r.run_id=m.run_id AND r.thread_id=w.thread_id
     WHERE r.status IN ('queued','preparing','starting','running','waiting')
       AND json_extract(r.payload_json,'$.userMessageId')=m.message_id`.pipe(
          Effect.orElseSucceed(() => []),
        )
      : [];
    const current = new Map(rows.map((row) => [row.id, row]));
    for (const [id, value] of current) {
      const before = last.get(id);
      if (before?.runId === value.runId && before.phase === value.phase) continue;
      observation?.setTurn(id, value);
      mark(id);
    }
    for (const id of last.keys())
      if (!current.has(id)) {
        observation?.setTurn(id, null);
        mark(id);
      }
    last = current;
    return runs.filter((run) => current.get(run.taskId)?.runId !== run.id);
  });
  // Coalesce bursts. This is asleep when there are no queue transitions.
  const notify = Effect.forever(
    Effect.gen(function* () {
      yield* Queue.take(wake);
      yield* Effect.sleep("150 millis");
      const ids = [...dirty];
      dirty.clear();
      if (ids.length && observation) yield* observation.announce(ids);
    }),
  );
  const offer = (entry: Preparation) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        yield* restore(budget.take(1));
        const { id } = entry.input.task;
        const pending = mail.get(id);
        if (pending) {
          pending.push(entry);
          return;
        }
        mail.set(id, [entry]);
        observe(id, "queued");
        Queue.offerUnsafe(ready, id);
      }),
    );
  const drain = (process: (entry: Preparation) => Effect.Effect<void, unknown>) => {
    const run = Effect.fnUntraced(function* (id: TaskId) {
      const entries = mail.get(id)!;
      const job = entries[0]!;
      // Task ids are generated as scope:run-or-case:stage-or-attempt.
      const group = id.slice(0, id.lastIndexOf(":"));
      const start = slots
        .withPermit(group)(
          Effect.suspend(() => {
            observe(id, "preparing");
            return process(job);
          }),
        )
        .pipe(Effect.tapCause(() => Effect.sync(() => observe(id, "retrying"))));
      // A transient error retains only the affected task's place, never a
      // preparation slot. Structural cancellation stops the parked service.
      yield* retryOperational(start, { operation: "aleph-task-preparation" }).pipe(
        Effect.ensuring(
          Effect.gen(function* () {
            entries.shift();
            if (entries.length) {
              observe(id, "queued");
              Queue.offerUnsafe(ready, id);
            } else {
              mail.delete(id);
              observe(id, null);
            }
            yield* budget.release(1);
          }),
        ),
      );
    });
    return Effect.forever(
      Queue.take(ready).pipe(Effect.flatMap((id) => Effect.forkChild(run(id)))),
    );
  };
  return { offer, drain, notify, remaining };
});
