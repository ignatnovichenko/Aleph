import * as Schema from "effect/Schema";
import { TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import { TaskAgentId } from "./agents.ts";
import { DirectionTaskRef, type DirectionRun, LeadScope, teamPhases } from "./leadDirections.ts";

// The dependency graph is approved by the owner. Never guess which work a
// changed document affects from names, keywords or dates.
export const RefreshDirection = Schema.Struct({
  ...LeadScope.fields,
  teamRun: TrimmedNonEmptyString,
  sources: Schema.Array(DirectionTaskRef),
  redo: Schema.Array(TaskAgentId),
});
export type RefreshDirection = typeof RefreshDirection.Type;

export function changedSources(
  before: readonly DirectionTaskRef[],
  current: readonly DirectionTaskRef[],
  run: DirectionRun,
  lead: TaskAgentId,
) {
  if (before.length !== current.length) return null;
  const versions = new Map(current.map((t) => [t.id, t]));
  if (versions.size !== current.length) return null;
  const seen = new Set<string>();
  const changed = new Set<DirectionTaskRef["id"]>();
  for (const previous of before) {
    const next = versions.get(previous.id);
    if (!next || seen.has(previous.id)) return null;
    seen.add(previous.id);
    if (
      previous.updatedAt !== next.updatedAt ||
      previous.runId !== next.runId ||
      previous.runStatus !== next.runStatus ||
      previous.stopId !== next.stopId
    )
      changed.add(previous.id);
  }
  const waves = teamPhases(lead, run.assignments);
  if (!waves || !changed.size) return null;
  const byId = new Map(run.assignments.map((a) => [a.agentId, a]));
  const redo = new Map<TaskAgentId, "source" | "dependency" | "consolidate">();
  for (const wave of waves)
    for (const id of wave) {
      const assignment = byId.get(id);
      if (!assignment) return null;
      if (id === lead) {
        redo.set(id, "consolidate");
      } else if (
        assignment.sourceIds === undefined ||
        assignment.sourceIds.some((source) => changed.has(source))
      ) {
        redo.set(id, "source");
      } else if (assignment.after?.some((agent) => redo.has(agent))) redo.set(id, "dependency");
    }
  return { changed, redo };
}
