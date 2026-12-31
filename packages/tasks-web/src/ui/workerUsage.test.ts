import * as assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { TaskId, TaskAgentId, TaskAgentRunId } from "@t3tools/tasks-contracts/v1";
import { workerUsage } from "./workerUsage.ts";

const instanceId = ProviderInstanceId.make("company");
const run = {
  environmentId: EnvironmentId.make("here"),
  taskId: TaskId.make("task"),
  agentId: TaskAgentId.make("worker"),
  id: TaskAgentRunId.make("current"),
  status: "running",
  completedAt: null,
  remoteEnvironmentId: null,
  modelSelection: { instanceId, model: "claude-sonnet-4" },
};
const checkedAt = "2026-07-01T10:00:00Z";
const now = Date.parse(checkedAt);
const window = { id: "seven_day", kind: "weekly", label: "Week", usedPercent: 82 } as const;
const source = {
  instanceId,
  driver: ProviderDriverKind.make("claudeAgent"),
  enabled: true,
  auth: { status: "authenticated" },
  usageLimits: {
    checkedAt,
    windows: [
      { ...window, id: "seven_day_opus", usedPercent: 100 },
      { ...window, id: "per_model", modelIds: ["other"], usedPercent: 96 },
      { ...window, id: "five_hour", resetsAt: checkedAt, usedPercent: 100 },
      { ...window, id: "monthly_spend", usedPercent: 99 },
      window,
    ],
  },
} as const;

test("usage belongs to a current window on the exact local connection and model", () => {
  assert.deepEqual(workerUsage(run, source, now), { state: "reported", window, checkedAt });
  assert.equal(
    workerUsage(run, { ...source, instanceId: ProviderInstanceId.make("other") }, now).state,
    "unknown",
  );
  assert.equal(
    workerUsage(run, { ...source, auth: { ...source.auth, endpointUnknown: true } }, now).state,
    "unknown",
  );
  assert.equal(
    workerUsage({ ...run, remoteEnvironmentId: EnvironmentId.make("away") }, source, now).state,
    "unknown",
  );
});

test("zero usage is distinct from a stale or absent reading", () => {
  const zero = { ...window, usedPercent: 0 };
  assert.deepEqual(
    workerUsage(run, { ...source, usageLimits: { checkedAt, windows: [zero] } }, now),
    { state: "reported", window: zero, checkedAt },
  );
  assert.equal(workerUsage(run, source, now + 15 * 60_000).state, "stale");
  assert.equal(workerUsage(run, undefined, now).state, "unknown");
});
