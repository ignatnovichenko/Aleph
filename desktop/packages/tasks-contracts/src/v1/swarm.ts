import { ProjectId, ThreadId, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import { ModelSelection } from "@t3tools/contracts/modelSelection";
import * as Schema from "effect/Schema";
import { TaskAgentId } from "./agents.ts";

// A place in a swarm is either a persistent colleague in this project or
// a model. A model never creates a new bot or changes the chat's provider.
export const SwarmSeat = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("bot"),
    agentId: TaskAgentId,
  }),
  Schema.Struct({
    kind: Schema.Literal("model"),
    selection: ModelSelection,
  }),
]);
export type SwarmSeat = typeof SwarmSeat.Type;
export const swarmSeatKey = (seat: SwarmSeat) =>
  seat.kind === "bot"
    ? JSON.stringify(["bot", seat.agentId])
    : JSON.stringify(["model", seat.selection.instanceId, seat.selection.model]);

export const SwarmPlan = Schema.Struct({
  mode: Schema.Literals(["parallel", "review", "relay"]),
  history: Schema.optional(Schema.Boolean),
  members: Schema.Array(SwarmSeat),
  coordinator: Schema.NullOr(SwarmSeat),
});
export type SwarmPlan = typeof SwarmPlan.Type;

export function swarmCallCount(plan: SwarmPlan) {
  return plan.members.length * (plan.mode === "review" ? 2 : 1) + (plan.coordinator ? 2 : 0);
}

export function validSwarm(plan: SwarmPlan) {
  const members = plan.coordinator ? [plan.coordinator, ...plan.members] : plan.members;
  return (
    members.length >= 2 &&
    (plan.mode === "parallel" || plan.members.length > 1) &&
    new Set(members.map(swarmSeatKey)).size === members.length
  );
}

export const SwarmScope = Schema.Struct({
  projectId: ProjectId,
  threadId: ThreadId,
  agentId: Schema.NullOr(TaskAgentId),
});
export type SwarmScope = typeof SwarmScope.Type;
export const SwarmPreferences = Schema.Struct({
  revision: Schema.Number,
  plan: Schema.NullOr(SwarmPlan),
});
export type SwarmPreferences = typeof SwarmPreferences.Type;
export const SaveSwarm = Schema.Struct({
  ...SwarmScope.fields,
  ...SwarmPreferences.fields,
});
export type SaveSwarm = typeof SaveSwarm.Type;

const RequestId = TrimmedNonEmptyString.check(Schema.isMaxLength(100));
export const AskSwarm = Schema.Struct({
  ...SwarmScope.fields,
  requestId: RequestId,
  question: TrimmedNonEmptyString.check(Schema.isMaxLength(100_000)),
  plan: SwarmPlan,
  // null means that the user chose this particular lineup for one question.
  revision: Schema.NullOr(Schema.Number),
});
export type AskSwarm = typeof AskSwarm.Type;
export const SwarmAddress = Schema.Struct({ threadId: ThreadId, requestId: RequestId });
export type SwarmAddress = typeof SwarmAddress.Type;

export const SwarmStep = Schema.Struct({
  kind: Schema.Literals(["brief", "answer", "review", "synthesis"]),
  name: TrimmedNonEmptyString,
  model: Schema.String,
  // Display the lead as Aleph even when the underlying bot predates the rename.
  principal: Schema.optional(Schema.Boolean),
  agentId: Schema.optional(TaskAgentId),
  opened: Schema.optional(Schema.Boolean),
  issue: Schema.optional(
    Schema.Literals(["unavailable", "failed", "empty", "sensitive", "removed"]),
  ),
  threadId: ThreadId,
  // Ordinals in this run. Dependencies are immutable and always point backwards.
  after: Schema.Array(Schema.Number),
  status: Schema.Literals([
    "pending",
    "running",
    "waiting",
    "done",
    "failed",
    "skipped",
    "stopped",
  ]),
  output: Schema.String,
});
export type SwarmStep = typeof SwarmStep.Type;
export const SwarmResult = Schema.Struct({
  ...SwarmAddress.fields,
  question: Schema.String,
  mode: SwarmPlan.fields.mode,
  status: Schema.Literals(["running", "stopping", "complete", "partial", "failed", "stopped"]),
  steps: Schema.Array(SwarmStep),
});
export type SwarmResult = typeof SwarmResult.Type;
