import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { expect } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as TestClock from "effect/testing/TestClock";
import { IsoDateTime, ProjectId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  TaskAgentId,
  type TaskAgent,
  type LabPreview,
  type LabRequest,
  type TrialActor,
} from "@t3tools/tasks-contracts/v1";
import { holdWork, releaseWork, workPaused } from "../../../../apps/server/src/agentPause.ts";
import { scoreSamples } from "./WorkspaceReplay.ts";
import { makeTrials } from "./WorkspaceTrial.ts";

const at = IsoDateTime.make("2027-01-01T00:00:00.000Z");
const projectId = ProjectId.make("trial-project");
const owner = TaskAgentId.make("owner");
const modelSelection = { instanceId: ProviderInstanceId.make("local-codex"), model: "gpt-5.4" };
const role = (id: TaskAgentId): TaskAgent => ({
  id,
  projectId,
  name: id,
  enabled: true,
  startStatuses: ["To Do"],
  startRunStatuses: [],
  startTags: [],
  createdAt: at,
  updatedAt: at,
  archivedAt: null,
  runOn: null,
  config: { role: "Reviewer", instructions: "Check only", modelSelection },
});
const actor = (side: TrialActor["side"]): TrialActor => ({
  side,
  id: side === "before" || side === "after" ? owner : TaskAgentId.make(side),
  at,
  instance: modelSelection.instanceId,
  model: modelSelection.model,
  name: side,
  prompt: side,
});
const preview: LabPreview = {
  actors: [actor("before"), actor("after"), actor("shared"), actor("extra")],
  receipt: "receipt-1",
  agent: "reviewer",
  savedUntilStep: null,
  after: null,
  samples: [
    {
      id: "sample-1",
      name: "Snapshot",
      position: 0,
      version: 1,
      changes: 1,
      before: scoreSamples([]),
      after: null,
    },
  ],
};
const request = (ticket: string): LabRequest => ({
  projectId,
  methodId: "method-1",
  version: 1,
  action: "trial",
  receipt: preview.receipt,
  trial: { caseId: "sample-1", ticket, text: "Reviewed extract" },
});

const harness = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = (yield* fs.makeTempDirectoryScoped()) + "/settings";
  const logs: string[] = [],
    folders: string[] = [];
  let i = 0;
  const trials = makeTrials(
    { localAgent: (p, id) => Effect.succeed(p === projectId ? role(id) : null) },
    {
      fs,
      path,
      canAttempt: (p, instance) =>
        Effect.succeed(p === projectId && instance === modelSelection.instanceId),
      uuid: Effect.sync(() => `ticket-${++i}`),
      generate: ({ text, cwd }) =>
        Effect.sync(() => {
          logs.push(text);
          folders.push(cwd);
          const side = preview.actors.find((a) => text.includes(`"assignment":"${a.side}"`))?.side;
          return { answer: `answer-${side}`, tokens: side === "extra" ? 17 : 10 };
        }),
    },
  );
  const issue = Effect.gen(function* () {
    const p = yield* trials.issue(preview, projectId);
    if (!p.ticket) return yield* Effect.die("Missing ticket");
    return request(p.ticket);
  });
  return { fs, path, logs, folders, trials, issue };
});

it.layer(NodeServices.layer)("Case copies", (test) => {
  test.effect(
    "routes a shared specialist once, keeps the extra peer on the new side, and consumes each grant once",
    () =>
      Effect.gen(function* () {
        const { fs, logs, folders, trials, issue } = yield* harness;
        const req = yield* issue;
        const answer = yield* trials.run(req, preview);
        expect(answer).toMatchObject({
          before: { answer: "answer-before", tokens: 20 },
          after: { answer: "answer-after", tokens: 37 },
          calls: 4,
          shared: 10,
        });
        expect(new Set(folders).size).toBe(4);
        for (const path of folders) expect(yield* fs.exists(path)).toBe(false);
        expect(logs.every((text) => text.includes("Reviewed extract"))).toBe(true);
        expect(logs.find((text) => text.includes('"before"'))).toContain(
          '"notes":["answer-shared"]',
        );
        expect(logs.find((text) => text.includes('"after"'))).toContain(
          '"notes":["answer-shared","answer-extra"]',
        );
        expect(yield* Effect.isFailure(trials.run(req, preview))).toBe(true);
        expect(logs).toHaveLength(4);
      }),
  );
  test.effect(
    "blocks stale, paused and expired comparisons and never unlocks using an older receipt",
    () =>
      Effect.gen(function* () {
        const { logs, path, trials, issue } = yield* harness;
        const req = yield* issue;
        expect(yield* Effect.isFailure(trials.run(req, { ...preview, receipt: "receipt-2" }))).toBe(
          true,
        );
        const old = holdWork(path),
          current = holdWork(path);
        expect(() => releaseWork(path, old)).toThrow();
        expect(workPaused(path)).toBe(true);
        expect(yield* Effect.isFailure(trials.run(req, preview))).toBe(true);
        releaseWork(path, current);
        expect(workPaused(path)).toBe(false);
        yield* TestClock.adjust("10 minutes");
        expect(yield* Effect.isFailure(trials.run(req, preview))).toBe(true);
        expect(logs).toHaveLength(0);
      }),
  );
});
