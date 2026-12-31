import { useState } from "react";
import { useGT } from "gt-react";
import { canReceiveTeamTask, sameTaskStatus } from "@t3tools/tasks-contracts/v1";
import type { ScopedTaskListItem } from "@t3tools/tasks-client/state/taskPages";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedTaskAgent, ScopedTaskAgentRun } from "../state/index.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { SidebarSectionHeader } from "../../../../apps/web/src/sidebarProjects/SidebarSectionHeader.tsx";
import {
  isProviderInstancePickerReady,
  type ProviderInstanceEntry,
} from "../../../../apps/web/src/providerInstances.ts";

type Props = {
  tasks: readonly ScopedTaskListItem[];
  agents: readonly ScopedTaskAgent[];
  runs: readonly ScopedTaskAgentRun[];
  providers: ReadonlyMap<EnvironmentId, readonly ProviderInstanceEntry[]>;
  offline: readonly EnvironmentId[];
  onOpen: (item: ScopedTaskListItem) => void;
};

const key = (host: string, id: string) => JSON.stringify([host, id]);
function rows({ tasks, agents, runs, providers, offline }: Props) {
  const workers = new Map(agents.map((a) => [key(a.environmentId, a.id), a]));
  const claims = new Map(runs.map((r) => [key(r.environmentId, r.id), r]));
  const skipped = new Set(offline);
  return tasks.flatMap((task) => {
    if (
      task.audience !== "agent" ||
      task.archivedAt ||
      skipped.has(task.environmentId) ||
      !(task.id.startsWith("aleph-work:") || task.id.startsWith("aleph-case:"))
    )
      return [];
    const { metadata, environmentId, assigneeAgentRunId } = task;
    const candidate = assigneeAgentRunId
      ? claims.get(key(environmentId, assigneeAgentRunId))
      : null;
    const run =
      candidate &&
      candidate.taskId === task.id &&
      candidate.completedAt === null &&
      candidate.status === "running"
        ? candidate
        : null;
    const active = !!(
      assigneeAgentRunId &&
      (task.activeAgentId || run || task.latestRunStatus === "running")
    );
    if (
      !active &&
      !task.preparation &&
      (!sameTaskStatus(task.status, "To Do") || task.latestRunStatus)
    )
      return [];
    const id =
      task.activeAgentId ??
      run?.agentId ??
      (metadata &&
      typeof metadata === "object" &&
      "botId" in metadata &&
      typeof metadata.botId === "string"
        ? metadata.botId
        : null);
    const person = id ? workers.get(key(environmentId, id)) : undefined;
    const selection = active ? run?.modelSelection : person?.config.modelSelection;
    const linked = (active ? run?.remoteEnvironmentId : person?.runOn) != null;
    const provider =
      !linked && selection
        ? providers.get(environmentId)?.find((p) => p.instanceId === selection.instanceId)
        : undefined;
    const availability: "unknown" | "unavailable" | "remote" | "ready" | "check" = !person
      ? "unknown"
      : !canReceiveTeamTask(person, task.projectId)
        ? "unavailable"
        : linked
          ? "remote"
          : !provider || provider.snapshot.statusPending
            ? "unknown"
            : isProviderInstancePickerReady(provider)
              ? "ready"
              : "check";
    const phase = active
      ? run?.remoteContactLostAt
        ? "lost"
        : run?.remoteWaitingFor
          ? "waiting"
          : (task.workerTurn ?? "claimed")
      : (task.preparation ?? (task.notBefore ? "scheduled" : "idle"));
    return [
      {
        task,
        worker: person?.name,
        phase,
        availability,
        provider: provider?.displayName,
        key: key(environmentId, task.id),
      },
    ] as const;
  });
}

// The board can be paginated or filtered. Report only server observations for
// displayed rows, not a count for the whole environment or a capacity forecast.
export function WorkerCapacity(props: Props) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(6);
  const entries = rows(props);
  if (!entries.length) return null;
  const phases = {
    preparing: gt`Preparing task`,
    queued: gt`Queued for preparation`,
    retrying: gt`Retrying preparation`,
    starting: gt`Waiting for provider start`,
    running: gt`Running`,
    waiting: gt`Waiting for input`,
    lost: gt`Computer unreachable`,
    claimed: gt`Assigned to a run`,
    idle: gt`No start confirmed`,
    scheduled: gt`Start date set`,
  };
  const available = {
    unavailable: gt`Check bot settings`,
    unknown: gt`Availability unknown`,
    ready: gt`Provider ready`,
    check: gt`Check connection`,
    remote: gt`Linked computer`,
  };
  const active = entries.filter(
    (item) => item.phase === "running" || item.phase === "claimed",
  ).length;
  const waiting = entries.filter(
    (item) =>
      item.phase === "queued" ||
      item.phase === "preparing" ||
      item.phase === "starting" ||
      item.phase === "retrying",
  ).length;
  const attention = entries.length - active - waiting;
  const score = (item: (typeof entries)[number]) =>
    item.availability === "unavailable" || item.availability === "check" || item.phase === "lost"
      ? 0
      : item.phase === "waiting" || item.phase === "retrying"
        ? 1
        : item.phase === "running" || item.phase === "claimed"
          ? 3
          : 2;
  return (
    <section className="min-w-0 border-b border-border">
      <SidebarSectionHeader
        title={gt`Worker load`}
        open={open}
        onToggle={() => setOpen(!open)}
        detail={
          <span className="ms-auto flex flex-wrap justify-end gap-x-2 tabular-nums">
            {active ? (
              <span>
                {gt`Active`} {active}
              </span>
            ) : null}
            {waiting ? (
              <span>
                {gt`Starting or queued`} {waiting}
              </span>
            ) : null}
            {attention ? (
              <span>
                {gt`Waiting`} {attention}
              </span>
            ) : null}
          </span>
        }
      />
      {open ? (
        <div className="pb-2">
          <p className="px-2 py-1 text-xs text-muted-foreground">{gt`Team and case tasks in the loaded list. Each task counts once. Provider readiness is the last connection status, not a guarantee of available quota.`}</p>
          <ul>
            {entries
              .toSorted((a, b) => score(a) - score(b))
              .slice(0, limit)
              .map((entry) => (
                <li key={entry.key}>
                  <button
                    type="button"
                    className="flex w-full min-w-0 cursor-pointer flex-col gap-0.5 rounded-lg px-2 py-1.5 text-start hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => props.onOpen(entry.task)}
                  >
                    <span className="flex w-full items-baseline justify-between gap-2">
                      <span className="truncate text-sm font-medium">{entry.task.title}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {phases[entry.phase]}
                      </span>
                    </span>
                    <span className="w-full truncate text-xs text-muted-foreground">
                      {[
                        entry.worker,
                        entry.task.projectName,
                        entry.provider,
                        available[entry.availability],
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </button>
                </li>
              ))}
          </ul>
          {entries.length > limit ? (
            <Button
              variant="ghost-muted"
              size="xs"
              onClick={() => setLimit(limit + 12)}
            >{gt`Show more`}</Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
