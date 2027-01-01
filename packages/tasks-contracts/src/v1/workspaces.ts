import {
  IsoDateTime,
  MessageId,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts/baseSchemas";
import { AgentChatFileAttachment } from "@t3tools/contracts/chatAttachment";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as Schema from "effect/Schema";
import { TaskAgentId, type TaskAgent } from "./agents.ts";
import { canReceiveTeamTask } from "./leadDirections.ts";
import { TaskId } from "./tasks.ts";
import { StationApp } from "./workforce.ts";
import { SavedWorkspaceRows, WorkspaceRows } from "./workspaceRows.ts";
import { BatchSummary, WorkspaceReviewCopy } from "./workspaceOperations.ts";
import {
  InputChange,
  InputNotice,
  MAX_WORKSPACE_LINKS,
  WorkspaceInputDecision,
  WorkspaceInputPreview,
  WorkspaceInputs,
  WorkspaceLink,
} from "./workspaceInputs.ts";
export * from "./workspaceInputs.ts";
import { WorkspaceConsultation } from "./workspaceChat.ts";
export * from "./workspaceRows.ts";
export * from "./workspaceOperations.ts";
export * from "./workspaceChat.ts";

const Key = TrimmedNonEmptyString.check(Schema.isPattern(/^[a-zA-Z0-9_-]{8,100}$/));
const Title = TrimmedNonEmptyString.check(Schema.isMaxLength(160));
const Note = Schema.String.check(Schema.isMaxLength(4000));
const Instruction = TrimmedNonEmptyString.check(Schema.isMaxLength(6000));
const Scope = { projectId: ProjectId };
// Only the server stamps a claimed copy. An input may come from an older
// workstation without a digest. Never trust a client-supplied digest.
export const WorkspaceFile = Schema.Struct({
  ...AgentChatFileAttachment.fields,
  contentDigest: Schema.optional(Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))),
});
const File = WorkspaceFile;
export type WorkspaceFile = typeof File.Type;

// Up invokes only one native Claude skill per message. A reference is
// specific to the provider and catalog entry. It never contains a file path.
export const WorkspaceSkill = Schema.Struct({
  instanceId: ProviderInstanceId,
  name: Title,
  driver: Schema.Literals(["codex", "claudeAgent"]),
  source: TrimmedNonEmptyString.check(Schema.isMaxLength(100)),
});
export type WorkspaceSkill = typeof WorkspaceSkill.Type;

export function availableWorkspaceSkills(
  provider: ServerProvider | undefined,
  cwd: string,
  agent: TaskAgent,
) {
  if (
    !provider ||
    !provider.enabled ||
    !provider.installed ||
    (provider.driver !== "codex" && provider.driver !== "claudeAgent") ||
    provider.instanceId !== agent.config.modelSelection.instanceId
  )
    return [];
  const workspace = provider.workspaceSnapshots?.find((s) => s.cwd === cwd);
  if (!workspace || workspace.fallbackCwd || workspace.slashCommandsPending) return [];
  const counts = new Map<string, number>();
  const allowed = agent.config.skills;
  for (const s of workspace.skills)
    counts.set(s.name.toLowerCase(), (counts.get(s.name.toLowerCase()) ?? 0) + 1);
  return workspace.skills.filter(
    (s) =>
      s.enabled &&
      !s.userInvocationOnly &&
      s.userInvocable !== false &&
      counts.get(s.name.toLowerCase()) === 1 &&
      (!allowed || allowed.includes(s.name)) &&
      s.name.length <= 160 &&
      /^[a-zA-Z][a-zA-Z0-9_-]*(?::[a-zA-Z0-9_-]+)*$/.test(s.name),
  );
}
export const StageSpecialist = Schema.Struct({
  station: Schema.optional(StationApp),
  agentId: TaskAgentId,
  agentUpdatedAt: IsoDateTime,
  agentName: Title,
  instruction: Instruction,
});
export type StageSpecialist = typeof StageSpecialist.Type;
const ParallelResult = Schema.Struct({
  name: Title,
  instruction: Instruction,
  taskId: TaskId,
  runId: TrimmedNonEmptyString,
  text: Schema.String,
});
export type ParallelResult = typeof ParallelResult.Type;
export const WorkspaceStage = Schema.Struct({
  station: Schema.optional(StationApp),
  specialists: Schema.optional(Schema.Array(StageSpecialist).check(Schema.isMaxLength(48))),
  kind: Schema.Literal("stage"),
  name: Title,
  role: Schema.optional(Title),
  agentId: TaskAgentId,
  instruction: Instruction,
  /** A request for fresh inputs at the start of each case, never historical attachments. */
  inputs: Schema.optional(Note),
  checks: Instruction,
  skills: Note,
  skill: Schema.optional(WorkspaceSkill),
  tools: Note,
  example: Note,
  stopWhen: Note,
  review: Schema.Boolean,
  templates: Schema.Array(File),
});
export type WorkspaceStage = typeof WorkspaceStage.Type;
export const WorkspaceMethod = Schema.Struct({
  id: Key,
  name: Title,
  version: NonNegativeInt,
  steps: Schema.Array(
    Schema.Union([WorkspaceStage, Schema.Struct({ kind: Schema.Literal("include"), id: Key })]),
  ).check(Schema.isMinLength(1)),
});
export type WorkspaceMethod = typeof WorkspaceMethod.Type;
export type WorkspaceStep = WorkspaceMethod["steps"][number];

const Origin = Schema.Struct({ id: Key, version: PositiveInt, name: Title });
const ExpandedStage = Schema.Struct({
  ...WorkspaceStage.fields,
  path: Schema.Array(Origin),
});
export type ExpandedStage = typeof ExpandedStage.Type;
export type WorkspacePlan =
  | { ok: true; stages: readonly ExpandedStage[] }
  | { ok: false; error: "cycle" | "missing" | "size" };

/** References are by project-local ID. Reusing the same child in two branches
 * is legitimate. Reject expansion bombs even when the dependency graph is acyclic. */
export function resolveWorkspace(
  methods: readonly WorkspaceMethod[],
  rootId: string,
): WorkspacePlan {
  return expandWorkspace(new Map(methods.map((m) => [m.id, m])), rootId);
}

/** Resolve the same versioned directory with a single lookup index. */
export function resolveWorkspaceDirectory(methods: readonly WorkspaceMethod[]) {
  const byId = new Map(methods.map((method) => [method.id, method]));
  return methods.map((method) => ({ method, plan: expandWorkspace(byId, method.id) }));
}
function expandWorkspace(
  byId: ReadonlyMap<string, WorkspaceMethod>,
  rootId: string,
): WorkspacePlan {
  const stages: ExpandedStage[] = [];
  const path: (typeof Origin.Type)[] = [];
  const pending = new Set<string>();
  let size = 0;
  function expand(id: string): "cycle" | "missing" | "size" | undefined {
    if (pending.has(id)) return "cycle";
    const method = byId.get(id);
    if (!method) return "missing";
    if (path.length >= 64) return "size";
    pending.add(id);
    path.push({ id, name: method.name, version: method.version });
    for (const step of method.steps) {
      if (step.kind === "include") {
        const issue = expand(step.id);
        if (issue) return issue;
      } else {
        const stage = { ...step, path: [...path] };
        size += JSON.stringify(stage).length;
        if (size > 1_000_000 || stages.length >= 512) return "size";
        stages.push(stage);
      }
    }
    pending.delete(id);
    path.pop();
  }
  const error = expand(rootId);
  return error ? { ok: false, error } : { ok: true, stages };
}

// Only local TaskAgentService delivery can bind an attachment to this case's thread.
export const canRunWorkspaceStage = (agent: TaskAgent, projectId: ProjectId) =>
  agent.runOn == null && canReceiveTeamTask(agent, projectId);
export const needsWorkspaceReview = (stage: WorkspaceStage) =>
  stage.review || stage.stopWhen.trim().length > 0;

const Assignment = Schema.Struct({
  agentId: TaskAgentId,
  agentUpdatedAt: IsoDateTime,
  files: Schema.Array(NonNegativeInt),
  receivePrevious: Schema.Boolean,
});
export type WorkspaceAssignment = typeof Assignment.Type;
const CaseStage = Schema.Struct({
  ...ExpandedStage.fields,
  ...Assignment.fields,
  agentName: Schema.String,
});
export type CaseStage = typeof CaseStage.Type;
export const WorkspacePartial = Schema.Struct({
  accepted: Instruction,
  remaining: Instruction,
  sources: Schema.Array(
    Schema.Struct({
      key: TrimmedNonEmptyString.check(Schema.isMaxLength(300)),
      location: TrimmedNonEmptyString.check(Schema.isMaxLength(500)),
    }),
  ).check(Schema.isMinLength(1)),
});
export type WorkspacePartial = typeof WorkspacePartial.Type;
const CheckTarget = Schema.Struct({
  agentId: TaskAgentId,
  agentUpdatedAt: IsoDateTime,
  threadId: ThreadId,
  leadRevision: Schema.optional(NonNegativeInt),
});
const Quote = Schema.Struct({
  messageId: MessageId,
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(4000)),
});
const DesktopCheck = Schema.Struct({
  ...CheckTarget.fields,
  agentName: Schema.String,
  requestId: MessageId,
  at: IsoDateTime,
  runId: RunId,
  quote: Schema.optional(Quote),
});
export type WorkspaceCheck = typeof DesktopCheck.Type;
const Review = Schema.Struct({
  ownerReview: Schema.optional(WorkspaceReviewCopy),
  original: Schema.optional(Schema.String),
  reports: Schema.optional(Schema.Array(ParallelResult)),
  stage: NonNegativeInt,
  taskId: TaskId,
  runId: TrimmedNonEmptyString,
  result: Schema.String,
  files: Schema.Array(NonNegativeInt),
  decision: Schema.Literals(["passed", "approved", "returned", "partial"]),
  partial: Schema.optional(WorkspacePartial),
  check: Schema.optional(DesktopCheck),
  sharedQuote: Schema.optional(Schema.Boolean),
  note: Note,
  at: IsoDateTime,
});
export type CaseReview = typeof Review.Type;
export const CaseHeader = Schema.Struct({
  inputNotice: Schema.optional(InputNotice),
  sourceIds: Schema.optional(
    Schema.Array(
      Schema.Struct({
        kind: Schema.Literals(["case", "artifact"]),
        id: TrimmedNonEmptyString,
        version: PositiveInt,
      }),
    ),
  ),
  // Only identifiers and the public step label are needed by board projections.
  // Never project specialist reports, private prompts or files into an index.
  stepLabel: Schema.optional(Title),
  // Count only the next recipients in the running case, never the editable template.
  waitingRecipients: Schema.optional(NonNegativeInt),
  groupTaskIds: Schema.optional(Schema.Array(TaskId)),
  intake: Schema.optional(Schema.Struct({ id: Key, taskId: TaskId, label: Title })),
  id: Key,
  name: Title,
  method: Origin,
  revision: PositiveInt,
  updatedAt: IsoDateTime,
  phase: Schema.Literals(["running", "review", "changed", "done", "cancelled"]),
  current: NonNegativeInt,
  count: PositiveInt,
  taskId: TaskId,
});
export type CaseHeader = typeof CaseHeader.Type;
const PendingResult = Schema.Struct({
  runId: TrimmedNonEmptyString,
  taskUpdatedAt: IsoDateTime,
  result: Schema.String,
  status: Schema.String,
  canApprove: Schema.Boolean,
});
const PendingGroup = Schema.Array(Schema.Struct({ taskId: TaskId, agentId: TaskAgentId }));
const WaitingReview = Schema.Struct({
  stage: NonNegativeInt,
  taskId: TaskId,
  pending: Schema.NullOr(PendingResult),
  parallel: Schema.optional(PendingGroup),
  ownerReview: Schema.optional(WorkspaceReviewCopy),
  reports: Schema.optional(Schema.Array(ParallelResult)),
  check: Schema.optional(DesktopCheck),
});
export const WorkspaceCase = Schema.Struct({
  // Live projection, never trusted back as a command or persisted in a case.
  inputs: Schema.optional(WorkspaceInputs),
  inputHistory: Schema.optional(
    Schema.Array(
      Schema.Struct({
        at: IsoDateTime,
        note: Note,
        revision: PositiveInt,
        taskId: TaskId,
        changes: Schema.Array(InputChange),
        restarted: Schema.optional(NonNegativeInt),
        retired: Schema.Array(Review),
        superseded: Schema.optional(Schema.Array(WaitingReview)),
        previous: Schema.optional(PendingResult),
        reviewed: Schema.optional(WorkspaceReviewCopy),
        reports: Schema.optional(Schema.Array(ParallelResult)),
        tasks: Schema.optional(Schema.Array(TaskId)),
      }),
    ),
  ),
  // Previously accepted, independent stages to reuse only after their inputs
  // and task receipts have been rechecked at the handoff.
  preserved: Schema.optional(Schema.Array(Review)),
  parked: Schema.optional(Schema.Array(WaitingReview)),
  ownerReview: Schema.optional(WorkspaceReviewCopy),
  savedReviews: Schema.optional(
    Schema.Array(
      Schema.Struct({
        stage: NonNegativeInt,
        taskId: TaskId,
        at: IsoDateTime,
        review: WorkspaceReviewCopy,
      }),
    ),
  ),
  // Only an explicit whole-case correction is shared with the remaining steps.
  corrections: Schema.optional(
    Schema.Array(
      Schema.Struct({
        from: NonNegativeInt,
        previous: TrimmedNonEmptyString.check(Schema.isMaxLength(220)),
        next: TrimmedNonEmptyString.check(Schema.isMaxLength(1200)),
        at: IsoDateTime,
      }),
    ).check(Schema.isMaxLength(12)),
  ),
  ...CaseHeader.fields,
  // An active group owns a separate native task per specialist. Only its coordinator
  // is allowed to deliver the final step result or hand work to the next step.
  parallel: Schema.optional(PendingGroup),
  progress: Schema.optional(
    Schema.Array(
      Schema.Struct({
        taskId: TaskId,
        status: Schema.String,
        ready: Schema.Boolean,
      }),
    ),
  ),
  reports: Schema.optional(Schema.Array(ParallelResult)),
  rowChecks: Schema.optional(Schema.Array(SavedWorkspaceRows)),
  check: Schema.optional(DesktopCheck),
  instructions: Note,
  stages: Schema.Array(CaseStage),
  files: Schema.Array(File),
  history: Schema.Array(Review),
  latest: Schema.optional(
    Schema.Struct({ status: Schema.String, runStatus: Schema.NullOr(Schema.String) }),
  ),
  pending: Schema.NullOr(PendingResult),
});
export type WorkspaceCase = typeof WorkspaceCase.Type;

export function workspaceResult(record: WorkspaceCase) {
  const result = record.phase === "done" ? record.history.at(-1)?.result : record.pending?.result;
  return result === undefined ? undefined : (record.ownerReview?.text ?? result);
}

// These are the only stored sources that an independent reviewer may
// receive. File keys resolve against the case snapshot, never the live method.
export function workspaceReviewSources(record: WorkspaceCase) {
  const stage = record.stages[record.current]!;
  const entries: { key: string; name: string; text?: string; file?: WorkspaceFile }[] = [];
  if (record.instructions.trim())
    entries.push({ key: "brief", name: record.name, text: record.instructions });
  const done = record.phase === "done";
  const previous = record.history.at(done ? -2 : -1);
  if (previous?.result.trim() && (previous.stage === record.current || stage.receivePrevious))
    entries.push({
      key: "previous",
      name: record.stages[previous.stage]!.name,
      text: previous.result,
    });
  const check = done ? record.history.at(-1)?.check : record.check;
  if (check?.quote) entries.push({ key: "app", name: check.agentName, text: check.quote.text });
  for (const i of stage.files) {
    const file = record.files[i];
    if (file) entries.push({ key: "file:" + i, name: file.name, file });
  }
  for (const [i, file] of stage.templates.entries())
    entries.push({ key: "template:" + i, name: file.name, file });
  return entries;
}

/** References are scoped to this stage, including only a quote the owner
 * explicitly copied from its linked desktop check. No arbitrary URLs or paths. */
export function workspaceEvidence(record: WorkspaceCase) {
  const stage = record.stages[record.current]!;
  const choices = stage.files.map((index) => ({
    key: `file:${index}`,
    name: record.files[index]!.name,
  }));
  const previous = record.history.at(-1);
  if (
    previous &&
    (previous.stage === record.current || stage.receivePrevious) &&
    previous.result.trim()
  ) {
    choices.push({ key: `task:${previous.taskId}`, name: record.stages[previous.stage]!.name });
  }
  if (record.check?.quote) {
    choices.push({ key: "check:" + record.check.requestId, name: record.check.agentName });
  }
  return choices;
}

export function evidenceLabel(record: WorkspaceCase, key: string) {
  if (key.startsWith("file:")) return record.files[Number(key.slice(5))]?.name;
  if (key.startsWith("check:")) {
    const requestId = key.slice(6);
    return record.check?.requestId === requestId
      ? record.check.agentName
      : record.history.find((h) => h.check?.requestId === requestId)?.check?.agentName;
  }
  const issued = record.history.find((h) => key === `task:${h.taskId}`);
  return issued ? record.stages[issued.stage]!.name : undefined;
}
// A standing grant binds future cases to one already-completed run. Only
// the plan and handoff choices are reusable, never its files or case data.
const Tag = TrimmedNonEmptyString.check(Schema.isPattern(/^[\p{L}\p{N}][\p{L}\p{N}._-]{0,39}$/u));
export const validStandingLabel = Schema.is(Tag);
export const standingInput = (title: string) => {
  const match = /^\[([^\]]{1,40})\]\s+(.+)$/u.exec(title);
  return match && validStandingLabel(match[1]) && match[2]!.trim()
    ? { label: match[1], name: match[2]!.trim() }
    : null;
};
const RunLimit = PositiveInt.check(Schema.isLessThanOrEqualTo(100));
const Parallel = PositiveInt.check(Schema.isLessThanOrEqualTo(10));
const Standing = Schema.Struct({
  id: Key,
  source: Key,
  method: Origin,
  label: Tag,
  enabledAt: IsoDateTime,
  expiresAt: IsoDateTime,
  limit: RunLimit,
  parallel: Parallel,
  revision: PositiveInt,
  state: Schema.Literals(["active", "paused", "stale", "revoked", "expired", "spent"]),
  started: NonNegativeInt,
  open: NonNegativeInt,
  waiting: NonNegativeInt,
  skipped: NonNegativeInt,
});
export type StandingWorkspace = typeof Standing.Type;
export const StandingWorkspaceRequest = Schema.Struct({
  ...Scope,
  id: Key,
  command: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("enable"),
      source: Key,
      sourceRevision: PositiveInt,
      label: Tag,
      limit: RunLimit,
      parallel: Parallel,
      days: PositiveInt.check(Schema.isLessThanOrEqualTo(90)),
    }),
    Schema.Struct({
      kind: Schema.Literal("submit"),
      requestId: Key,
      revision: PositiveInt,
      name: Title,
      description: Note,
    }),
    Schema.Struct({
      kind: Schema.Literals(["pause", "resume", "revoke"]),
      revision: PositiveInt,
    }),
    Schema.Struct({ kind: Schema.Literal("report") }),
  ]),
});
export type StandingWorkspaceRequest = typeof StandingWorkspaceRequest.Type;
export const StandingReport = Schema.Struct({
  rule: Standing,
  steps: Schema.Array(
    Schema.Struct({
      name: Title,
      agent: Schema.String,
      review: Schema.Boolean,
      previous: Schema.Boolean,
    }),
  ),
  entries: Schema.Array(
    Schema.Struct({
      taskId: TaskId,
      at: IsoDateTime,
      status: Schema.Literals(["waiting", "started", "changed", "cancelled", "invalid"]),
      caseId: Schema.NullOr(Key),
      phase: Schema.NullOr(CaseHeader.fields.phase),
      name: Schema.NullOr(Schema.String),
    }),
  ),
});
export type StandingReport = typeof StandingReport.Type;

// A specialist can discover and propose the reviewed process in its own
// chat. This is separate from stage assignments or a grant to execute work.
export const WorkspaceAccess = Schema.Struct({
  id: Key,
  methodId: Key,
  agentId: TaskAgentId,
  grantedAt: IsoDateTime,
  current: Schema.Boolean,
});
export type WorkspaceAccess = typeof WorkspaceAccess.Type;
export const WorkspaceAccessRequest = Schema.Struct({
  ...Scope,
  methodId: Key,
  command: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("grant"),
      agentId: TaskAgentId,
      agentUpdatedAt: IsoDateTime,
      versions: Schema.Array(Schema.Struct({ id: Key, version: PositiveInt })),
    }),
    Schema.Struct({ kind: Schema.Literal("revoke"), grantId: Key }),
  ]),
});
export type WorkspaceAccessRequest = typeof WorkspaceAccessRequest.Type;

export const WorkspaceIndex = Schema.Struct({
  linkedInputs: Schema.optional(Schema.Boolean),
  batches: Schema.optional(Schema.Array(BatchSummary)),
  access: Schema.optional(Schema.Array(WorkspaceAccess)),
  standing: Schema.optional(Schema.Array(Standing)),
  nativeSkills: Schema.optional(Schema.Boolean),
  portable: Schema.optional(Schema.Boolean),
  methods: Schema.Array(WorkspaceMethod),
  cases: Schema.Array(CaseHeader),
});
export type WorkspaceIndex = typeof WorkspaceIndex.Type;
export const WorkspaceRead = Schema.Struct({ ...Scope, focus: Schema.optional(Key) });
export const WorkspaceLookup = Schema.Struct({ ...Scope, id: Key });
export type WorkspaceLookup = typeof WorkspaceLookup.Type;

// All identifiers in this envelope are new, local bindings made after review.
// The portable file has neither Up references nor instructions.
export const WorkspaceSave = Schema.Struct({
  ...Scope,
  method: WorkspaceMethod,
  replacements: Schema.optional(
    Schema.Array(
      Schema.Struct({
        previous: File.fields.id,
        upload: File.fields.id,
      }),
    ),
  ),
  portable: Schema.optional(
    Schema.Struct({
      nested: Schema.Array(WorkspaceMethod).check(Schema.isMaxLength(512)),
      assignments: Schema.Array(
        Schema.Struct({ agentId: TaskAgentId, agentUpdatedAt: IsoDateTime }),
      ).check(Schema.isMaxLength(512)),
      proposal: Schema.optional(Schema.Struct({ id: Key, threadId: ThreadId })),
    }),
  ),
});
export type WorkspaceSave = typeof WorkspaceSave.Type;
export const WorkspaceOfferInput = Schema.Struct({
  ...Scope,
  id: Key,
  threadId: ThreadId,
  action: Schema.Literals(["open", "dismiss", "draft"]),
});
export type WorkspaceOfferInput = typeof WorkspaceOfferInput.Type;
const Versions = Schema.Array(Schema.Struct({ id: Key, version: PositiveInt }));
export const WorkspaceOffer = Schema.Struct({
  id: Key,
  name: Title,
  instructions: Note,
  methodId: Key,
  versions: Versions,
  createdAt: IsoDateTime,
});
export type WorkspaceOffer = typeof WorkspaceOffer.Type;
export const DraftFromChat = Schema.Struct({
  projectId: ProjectId,
  threadId: ThreadId,
  instanceId: ProviderInstanceId,
  model: TrimmedNonEmptyString.check(Schema.isMaxLength(300)),
  excerpts: Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(6000))).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(24),
  ),
});
export type DraftFromChat = typeof DraftFromChat.Type;
export const DraftOutline = Schema.Struct({
  name: Title,
  stages: Schema.Array(
    Schema.Struct({
      name: Title,
      role: Title,
      instruction: Instruction,
      inputs: Note,
      checks: Instruction,
      stopWhen: Note,
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(24)),
});
export type DraftOutline = typeof DraftOutline.Type;
export const WorkspaceDesign = Schema.Struct({
  name: Title,
  stages: Schema.Array(
    Schema.Struct({
      name: Title,
      role: Title,
      outcome: TrimmedNonEmptyString.check(Schema.isMaxLength(2000)),
      checks: TrimmedNonEmptyString.check(Schema.isMaxLength(2000)),
      stopWhen: Schema.String.check(Schema.isMaxLength(1000)),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(24)),
});
export type WorkspaceDesign = typeof WorkspaceDesign.Type;
// This only catches structural leaks. An owner must still review all free text.
// Check after NFKC to catch disguised path separators and URL punctuation.
export function isPortableWorkspaceText(text: string): boolean {
  const value = text.normalize("NFKC");
  return (
    !/[\p{Cf}\p{Cs}\u0000-\u0009\u000b-\u001f\u007f-\u009f\\<>]/u.test(value) &&
    !/(?:\S\/\S|(?:^|[\s("'=])\/\S|\/\/|:\/\/|mailto:|www\.|\S@\S|\$[a-z]|\{\{|\}\}|\b[\da-f]{8}-[\da-f-]{27}\b|\b[\da-f]{12,}\b)/iu.test(
      value,
    )
  );
}
export const LeadMandate = Schema.Struct({
  name: Title,
  objective: Instruction,
  steps: Schema.Array(Instruction).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
  deliverable: Instruction,
  askBefore: Instruction,
  cadence: Schema.Literals(["hourly", "daily", "weekdays", "weekly"]),
  hour: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 23 })),
  minute: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 59 })),
  weekday: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 })),
});
export type LeadMandate = typeof LeadMandate.Type;
export const WorkspaceProposal = Schema.Union([
  Schema.Struct({ id: Key, createdAt: IsoDateTime, mandate: LeadMandate }),
  WorkspaceOffer,
  WorkspaceConsultation,
  Schema.Struct({ id: Key, createdAt: IsoDateTime, design: WorkspaceDesign }),
]);
export type WorkspaceProposal = typeof WorkspaceProposal.Type;
export const WorkspaceStart = Schema.Struct({
  ...Scope,
  id: Key,
  offerId: Schema.optional(Key),
  name: Title,
  methodId: Key,
  instructions: Note,
  files: Schema.Array(File),
  links: Schema.optional(
    Schema.Array(WorkspaceLink).check(Schema.isMaxLength(MAX_WORKSPACE_LINKS)),
  ),
  // Every nested version and every stage recipient must match the preview.
  versions: Versions,
  assignments: Schema.Array(Assignment),
});
export type WorkspaceStart = typeof WorkspaceStart.Type;
export const WorkspaceDecision = Schema.Struct({
  ...WorkspaceLookup.fields,
  revision: PositiveInt,
  taskId: TaskId,
  action: Schema.Literals(["approve", "return", "cancel", "partial", "revise"]),
  inputs: Schema.optional(WorkspaceInputDecision),
  shareQuote: Schema.optional(Schema.Boolean),
  partial: Schema.optional(WorkspacePartial),
  note: Note,
  files: Schema.Array(File),
});
export type WorkspaceDecision = typeof WorkspaceDecision.Type;

export const WorkspaceCheckRequest = Schema.Struct({
  ...WorkspaceLookup.fields,
  revision: PositiveInt,
  taskId: TaskId,
  command: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("inspectInput"),
      key: TrimmedNonEmptyString.check(Schema.isMaxLength(512)),
      proof: WorkspaceInputDecision.fields.proof,
    }),
    Schema.Struct({ kind: Schema.Literal("compare"), rows: WorkspaceRows }),
    Schema.Struct({ kind: Schema.Literal("removeComparison"), revision: PositiveInt }),
    Schema.Struct({ kind: Schema.Literal("prepare"), target: CheckTarget }),
    Schema.Struct({ kind: Schema.Literal("bind"), target: CheckTarget, requestId: MessageId }),
    Schema.Struct({ kind: Schema.Literals(["preview", "detach"]), requestId: MessageId }),
    Schema.Struct({ kind: Schema.Literal("attach"), requestId: MessageId, quote: Quote }),
  ]),
});
export type WorkspaceCheckRequest = typeof WorkspaceCheckRequest.Type;
export const WorkspaceCheckReply = Schema.Struct({
  input: Schema.optional(WorkspaceInputPreview),
  preview: Schema.optional(Schema.Struct({ messageId: MessageId, text: Schema.String })),
});
export type WorkspaceCheckReply = typeof WorkspaceCheckReply.Type;
