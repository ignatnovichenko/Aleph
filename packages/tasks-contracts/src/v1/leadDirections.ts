import {
  IsoDateTime,
  MessageId,
  ProjectId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import { TaskAgentId, type TaskAgent } from "./agents.ts";
import { TaskId, type TaskListItemsResult, sameTaskStatus } from "./tasks.ts";

/** A saved bot can have user-edited triggers. Never rewrite them to force a handoff. */
export function canReceiveTeamTask(agent: TaskAgent, projectId: ProjectId): boolean {
  return (
    agent.enabled &&
    agent.archivedAt === null &&
    (agent.projectId === null || agent.projectId === projectId) &&
    agent.startRunStatuses.length === 0 &&
    (agent.startStatuses.length === 0 ||
      agent.startStatuses.some((s) => sameTaskStatus(s, "To Do"))) &&
    agent.startTags.every((tag) => tag === `bot:${agent.id}`)
  );
}

const version = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const directionId = TrimmedNonEmptyString.check(Schema.isMaxLength(100));

/** Capture what the person reviewed, without copying private task bodies or output. */
export const DirectionTaskRef = Schema.Struct({
  id: TaskId,
  updatedAt: IsoDateTime,
  runId: Schema.NullOr(TrimmedNonEmptyString),
  runStatus: Schema.NullOr(Schema.String),
  stopId: Schema.NullOr(TrimmedNonEmptyString),
});
export type DirectionTaskRef = typeof DirectionTaskRef.Type;
export type DirectionTask = TaskListItemsResult["tasks"][number];

export const captureDirectionTask = (task: DirectionTask): DirectionTaskRef => ({
  id: task.id,
  updatedAt: task.updatedAt,
  runId: task.assigneeAgentRunId,
  runStatus: task.latestRunStatus ?? null,
  stopId: task.latestStop?.runId ?? null,
});
export const matchesDirectionTask = (task: DirectionTask, reference: DirectionTaskRef) =>
  task.id === reference.id &&
  task.updatedAt === reference.updatedAt &&
  task.assigneeAgentRunId === reference.runId &&
  (task.latestRunStatus ?? null) === reference.runStatus &&
  (task.latestStop?.runId ?? null) === reference.stopId;

// A named team is a snapshot of existing bots, never a copy of their memory,
// credentials, permissions or model settings. Old briefs remain valid.
export const DirectionTeam = Schema.Struct({
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
  leadId: TaskAgentId,
  members: Schema.Array(
    Schema.Struct({
      agentId: TaskAgentId,
      role: TrimmedNonEmptyString.check(Schema.isMaxLength(500)),
    }),
  ).check(Schema.isMinLength(1)),
});
export type DirectionTeam = typeof DirectionTeam.Type;

const planMethod = Schema.Literals(["parallel", "compare", "check", "sequence", "single"]);
const proposedWork = Schema.Struct({
  agentId: TaskAgentId,
  role: TrimmedNonEmptyString.check(Schema.isMaxLength(500)),
  instruction: TrimmedNonEmptyString.check(Schema.isMaxLength(1200)),
  after: Schema.Array(TaskAgentId),
  sourceIds: Schema.Array(TaskId),
  review: Schema.Boolean,
});
export const ProposeTeam = Schema.Struct({
  goal: TrimmedNonEmptyString.check(Schema.isMaxLength(600)),
  outcome: TrimmedNonEmptyString.check(Schema.isMaxLength(1800)),
  askBefore: TrimmedNonEmptyString.check(Schema.isMaxLength(1800)),
  teamName: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
  leadId: TaskAgentId,
  method: planMethod,
  rationale: TrimmedNonEmptyString.check(Schema.isMaxLength(800)),
  assumptions: Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(500))).check(
    Schema.isMaxLength(12),
  ),
  conflicts: Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(500))).check(
    Schema.isMaxLength(12),
  ),
  assignments: Schema.Array(proposedWork).check(Schema.isMinLength(1)),
});
export type ProposeTeam = typeof ProposeTeam.Type;
export const BriefPreparation = Schema.Struct({
  messageId: MessageId,
  revision: version,
  // This is visible to the owner only. No raw chat goes into a worker prompt.
  request: TrimmedNonEmptyString.check(Schema.isMaxLength(32000)),
  method: planMethod,
  rationale: ProposeTeam.fields.rationale,
  assumptions: ProposeTeam.fields.assumptions,
  conflicts: ProposeTeam.fields.conflicts,
  resolution: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(1200))),
  assignments: Schema.Array(proposedWork),
});
export type BriefPreparation = typeof BriefPreparation.Type;

export const StageBudget = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10000000000 }));
export const DirectionBrief = Schema.Struct({
  tokenBudget: Schema.optional(StageBudget),
  // One owner-authored fact per line. The lead may point a specialist to
  // a single approved fact. No permission prompts or free-form sends.
  sharedFacts: Schema.optional(
    Schema.Array(
      TrimmedNonEmptyString.check(Schema.isMaxLength(600), Schema.isPattern(/^[^\n\r]+$/)),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(24)),
  ),
  preparation: Schema.optional(BriefPreparation),
  deadline: Schema.optional(
    IsoDateTime.check(Schema.isPattern(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/)),
  ),
  priority: Schema.optional(Schema.Literals(["normal", "urgent"])),
  goal: TrimmedNonEmptyString.check(Schema.isMaxLength(600)),
  outcome: TrimmedNonEmptyString.check(Schema.isMaxLength(1800)),
  askBefore: TrimmedNonEmptyString.check(Schema.isMaxLength(1800)),
  tasks: Schema.Array(DirectionTaskRef),
  team: Schema.optional(DirectionTeam),
});
export type DirectionBrief = typeof DirectionBrief.Type;

export const LeadScope = Schema.Struct({
  projectId: ProjectId,
  agentId: TaskAgentId,
  leadRevision: version,
});
export type LeadScope = typeof LeadScope.Type;

/** Launch is a separate, owner-only command. One version can be launched once.
 * The server derives all task IDs, recipients and source references. */
const Assignment = Schema.Struct({
  agentId: TaskAgentId,
  agentUpdatedAt: IsoDateTime,
  instruction: TrimmedNonEmptyString.check(Schema.isMaxLength(1200)),
  // Absent values preserve already saved launches. An empty source subset
  // intentionally shares none of the linked work with this specialist.
  after: Schema.optional(Schema.Array(TaskAgentId)),
  sourceIds: Schema.optional(Schema.Array(TaskId)),
  review: Schema.optional(Schema.Boolean),
});
export const StartDirection = Schema.Struct({
  ...LeadScope.fields,
  id: directionId,
  expectedVersion: version,
  acceptProposal: Schema.optional(Schema.Boolean),
  assignments: Schema.Array(Assignment).check(Schema.isMinLength(1)),
});
export type StartDirection = typeof StartDirection.Type;

// Returns ordered parallel groups for the launch preview and the scheduler.
// A null plan has a cycle, a missing member or a dependency on the final lead.
export function teamPhases(
  lead: TaskAgentId,
  parts: ReadonlyArray<{
    readonly agentId: TaskAgentId;
    readonly after?: readonly TaskAgentId[] | undefined;
    readonly review?: boolean | undefined;
  }>,
) {
  const members = new Map(parts.map((p) => [p.agentId, p]));
  if (members.size !== parts.length || !members.has(lead)) return null;
  const needs = new Map<TaskAgentId, number>();
  const next = new Map<TaskAgentId, TaskAgentId[]>();
  let roots: TaskAgentId[] = [];
  for (const p of parts) {
    const dependencies = p.after ?? [];
    if (p.agentId === lead) {
      if (dependencies.length || p.review) return null;
      continue;
    }
    if (new Set(dependencies).size !== dependencies.length || (p.review && !dependencies.length))
      return null;
    needs.set(p.agentId, dependencies.length);
    if (!dependencies.length) roots.push(p.agentId);
    for (const id of dependencies) {
      if (id === p.agentId || id === lead || !members.has(id)) return null;
      const group = next.get(id) ?? [];
      group.push(p.agentId);
      next.set(id, group);
    }
  }
  const waves: TaskAgentId[][] = [];
  let count = 0;
  while (roots.length) {
    const ready: TaskAgentId[] = [];
    for (const id of roots) {
      count++;
      for (const to of next.get(id) ?? []) {
        const left = needs.get(to)! - 1;
        needs.set(to, left);
        if (!left) ready.push(to);
      }
    }
    waves.push(roots);
    roots = ready;
  }
  if (count !== parts.length - 1) return null;
  waves.push([lead]);
  return waves;
}

export const DirectionRun = Schema.Struct({
  previous: Schema.optional(
    Schema.Struct({
      id: TrimmedNonEmptyString,
      taskId: TaskId,
      version: IsoDateTime,
      at: IsoDateTime,
      changed: Schema.Array(TaskId),
    }),
  ),
  accepted: Schema.optional(
    Schema.Struct({
      at: IsoDateTime,
      version: IsoDateTime,
      runId: TrimmedNonEmptyString,
      taskId: TaskId,
    }),
  ),
  tokenBudget: Schema.optional(StageBudget),
  queuePausedAt: Schema.optional(IsoDateTime),
  queueRevision: Schema.optional(Schema.Int),
  budgetHold: Schema.optional(Schema.Literals(["incomplete", "spent"])),
  id: TrimmedNonEmptyString,
  startedAt: IsoDateTime,
  phase: Schema.Literals(["specialists", "coordinator", "stale"]),
  assignments: Schema.Array(
    Schema.Struct({
      ...Assignment.fields,
      reused: Schema.optional(
        Schema.Struct({ runId: TrimmedNonEmptyString, version: IsoDateTime }),
      ),
      // The coordinator receives a task only when all specialists have actually returned their work.
      taskId: Schema.NullOr(TaskId),
      received: Schema.optional(
        Schema.Array(
          Schema.Struct({
            taskId: TaskId,
            runId: TrimmedNonEmptyString,
            version: IsoDateTime,
          }),
        ),
      ),
    }),
  ),
});
export type DirectionRun = typeof DirectionRun.Type;

export const DirectionReplacement = Schema.Struct({
  previous: TaskId,
  source: DirectionTaskRef,
  caseId: TrimmedNonEmptyString,
  revision: version,
  step: version,
  label: TrimmedNonEmptyString,
});
export type DirectionReplacement = typeof DirectionReplacement.Type;

export const LeadDirection = Schema.Struct({
  id: directionId,
  version,
  assigned: Schema.Boolean,
  proposed: Schema.optional(Schema.Boolean),
  run: Schema.optional(DirectionRun),
  // Derived live. Only the owner's visible task and case identifiers cross
  // the wire, never another direction's private evidence or instructions.
  inputHold: Schema.optional(
    Schema.Struct({
      reason: Schema.Literals(["review", "changed"]),
      tasks: Schema.Array(TaskId),
      cases: Schema.Array(TrimmedNonEmptyString),
      replacements: Schema.optional(Schema.Array(DirectionReplacement)),
      token: TrimmedNonEmptyString,
      causes: Schema.Array(TrimmedNonEmptyString),
    }),
  ),
  updatedAt: IsoDateTime,
  brief: DirectionBrief,
});
export type LeadDirection = typeof LeadDirection.Type;

const change = { ...LeadScope.fields, id: directionId, expectedVersion: version };
export const ChangeDirection = Schema.Union([
  Schema.Struct({ ...change, action: Schema.Literal("assign"), brief: DirectionBrief }),
  Schema.Struct({ ...change, action: Schema.Literals(["release", "archive"]) }),
]);
export type ChangeDirection = typeof ChangeDirection.Type;
