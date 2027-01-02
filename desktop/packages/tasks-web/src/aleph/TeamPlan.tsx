import { useGT } from "gt-react";
import { useState } from "react";
import { useDirectionStatus } from "./useDirectionStatus.ts";
import { CheckCheckIcon, Clock3Icon, LayersIcon } from "lucide-react";
import {
  type TaskAgentId,
  type TaskId,
  type BriefPreparation,
  type DirectionTeam,
  type DirectionRun,
  teamPhases,
} from "@t3tools/tasks-contracts/v1";
import type { Specialists } from "./DirectionTeam.tsx";
import type { reviewDirection, RunReview } from "./directionState.ts";

type Options = { after: TaskAgentId[]; sourceIds?: TaskId[]; review: boolean };
type Sources = ReturnType<typeof reviewDirection>["rows"];
export function useAssignmentOptions(prepared?: BriefPreparation, team?: DirectionTeam) {
  const [values, set] = useState<Map<TaskAgentId, Options>>(
    () =>
      new Map(
        team?.members.map((m) => {
          const row = prepared?.assignments.find((a) => a.agentId === m.agentId);
          return [
            m.agentId,
            {
              after: [...(row?.after ?? [])],
              review: row?.review ?? false,
              ...(prepared ? { sourceIds: [...(row?.sourceIds ?? [])] } : {}),
            },
          ];
        }),
      ),
  );
  function options(agent: TaskAgentId): Options {
    return values.get(agent) ?? { after: [], review: false };
  }
  function update(agent: TaskAgentId, patch: Partial<Options>) {
    set((prev) => {
      const next = new Map(prev);
      next.set(agent, { ...(prev.get(agent) ?? { after: [], review: false }), ...patch });
      return next;
    });
  }
  return { options, update };
}

function change<T>(members: T[], item: T) {
  return members.includes(item) ? members.filter((id) => id !== item) : [...members, item];
}
export function HandoverOptions({
  agent,
  team,
  specialists,
  sources,
  disabled,
  state,
}: {
  agent: TaskAgentId;
  team: DirectionTeam;
  specialists: Specialists;
  sources: Sources;
  disabled: boolean;
  state: ReturnType<typeof useAssignmentOptions>;
}) {
  const gt = useGT();
  const part = state.options(agent);
  const candidates = team.members.filter(
    (m) => m.agentId !== team.leadId && m.agentId !== agent && agent !== team.leadId,
  );
  const available = sources.map((s) => s.reference.id);
  const selected = part.sourceIds ?? available;
  if (!candidates.length && !sources.length) return null;
  return (
    <details className="text-xs">
      <summary className="cursor-pointer space-x-2 py-1 text-muted-foreground hover:text-foreground">
        {candidates.length ? (
          <span>
            {part.review
              ? gt`Independent check`
              : part.after.length
                ? gt`After other specialists`
                : gt`Start immediately`}
          </span>
        ) : null}
        {sources.length ? (
          <span>
            {gt`Sources`} · {selected.length}/{sources.length}
          </span>
        ) : null}
      </summary>
      {candidates.length ? (
        <fieldset className="space-y-1.5 py-2" disabled={disabled}>
          <legend>{gt`Start after these results arrive`}</legend>
          <div className="grid max-h-44 gap-1 overflow-y-auto sm:grid-cols-2">
            {candidates.map((m) => (
              <label key={m.agentId} className="flex items-center gap-2 py-1">
                <input
                  type="checkbox"
                  className="accent-foreground"
                  checked={part.after.includes(m.agentId)}
                  onChange={() => {
                    const after = change(part.after, m.agentId);
                    state.update(agent, { after, review: after.length > 0 && part.review });
                  }}
                />
                <bdi className="truncate">{specialists.names.get(m.agentId)}</bdi>
              </label>
            ))}
          </div>
          {part.after.length ? (
            <label className="flex items-start gap-2 py-1">
              <input
                type="checkbox"
                className="mt-0.5 accent-foreground"
                checked={part.review}
                onChange={(event) => state.update(agent, { review: event.target.checked })}
              />
              <span>{gt`Verify each selected result independently. Report the source, discrepancy and proposed correction.`}</span>
            </label>
          ) : null}
        </fieldset>
      ) : null}
      {sources.length ? (
        <fieldset className="space-y-1.5 border-t py-2" disabled={disabled}>
          <legend className="pe-2">{gt`Link these tasks in this bot’s instructions`}</legend>
          <div className="max-h-44 overflow-y-auto">
            {sources.map((s) => (
              <label key={s.reference.id} className="flex items-center gap-2 py-1">
                <input
                  type="checkbox"
                  className="accent-foreground"
                  checked={selected.includes(s.reference.id)}
                  onChange={() =>
                    state.update(agent, { sourceIds: change(selected, s.reference.id) })
                  }
                />
                <bdi className="truncate">{s.task?.title ?? s.reference.id}</bdi>
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
    </details>
  );
}

export function ParallelPlan({
  groups,
  specialists,
  assignments,
  run,
}: {
  groups: ReturnType<typeof teamPhases>;
  specialists: Specialists;
  assignments: ReadonlyArray<{ agentId: TaskAgentId; review?: boolean | undefined }>;
  run?: RunReview;
}) {
  const gt = useGT();
  const statusLabel = useDirectionStatus();
  if (!groups)
    return (
      <p
        role="alert"
        className="rounded-lg border border-destructive/30 p-2 text-sm text-destructive"
      >{gt`Some team members are waiting for each other. Remove a dependency before starting.`}</p>
    );
  if (groups.length < 2) return null;
  const parts = new Map(assignments.map((item) => [item.agentId, item]));
  const rows = new Map(run?.rows.map((r) => [r.entry.agentId, r]));
  return (
    <div className="space-y-2 rounded-xl border px-3 py-2.5 text-xs">
      <h4 className="flex items-center gap-2 font-medium">
        <LayersIcon className="size-3.5" />
        {gt`Team plan`}
      </h4>
      <ol className="space-y-2">
        {groups.map((group, i) => (
          <li className="grid grid-cols-[7rem_minmax(0,1fr)] items-start gap-2" key={i}>
            <span className="pt-0.5 text-muted-foreground">
              {i === 0
                ? gt`Start together`
                : i === groups.length - 1
                  ? gt`Combine results`
                  : gt`After handoff ${{ n: i }}`}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {group.map((id) => {
                const row = rows.get(id);
                const attention = row && ["issue", "missing", "decision"].includes(row.status);
                return (
                  <span
                    key={id}
                    className={
                      attention
                        ? "inline-flex min-w-0 items-center gap-1 text-orange-600 dark:text-orange-300"
                        : "inline-flex min-w-0 items-center gap-1 rounded bg-muted px-1.5 py-0.5"
                    }
                  >
                    {parts.get(id)?.review ? (
                      <CheckCheckIcon
                        aria-label={gt`Independent check`}
                        className="size-3.5 shrink-0"
                      />
                    ) : null}
                    <bdi className="truncate">{specialists.names.get(id) ?? gt`Unavailable`}</bdi>
                    {row ? (
                      <span className="text-[11px]">
                        {row.task ? (
                          statusLabel(row.task.status)
                        ) : (
                          <Clock3Icon aria-label={gt`Waiting`} className="size-3" />
                        )}
                      </span>
                    ) : null}
                  </span>
                );
              })}
            </div>
          </li>
        ))}
      </ol>
      <p className="text-muted-foreground">{gt`A specialist starts as soon as their own inputs are ready. The team lead waits for all results.`}</p>
    </div>
  );
}

export function LiveTeamPlan({
  run,
  specialists,
  review,
}: {
  run: DirectionRun;
  specialists: Specialists;
  review: RunReview;
}) {
  return (
    <ParallelPlan
      groups={teamPhases(review.team.leadId, run.assignments)}
      specialists={specialists}
      assignments={run.assignments}
      run={review}
    />
  );
}
