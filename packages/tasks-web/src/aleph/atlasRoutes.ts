import type { AtlasNode } from "./atlasModel.ts";
import type { Row } from "./workCenterModel.ts";

type Side = "before" | "after";
export type Strand = { node: AtlasNode; before: AtlasNode[]; after: AtlasNode[] };
export type Frame = { column: AtlasNode[]; indices: Map<string, number>; extra: number };
const batch = 6;
const maxPeers = 8;

// Cohorts come from the same projections as the board. A parallel group is
// one piece of work even if several native tasks are attached to it.
export function routeRoots(rows: readonly Row[], nodes: ReadonlyMap<string, AtlasNode>) {
  const roots = new Map<string, AtlasNode>();
  for (const row of rows) {
    const node = nodes.get(row.key) ?? (row.task ? nodes.get("task:" + row.task.id) : undefined);
    if (!node || roots.has(node.id)) continue;
    roots.set(node.id, node.lane === row.lane ? node : { ...node, lane: row.lane });
  }
  if (!roots.size)
    for (const [id, n] of nodes) {
      if ((n.kind === "method" || n.kind === "team") && n.outgoing.size) roots.set(id, n);
    }
  return Array.from(roots.values());
}

export function projectRoutes(
  roots: readonly AtlasNode[],
  nodes: ReadonlyMap<string, AtlasNode>,
  cursor: number,
) {
  const offset = Math.min(cursor, Math.floor(Math.max(0, roots.length - 1) / batch) * batch);
  const items = roots.slice(offset, offset + batch);
  const centres = new Set(items.map((n) => n.id));
  const strands = items.map((node): Strand => {
    const lead = new Map<string, AtlasNode>();
    const cast = new Map<string, AtlasNode>();
    for (const [id, type] of node.incoming) {
      const n = nodes.get(id);
      if (!n || centres.has(id)) continue;
      if (type === "assigned" && n.kind === "agent") cast.set(id, n);
      else if (type === "case" || type === "input" || type === "task" || type === "nested")
        lead.set(id, n);
    }
    for (const [id, type] of node.outgoing) {
      const n = nodes.get(id);
      if (n?.kind !== "agent") continue;
      if (
        type === "assigned" ||
        (type === "member" && (node.kind === "method" || (node.kind === "team" && node.crew)))
      )
        cast.set(n.id, n);
    }
    if (node.kind === "team")
      for (const a of node.team?.run?.assignments ?? []) {
        const member = nodes.get("agent:" + a.agentId);
        if (member && a.taskId) cast.set(member.id, member);
      }
    return { node, before: [...lead.values()], after: [...cast.values()] };
  });
  const arrange = (side: Side): Frame => {
    const weights = new Map<string, { node: AtlasNode; sum: number; count: number }>();
    // Alternate long groups so one team cannot monopolize the whole side.
    for (const [index, strand] of strands.entries())
      for (const item of strand[side]) {
        const cell = weights.get(item.id) ?? { node: item, sum: 0, count: 0 };
        cell.sum += index;
        cell.count++;
        weights.set(item.id, cell);
      }
    const ids = new Set<string>();
    for (let i = 0; i < maxPeers && ids.size < Math.min(weights.size, maxPeers); i++) {
      for (const row of strands) {
        const node = row[side][i];
        if (node) ids.add(node.id);
        if (ids.size >= maxPeers) break;
      }
    }
    const column = Array.from(ids, (k) => weights.get(k)!)
      .sort((a, b) => a.sum / a.count - b.sum / b.count)
      .map((x) => x.node);
    return {
      column,
      indices: new Map(column.map((n, i) => [n.id, i])),
      extra: weights.size - column.length,
    };
  };
  return { strands, before: arrange("before"), after: arrange("after"), offset, batch };
}

export function routeSelection(strands: readonly Strand[], hot: string | undefined) {
  if (!hot) return;
  const paths = new Set<string>();
  const peers = new Set<string>();
  for (const line of strands) {
    const route = [line.node, ...line.before, ...line.after];
    if (!route.some((item) => item.id === hot)) continue;
    paths.add(line.node.id);
    for (const n of route) peers.add(n.id);
  }
  return paths.size ? { paths, peers } : undefined;
}
