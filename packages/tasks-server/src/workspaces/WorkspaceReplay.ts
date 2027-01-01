import type {
  WorkspaceMethod,
  ExpandedStage,
  WorkspaceCase,
  WorkspaceStage,
  LabScore,
  LabStep,
  TaskAgentId,
} from "@t3tools/tasks-contracts/v1";

export type WorkSample = {
  caseId: string;
  step: number;
  task: string;
  agent: string;
  created: string;
  started: string | null;
  run: string | null;
  ended: string | null;
  status: string | null;
  tokens: number | null;
};
export type StageTrace = {
  id: string;
  revision: number;
  version: number;
  name: string;
  profile: string;
  position: number;
  receives: boolean;
  agent: TaskAgentId;
  updated: string;
  score: LabScore;
};

function median(values: readonly (number | null)[]) {
  // Partial billing and missing turns must never look like a win for a candidate.
  const numbers = values.filter(
    (x): x is number => x !== null && Number.isSafeInteger(x) && x >= 0,
  );
  if (!numbers.length || numbers.length !== values.length) return null;
  numbers.sort((a, b) => a - b);
  const mid = Math.floor(numbers.length / 2);
  return numbers.length % 2 ? numbers[mid]! : Math.round((numbers[mid - 1]! + numbers[mid]!) / 2);
}
export function scoreSamples(items: readonly StageTrace[]): LabScore {
  const count = (key: "finished" | "first" | "changes" | "failures" | "reviews") =>
    items.reduce((sum, t) => sum + t.score[key], 0);
  const finished = items.filter((t) => t.score.finished > 0);
  return {
    total: items.length,
    finished: finished.length,
    first: count("first"),
    changes: count("changes"),
    failures: count("failures"),
    reviews: count("reviews"),
    elapsed: median(finished.map((t) => t.score.elapsed)),
    execution: median(finished.map((t) => t.score.execution)),
    wait: median(finished.map((t) => t.score.wait)),
    tokens: median(finished.map((t) => t.score.tokens)),
  };
}

// A match requires the same instructions, tools, criteria, attachments and review policy.
// Names or ordinals alone cannot establish that two steps do the same work.
export function stageProfile(s: WorkspaceStage) {
  return JSON.stringify([
    s.name,
    s.role,
    s.instruction,
    s.inputs,
    s.checks,
    s.skills,
    s.skill,
    s.station ?? "none",
    s.tools,
    s.example,
    s.stopWhen,
    s.review,
    s.templates.map((x) => x.id),
    s.specialists ?? [],
  ]);
}

// A coordinator may run several people in parallel. Merge their clock intervals
// instead of charging overlapping slots twice, or attributing a night in the
// approval queue to a worker. Missing timestamps are deliberately not zero.
export function activeTime(rows: readonly Pick<WorkSample, "started" | "ended">[]) {
  if (!rows.length) return null;
  const periods = rows
    .map((r) => [Date.parse(r.started ?? ""), Date.parse(r.ended ?? "")] as const)
    .sort(([x], [y]) => x - y);
  let total = 0,
    stop = -Infinity;
  for (const [a, b] of periods) {
    if (!Number.isFinite(a) || !Number.isFinite(b) || a > b) return null;
    total += Math.max(0, b - Math.max(a, stop));
    stop = Math.max(stop, b);
  }
  return Number.isSafeInteger(total) ? total : null;
}

export function workTraces(record: WorkspaceCase, work: readonly WorkSample[]): StageTrace[] {
  const byStep = new Map<number, WorkSample[]>();
  for (const row of work) {
    if (row.caseId !== record.id || !Number.isInteger(row.step)) continue;
    const set = byStep.get(row.step) ?? [];
    set.push(row);
    byStep.set(row.step, set);
  }
  const history = new Map<number, WorkspaceCase["history"][number][]>();
  for (const row of record.history) {
    const set = history.get(row.stage) ?? [];
    set.push(row);
    history.set(row.stage, set);
  }
  const traces: StageTrace[] = [];
  for (const [position, stage] of record.stages.entries()) {
    if (stage.path.length !== 1 || stage.path[0]?.id !== record.method.id) continue;
    const events = history.get(position) ?? [],
      last = events.at(-1),
      rows = byStep.get(position) ?? [];
    if (!events.length && !rows.length) continue;
    const finished = last?.decision === "approved" || last?.decision === "passed";
    const changes = events.filter(
      (e) => e.decision === "returned" || e.decision === "partial",
    ).length;
    const failures = rows.filter(
      (r) => r.status === "failed" || r.status === "blocked" || r.status === "interrupted",
    ).length;
    const since = rows.reduce((m, r) => Math.min(m, Date.parse(r.created)), Infinity);
    const elapsed = finished ? Date.parse(last.at) - since : NaN;
    const complete =
      rows.length > 0 &&
      rows.every((r) => r.run && r.ended) &&
      events.every(
        (e) =>
          rows.some((r) => r.run === e.runId && r.task === e.taskId) &&
          (e.reports ?? []).every((x) =>
            rows.some((r) => r.run === x.runId && r.task === x.taskId),
          ),
      );
    const duration = complete && Number.isSafeInteger(elapsed) && elapsed >= 0 ? elapsed : null;
    const execution = complete && duration !== null ? activeTime(rows) : null;
    const waits = events
      .filter((e) => e.decision !== "passed")
      .map((e) => {
        const end = rows.find((r) => r.run === e.runId)?.ended;
        return end ? Math.max(0, Date.parse(e.at) - Date.parse(end)) : NaN;
      });
    const wait = waits.reduce((sum, n) => sum + n, 0);
    const changedOwner = rows.some(
      (r) => r.agent !== stage.agentId && !stage.specialists?.some((s) => s.agentId === r.agent),
    );
    const tokens = rows.reduce((sum, r) => sum + (r.tokens ?? NaN), 0);
    traces.push({
      id: record.id,
      revision: record.revision,
      version: record.method.version,
      name: record.name,
      profile: stageProfile(stage),
      position,
      receives: stage.receivePrevious,
      agent: stage.agentId,
      updated: changedOwner ? "" : stage.agentUpdatedAt,
      score: {
        total: 1,
        finished: Number(finished),
        first: Number(finished && !changes && !failures),
        changes,
        failures,
        reviews: waits.length,
        elapsed: duration,
        execution:
          execution !== null && duration !== null && execution <= duration ? execution : null,
        wait: duration !== null && Number.isSafeInteger(wait) && wait <= duration ? wait : null,
        tokens: complete && Number.isSafeInteger(tokens) && tokens >= 0 ? tokens : null,
      },
    });
  }
  return traces;
}

// Undo creates a fresh version. Reuse an older case only if its entire
// expanded plan matches, including every nested version and participant.
export function sameRestoredPlan(
  method: WorkspaceMethod,
  stages: readonly ExpandedStage[],
  prior: { method: WorkspaceCase["method"]; stages: readonly ExpandedStage[] },
) {
  if (
    prior.method.id !== method.id ||
    prior.method.name !== method.name ||
    prior.method.version >= method.version ||
    prior.stages.length !== stages.length
  )
    return false;
  return stages.every((stage, i) => {
    const old = prior.stages[i]!;
    return (
      old.agentId === stage.agentId &&
      old.path.length === stage.path.length &&
      old.path.every(
        (p, k) =>
          p.id === stage.path[k]?.id &&
          p.name === stage.path[k]?.name &&
          (k === 0
            ? p.id === method.id && p.version === prior.method.version
            : p.version === stage.path[k]?.version),
      ) &&
      stageProfile(stage) === stageProfile(old)
    );
  });
}

export type StageStudy = {
  position: number;
  current: StageTrace[];
  alternatives: Map<TaskAgentId, StageTrace[]>;
  step: LabStep;
};
export function studyMethod(
  method: WorkspaceMethod,
  all: readonly StageTrace[],
  versions: ReadonlyMap<string, string>,
  closed: readonly {
    id: string;
    method: { version: number };
    stages: readonly { path: readonly { id: string }[]; receivePrevious: boolean }[];
  }[],
  restored: ReadonlySet<string> = new Set(),
) {
  const steps: StageStudy[] = [];
  const root = closed.filter((c) => c.method.version === method.version || restored.has(c.id));
  const positions = new Map(
    root.map((c) => [
      c.id,
      c.stages.flatMap((s, i) => (s.path.length === 1 && s.path[0]?.id === method.id ? [i] : [])),
    ]),
  );
  const occurrences = new Map<string, number>();
  const profiles = method.steps.map((s) => {
    if (s.kind !== "stage") return null;
    const profile = stageProfile(s);
    occurrences.set(profile, 1 + (occurrences.get(profile) ?? 0));
    return profile;
  });
  const grouped = new Map<string, StageTrace[]>();
  for (const row of all) {
    const group = grouped.get(row.profile) ?? [];
    group.push(row);
    grouped.set(row.profile, group);
  }
  let position = -1;
  for (const [step, s] of method.steps.entries()) {
    if (s.kind === "include") continue;
    position++;
    const profile = profiles[step]!;
    const samples = grouped.get(profile) ?? [];
    const alternatives = new Map<TaskAgentId, StageTrace[]>();
    const current: StageTrace[] = [];
    const eligible: StageTrace[] = [];
    for (const t of samples) {
      // A template can contain the same step twice. Do not mix the roles.
      const matches = t.version === method.version || restored.has(t.id);
      if (matches && t.position !== positions.get(t.id)?.[position]) continue;
      if (!matches && occurrences.get(profile) !== 1) continue;
      if (!t.updated || versions.get(t.agent) !== t.updated) continue;
      if (t.agent === s.agentId) {
        if (matches) current.push(t);
        continue;
      }
      if (!s.specialists?.some((p) => p.agentId === t.agent)) eligible.push(t);
    }
    const before = scoreSamples(current);
    const handoffs = new Set(current.map((t) => t.receives));
    for (const t of eligible) {
      if (!handoffs.has(t.receives)) continue;
      const list = alternatives.get(t.agent) ?? [];
      list.push(t);
      alternatives.set(t.agent, list);
    }
    const reorder =
      step > 0 &&
      method.steps[step - 1]?.kind === "stage" &&
      root.length > 0 &&
      root.every((c) => {
        const index = positions.get(c.id)?.[position] ?? -1;
        return (
          index >= 1 &&
          c.stages[index - 1]?.path.length === 1 &&
          !c.stages[index - 1]?.receivePrevious &&
          !c.stages[index]?.receivePrevious &&
          !c.stages[index + 1]?.receivePrevious
        );
      });
    let candidate: TaskAgentId | undefined,
      suggestion: LabStep["suggestion"] = "observe",
      gain = 0;
    for (const [agent, list] of alternatives) {
      const after = scoreSamples(list);
      if (
        s.skill ||
        handoffs.size !== 1 ||
        before.finished < 2 ||
        after.finished < 2 ||
        after.failures ||
        after.finished !== after.total ||
        after.first * before.finished < before.first * after.finished
      )
        continue;
      for (const field of ["execution", "tokens"] as const) {
        const a = before[field],
          b = after[field];
        if (a === null || b === null || !a || b >= a * 0.9 || 1 - b / a <= gain) continue;
        candidate = agent;
        gain = 1 - b / a;
        suggestion = field === "execution" ? "speed" : "tokens";
      }
    }
    if (!candidate) {
      if (before.changes > 0) suggestion = "returns";
      else if (before.failures) suggestion = "failure";
      else if ((before.wait ?? 0) > (before.execution ?? Infinity))
        suggestion = reorder ? "move" : "wait";
    }
    steps.push({
      position,
      current,
      alternatives,
      step: { step, score: before, reorder, suggestion, ...(candidate ? { candidate } : {}) },
    });
  }
  return steps;
}
