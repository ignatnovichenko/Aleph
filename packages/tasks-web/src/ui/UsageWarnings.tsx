import { toServerClock } from "@t3tools/client-runtime/clock";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedTaskListItem } from "@t3tools/tasks-client/state/taskPages";
import { formatResetsIn } from "@t3tools/shared/usageLimitsCopy";
import { useGT, useMessages } from "gt-react";
import { GaugeIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { useNowAfterDeadlines } from "../../../../apps/web/src/hooks/useDeadline.ts";
import { useNowMinute } from "../../../../apps/web/src/hooks/useNowMinute.ts";
import type { ProviderInstanceEntry } from "../../../../apps/web/src/providerInstances.ts";
import { SidebarSectionHeader } from "../../../../apps/web/src/sidebarProjects/SidebarSectionHeader.tsx";
import {
  useEnvironmentConnectedWithConfig,
  usePrimaryEnvironmentId,
} from "../../../../apps/web/src/state/environments.ts";
import type { ScopedTaskAgent, ScopedTaskAgentRun } from "../state/index.ts";
import { getTaskRunAgentPresentation } from "./agentModelOptions.ts";
import { USAGE_MAX_AGE_MS } from "./cloudroom/usage-guard.ts";
import { workerUsage, workerWarnings, type WorkerUsage } from "./workerUsage.ts";

type Providers = ReadonlyMap<EnvironmentId, readonly ProviderInstanceEntry[]>;
type Report = Extract<WorkerUsage, { state: "reported" }>;

// Read only existing Up snapshots. The local clock updates the countdown and
// drops an expired reading even when no new provider events are arriving.
function useUsageSource(providers: Providers) {
  const local = usePrimaryEnvironmentId();
  const connected = useEnvironmentConnectedWithConfig(local);
  const entries = local && connected ? providers.get(local) : undefined;
  const offset = local ? toServerClock(local, 0) : 0;
  const deadlines = entries?.flatMap(({ snapshot }) => {
    const limits = snapshot.usageLimits;
    if (!limits) return [];
    const checked = Date.parse(limits.checkedAt) - offset;
    return [
      checked,
      checked + USAGE_MAX_AGE_MS,
      ...limits.windows.flatMap((w) => (w.resetsAt ? [Date.parse(w.resetsAt) - offset] : [])),
    ];
  });
  const changedAt = useNowAfterDeadlines(deadlines ?? []);
  const minute = Date.parse(`${useNowMinute()}:00Z`);
  return { local, entries, now: Math.max(changedAt, minute) + offset };
}

function used(percent: number) {
  if (percent > 99 && percent < 100) return ">99%";
  if (percent > 0 && percent < 1) return "<1%";
  return `${Math.round(percent)}%`;
}

function Reading({ usage, now }: { usage: Report; now: number }) {
  const gt = useGT();
  const m = useMessages();
  const resets = formatResetsIn(usage.window, now, m);
  return (
    <span className="text-xs text-muted-foreground wrap-anywhere">
      <bdi>{usage.window.label}</bdi> · {gt`Used`} {used(usage.window.usedPercent)}
      {resets ? ` · ${resets}` : null}
    </span>
  );
}

export function RunUsage({ run, providers }: { run: ScopedTaskAgentRun; providers: Providers }) {
  const gt = useGT();
  const m = useMessages();
  const { local, entries, now } = useUsageSource(providers);
  if (run.environmentId !== local || run.remoteEnvironmentId !== null) return null;
  const source = entries?.find(
    (item) => item.instanceId === run.modelSelection.instanceId,
  )?.snapshot;
  const usage = workerUsage(run, source, now);
  return (
    <div className="px-2 pb-1.5 text-xs text-muted-foreground">
      {usage.state === "reported" ? (
        <>
          {gt`Provider limit`} · <Reading usage={usage} now={now} />
          {" · "}
          <time dateTime={usage.checkedAt}>{formatRelativeTimeLabel(usage.checkedAt, m)}</time>
        </>
      ) : usage.state === "stale" ? (
        gt`Provider limit data is out of date`
      ) : (
        gt`Provider limit unavailable`
      )}
    </div>
  );
}

export function UsageWarnings(props: {
  readonly tasks: readonly ScopedTaskListItem[];
  readonly agents: readonly ScopedTaskAgent[];
  readonly runs: readonly ScopedTaskAgentRun[];
  readonly providers: Providers;
  readonly onOpen: (task: ScopedTaskListItem) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(4);
  const { local, entries, now } = useUsageSource(props.providers);
  if (!local || !entries) return null;
  const warnings = workerWarnings(
    props.tasks,
    props.runs,
    local,
    entries.map((entry) => entry.snapshot),
    now,
  );
  const first = warnings[0];
  if (!first) return null;
  return (
    <section className="min-w-0 border-b border-border">
      <SidebarSectionHeader
        title={gt`Check usage limits`}
        open={open}
        onToggle={() => setOpen(!open)}
        detail={
          <span className="ms-auto flex items-center gap-1 text-amber-700 tabular-nums dark:text-amber-300">
            <GaugeIcon className="size-3.5" aria-hidden />
            {gt`Peak usage`} {used(first.usage.window.usedPercent)}
          </span>
        }
      />
      {open ? (
        <div className="pb-2">
          <p className="px-2 py-1 text-xs text-muted-foreground">
            {gt`At least 80% of a provider window is used. This includes all work on the connection. The warning does not pause tasks.`}
          </p>
          <ul>
            {warnings.slice(0, limit).map(({ task, run, usage }) => {
              const { agentName, modelLabel } = getTaskRunAgentPresentation(
                run,
                props.agents,
                entries,
                gt,
              );
              return (
                <li key={run.id}>
                  <button
                    type="button"
                    onClick={() => props.onOpen(task)}
                    className="flex w-full min-w-0 cursor-pointer flex-col gap-0.5 rounded-lg px-2 py-1.5 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="w-full truncate text-sm font-medium">{task.title}</span>
                    <span className="w-full truncate text-xs text-muted-foreground">
                      {agentName} · {modelLabel}
                      {task.projectName ? ` · ${task.projectName}` : null}
                    </span>
                    <Reading usage={usage} now={now} />
                  </button>
                </li>
              );
            })}
          </ul>
          {warnings.length > limit ? (
            <Button
              size="xs"
              variant="ghost-muted"
              onClick={() => setLimit(limit + 8)}
            >{gt`Show more`}</Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
