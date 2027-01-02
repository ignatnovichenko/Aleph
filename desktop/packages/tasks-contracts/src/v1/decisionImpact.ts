import { ProjectId, TrimmedNonEmptyString, NonNegativeInt } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import { TaskId } from "./tasks.ts";

const ImpactAction = Schema.Literals([
  "review",
  "pause",
  "correct",
  "redo",
  "propagate",
  "template",
]);
export type ImpactAction = typeof ImpactAction.Type;
const ImpactChoice = Schema.Struct({
  key: TrimmedNonEmptyString.check(Schema.isMaxLength(700)),
  proof: TrimmedNonEmptyString.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  action: ImpactAction,
});
export type ImpactChoice = typeof ImpactChoice.Type;
export const DecisionImpactRequest = Schema.Struct({
  projectId: ProjectId,
  previous: TrimmedNonEmptyString.check(Schema.isMinLength(2), Schema.isMaxLength(220)),
  next: TrimmedNonEmptyString.check(Schema.isMaxLength(1200)),
  changes: Schema.Array(ImpactChoice).check(Schema.isMaxLength(50)),
});
export type DecisionImpactRequest = typeof DecisionImpactRequest.Type;
const EvidenceField = Schema.Literals([
  "name",
  "instruction",
  "checks",
  "guidance",
  "brief",
  "result",
  "file",
  "document",
  "operation",
  "linked",
]);
export type EvidenceField = typeof EvidenceField.Type;
const ImpactTarget = Schema.Struct({
  key: Schema.String,
  id: Schema.String,
  kind: Schema.Literals(["case", "method", "task", "artifact"]),
  title: Schema.String,
  agents: Schema.Array(Schema.String),
  recipients: Schema.Array(Schema.String),
  state: Schema.Literals(["work", "pending", "sent", "risk", "done", "future"]),
  evidence: EvidenceField,
  excerpt: Schema.String,
  parent: Schema.NullOr(Schema.String),
  proof: Schema.String,
  options: Schema.Array(ImpactAction),
  occurrences: NonNegativeInt,
  operation: Schema.String,
  via: Schema.Array(Schema.String),
  changes: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      field: EvidenceField,
      count: NonNegativeInt,
      lead: Schema.String,
      match: Schema.String,
      tail: Schema.String,
    }),
  ),
});
export type ImpactTarget = typeof ImpactTarget.Type;
const ImpactResult = Schema.Struct({
  key: Schema.String,
  action: ImpactAction,
  status: Schema.Literals([
    "recorded",
    "stopping",
    "accepted",
    "waiting",
    "changed",
    "unknown",
    "unsupported",
  ]),
  task: Schema.optional(TaskId),
});
export type ImpactResult = typeof ImpactResult.Type;
export const DecisionImpactResponse = Schema.Struct({
  found: Schema.Array(ImpactTarget),
  scanned: NonNegativeInt,
  related: NonNegativeInt,
  limited: Schema.Boolean,
  results: Schema.Array(ImpactResult),
});
export type DecisionImpactResponse = typeof DecisionImpactResponse.Type;
