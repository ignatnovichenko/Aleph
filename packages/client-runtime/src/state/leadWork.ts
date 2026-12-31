// Adapted from T3 Code, packages/client-runtime/src/state/lead.ts (4e0c2ace).
// Copyright (c) 2026 T3 Tools Inc. MIT. See third-party-licenses/aleph/t3-leads.
// Keep Up's own request checks. The upstream lead schema is not part of this server.
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { threadKey } from "./entities.ts";
import { subagentRequest } from "./threadShell.ts";
import type { ThreadSubagentOverviewRow } from "./threadSubagents.ts";

type RequestThread = { readonly environmentId: EnvironmentId; readonly id: ThreadId };

function leadRowThreadKey(
  row: Pick<ThreadSubagentOverviewRow, "childThreadId" | "subagent" | "rawSubagent">,
  environmentId: EnvironmentId,
): string | null {
  if (row.childThreadId !== null) {
    return threadKey({ environmentId, threadId: row.childThreadId });
  }
  const remote = (row.rawSubagent ?? row.subagent)?.remoteChild;
  return remote === undefined
    ? null
    : threadKey({ environmentId: remote.environmentId, threadId: remote.threadId });
}

const LEAD_THREAD_GROUPS = ["needsYou", "working", "waiting", "failed", "done", "stopped"] as const;
type LeadThreadGroup = (typeof LEAD_THREAD_GROUPS)[number];

const threadKeys = (threads: ReadonlyArray<RequestThread>): ReadonlySet<string> =>
  new Set(threads.map(({ environmentId, id }) => threadKey({ environmentId, threadId: id })));

function leadThreadGroup(
  row: ThreadSubagentOverviewRow,
  needsYou: ReadonlySet<string>,
  environmentId: EnvironmentId,
): LeadThreadGroup {
  const key = leadRowThreadKey(row, environmentId);
  if (key !== null && needsYou.has(key)) return "needsYou";
  if (row.status === "failed") return "failed";
  if (row.status === "pending" || row.status === "waiting") return "waiting";
  if (row.active) return "working";
  return row.status === "completed" ? "done" : "stopped";
}

/** The same rows in the order of the groups, each still above the rows of its own threads. */
function orderLeadRows(
  rows: ReadonlyArray<ThreadSubagentOverviewRow>,
  requestThreads: ReadonlyArray<RequestThread>,
  environmentId: EnvironmentId,
): ReadonlyArray<ThreadSubagentOverviewRow> {
  const needsYou = threadKeys(requestThreads);
  const trees: { readonly rows: ThreadSubagentOverviewRow[]; rank: number }[] = [];
  for (const row of rows) {
    const rank = LEAD_THREAD_GROUPS.indexOf(leadThreadGroup(row, needsYou, environmentId));
    const tree = trees.at(-1);
    if (row.depth === 0 || tree === undefined) {
      trees.push({ rows: [row], rank });
      continue;
    }
    tree.rows.push(row);
    tree.rank = Math.min(tree.rank, rank);
  }
  return trees.sort((a, b) => a.rank - b.rank).flatMap((tree) => tree.rows);
}

/** Restrict focus to visible, materialised requests. Never open a hidden or remote
 * child from a raw shell. Up already excludes requests handled on the parent. */
export function leadWork(
  rows: ReadonlyArray<ThreadSubagentOverviewRow>,
  environmentId: EnvironmentId,
) {
  const requests: RequestThread[] = [];
  const waiting = new Set<string>();
  for (const row of rows) {
    if (
      row.childShell === null ||
      row.childThreadId === null ||
      row.childShell.id !== row.childThreadId ||
      subagentRequest(row.childShell) === null
    )
      continue;
    requests.push({ environmentId, id: row.childThreadId });
    waiting.add(row.key);
  }
  if (requests.length === 0) return { ordered: rows, focused: rows, count: 0 };
  const ordered = orderLeadRows(rows, requests, environmentId);
  // Walk back to keep the breadcrumb trail of each request. Preserve the existing
  // row keys and original depths, including a common parent of several questions.
  let parentDepth = -1;
  const focused: ThreadSubagentOverviewRow[] = [];
  for (let i = ordered.length - 1; i >= 0; i--) {
    const row = ordered[i]!;
    if (waiting.has(row.key) || row.depth === parentDepth) {
      focused.push(row);
      parentDepth = row.depth - 1;
    }
  }
  return { ordered, focused: focused.reverse(), count: requests.length };
}
