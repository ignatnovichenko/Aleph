import type {
  TaskId,
  Bot,
  DirectionTask,
  LeadDirection,
  WorkspaceMethod,
} from "@t3tools/tasks-contracts/v1";
import type { ScopedArtifact } from "../artifacts/artifactData.ts";
import type { Display } from "./DesktopWatch.tsx";
import {
  metadataOf,
  taskLane,
  type Row,
  type Overview,
  type Process,
  type Lane,
} from "./workCenterModel.ts";

type Destination =
  | { kind: "team"; team: LeadDirection }
  | { kind: "method"; method: WorkspaceMethod }
  | { kind: "agent"; bot: Bot }
  | { kind: "case"; record: Process }
  | { kind: "task"; task: DirectionTask }
  | { kind: "artifact"; doc: ScopedArtifact }
  | { kind: "desktop"; desktop: Display };
export const orders = ["team", "method", "case", "agent", "task", "artifact", "desktop"] as const;
export type Level = (typeof orders)[number];
type Edge =
  | "member"
  | "assigned"
  | "nested"
  | "case"
  | "task"
  | "output"
  | "desktop"
  | "process"
  | "related";
export type AtlasNode = Destination & {
  id: string;
  name: string;
  lane?: Lane | undefined;
  incoming: Map<string, Edge>;
  outgoing: Map<string, Edge>;
};
type Args = {
  data: Overview;
  bots: readonly Bot[];
  docs: readonly ScopedArtifact[];
  screens: readonly Display[];
  active: ReadonlySet<string>;
  activeTeams: ReadonlySet<string>;
  activeMethods: ReadonlySet<string>;
  owned: ReadonlyMap<string, readonly Row[]>;
};
export function buildAtlas({
  data,
  bots,
  docs,
  screens,
  active,
  activeTeams,
  activeMethods,
  owned,
}: Args) {
  const nodes = new Map<string, AtlasNode>();
  const buckets = new Map<Level, AtlasNode[]>(orders.map((kind) => [kind, []]));
  const start = (type: Destination, id: string, name: string, lane?: Lane) => {
    const item: AtlasNode = {
      ...type,
      id: type.kind + ":" + id,
      name,
      lane,
      incoming: new Map(),
      outgoing: new Map(),
    };
    nodes.set(item.id, item);
    buckets.get(item.kind)!.push(item);
    return item;
  };
  const edge = (from: string, to: string, type: Edge) => {
    if (from === to) return;
    const a = nodes.get(from),
      b = nodes.get(to);
    if (!a || !b || a.outgoing.has(to)) return;
    a.outgoing.set(to, type);
    b.incoming.set(from, type);
  };
  const threads = new Map<string, string>();
  for (const bot of bots) {
    const id = bot.agent.id;
    const actor = start(
      { kind: "agent", bot },
      id,
      bot.agent.name,
      active.has(id) ? "running" : owned.get(id)?.[0]?.lane,
    );
    threads.set(bot.threadId, actor.id);
  }
  for (const m of data.workspace?.methods ?? [])
    start(
      { kind: "method", method: m },
      m.id,
      m.name,
      activeMethods.has(m.id) ? "running" : undefined,
    );
  const byRun = new Map<string, string>(),
    byTask = new Map<string, string>();
  for (const task of data.tasks) {
    const t = start({ kind: "task", task }, task.id, task.title, taskLane(task));
    byTask.set(task.id, t.id);
    if (task.assigneeAgentRunId) byRun.set(task.assigneeAgentRunId, t.id);
    const id = task.activeAgentId ?? metadataOf(task).botId;
    if (typeof id === "string") edge("agent:" + id, t.id, "assigned");
  }
  for (const m of data.workspace?.methods ?? []) {
    for (const step of m.steps) {
      if (step.kind === "include") edge("method:" + m.id, "method:" + step.id, "nested");
      else {
        edge("method:" + m.id, "agent:" + step.agentId, "member");
        for (const specialist of step.specialists ?? [])
          edge("method:" + m.id, "agent:" + specialist.agentId, "member");
      }
    }
  }
  const groups = new Map<TaskId, string>();
  for (const record of data.workspace?.cases ?? []) {
    const state: Lane =
      record.phase === "running"
        ? (nodes.get("task:" + record.taskId)?.lane ?? "waiting")
        : record.phase === "changed"
          ? "blocked"
          : record.phase === "review"
            ? "review"
            : "done";
    const c = start({ kind: "case", record }, record.id, record.name, state);
    edge("method:" + record.method.id, c.id, "case");
    for (const task of [record.taskId, ...(record.groupTaskIds ?? [])]) {
      groups.set(task, c.id);
      edge(c.id, "task:" + task, "task");
      for (const member of nodes.get("task:" + task)?.incoming.keys() ?? [])
        if (member.startsWith("agent:")) edge(c.id, member, "assigned");
    }
  }
  for (const t of data.teams) {
    const team = t.brief.team;
    if (!t.assigned) continue;
    const node = start(
      { kind: "team", team: t },
      t.id,
      team?.name || t.brief.goal,
      t.run && activeTeams.has(t.run.id) ? "running" : undefined,
    );
    const members = new Set([
      ...(team?.members.map((m) => m.agentId) ?? []),
      ...(t.run?.assignments.map((a) => a.agentId) ?? []),
    ]);
    if (team) members.add(team.leadId);
    for (const id of members) edge(node.id, "agent:" + id, "member");
    for (const a of t.run?.assignments ?? []) {
      if (!a.taskId || a.reused) continue;
      edge(node.id, "task:" + a.taskId, "task");
      edge("agent:" + a.agentId, "task:" + a.taskId, "assigned");
      const c = groups.get(a.taskId);
      if (c) edge(node.id, c, "case");
    }
  }
  for (const doc of docs) {
    const item = start({ kind: "artifact", doc }, doc.id, doc.title);
    const run = doc.sourceRunId && byRun.get(doc.sourceRunId);
    const thread = doc.sourceThreadId && threads.get(doc.sourceThreadId);
    if (run) edge(run, item.id, "output");
    if (thread) edge(thread, item.id, "output");
  }
  // Only show a display with a current identifier in this project. A matching
  // name or a historical worker is not evidence that the viewer can see it.
  for (const desktop of screens) {
    const owner = desktop.worker ? byTask.get(desktop.worker.taskId) : threads.get(desktop.thread);
    if (!owner) continue;
    const d = start(
      { kind: "desktop", desktop },
      desktop.id,
      desktop.name,
      desktop.worker ? "running" : undefined,
    );
    edge(owner, d.id, "desktop");
    if (desktop.worker) edge("agent:" + desktop.worker.agentId, d.id, "desktop");
  }
  const rank = (n: AtlasNode) =>
    n.lane === "running"
      ? 0
      : n.lane === "blocked" || n.lane === "review"
        ? 1
        : n.lane === "waiting"
          ? 2
          : n.lane === "done"
            ? 4
            : 3;
  for (const [, list] of buckets) list.sort((a, b) => rank(a) - rank(b));
  return { nodes, buckets, rank };
}
export function surrounds(graph: ReturnType<typeof buildAtlas>, current: AtlasNode) {
  const from = new Map(current.incoming),
    to = new Map(current.outgoing);
  // Affinity is computed only on the current focus. Don't create a quadratic
  // team/workspace join or imply a shared agent is an assigned team.
  if (current.kind === "team" || current.kind === "method") {
    const match = current.kind === "team" ? "method" : "team";
    const extra = current.kind === "team" ? to : from;
    for (const id of current.outgoing.keys()) {
      if (!id.startsWith("agent:")) continue;
      for (const key of graph.nodes.get(id)?.incoming.keys() ?? []) {
        if (key.startsWith(match + ":") && !from.has(key) && !to.has(key))
          extra.set(key, "related");
      }
    }
  }
  const rows = (side: Map<string, Edge>) =>
    Array.from(side, ([id, relation]) => ({ item: graph.nodes.get(id)!, relation })).sort(
      (a, b) => graph.rank(a.item) - graph.rank(b.item),
    );
  return { left: rows(from), right: rows(to) };
}
