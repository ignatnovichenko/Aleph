import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  Bot,
  DirectionTask,
  DutyActivity,
  StaffSnapshot,
  LeadDirection,
  LeadScope,
  TeamPermit,
  WorkspaceIndex,
  VariantSet,
  TaskPageResult,
} from "@t3tools/tasks-contracts/v1";
import { readTasksWebClient } from "../environmentApi.ts";

export type Process = WorkspaceIndex["cases"][number];
export type Lane = "waiting" | "running" | "blocked" | "review" | "done";
export type Destination =
  | { kind: "chat"; id: string; questionId: string; caseId?: string | undefined }
  | { kind: "case"; id: string }
  | { kind: "team"; id: string }
  | { kind: "task"; task: DirectionTask }
  | { kind: "bot"; bot: Bot; threadId: ThreadId };
export type Row = {
  variants?: VariantSet;
  duty?: DutyActivity;
  wait?: { count: number; since: string } | undefined;
  key: string;
  request?: "approval" | "input" | "plan" | "draft" | undefined;
  title: string;
  lane: Lane;
  task?: DirectionTask | undefined;
  process?: Process | undefined;
  // Share one owner decision, keep the individual work visible in activity.
  members?: readonly DirectionTask[];
  people?: readonly Bot[];
  step?: string | undefined;
  team?: LeadDirection | undefined;
  bot?: Bot | undefined;
  discussion?: {
    methodId: string;
    participants: readonly DirectionTask[];
    names: readonly string[];
    completed: number;
  };
  target: Destination;
  stamp: string;
};
export type Overview = {
  comparisons?: readonly VariantSet[];
  personnel?: StaffSnapshot;
  activity?: readonly DutyActivity[];
  tasks: readonly DirectionTask[];
  workspace: WorkspaceIndex | null;
  teams: readonly LeadDirection[];
  permits: readonly TeamPermit[];
  issues: readonly ("workspaces" | "teams" | "permits")[];
};

async function loadTasks(
  environmentId: EnvironmentId,
  projectId: ProjectId,
  cancelled: () => boolean,
  delta?: TaskDelta,
) {
  const client = readTasksWebClient(environmentId);
  const tasks = new Map<string, DirectionTask>();
  if (delta && delta.ids.length <= 500) {
    if (!delta.ids.length) return delta.before;
    for (const task of delta.before) tasks.set(task.id, task);
    for (const id of delta.ids) tasks.delete(id);
    if (delta.ids.length) {
      const updated = await client.tasks.items({ ids: delta.ids, omitText: true });
      for (const task of updated.tasks) {
        if (task.projectId === projectId && task.kind === "task" && !task.archivedAt)
          tasks.set(task.id, task);
      }
    }
    return [...tasks.values()];
  }
  const cursors = new Set<string>();
  let cursor: TaskPageResult["nextCursor"] = null;
  do {
    const page: TaskPageResult = await client.tasks.page({
      projectId,
      kind: "task",
      audience: "all",
      archive: "active",
      limit: 200,
      omitText: true,
      ...(cursor ? { cursor } : {}),
    });
    for (const task of page.tasks) if (task.projectId === projectId) tasks.set(task.id, task);
    cursor = page.nextCursor;
    if (cursor) {
      if (cursors.has(cursor.id)) throw new Error("Repeated page cursor");
      cursors.add(cursor.id);
    }
  } while (cursor && !cancelled());
  return [...tasks.values()];
}
type TaskDelta = {
  before: readonly DirectionTask[];
  ids: readonly DirectionTask["id"][];
};
export async function overview(
  environmentId: EnvironmentId,
  projectId: ProjectId,
  scope: LeadScope | null,
  workspaces: boolean,
  permissions: boolean,
  cancelled: () => boolean,
  delta?: TaskDelta,
  staff = false,
  directoryOnly = false,
  includeDirectory = false,
): Promise<Overview> {
  const client = readTasksWebClient(environmentId);
  const issues: ("workspaces" | "teams" | "permits")[] = [];
  const [personnel, tasks, workspace, teams, permits] = await Promise.all([
    staff
      ? client.bots
          .staff({
            projectId,
            summary: true,
            ...(includeDirectory ? { includeDirectory: true } : {}),
          })
          .catch((error: unknown) => {
            // Preserve the open roster form on a transient directory failure.
            if (includeDirectory) throw error;
            return null;
          })
      : null,
    directoryOnly ? [] : loadTasks(environmentId, projectId, cancelled, delta),
    workspaces
      ? client.bots.workspaces({ projectId }).catch(() => {
          issues.push("workspaces");
          return null;
        })
      : null,
    scope
      ? client.bots.directions(scope).catch(() => {
          issues.push("teams");
          return [];
        })
      : [],
    scope && permissions
      ? client.bots.teamPermits(scope).catch(() => {
          issues.push("permits");
          return [];
        })
      : [],
  ]);
  return {
    ...(personnel?.directoryIncluded ? { personnel } : {}),
    activity: personnel?.activity ?? [],
    comparisons: personnel?.comparisons ?? [],
    tasks,
    workspace,
    teams,
    permits,
    issues,
  };
}
export function taskLane(task: DirectionTask): Lane {
  const status = task.status
    .toLowerCase()
    .trim()
    .replaceAll(/[-_ ]+/g, " ");
  const run = task.latestRunStatus?.toLowerCase();
  if (["done", "completed", "cancelled", "canceled", "closed", "archived"].includes(status))
    return "done";
  if (
    [
      "needs you",
      "needs input",
      "blocked",
      "failed",
      "waiting for input",
      "needs attention",
      "on hold",
      "needs human",
      "awaiting approval",
    ].includes(status)
  )
    return "blocked";
  if (
    ["to verify", "review", "in review", "needs review", "ready for review", "verify"].includes(
      status,
    )
  )
    return "review";
  if (task.workerTurn === "waiting") return "blocked";
  if (task.preparation === "queued") return "waiting";
  if (task.workerTurn === "running" || task.workerTurn === "starting") return "running";
  if (
    ["running", "preparing", "starting", "in_progress", "active"].includes(run ?? "") ||
    task.runCounts.some((c) => c.count > 0 && c.status === "running")
  )
    return "running";
  if (["failed", "interrupted", "stopped", "timed_out"].includes(run ?? "")) return "blocked";
  return ["in progress", "working", "doing", "active"].includes(status) ? "running" : "waiting";
}
export const metadataOf = (task: DirectionTask): Record<string, unknown> =>
  task.metadata && typeof task.metadata === "object" && !Array.isArray(task.metadata)
    ? (task.metadata as Record<string, unknown>)
    : {};
// Active assignments use the scheduler receipt. Native task metadata retains
// the same reference for completed work after the duty has left the queue.
export const rosterOrigin = (task?: DirectionTask, duty?: DutyActivity) => {
  if (duty?.fromRoster) return duty.fromRoster;
  if (!task?.id.startsWith("aleph-duty:")) return;
  const { alephRosterId: id, alephRosterVersion: revision } = metadataOf(task);
  return typeof id === "string" && typeof revision === "number" ? { id, revision } : undefined;
};
const isRequest = (lane: Lane) => lane === "blocked" || lane === "review";
const latest = (a: string, b?: string) => (b && b > a ? b : a);
// The run is a snapshot of the approved assignments. A later team edit must
// not change the impact of a decision already in the owner's inbox.
function teamWait(
  team: LeadDirection,
  blocked: readonly { part: { agentId: string }; task: DirectionTask }[],
) {
  const run = team.run;
  if (!run || run.accepted) return undefined;
  const paused = run.queuePausedAt || run.budgetHold || run.phase === "stale";
  if (!paused && !blocked.length) return undefined;
  const lead = team.brief.team?.leadId;
  const affected = new Set(blocked.map(({ part }) => part.agentId));
  const pending = run.assignments.filter((a) => !a.taskId && !a.reused);
  // Walk only actual unstarted dependants. Other branches can keep running.
  const children = new Map<string, string[]>();
  for (const entry of pending) {
    if (paused || entry.agentId === lead) affected.add(entry.agentId);
    for (const id of entry.after ?? []) {
      const group = children.get(id) ?? [];
      group.push(entry.agentId);
      children.set(id, group);
    }
  }
  for (const id of affected) for (const child of children.get(id) ?? []) affected.add(child);
  const since =
    run.queuePausedAt ?? blocked.map(({ task }) => task.updatedAt).sort()[0] ?? team.updatedAt;
  return { count: affected.size, since };
}

export function buildRows(data: Overview, bots: readonly Bot[]) {
  const ret: Row[] = [];
  const byBot = new Map<string, Bot>(bots.map((b) => [b.agent.id, b]));
  const byTask = new Map(data.tasks.map((t) => [t.id, t]));
  const claimed = new Set<string>();
  const botOf = (task?: DirectionTask) => {
    if (!task) return;
    const meta = metadataOf(task);
    const id = task.activeAgentId ?? meta.botId ?? meta.targetAgentId;
    return typeof id === "string" ? byBot.get(id) : undefined;
  };
  const history = new Map<string, DirectionTask[]>();
  for (const item of data.tasks) {
    const caseId = /^aleph-case:([^:]+):parallel:[^:]+$/.exec(item.id)?.[1];
    if (!caseId) continue;
    const batch = history.get(caseId) ?? [];
    batch.push(item);
    history.set(caseId, batch);
  }
  for (const process of data.workspace?.cases ?? []) {
    const primary = byTask.get(process.taskId);
    claimed.add(process.taskId);
    const workers = history.get(process.id) ?? [];
    const parallel = process.taskId.startsWith(`aleph-case:${process.id}:parallel:`);
    const activeIds = process.groupTaskIds && new Set(process.groupTaskIds);
    const members = parallel
      ? workers.filter((w) =>
          activeIds ? activeIds.has(w.id) : w.createdAt === primary?.createdAt,
        )
      : [];
    for (const worker of workers) {
      // The independent reports are evidence, not additional owner reviews.
      // Keep requests from unresolved jobs outside the current group visible.
      if (
        members.includes(worker) ||
        taskLane(worker) !== "blocked" ||
        process.phase === "cancelled"
      )
        claimed.add(worker.id);
    }
    if (process.phase === "cancelled") continue;
    const exception = members.find((w) => taskLane(w) === "blocked");
    const running = members.find((w) => taskLane(w) === "running");
    const queued = members.find((w) => taskLane(w) === "waiting");
    const task = exception ?? running ?? queued ?? primary;
    const state = task && taskLane(task);
    const prefix = `${process.name} · ${process.current + 1}/${process.count} · `;
    const step =
      process.stepLabel ??
      (primary?.title.startsWith(prefix)
        ? primary.title.slice(prefix.length).split(" · ")[0]
        : undefined);
    const lane =
      process.inputNotice || process.phase === "changed"
        ? "blocked"
        : process.phase === "review"
          ? "review"
          : process.phase === "done"
            ? "done"
            : state && state !== "done" && state !== "review"
              ? state
              : "running";
    ret.push({
      key: "case:" + process.id,
      title: process.name,
      lane,
      process,
      task,
      step,
      ...(members.length ? { members } : {}),
      bot: botOf(task),
      stamp: members.reduce(
        (t, p) => latest(t, p.updatedAt),
        latest(process.updatedAt, task?.updatedAt),
      ),
      target: { kind: "case", id: process.id },
    });
  }
  for (const team of data.teams) {
    const run = team.run;
    if (!run && !team.proposed) continue;
    const parts =
      run?.assignments.flatMap((part) => {
        if (!part.taskId) return [];
        claimed.add(part.taskId);
        const task = byTask.get(part.taskId);
        if (!task) return [];
        return [{ part, task, lane: taskLane(task) }];
      }) ?? [];
    // One owner request per team. A completed specialist never competes with the final review.
    const head = parts.find((p) => p.part.agentId === team.brief.team?.leadId);
    const stuck = parts.find((p) => p.lane === "blocked");
    const active = parts.find((p) => p.lane === "running");
    const focus = stuck ?? head ?? active ?? parts[0];
    const lane: Lane = team.inputHold
      ? "blocked"
      : run?.accepted
        ? "done"
        : !run
          ? "review"
          : run.phase === "stale" || run.budgetHold || run.queuePausedAt || stuck
            ? "blocked"
            : head && ["done", "review"].includes(head.lane)
              ? "review"
              : active
                ? "running"
                : "waiting";
    ret.push({
      key: "team:" + team.id,
      wait: teamWait(
        team,
        parts.filter((p) => p.lane === "blocked"),
      ),
      title: team.brief.goal,
      lane,
      team,
      task: focus?.task,
      bot: focus ? byBot.get(focus.part.agentId) : undefined,
      stamp: parts.reduce<string>((t, p) => latest(t, p.task.updatedAt), team.updatedAt),
      target: { kind: "team", id: team.id },
    });
  }
  // A fan-out and the lead's synthesis share one destination. Preserve each
  // worker's own status for Analytics, but show one item per question.
  const chats = new Map<
    string,
    { methodId: string; questionId: string; caseId: string | undefined; tasks: DirectionTask[] }
  >();
  for (const task of data.tasks) {
    if (claimed.has(task.id) || !task.id.startsWith("aleph-case:")) continue;
    const match =
      /^aleph-case:([a-zA-Z0-9_-]*):chat:(@?[a-zA-Z0-9_-]+):([a-zA-Z0-9_-]+):[a-zA-Z0-9_-]+$/.exec(
        task.id,
      );
    if (!match || !match[2] || !match[3]) continue;
    const [, caseId, methodId, questionId] = match;
    const key = [caseId, methodId, questionId].join(":");
    const entry = chats.get(key) ?? {
      methodId,
      questionId,
      caseId: caseId || undefined,
      tasks: [],
    };
    entry.tasks.push(task);
    chats.set(key, entry);
    claimed.add(task.id);
  }
  const methods = new Map(data.workspace?.methods.map((method) => [method.id, method.name]));
  const cases = new Map(data.workspace?.cases.map((item) => [item.id, item.name]));
  for (const [key, group] of chats) {
    const { methodId, questionId, caseId, tasks } = group;
    const states = tasks.map((task) => ({ task, lane: taskLane(task) }));
    const focus =
      states.find((s) => s.lane === "blocked") ??
      states.find((s) => s.lane === "running") ??
      states.find((s) => s.lane === "review") ??
      states.find((s) => s.lane === "waiting") ??
      states[0]!;
    const names = [
      ...new Set(tasks.map((task) => botOf(task)?.agent.name).filter((n): n is string => !!n)),
    ];
    const subject =
      (caseId && cases.get(caseId)) ||
      methods.get(methodId) ||
      names.join(", ") ||
      focus.task.title;
    const number = metadataOf(focus.task).alephQuestionNumber;
    const title = typeof number === "number" ? `${subject} · №${number}` : subject;
    ret.push({
      key: "chat:" + key,
      title,
      lane: focus.lane,
      task: focus.task,
      bot: botOf(focus.task),
      stamp: tasks.reduce((value, t) => latest(value, t.updatedAt), focus.task.updatedAt),
      discussion: {
        methodId,
        participants: tasks,
        names,
        completed: states.filter((s) => s.lane === "done").length,
      },
      target: { kind: "chat", id: methodId, caseId, questionId },
    });
  }
  for (const variants of data.comparisons ?? []) {
    const members = variants.tasks.flatMap((id) => byTask.get(id) ?? []);
    const first = members[0];
    if (!first) continue;
    for (const t of members) claimed.add(t.id);
    const blocked = members.find((t) => taskLane(t) === "blocked");
    const running = members.find((t) => taskLane(t) === "running");
    const waiting = members.find((t) => taskLane(t) === "waiting");
    const winner = members.find((t) => t.id === variants.winner);
    const task = blocked ?? running ?? waiting ?? winner ?? first;
    ret.push({
      key: "variants:" + variants.key,
      variants,
      members,
      task,
      title: first.title,
      bot: botOf(task),
      lane: blocked
        ? "blocked"
        : running
          ? "running"
          : waiting
            ? "waiting"
            : winner
              ? "done"
              : "review",
      target: { kind: "task", task },
      stamp: members.reduce((at, t) => latest(at, t.updatedAt), first.updatedAt),
    });
  }
  for (const task of data.tasks) {
    if (claimed.has(task.id)) continue;
    const lane = taskLane(task);
    const meta = metadataOf(task);
    // Previous stages remain in native task history. Preserve any unmatched request.
    if ((meta.alephCase || meta.alephTeamRun) && !isRequest(lane)) continue;
    ret.push({
      key: "task:" + task.id,
      title: task.title,
      lane,
      task,
      bot: botOf(task),
      stamp: task.updatedAt,
      target: { kind: "task", task },
    });
  }
  const duties = new Map(data.activity?.map((d) => [d.taskId, d]));
  if (duties.size)
    for (const item of ret) {
      const paused = item.members?.map((t) => duties.get(t.id)).find((d) => d?.status === "held");
      const duty = paused ?? (item.task && duties.get(item.task.id));
      if (!duty) continue;
      item.duty = duty;
      if (duty.status === "held") item.lane = "blocked";
      else if (duty.status === "queued" && item.lane !== "running" && !isRequest(item.lane))
        item.lane = "waiting";
    }
  for (const row of ret) {
    const participants = row.members ?? row.discussion?.participants;
    if (participants?.length)
      row.people = [...new Set(participants.map(botOf).filter((person) => person !== undefined))];
    if (row.wait || !isRequest(row.lane)) continue;
    if (row.process?.phase === "review") {
      row.wait = { count: row.process.waitingRecipients ?? 0, since: row.process.updatedAt };
    } else if (row.lane === "blocked") {
      const units = row.members ?? row.discussion?.participants ?? (row.task ? [row.task] : []);
      const blocked = units.filter((t) => taskLane(t) === "blocked" || t.id === row.duty?.taskId);
      const waiting = new Set(blocked.map((t) => botOf(t)?.agent.id).filter(Boolean));
      // A paused specialist group also keeps the coordinator from starting.
      const lead = row.members && !row.variants && blocked.length ? 1 : 0;
      row.wait = {
        count: waiting.size + lead,
        since: blocked.map((t) => t.updatedAt).sort()[0] ?? row.stamp,
      };
    }
  }
  return ret.sort((a, b) => b.stamp.localeCompare(a.stamp));
}
export function matches(row: Row, search: string) {
  if (!search.trim()) return true;
  const key = [
    row.title,
    row.step,
    row.members?.map((t) => t.title).join(" "),
    row.discussion?.names.join(" "),
    row.people?.map((b) => b.agent.name).join(" "),
    row.bot?.agent.name,
    row.team?.brief.team?.name,
    row.process?.method.name,
    row.process?.intake?.label,
    row.task?.title,
    row.task?.status,
  ]
    .join(" ")
    .toLocaleLowerCase();
  return search
    .toLocaleLowerCase()
    .trim()
    .split(/\s+/)
    .every((word) => key.includes(word));
}

export function agentParticipates(agent: string, row: Row) {
  return (
    row.bot?.agent.id === agent ||
    !!row.people?.some((bot) => bot.agent.id === agent) ||
    !!row.team?.run?.assignments.some((a) => a.agentId === agent && !!a.taskId)
  );
}
export function sourceNotice(row: Row | null | undefined) {
  return row?.process?.inputNotice ?? row?.team?.inputHold;
}

export function requestVersion(row: Row) {
  return JSON.stringify([
    row.key,
    row.stamp,
    row.lane,
    row.task?.id,
    row.task?.assigneeAgentRunId,
    row.task?.latestStop?.runId,
    row.task?.latestRunStatus,
    row.bot?.agent.id,
    row.process?.current,
    ...(sourceNotice(row) ? [sourceNotice(row)?.token] : []),
    row.request,
    row.duty?.status,
    row.variants?.revision,
    row.team?.brief.deadline,
  ]);
}
