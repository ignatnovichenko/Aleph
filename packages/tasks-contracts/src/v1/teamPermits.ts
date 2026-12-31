import { IsoDateTime, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import { DirectionTeam, LeadScope, StageBudget } from "./leadDirections.ts";
import { TaskAgentId } from "./agents.ts";

const Key = TrimmedNonEmptyString.check(Schema.isMaxLength(100));
const Revision = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));
const Rule = TrimmedNonEmptyString.check(Schema.isMaxLength(480));
const Boundary = TrimmedNonEmptyString.check(Schema.isMaxLength(1000));
const Member = Schema.Struct({
  agentId: TaskAgentId,
  agentUpdatedAt: IsoDateTime,
  after: Schema.Array(TaskAgentId),
  review: Schema.Boolean,
});
export const PermitPlan = Schema.Struct({
  team: DirectionTeam,
  assignments: Schema.Array(Member),
  purpose: Rule,
  askBefore: Boundary,
  tokenBudget: Schema.optional(StageBudget),
});
export type PermitPlan = typeof PermitPlan.Type;
export const TeamPermit = Schema.Struct({
  ...PermitPlan.fields,
  id: Key,
  origin: Key,
  version: Revision,
  issuedAt: IsoDateTime,
  until: IsoDateTime,
  limit: Revision,
  used: Schema.Int,
  status: Schema.Literals(["active", "changed", "expired", "spent", "revoked"]),
  lastDirection: Schema.NullOr(Key),
});
export type TeamPermit = typeof TeamPermit.Type;
export const GrantTeam = Schema.Struct({
  ...LeadScope.fields,
  ...PermitPlan.fields,
  id: Key,
  origin: Key,
  version: Revision,
  limit: Revision,
  days: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 30 })),
});
export type GrantTeam = typeof GrantTeam.Type;
export const RevokeTeam = Schema.Struct({ ...LeadScope.fields, id: Key });
export type RevokeTeam = typeof RevokeTeam.Type;
export const DispatchTeam = Schema.Struct({
  ...LeadScope.fields,
  id: Key,
  requestId: Key,
  request: TrimmedNonEmptyString.check(Schema.isMaxLength(1800)),
});
export type DispatchTeam = typeof DispatchTeam.Type;
export const TeamTicket = Schema.Struct({
  direction: Key,
  team: TrimmedNonEmptyString,
  remaining: Schema.Int,
});
export type TeamTicket = typeof TeamTicket.Type;
