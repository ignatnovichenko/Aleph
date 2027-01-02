import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import { limitsNotice, planUsageWindows, windowLimitsModel } from "@t3tools/shared/usageLimits";
import type { ScopedTaskListItem } from "@t3tools/tasks-client/state/taskPages";
import type { ScopedTaskAgentRun } from "../state/index.ts";
import { peakUsage, USAGE_MAX_AGE_MS, WARNING_PERCENT } from "./cloudroom/usage-guard.ts";

type Run = Pick<
  ScopedTaskAgentRun,
  | "environmentId"
  | "id"
  | "taskId"
  | "agentId"
  | "status"
  | "completedAt"
  | "remoteEnvironmentId"
  | "modelSelection"
>;
type Source = Pick<
  ServerProvider,
  "driver" | "instanceId" | "enabled" | "auth" | "statusPending" | "usageLimits"
>;

export type WorkerUsage =
  | { readonly state: "unknown" | "stale" }
  | {
      readonly state: "reported";
      readonly window: ServerProviderUsageWindow;
      readonly checkedAt: string;
    };

// A provider's own reading only. A matching driver, an accessible hub or a
// worker's current default is not evidence that the run was routed there.
export function workerUsage(run: Run, source: Source | undefined, now: number): WorkerUsage {
  const unknown = { state: "unknown" } as const;
  const { model, instanceId } = run.modelSelection;
  if (
    run.completedAt ||
    run.status !== "running" ||
    run.remoteEnvironmentId !== null ||
    !source?.enabled ||
    source.instanceId !== instanceId ||
    source.statusPending ||
    source.auth.status !== "authenticated" ||
    source.auth.endpointUnknown ||
    source.auth.endpoint ||
    (source.driver !== "codex" && source.driver !== "claudeAgent")
  )
    return unknown;

  const limits = source.usageLimits;
  if (!limits || limitsNotice(limits) !== null) return unknown;
  const age = now - Date.parse(limits.checkedAt);
  if (!Number.isFinite(age) || age < 0) return unknown;
  if (age >= USAGE_MAX_AGE_MS) return { state: "stale" };

  const windows = planUsageWindows(source.driver, limits.windows);
  const claudePlan =
    source.driver === "claudeAgent" &&
    windows.some((window) => window.id === "five_hour" || window.id === "seven_day");
  const live = peakUsage(
    windows.filter(
      (window) =>
        !(claudePlan && window.id === "monthly_spend") &&
        windowLimitsModel(window, model) &&
        (!window.modelIds || window.modelIds.includes(model)) &&
        (!window.providerIds || window.providerIds.includes(model.split("/")[0] ?? "")),
    ),
    now,
  );
  return live ? { state: "reported", window: live, checkedAt: limits.checkedAt } : unknown;
}

export function workerWarnings(
  tasks: readonly ScopedTaskListItem[],
  runs: readonly ScopedTaskAgentRun[],
  environmentId: EnvironmentId,
  sources: readonly Source[],
  now: number,
) {
  const byRun = new Map(
    runs.filter((run) => run.environmentId === environmentId).map((run) => [String(run.id), run]),
  );
  const byInstance = new Map(sources.map((source) => [source.instanceId, source]));
  const readings = new Map<string, WorkerUsage>();
  return tasks
    .flatMap((task) => {
      if (
        task.environmentId !== environmentId ||
        !task.activeAgentId ||
        !task.assigneeAgentRunId ||
        task.archivedAt ||
        task.audience !== "agent"
      )
        return [];
      const run = byRun.get(task.assigneeAgentRunId);
      if (
        !run ||
        run.taskId !== task.id ||
        run.agentId !== task.activeAgentId ||
        run.completedAt ||
        run.status !== "running" ||
        run.remoteEnvironmentId !== null
      )
        return [];
      const { instanceId, model } = run.modelSelection;
      const key = JSON.stringify([instanceId, model]);
      let usage = readings.get(key);
      if (!usage) {
        usage = workerUsage(run, byInstance.get(instanceId), now);
        readings.set(key, usage);
      }
      return usage.state === "reported" && usage.window.usedPercent >= WARNING_PERCENT
        ? [{ task, run, usage }]
        : [];
    })
    .sort((a, b) => b.usage.window.usedPercent - a.usage.window.usedPercent);
}
