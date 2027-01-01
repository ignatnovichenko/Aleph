import {
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import { TaskAgentId } from "./agents.ts";
import { TaskId } from "./tasks.ts";

const Key = TrimmedNonEmptyString.check(Schema.isPattern(/^[a-zA-Z0-9_-]{8,100}$/));
const Title = TrimmedNonEmptyString.check(Schema.isMaxLength(160));
const Proof = TrimmedNonEmptyString.check(Schema.isPattern(/^[a-f0-9]{64}$/));
const shortText = (limit: number) => TrimmedNonEmptyString.check(Schema.isMaxLength(limit));

export const MAX_WORKSPACE_BATCH = 500;
export const MAX_PILOT = 10;
const Position = PositiveInt.check(Schema.isLessThanOrEqualTo(MAX_WORKSPACE_BATCH));
const Slots = PositiveInt.check(Schema.isLessThanOrEqualTo(MAX_PILOT));
const Row = Schema.Struct({
  name: Title,
  instructions: Schema.String.check(Schema.isMaxLength(4000)),
});
export type BatchRow = typeof Row.Type;
export const BatchPlan = Schema.Struct({
  methodId: Key,
  versions: Schema.Array(Schema.Struct({ id: Key, version: PositiveInt })).check(
    Schema.isMaxLength(512),
  ),
  assignments: Schema.Array(
    Schema.Struct({
      agentId: TaskAgentId,
      agentUpdatedAt: IsoDateTime,
      receivePrevious: Schema.Boolean,
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(512)),
});
export type BatchPlan = typeof BatchPlan.Type;
const Recovery = Schema.Struct({ id: Key, revision: PositiveInt });
const Pilot = Schema.Struct({
  recovery: Schema.optional(Recovery),
  name: Title,
  plan: BatchPlan,
  rows: Schema.Array(Row).check(Schema.isMinLength(1), Schema.isMaxLength(MAX_WORKSPACE_BATCH)),
  pilot: Slots,
  parallel: Slots,
});
export type BatchPilot = typeof Pilot.Type;
export const BatchSummary = Schema.Struct({
  id: Key,
  methodId: Key,
  version: PositiveInt,
  name: Title,
  created: IsoDateTime,
  revision: PositiveInt,
  parallel: Slots,
  pilot: Slots,
  assignments: PositiveInt,
  state: Schema.Literals([
    "pilot",
    "confirm",
    "running",
    "paused",
    "stopped",
    "stale",
    "incomplete",
    "finished",
  ]),
  total: NonNegativeInt,
  waiting: NonNegativeInt,
  active: NonNegativeInt,
  review: NonNegativeInt,
  done: NonNegativeInt,
  skipped: NonNegativeInt,
});
export type BatchSummary = typeof BatchSummary.Type;
export const WorkspaceBatchRequest = Schema.Struct({
  projectId: ProjectId,
  id: Key,
  command: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("preview"), pilot: Pilot }),
    Schema.Struct({ kind: Schema.Literal("launch"), pilot: Pilot, proof: Proof }),
    Schema.Struct({ kind: Schema.Literal("report") }),
    Schema.Struct({ kind: Schema.Literal("recover"), revision: PositiveInt }),
    Schema.Struct({ kind: Schema.Literal("row"), line: Position }),
    Schema.Struct({ kind: Schema.Literals(["pause", "resume", "stop"]), revision: PositiveInt }),
    Schema.Struct({
      kind: Schema.Literals(["approve", "exclude"]),
      revision: PositiveInt,
      proof: Proof,
      exclude: Schema.Array(Position).check(Schema.isMaxLength(MAX_WORKSPACE_BATCH)),
    }),
  ]),
});
export type WorkspaceBatchRequest = typeof WorkspaceBatchRequest.Type;
const BatchReport = Schema.Struct({
  summary: BatchSummary,
  paused: Schema.Boolean,
  proof: Proof,
  entries: Schema.Array(
    Schema.Struct({
      line: Position,
      name: Title,
      pilot: Schema.Boolean,
      status: Schema.Literals([
        "waiting",
        "running",
        "review",
        "failed",
        "inputs",
        "changed",
        "done",
        "cancelled",
        "excluded",
        "duplicate",
      ]),
      caseId: Schema.NullOr(Key),
      exceptionTask: Schema.NullOr(TaskId),
      excerpt: Schema.optional(Schema.String),
    }),
  ),
});
export type BatchReport = typeof BatchReport.Type;
export const WorkspaceBatchResponse = Schema.Struct({
  preview: Schema.optional(
    Schema.Struct({
      proof: Proof,
      duplicate: Schema.Array(Position),
      selected: Schema.Array(Position),
      paused: Schema.Boolean,
    }),
  ),
  report: Schema.optional(BatchReport),
  row: Schema.optional(Row),
  unstarted: Schema.optional(Schema.Array(Row).check(Schema.isMaxLength(MAX_WORKSPACE_BATCH))),
});
export type WorkspaceBatchResponse = typeof WorkspaceBatchResponse.Type;

const Passage = Schema.Struct({ start: NonNegativeInt, text: shortText(1600) });
export type ReviewPassage = typeof Passage.Type;
const Source = Schema.Struct({ key: shortText(300), name: shortText(320), text: shortText(12000) });
export type ReviewSource = typeof Source.Type;
const Finding = Schema.Struct({
  ...Passage.fields,
  status: Schema.Literals(["supported", "disputed", "unverified", "revised"]),
  source: Schema.NullOr(NonNegativeInt),
  quote: Schema.String.check(Schema.isMaxLength(1000)),
  reason: Schema.String.check(Schema.isMaxLength(1200)),
  suggestion: Schema.String.check(Schema.isMaxLength(1600)),
});
export type ReviewFinding = typeof Finding.Type;
const Assessment = Schema.Struct({
  at: IsoDateTime,
  model: Schema.NullOr(Schema.String),
  tokens: Schema.NullOr(NonNegativeInt),
  sources: Schema.Array(Source),
  items: Schema.Array(Finding),
});
export type ResultAssessment = typeof Assessment.Type;
export const WorkspaceReviewCopy = Schema.Struct({
  text: Schema.optional(Schema.String),
  edits: Schema.Array(
    Schema.Struct({
      at: IsoDateTime,
      start: NonNegativeInt,
      previous: Schema.String,
      next: Schema.String,
      group: Schema.Boolean,
    }),
  ),
  assessment: Schema.optional(Assessment),
});
export type WorkspaceReviewCopy = typeof WorkspaceReviewCopy.Type;

const Bound = { id: Key, taskId: TaskId, revision: PositiveInt };
const Audit = {
  ...Bound,
  sources: Schema.Array(Source).check(Schema.isMinLength(1), Schema.isMaxLength(6)),
  items: Schema.Array(Passage).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
};
const Reviewer = {
  agentId: TaskAgentId,
  agentUpdatedAt: IsoDateTime,
};
const Verdict = Schema.Struct({
  status: Schema.Literals(["supported", "disputed", "unverified"]),
  source: Schema.NullOr(NonNegativeInt),
  quote: Finding.fields.quote,
  reason: Finding.fields.reason,
  suggestion: Finding.fields.suggestion,
});
export type ReviewVerdict = typeof Verdict.Type;
const Group = {
  methodId: Key,
  batchId: Schema.optional(Key),
  previous: Schema.String.check(Schema.isMaxLength(400)),
  next: Schema.String.check(Schema.isMaxLength(1600)),
};
export const WorkspaceResultsRequest = Schema.Struct({
  projectId: ProjectId,
  command: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("compare"), ...Group }),
    Schema.Struct({
      kind: Schema.Literal("apply"),
      ...Group,
      choices: Schema.Array(Schema.Struct({ ...Bound, proof: Proof })).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(MAX_WORKSPACE_BATCH),
      ),
    }),
    Schema.Struct({ kind: Schema.Literal("file"), ...Bound, key: shortText(300) }),
    Schema.Struct({ kind: Schema.Literal("prepare"), ...Audit, ...Reviewer }),
    Schema.Struct({
      kind: Schema.Literal("verify"),
      ...Audit,
      ...Reviewer,
      ticket: Key,
      confirmed: Schema.Literal(true),
    }),
    Schema.Struct({
      kind: Schema.Literal("record"),
      ...Audit,
      verdicts: Schema.Array(Verdict).check(Schema.isMaxLength(12)),
    }),
    Schema.Struct({
      kind: Schema.Literal("revise"),
      ...Bound,
      item: NonNegativeInt,
      next: shortText(1600),
    }),
    Schema.Struct({ kind: Schema.Literal("restore"), ...Bound }),
  ]),
});
export type WorkspaceResultsRequest = typeof WorkspaceResultsRequest.Type;
const Peer = Schema.Struct({
  ...Bound,
  proof: Proof,
  name: Title,
  step: Title,
  version: PositiveInt,
  group: Proof,
  phase: Schema.Literals(["review", "done"]),
  before: Schema.String,
  match: Schema.String,
  after: Schema.String,
  state: Schema.Literals(["match", "ambiguous", "missing", "locked", "unchanged", "limit"]),
});
export type WorkspacePeer = typeof Peer.Type;
export const WorkspaceResultsResponse = Schema.Struct({
  peers: Schema.optional(Schema.Array(Peer)),
  limited: Schema.optional(Schema.Boolean),
  common: Schema.optional(
    Schema.Array(
      Schema.Struct({ text: Schema.String, count: PositiveInt, group: Schema.optional(Proof) }),
    ),
  ),
  applied: Schema.optional(PositiveInt),
  source: Schema.optional(
    Schema.Struct({ ...Source.fields, text: Schema.String.check(Schema.isMaxLength(256000)) }),
  ),
  ticket: Schema.optional(Key),
  model: Schema.optional(Schema.String),
});
export type WorkspaceResultsResponse = typeof WorkspaceResultsResponse.Type;
