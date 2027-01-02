import { IsoDateTime, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import { TaskAgentId, TaskAgentRunId } from "./agents.ts";
import { LeadScope, StageBudget } from "./leadDirections.ts";
import { TaskId } from "./tasks.ts";

export const TeamDecisionScope = Schema.Struct({
  ...LeadScope.fields,
  teamRun: TrimmedNonEmptyString.check(Schema.isMaxLength(100)),
});
export type TeamDecisionScope = typeof TeamDecisionScope.Type;

// The entire visible question is part of the confirmation. Never infer that
// equal beginnings, similar wording or a common agent name imply consent.
export const TeamQuestion = Schema.Struct({
  taskId: TaskId,
  runId: TaskAgentRunId,
  agentId: TaskAgentId,
  updatedAt: IsoDateTime,
  question: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(5000)),
});
export type TeamQuestion = typeof TeamQuestion.Type;
export const TeamUsage = Schema.Struct({
  attempts: Schema.Int,
  followUps: Schema.Int,
  running: Schema.Int,
  failures: Schema.Int,
  incomplete: Schema.Boolean,
  input: Schema.Int,
  output: Schema.Int,
  extra: Schema.Int,
  rates: Schema.Array(
    Schema.Struct({
      model: Schema.String,
      input: Schema.Int,
      output: Schema.Int,
      cached: Schema.Int,
      written: Schema.Int,
    }),
  ),
});
export type TeamUsage = typeof TeamUsage.Type;
export const ReviewTeamResult = Schema.Struct({
  ...TeamDecisionScope.fields,
  taskId: TaskId,
  runId: TaskAgentRunId,
  updatedAt: IsoDateTime,
  action: Schema.Literals(["accept", "revise"]),
  // Only the exact specialist tasks shown in the confirmation. Older clients
  // continue to accept the final task on its own.
  completeParts: Schema.optional(Schema.Array(TaskId)),
  note: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(1600))),
  excerpt: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(1200))),
});
export type ReviewTeamResult = typeof ReviewTeamResult.Type;
export const ReviewTeamOutcome = Schema.Literals(["accepted", "revising", "unknown"]);
export type ReviewTeamOutcome = typeof ReviewTeamOutcome.Type;
export const ChangeTeamQueue = Schema.Struct({
  ...TeamDecisionScope.fields,
  revision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  pause: Schema.Boolean,
  stop: Schema.Array(TaskAgentRunId),
});
export type ChangeTeamQueue = typeof ChangeTeamQueue.Type;
export const TeamQueueResult = Schema.Struct({
  held: Schema.Boolean,
  pending: Schema.Array(TaskAgentRunId),
});
export const RaiseTeamBudget = Schema.Struct({
  ...TeamDecisionScope.fields,
  current: StageBudget,
  next: Schema.NullOr(StageBudget),
});
export type RaiseTeamBudget = typeof RaiseTeamBudget.Type;
export const TeamDecisionList = Schema.Struct({
  usage: Schema.optional(TeamUsage),
  questions: Schema.Array(TeamQuestion),
  answers: Schema.Array(
    Schema.Struct({
      ...TeamQuestion.fields,
      answer: Schema.String,
      batch: Schema.String,
      answeredAt: IsoDateTime,
      delivered: Schema.Boolean,
      status: Schema.String,
    }),
  ),
});
export type TeamDecisionList = typeof TeamDecisionList.Type;
export const AnswerTeam = Schema.Struct({
  ...TeamDecisionScope.fields,
  recipients: Schema.Array(TeamQuestion).check(Schema.isMinLength(1)),
  answer: TrimmedNonEmptyString.check(Schema.isMaxLength(1600)),
});
export type AnswerTeam = typeof AnswerTeam.Type;
export const AnswerTeamResult = Schema.Array(
  Schema.Struct({
    taskId: TaskId,
    status: Schema.Literals(["sent", "changed", "unknown"]),
  }),
);
export type AnswerTeamResult = typeof AnswerTeamResult.Type;
