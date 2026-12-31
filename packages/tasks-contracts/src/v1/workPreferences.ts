import { ProjectId, TrimmedNonEmptyString, IsoDateTime } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import { TaskAgentId } from "./agents.ts";

export const WorkPreferencesKey = Schema.Struct({ agentId: TaskAgentId, projectId: ProjectId });
export type WorkPreferencesKey = typeof WorkPreferencesKey.Type;
const revision = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
export const WorkRule = Schema.Struct({
  id: TrimmedNonEmptyString.check(Schema.isMaxLength(100)),
  kind: Schema.Literals(["format", "context", "checking", "decisions", "process"]),
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(600)),
  enabled: Schema.Boolean,
  includeInJobs: Schema.Boolean,
  origin: Schema.optional(Schema.Literals(["correction", "repeated"])),
});
export type WorkRule = typeof WorkRule.Type;

export const WorkPreferences = Schema.Struct({
  enabled: Schema.Boolean,
  initiative: Schema.Literals(["respond", "remind", "suggest"]),
  rules: Schema.Array(WorkRule),
});
export type WorkPreferences = typeof WorkPreferences.Type;
export const WorkProfile = Schema.Struct({
  ...WorkPreferencesKey.fields,
  version: revision,
  updatedAt: Schema.NullOr(IsoDateTime),
  preferences: WorkPreferences,
});
export type WorkProfile = typeof WorkProfile.Type;
export const SetWorkPreferences = Schema.Struct({
  ...WorkPreferencesKey.fields,
  expectedVersion: revision,
  preferences: WorkPreferences,
});
export type SetWorkPreferences = typeof SetWorkPreferences.Type;

export const MAX_ACTIVE_PREFERENCE_CHARS = 4800;
export function activeRuleSize(preferences: WorkPreferences) {
  return preferences.rules.reduce(
    (sum, rule) => sum + (rule.enabled ? rule.text.trim().length : 0),
    0,
  );
}
export const defaultPreferences = (): WorkPreferences => ({
  enabled: false,
  initiative: "respond",
  rules: [],
});
