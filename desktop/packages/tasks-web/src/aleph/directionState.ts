import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TasksWebRpcClient } from "@t3tools/tasks-client/rpc";
import { statusGroupKey } from "@t3tools/tasks-client/taskStatusGroups";
import {
  type DirectionTask,
  type DirectionBrief,
  type LeadDirection,
  type LeadScope,
  type TaskId,
  type TaskPageCursor,
  matchesDirectionTask,
  sameTaskStatus,
} from "@t3tools/tasks-contracts/v1";
import type { ScopedTaskAgent } from "../state/agentsState.ts";

export interface DirectionSnapshot {
  directions: readonly LeadDirection[];
  tasks: ReadonlyMap<TaskId, DirectionTask>;
  teamTasks: ReadonlyMap<TaskId, DirectionTask>;
  agents: readonly ScopedTaskAgent[];
}

export function visibleTask(task: DirectionTask, scope: LeadScope): boolean {
  return (
    task.projectId === scope.projectId &&
    task.audience === "agent" &&
    task.kind === "task" &&
    task.archivedAt === null
  );
}

export async function readDirections(
  client: TasksWebRpcClient,
  scope: LeadScope,
  environmentId: EnvironmentId,
): Promise<DirectionSnapshot> {
  const directions = await client.bots.directions(scope);
  // Share the bounded summary read, but don't implicitly add new team work to
  // the source material a person selected when composing a different brief.
  const linked = new Set(directions.flatMap((entry) => entry.brief.tasks.map((task) => task.id)));
  const dispatched = new Set(
    directions.flatMap(
      (entry) => entry.run?.assignments.flatMap(({ taskId }) => (taskId ? [taskId] : [])) ?? [],
    ),
  );
  const ids = [...new Set([...linked, ...dispatched])];
  const tasks = new Map<TaskId, DirectionTask>();
  const teamTasks = new Map<TaskId, DirectionTask>();
  for (let i = 0; i < ids.length; i += 500) {
    const page = await client.tasks.items({ ids: ids.slice(i, i + 500), omitText: true });
    for (const task of page.tasks) {
      if (!visibleTask(task, scope)) continue;
      if (linked.has(task.id)) tasks.set(task.id, task);
      if (dispatched.has(task.id)) teamTasks.set(task.id, task);
    }
  }
  // An unavailable worker list must not conceal a decision or prevent a release.
  const agents = [...tasks.values()].some((task) => task.activeAgentId)
    ? await client.agents
        .search({ enabled: true, limit: 500 })
        .then((result) =>
          result.agents.map((agent) => ({ ...agent, environmentId, projectName: null })),
        )
        .catch(() => [])
    : [];
  return { directions, tasks, teamTasks, agents };
}

export const readCandidates = (
  client: TasksWebRpcClient,
  scope: LeadScope,
  cursor: TaskPageCursor | null,
) =>
  client.tasks.page({
    projectId: scope.projectId,
    kind: "task",
    audience: "agent",
    archive: "active",
    omitText: true,
    limit: 100,
    ...(cursor ? { cursor } : {}),
  });

const decisions = new Set(["needs you", "needs input"]);
const reviews = new Set(["needs review", "to verify"]);
const failures = new Set(["failed", "blocked", "interrupted", "stopped"]);
const terminal = new Set(["done", "cancelled", "canceled"]);

function state(task: DirectionTask): "decision" | "review" | "issue" | "closed" | "work" {
  const status = statusGroupKey(task.status).replace(/\s+/g, " ");
  if (decisions.has(status)) return "decision";
  if (reviews.has(status)) return "review";
  if (terminal.has(status)) return "closed";
  if (failures.has(status) || task.latestStop) return "issue";
  return "work";
}

const priority = {
  decision: 0,
  issue: 1,
  missing: 2,
  review: 3,
  waiting: 4,
  work: 5,
  closed: 6,
} as const;

/** A completed turn alone is not a result. Read the actual output separately,
 * only for the coordinator in the open direction and only for this revision. */
export function mayHaveResult(task: DirectionTask) {
  return (
    task.latestRunStatus === "completed" &&
    task.assigneeAgentRunId === null &&
    (sameTaskStatus(task.status, "To Verify") || sameTaskStatus(task.status, "Done"))
  );
}

function assignedState(task: DirectionTask): ReturnType<typeof state> {
  const status = state(task);
  if (status !== "closed") return status;
  // A cancelled or manually closed task cannot advance the team's work.
  return mayHaveResult(task) && sameTaskStatus(task.status, "Done") ? "closed" : "issue";
}

export function reviewRun(direction: LeadDirection, tasks: DirectionSnapshot["teamTasks"]) {
  const {
    run,
    brief: { team },
  } = direction;
  if (!run || !team) return null;
  const roles = new Map(team.members.map(({ agentId, role }) => [agentId, role]));
  const consumed = new Map(
    run.assignments
      .find((a) => a.agentId === team.leadId)
      ?.received?.map((ref) => [ref.taskId, ref.version]),
  );
  const rows = run.assignments.map((entry) => {
    const task = entry.taskId ? tasks.get(entry.taskId) : undefined;
    const status = task
      ? assignedState(task)
      : entry.taskId
        ? ("missing" as const)
        : ("waiting" as const);
    return {
      entry,
      // Only count an intermediate handoff once it reached this exact
      // coordinator. An edit, a missing result or a retry reopens attention.
      delivered: !!(
        task &&
        !entry.reused &&
        status === "review" &&
        mayHaveResult(task) &&
        direction.assigned &&
        run.phase === "coordinator" &&
        consumed.get(task.id) === task.updatedAt
      ),
      role: roles.get(entry.agentId),
      leader: entry.agentId === team.leadId,
      task,
      status,
    };
  });
  rows.sort(
    (a, b) => priority[a.status] - priority[b.status] || Number(b.leader) - Number(a.leader),
  );
  return {
    rows,
    team,
    run,
    stale: run.phase === "stale" || !direction.assigned,
    decisions: rows.filter(({ status }) => status === "decision").length,
    reviews: rows.filter(({ status, delivered }) => status === "review" && !delivered).length,
    prepared: rows.filter(({ status, delivered }) => status === "closed" || delivered).length,
    issues: rows.filter(({ status }) => status === "issue" || status === "missing").length,
    done: rows.filter(({ status }) => status === "closed").length,
  };
}
export type RunReview = NonNullable<ReturnType<typeof reviewRun>>;

export function reviewDirection(brief: DirectionBrief, tasks: DirectionSnapshot["tasks"]) {
  const rows = brief.tasks.map((reference) => {
    const task = tasks.get(reference.id);
    return {
      reference,
      task,
      status: task ? state(task) : ("missing" as const),
      changed: !task || !matchesDirectionTask(task, reference),
    };
  });
  rows.sort(
    (a, b) => priority[a.status] - priority[b.status] || Number(b.changed) - Number(a.changed),
  );
  const needsDecision = rows.filter((entry) => entry.status === "decision").length;
  const blocked = rows.filter(
    (entry) => entry.status === "issue" || entry.status === "missing",
  ).length;
  return {
    rows,
    needsDecision,
    reviews: rows.filter(({ status }) => status === "review").length,
    blocked,
    closed: rows.filter((entry) => entry.status === "closed").length,
    changed: rows.filter((entry) => entry.changed).length,
  };
}

export type Review = ReturnType<typeof reviewDirection>;

export function sortedDirections(snapshot: DirectionSnapshot) {
  return snapshot.directions
    .map((direction) => ({
      direction,
      review: reviewDirection(direction.brief, snapshot.tasks),
      run: reviewRun(direction, snapshot.teamTasks),
    }))
    .sort(
      (a, b) =>
        b.review.needsDecision +
          (b.run?.decisions ?? 0) -
          (a.review.needsDecision + (a.run?.decisions ?? 0)) ||
        b.review.blocked + (b.run?.issues ?? 0) - (a.review.blocked + (a.run?.issues ?? 0)) ||
        b.review.reviews + (b.run?.reviews ?? 0) - (a.review.reviews + (a.run?.reviews ?? 0)) ||
        b.review.changed - a.review.changed,
    );
}
