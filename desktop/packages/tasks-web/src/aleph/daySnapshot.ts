import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { hashTelemetryId as fingerprint } from "@t3tools/shared/telemetryId";
import {
  type DirectionTask,
  type LeadDirection,
  type LeadScope,
  LEGACY_TASK_STATUSES,
  TASK_STATUSES,
  sameTaskStatus,
} from "@t3tools/tasks-contracts/v1";
import * as Schema from "effect/Schema";
import { type sortedDirections, mayHaveResult } from "./directionState.ts";

// Local comparison only. Reuse the shared pure SHA-256 helper; no telemetry is
// sent. Neither the storage key nor rows contain host/session IDs, task text,
// chat, instructions, or even a user-defined status string.
export const Checkpoint = Schema.NullOr(
  Schema.Struct({
    at: Schema.String,
    rows: Schema.Record(
      Schema.String,
      Schema.Struct({ stamp: Schema.String, status: Schema.String }),
    ),
  }),
);
export type Checkpoint = typeof Checkpoint.Type;

export function checkpointKey(environmentId: EnvironmentId, sessionId: string, scope: LeadScope) {
  return (
    "aleph:day:v1:" +
    fingerprint(
      JSON.stringify([
        environmentId,
        sessionId,
        scope.projectId,
        scope.agentId,
        scope.leadRevision,
      ]),
    )
  );
}

const statusKeys = new Map(
  [...TASK_STATUSES, ...LEGACY_TASK_STATUSES].map((s) => [s.toLowerCase(), fingerprint(s)]),
);
const knownStatus = new Map([...statusKeys].map(([label, key]) => [key, label]));

type Lane = "decision" | "issue" | "review" | "change";
interface Observation {
  readonly direction: LeadDirection;
  readonly task?: DirectionTask;
  readonly leadResult?: boolean;
  readonly instruction?: string;
  readonly unavailable?: number;
  readonly sourcesChanged?: number;
  readonly lane: Lane;
}

export interface DayRow extends Observation {
  readonly key: string;
  readonly changed: "new" | "updated" | null;
  readonly previousStatus: string | undefined;
}

function taskLane(status: string): Lane {
  return status === "decision" || status === "issue" || status === "review" ? status : "change";
}

// Preserve links from directions a person has taken back, but don't count a
// task twice when another direction links to a member's assigned task.
function observe(directions: ReturnType<typeof sortedDirections>) {
  const observations = new Map<string, Observation>();
  for (const { direction, review, run } of directions) {
    const unavailable =
      review.rows.filter(({ task }) => !task).length +
      (run?.rows.filter(({ status }) => status === "missing").length ?? 0);
    const due = Date.parse(direction.brief.deadline ?? "");
    const open = run
      ? run.done !== run.rows.length
      : !review.rows.length || review.closed !== review.rows.length;
    const atRisk = open && Number.isFinite(due) && due - Date.now() < 86_400_000;
    observations.set("brief:" + direction.id, {
      lane:
        direction.inputHold ||
        direction.proposed ||
        run?.run.budgetHold ||
        run?.run.queuePausedAt ||
        (run?.run.accepted && review.changed)
          ? "decision"
          : run?.stale || unavailable || atRisk
            ? "issue"
            : "change",
      direction,
      sourcesChanged: Math.max(review.changed, direction.inputHold?.tasks.length ?? 0),
      unavailable,
    });
    for (const { task, status } of review.rows) {
      if (!task || observations.has("task:" + task.id)) continue;
      observations.set("task:" + task.id, { direction, task, lane: taskLane(status) });
    }
    for (const { task, status, entry, leader, delivered } of run?.rows ?? []) {
      if (!task) continue;
      observations.set("task:" + task.id, {
        direction,
        task,
        lane: delivered && !run?.issues && !run?.run.accepted ? "change" : taskLane(status),
        instruction: entry.instruction,
        leadResult: leader && !run?.stale && mayHaveResult(task),
      });
    }
  }
  return observations;
}

export function daySnapshot(
  directions: ReturnType<typeof sortedDirections>,
  key: string,
  previous: Checkpoint,
) {
  const rows: Record<string, { stamp: string; status: string }> = {};
  const lanes: Record<Lane, DayRow[]> = { decision: [], issue: [], review: [], change: [] };
  let updates = 0;
  let tasks = 0;
  let markedDone = false;
  for (const [subject, entry] of observe(directions)) {
    const { task, direction, lane } = entry;
    if (task) {
      tasks++;
      if (sameTaskStatus(task.status, "Done")) markedDone = true;
    }
    const record = fingerprint(key + subject);
    const status = task
      ? (statusKeys.get(task.status.trim().replace(/\s+/g, " ").toLowerCase()) ?? "")
      : "";
    const stamp = fingerprint(
      JSON.stringify(
        task
          ? [
              record,
              task.updatedAt,
              task.assigneeAgentRunId,
              task.latestRunStatus,
              task.latestStop?.runId,
              task.status,
              task.priority,
            ]
          : [
              record,
              direction.version,
              direction.assigned,
              direction.run?.id,
              direction.run?.phase,
              direction.run?.queueRevision,
              direction.run?.budgetHold,
              entry.sourcesChanged,
              direction.run?.accepted?.at,
              entry.unavailable,
            ],
      ),
    );
    rows[record] = { stamp, status };
    const before = previous?.rows[record];
    const changed = !previous || before?.stamp === stamp ? null : before ? "updated" : "new";
    if (changed) updates++;
    // A read mark only clears change notices. It never dismisses a question,
    // a stopped run, or a request to check a result.
    if (lane === "change" && !changed && (previous || !entry.leadResult)) continue;
    lanes[lane].push({
      ...entry,
      key: record,
      changed,
      previousStatus:
        before && before.status !== status ? knownStatus.get(before.status) : undefined,
    });
  }
  const time = (item: DayRow) => item.task?.updatedAt ?? item.direction.updatedAt;
  for (const group of Object.values(lanes)) {
    group.sort(
      (a, b) =>
        Number(b.direction.brief.priority === "urgent") -
          Number(a.direction.brief.priority === "urgent") ||
        (Date.parse(a.direction.brief.deadline ?? "") || Infinity) -
          (Date.parse(b.direction.brief.deadline ?? "") || Infinity) ||
        Number(!!b.leadResult) - Number(!!a.leadResult) ||
        Number(!!b.changed) - Number(!!a.changed) ||
        time(b).localeCompare(time(a)),
    );
  }
  // The checkpoint contains no titles. If an item leaves the scope, say only
  // that it's absent, never infer deletion or show a name from a previous grant.
  const removed = previous ? Object.keys(previous.rows).filter((id) => !rows[id]).length : 0;
  return { rows, lanes, updates, tasks, removed, markedDone };
}
