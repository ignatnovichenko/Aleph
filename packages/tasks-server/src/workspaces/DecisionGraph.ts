// oxlint-disable-next-line effecttsgo/node-builtin-import -- content receipts bind a local preview to the reviewed inputs.
import * as NodeCrypto from "node:crypto";
import type { IsoDateTime } from "@t3tools/contracts/baseSchemas";
import {
  WorkspaceMethod,
  type EvidenceField,
  type ImpactTarget,
  type ImpactAction,
  type WorkspaceCase,
  type TaskAgentRunId,
  type TaskAgentId,
  type TaskId,
  type DecisionImpactRequest,
} from "@t3tools/tasks-contracts/v1";
import * as Schema from "effect/Schema";

const isMethod = Schema.is(WorkspaceMethod);
export type ImpactTask = {
  id: TaskId;
  title: string;
  description: string;
  output: string | null;
  state: string;
  assignee: string | null;
  revision: IsoDateTime;
  trigger: IsoDateTime;
  parent: string | null;
  predecessor: string | null;
  owner: string | null;
  caseId: string | null;
  worker: string | null;
  agent: TaskAgentId | null;
  agentVersion: IsoDateTime | null;
  run: TaskAgentRunId | null;
  environment: string | null;
  thread: string | null;
  duty: string | null;
  dutyVersion: number | null;
  operation: string | null;
  effect: string | null;
  risk: number | null;
  status: string | null;
};
export type ImpactArtifact = {
  id: string;
  title: string;
  version: number;
  content: string;
  data: string | null;
  summary: string;
  source: string | null;
  updated: string;
};
type Field = readonly [EvidenceField, string | null | undefined];
type Entry = {
  node: ImpactTarget;
  stamp: unknown[];
  links: Set<string>;
  tasks: ImpactTask[];
  record?: WorkspaceCase;
  method?: WorkspaceMethod;
};
type Facts = Pick<DecisionImpactRequest, "previous" | "next">;
const digest = (a: unknown) =>
  NodeCrypto.createHash("sha256").update(JSON.stringify(a)).digest("hex");
export const actionReceipt = (input: Facts, target: ImpactTarget, action: ImpactAction) =>
  digest([target.proof, action, input.previous, input.next]);

// User input is literal text, never an expression. In particular 10 must not
// silently select 100, a substring of a contract id or a longer year.
export function literalPhrase(text: string) {
  if (!text.trim()) return /(?!)/giu;
  const pattern = text.replace(
    /[^\p{L}\p{N}]/gu,
    (c) => "\\u{" + c.codePointAt(0)!.toString(16) + "}",
  );
  // Match a whole value. 10 is not a standalone amount inside 10.50,
  // 12/10/27 or 10-12. Preserve literal punctuation (including $ and \).
  const word = "[\\p{L}\\p{M}\\p{N}_]";
  const numeric = "[,.:/\\-–‐−]";
  const left =
    (/^[\p{L}\p{M}\p{N}_]/u.test(text) ? "(?<!" + word + ")" : "") +
    (/^\p{N}/u.test(text) ? "(?<!\\p{N}" + numeric + ")(?<!\\p{N}[\\u00a0\\u202f])" : "");
  const right =
    (/[\p{L}\p{M}\p{N}_]$/u.test(text) ? "(?!" + word + ")" : "") +
    (/\p{N}$/u.test(text)
      ? "(?!" + numeric + "\\p{N})(?![\\u00a0\\u202f]\\p{N})(?! \\p{N}{3}(?!\\p{N}))"
      : "");
  const group = /^\p{N}{3}(?!\p{N})/u.test(text) ? "(?<!\\p{N} )" : "";
  return new RegExp(left + group + pattern + right, "giu");
}

function entry(
  kind: ImpactTarget["kind"],
  id: string,
  title: string,
  state: ImpactTarget["state"],
  stamp: unknown[],
): Entry {
  return {
    node: {
      key: kind + "/" + id,
      id,
      title,
      agents: [],
      recipients: [],
      kind,
      state,
      evidence: "linked",
      excerpt: "",
      parent: null,
      proof: "",
      options: ["review"],
      occurrences: 0,
      operation: "",
      via: [],
      changes: [],
    },
    stamp,
    links: new Set(),
    tasks: [],
  };
}

function match(target: Entry, re: RegExp, fields: readonly Field[]) {
  for (const [field, text] of fields) {
    if (!text) continue;
    re.lastIndex = 0;
    let found = re.exec(text);
    if (!found) continue;
    let count = 0;
    do {
      if (!target.node.occurrences && !count) {
        const index = found.index;
        target.node = {
          ...target.node,
          evidence: field,
          excerpt: (
            (index > 64 ? "…" : "") +
            text.slice(Math.max(0, index - 64), re.lastIndex + 85) +
            (re.lastIndex + 85 < text.length ? "…" : "")
          ).replace(/\s+/gu, " "),
        };
      }
      count++;
      found = re.exec(text);
    } while (found);
    target.node = { ...target.node, occurrences: target.node.occurrences + count };
  }
}
function methodTarget(method: WorkspaceMethod, re: RegExp, next: string) {
  const item = entry("method", method.id, method.name, "future", [method.version]);
  const changes: Array<ImpactTarget["changes"][number]> = [];
  let unsafe = false;
  match(item, re, [["name", method.name]]);
  const steps = method.steps.map((s, i) => {
    if (s.kind === "include") {
      item.links.add("method/" + s.id);
      return s;
    }
    const name = String(i + 1) + ". " + s.name;
    match(item, re, [
      ["name", s.name],
      ["guidance", s.stopWhen],
      ["guidance", s.skills],
      ["guidance", s.tools],
      ...s.templates.map((t) => ["file", t.name] as const),
    ]);
    const update = (field: EvidenceField, text: string, label = name) => {
      const before = item.node.occurrences;
      match(item, re, [[field, text]]);
      const count = item.node.occurrences - before;
      if (!count) return text;
      if (next.length * count > 12000) {
        unsafe = true;
        return text;
      }
      re.lastIndex = 0;
      const hit = re.exec(text)!;
      const lead = (hit.index > 46 ? "…" : "") + text.slice(Math.max(0, hit.index - 46), hit.index);
      const tail =
        text.slice(re.lastIndex, re.lastIndex + 46) + (re.lastIndex + 46 < text.length ? "…" : "");
      changes.push({ name: label, field, count, lead, match: hit[0], tail });
      // Use a callback to preserve literal replacement text.
      re.lastIndex = 0;
      return text.replace(re, () => next);
    };
    return {
      ...s,
      instruction: update("instruction", s.instruction),
      checks: update("checks", s.checks),
      example: update("guidance", s.example),
      ...(s.inputs ? { inputs: update("brief", s.inputs) } : {}),
      ...(s.specialists
        ? {
            specialists: s.specialists.map((p) => ({
              ...p,
              instruction: update("instruction", p.instruction, name + " · " + p.agentName),
            })),
          }
        : {}),
    };
  });
  const result = { ...method, steps };
  if (
    !unsafe &&
    changes.length &&
    changes.length <= 100 &&
    isMethod(result) &&
    JSON.stringify(result) !== JSON.stringify(method)
  ) {
    item.node = { ...item.node, options: ["template", "review"], changes };
    item.method = result;
  }
  return item;
}

function caseTarget(record: WorkspaceCase, re: RegExp) {
  const item = entry(
    "case",
    record.id,
    record.name,
    record.phase === "running"
      ? "work"
      : record.phase === "review" || record.phase === "changed"
        ? "pending"
        : "done",
    [record.revision, record.updatedAt, record.taskId],
  );
  item.record = record;
  match(item, re, [
    ["name", record.name],
    ["brief", record.instructions],
    ["result", record.pending?.result],
  ]);
  for (const entry of record.corrections ?? []) match(item, re, [["brief", entry.next]]);
  const agents = new Set<string>();
  const recipients = new Set<string>();
  for (const [i, s] of record.stages.entries()) {
    if (i >= record.current) {
      recipients.add(s.agentName);
      for (const p of s.specialists ?? []) recipients.add(p.agentName);
    }
    if (i === record.current) {
      agents.add(s.agentName);
      for (const p of s.specialists ?? []) agents.add(p.agentName);
    }
    const before = item.node.occurrences;
    match(item, re, [
      ["instruction", s.instruction],
      ["checks", s.checks],
      ["guidance", s.stopWhen],
      ["guidance", s.example],
      ["brief", s.inputs],
      ["name", s.name],
      ...s.templates.map((t) => ["file", t.name] as const),
      ...(s.specialists ?? []).map((t) => ["instruction", t.instruction] as const),
    ]);
    if (item.node.occurrences !== before) {
      agents.add(s.agentName);
      for (const p of s.specialists ?? []) agents.add(p.agentName);
    }
  }
  for (const f of record.files) match(item, re, [["file", f.name]]);
  for (const r of record.history)
    match(item, re, [
      ["result", r.result],
      ["guidance", r.note],
      ...(r.reports ?? []).map((x) => ["result", x.text] as const),
    ]);
  for (const r of record.reports ?? []) match(item, re, [["result", r.text]]);
  item.node = { ...item.node, agents: [...agents], recipients: [...recipients] };
  return item;
}

function addTask(item: Entry, t: ImpactTask, re: RegExp) {
  item.tasks.push(t);
  item.stamp.push([
    t.id,
    t.run,
    t.agent,
    t.agentVersion,
    t.revision,
    t.trigger,
    t.state,
    t.status,
    t.assignee,
    t.environment,
    t.duty,
    t.dutyVersion,
    t.risk,
    t.effect,
    t.operation,
  ]);
  if (!t.caseId)
    match(item, re, [
      ["name", t.title],
      ["instruction", t.description],
      ["result", t.output],
    ]);
  else if (item.record?.phase === "running" && t.output) match(item, re, [["result", t.output]]);
  match(item, re, [["operation", t.operation]]);
  const sent = t.effect === "confirmed",
    risk = t.risk || t.effect === "pending" || t.effect === "unknown";
  const node = item.node;
  const agents =
    t.worker && !node.agents.includes(t.worker) ? [...node.agents, t.worker] : node.agents;
  item.node = {
    ...node,
    agents,
    state: sent ? "sent" : risk && node.state !== "sent" ? "risk" : node.state,
    operation:
      sent || (risk && !node.operation) ? (t.operation?.slice(0, 200) ?? "") : node.operation,
  };
}

const active = (r: ImpactTask) => r.duty === "active" || r.duty === "queued";
const actionable = (item: Entry) => {
  if (item.method) return;
  const options: ImpactAction[] = [];
  const list = item.tasks;
  const current = item.record;
  const safe = item.node.state !== "sent" && item.node.state !== "risk";
  if (current) {
    if (safe && current.phase === "review" && current.pending) {
      options.push("redo");
      if (current.current + 1 < current.stages.length && (current.corrections?.length ?? 0) < 12)
        options.push("propagate");
    }
    if (current.phase === "running" && list.some(active)) options.push("pause");
  } else if (item.node.kind === "task") {
    const task = list[0]!;
    if (
      safe &&
      task.run &&
      task.agentVersion &&
      task.agent &&
      task.assignee === task.run &&
      task.environment === null &&
      task.status === "running"
    )
      options.push("correct");
    if (active(task)) options.push("pause");
  }
  options.push("review");
  item.node = { ...item.node, options };
};

export function buildDecisionGraph(
  input: Facts,
  methods: readonly WorkspaceMethod[],
  cases: readonly WorkspaceCase[],
  tasks: readonly ImpactTask[],
  artifacts: readonly ImpactArtifact[],
) {
  const re = literalPhrase(input.previous);
  const items = new Map<string, Entry>();
  const add = (e: Entry) => items.set(e.node.key, e);
  const owners = new Map<string, string>(),
    threads = new Map<string, string>();
  for (const m of methods) add(methodTarget(m, re, input.next));
  for (const c of cases) add(caseTarget(c, re));
  for (const t of tasks) {
    const target = t.caseId
      ? items.get("case/" + t.caseId)
      : entry(
          "task",
          t.id,
          t.title,
          /^(done|cancelled|canceled|verified|complete|completed)$/iu.test(t.state)
            ? "done"
            : active(t) || t.status === "running"
              ? "work"
              : "pending",
          [],
        );
    if (!target) continue;
    addTask(target, t, re);
    add(target);
    owners.set(t.id, target.node.key);
    if (t.thread) threads.set(t.thread, target.node.key);
  }
  for (const t of tasks) {
    const target = items.get(owners.get(t.id) ?? "");
    for (const id of [t.parent, t.predecessor, t.owner]) {
      const parent = id && owners.get(id);
      if (parent && target && parent !== target.node.key) target.links.add(parent);
    }
  }
  for (const art of artifacts) {
    const item = entry("artifact", art.id, art.title, "done", [art.version, art.updated]);
    match(item, re, [
      ["name", art.title],
      ["document", art.content],
      ["document", art.data],
      ["result", art.summary],
    ]);
    const source = art.source && threads.get(art.source);
    if (source) item.links.add(source);
    add(item);
  }
  // Propagate only along recorded, directed edges. A shared bot or a similar title
  // is never a dependency. Each record enters the queue once, even in a cycle.
  const children = new Map<string, Entry[]>(),
    seen = new Set<string>(),
    queue: Entry[] = [];
  for (const item of items.values()) {
    for (const source of item.links) {
      const linked = children.get(source) ?? [];
      linked.push(item);
      children.set(source, linked);
    }
    if (item.node.occurrences) {
      seen.add(item.node.key);
      queue.push(item);
    }
  }
  for (const item of queue) {
    for (const next of children.get(item.node.key) ?? []) {
      if (seen.has(next.node.key)) continue;
      seen.add(next.node.key);
      queue.push(next);
      next.node = { ...next.node, parent: item.node.key, excerpt: item.node.title };
      next.stamp.push([item.node.key, digest(item.stamp)]);
    }
  }
  for (const e of queue) {
    // A snapshot does not inherit later template edits. Only show its link when
    // both sides independently matched, never mark unrelated old cases affected.
    if (e.record && seen.has("method/" + e.record.method.id))
      e.links.add("method/" + e.record.method.id);
    const via = Array.from(e.links).filter((k) => seen.has(k));
    actionable(e);
    e.node = {
      ...e.node,
      via,
      proof: digest([
        input.previous,
        input.next,
        e.node.key,
        e.stamp,
        e.node.options,
        e.node.occurrences,
        via.map((k) => [k, digest(items.get(k)?.stamp)]),
      ]),
    };
  }
  return { targets: queue, scanned: items.size };
}
