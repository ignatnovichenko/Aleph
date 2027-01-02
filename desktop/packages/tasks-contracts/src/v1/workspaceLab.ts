import {
  ProjectId,
  TrimmedNonEmptyString,
  NonNegativeInt,
  PositiveInt,
  IsoDateTime,
} from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { TaskAgentId } from "./agents.ts";

const Key = TrimmedNonEmptyString.check(Schema.isPattern(/^[a-zA-Z0-9_-]{8,100}$/));
export const LabVariant = Schema.Struct({
  step: NonNegativeInt,
  kind: Schema.Literals(["swap", "review", "earlier"]),
  agent: Schema.optional(TaskAgentId),
  instruction: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(6000))),
});
export type LabVariant = typeof LabVariant.Type;
export const LabRequest = Schema.Struct({
  projectId: ProjectId,
  methodId: Key,
  version: PositiveInt,
  action: Schema.Literals(["inspect", "compare", "apply", "undo", "trial"]),
  variant: Schema.optional(LabVariant),
  receipt: Schema.optional(Key),
  trial: Schema.optional(
    Schema.Struct({
      ticket: Key,
      caseId: Key,
      text: TrimmedNonEmptyString.check(Schema.isMaxLength(12000)),
    }),
  ),
});
export type LabRequest = typeof LabRequest.Type;
const Measurement = Schema.NullOr(NonNegativeInt);
export const LabScore = Schema.Struct({
  total: NonNegativeInt,
  finished: NonNegativeInt,
  first: NonNegativeInt,
  changes: NonNegativeInt,
  failures: NonNegativeInt,
  reviews: NonNegativeInt,
  elapsed: Measurement,
  execution: Measurement,
  wait: Measurement,
  tokens: Measurement,
});
export type LabScore = typeof LabScore.Type;
const LabStep = Schema.Struct({
  step: NonNegativeInt,
  score: LabScore,
  reorder: Schema.Boolean,
  suggestion: Schema.Literals(["speed", "returns", "move", "tokens", "observe", "failure", "wait"]),
  candidate: Schema.optional(TaskAgentId),
});
export type LabStep = typeof LabStep.Type;
const TrialActor = Schema.Struct({
  id: TaskAgentId,
  at: IsoDateTime,
  name: Schema.String,
  model: Schema.String,
  instance: ProviderInstanceId,
  side: Schema.Literals(["before", "after", "shared", "extra"]),
  prompt: Schema.String,
});
export type TrialActor = typeof TrialActor.Type;
const TrialAnswer = Schema.Struct({
  answer: Schema.String,
  millis: NonNegativeInt,
  tokens: Measurement,
});
export type TrialAnswer = typeof TrialAnswer.Type;
export const LabTrial = Schema.Struct({
  before: TrialAnswer,
  after: TrialAnswer,
  shared: Measurement,
  calls: PositiveInt,
});
export type LabTrial = typeof LabTrial.Type;
const LabReplay = Schema.Struct({
  id: Key,
  name: Schema.String,
  position: NonNegativeInt,
  before: LabScore,
  after: Schema.NullOr(LabScore),
  version: PositiveInt,
  changes: NonNegativeInt,
});
export const LabPreview = Schema.Struct({
  actors: Schema.Array(TrialActor),
  ticket: Schema.optional(Key),
  receipt: Key,
  samples: Schema.Array(LabReplay),
  agent: Schema.NullOr(Schema.String),
  after: Schema.NullOr(LabScore),
  savedUntilStep: Measurement,
});
export type LabPreview = typeof LabPreview.Type;
export const LabResponse = Schema.Struct({
  version: PositiveInt,
  cases: NonNegativeInt,
  priorVersions: Schema.optional(Schema.Array(PositiveInt)),
  parents: Schema.Array(Schema.String),
  steps: Schema.Array(LabStep),
  undo: Schema.NullOr(Schema.Struct({ receipt: Key, version: PositiveInt, at: IsoDateTime })),
  preview: Schema.optional(LabPreview),
  trial: Schema.optional(LabTrial),
});
export type LabResponse = typeof LabResponse.Type;
