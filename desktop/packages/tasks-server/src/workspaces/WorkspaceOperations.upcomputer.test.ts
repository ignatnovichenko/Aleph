import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { expect } from "vite-plus/test";
import { AuthSessionId, IsoDateTime, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import {
  TaskAgentId,
  TaskAgentRunId,
  WorkspaceBatchResponse,
  WorkspaceResultsResponse,
  workspaceResult,
  type BatchPilot,
  type WorkspaceBatchRequest,
  type WorkspaceCase,
  type WorkspaceResultsRequest,
  type WorkspaceStage,
} from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import {
  ServerConfig,
  runExperimentalFeatureMigrations,
} from "../../../../apps/server/src/extensionApi.ts";
import { holdWork, releaseWork } from "../../../../apps/server/src/agentPause.ts";
import { TaskRepository } from "../persistence/TaskRepository.ts";
import { TaskRepositoryLive } from "../persistence/TaskRepositoryLive.ts";
import { TASK_MIGRATION_CONTRIBUTION } from "../persistence/migrations/index.ts";
import { makeWorkspaceFiles } from "./WorkspaceFiles.ts";
import { makeWorkspaces } from "./Workspaces.ts";

const database = Layer.effectDiscard(
  runExperimentalFeatureMigrations([TASK_MIGRATION_CONTRIBUTION]),
).pipe(Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })));
const services = Layer.mergeAll(
  TaskRepositoryLive.pipe(Layer.provideMerge(database)),
  NodeServices.layer,
);
const isBatch = Schema.is(WorkspaceBatchResponse);
const at = IsoDateTime.make("2027-01-01T04:00:00.000Z");
const projectId = ProjectId.make("batch-review");
const agentId = TaskAgentId.make("bot:pricing");
const modelSelection = { instanceId: ProviderInstanceId.make("test-local"), model: "isolated" };
const session = AuthSessionId.make("local-owner");
const methodId = "method_price";
const stage: WorkspaceStage = {
  kind: "stage",
  agentId,
  name: "Pricing",
  instruction: "Check only",
  checks: "Compare prices",
  review: true,
  templates: [],
  stopWhen: "",
  skills: "",
  tools: "",
  example: "",
};
const pilot: BatchPilot = {
  name: "Orders",
  pilot: 2,
  parallel: 2,
  plan: {
    methodId,
    versions: [{ id: methodId, version: 1 }],
    assignments: [{ agentId, agentUpdatedAt: at, receivePrevious: false }],
  },
  rows: Array.from({ length: 500 }, (_, i) => ({
    name: "Order " + (i === 1 ? 0 : i),
    instructions: "Price 12.",
  })),
};
const output = "Keep this. Price 10. Another line.";
const bound = ({ id, revision, taskId }: WorkspaceCase) => ({ id, revision, taskId });
const build = Effect.gen(function* () {
  const repository = yield* TaskRepository;
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const path = (yield* fs.makeTempDirectoryScoped()) + "/settings";
  const threads = {
    getThreadShell: () => Effect.succeed(null),
    hasAcceptedReceipt: () => Effect.succeed(false),
  };
  const projects = {
    getShell: () =>
      Effect.succeedSome({
        id: projectId,
        title: "Review",
        workspaceRoot: path,
        defaultModelSelection: null,
        scripts: [],
        createdAt: at,
        updatedAt: at,
      }),
  };
  const agents = {
    scheduleTaskChanged: () => Effect.void,
    stopRun: () => Effect.die("This workflow must not stop a live run"),
    correctRun: () => Effect.die("This workflow must not interrupt a live run"),
  };
  const files = yield* makeWorkspaceFiles;
  yield* repository.upsertAgent({
    id: agentId,
    projectId: null,
    name: "Worker",
    enabled: true,
    startStatuses: ["To Do"],
    startRunStatuses: [],
    startTags: [],
    config: { role: "Private role", instructions: "Never forward these", modelSelection },
    createdAt: at,
    updatedAt: at,
    archivedAt: null,
    runOn: null,
  });
  yield* sql`INSERT INTO bots(agent_id,thread_id,project_id,allowed_projects_json,adopted)
    VALUES(${agentId},'bot-chat:pricing',${projectId},${JSON.stringify([projectId])},0)`;
  let seq = 0;
  const uuid = Effect.sync(() => "id-" + String(++seq).padStart(10, "0"));
  const calls: string[] = [];
  const open = () =>
    makeWorkspaces(sql, repository, agents, uuid, files, projects, threads, {
      fs,
      path,
      uuid,
      canAttempt: () => Effect.succeed(true),
      generate: ({ text }) =>
        Effect.sync(() => {
          calls.push(text);
          return {
            tokens: 17,
            answer: JSON.stringify([
              {
                item: 1,
                status: "supported",
                source: 1,
                quote: "Keep this.",
                reason: "Direct quote",
              },
              {
                item: 2,
                status: "disputed",
                source: 1,
                quote: "Price 12.",
                reason: "Wrong price",
                suggestion: "Price 12.",
              },
              {
                item: 3,
                status: "supported",
                source: 1,
                quote: "Invented text",
                reason: "No source",
              },
            ]),
          };
        }),
    });
  const work = open();
  yield* work.save({
    projectId,
    method: { id: methodId, name: "Quote", version: 0, steps: [stage] },
  });
  const batch = (command: WorkspaceBatchRequest["command"], id = "batch_run_1") =>
    work.batch
      .handle({ projectId, id, command }, session)
      .pipe(Effect.map((value) => WorkspaceBatchResponse.make(value)));
  const results = (command: WorkspaceResultsRequest["command"]) =>
    work
      .results({ projectId, command }, session)
      .pipe(Effect.map((value) => WorkspaceResultsResponse.make(value)));
  const read = (id: string) => work.lookup({ projectId, id });
  const finish = Effect.fn("Fixture.deliver")(function* (id: string, status = "completed") {
    const { taskId } = yield* read(id);
    yield* repository.createAgentRun({
      id: TaskAgentRunId.make("run-" + taskId),
      agentId,
      taskId,
      modelSelection,
      threadId: ThreadId.make("task-" + taskId),
      status,
      startedAt: at,
      completedAt: at,
      triggerRunId: null,
      continuesRunId: null,
      remoteEnvironmentId: null,
      remoteThreadId: null,
    });
    if (status !== "completed") return;
    yield* repository.update({ id: taskId, output, status: "Done", actor: { type: "server" } });
    const ready = repository.changes.pipe(
      Stream.mapEffect(() => read(id)),
      Stream.filter((r) => r.phase === "review"),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
    );
    yield* Effect.raceFirst(work.follow, ready);
  });
  const approve = Effect.fn("Fixture.approve")(function* (id: string) {
    const record = yield* read(id);
    return yield* work.decide({
      projectId,
      ...bound(record),
      action: "approve",
      note: "Reviewed",
      files: [],
    });
  });
  return { repository, work, read, open, batch, results, calls, path, finish, approve };
});

it.effect(
  "admits a sample once, persists the owner gate across restart and never repeats queued or failed work",
  () =>
    Effect.gen(function* () {
      const { work, open, batch, path, finish, approve } = yield* build;
      const review = (yield* batch({ kind: "preview", pilot })).preview!;
      expect(review.selected).toEqual([1, 3]);
      expect(review.duplicate).toEqual([2]);
      const launch = { kind: "launch" as const, pilot, proof: review.proof };
      expect(yield* Effect.isFailure(batch({ ...launch, pilot: { ...pilot, parallel: 1 } }))).toBe(
        true,
      );
      yield* batch(launch);
      yield* batch(launch);
      const token = holdWork(path);
      yield* work.batch.drain;
      expect((yield* work.list({ projectId })).cases).toHaveLength(0);
      releaseWork(path, token);
      yield* work.batch.drain;
      const report = (yield* batch({ kind: "report" })).report!;
      expect(isBatch({ report })).toBe(true);
      expect(report.summary).toMatchObject({
        total: 500,
        active: 2,
        waiting: 497,
        skipped: 1,
        state: "pilot",
      });
      expect((yield* batch({ kind: "preview", pilot }, "batch_run_2")).preview?.selected).toEqual(
        [],
      );
      const release = {
        kind: "approve" as const,
        proof: report.proof,
        revision: report.summary.revision,
        exclude: [4],
      };
      expect(yield* Effect.isFailure(batch(release))).toBe(true);
      for (const entry of report.entries.filter((e) => e.pilot)) {
        yield* finish(entry.caseId!);
        yield* approve(entry.caseId!);
      }
      const reopened = open();
      yield* reopened.batch.drain;
      const held = (yield* batch({ kind: "report" })).report!;
      expect(held.summary).toMatchObject({ state: "confirm", active: 0, done: 2 });
      expect(yield* Effect.isFailure(batch(release))).toBe(true);
      const approved = { ...release, revision: held.summary.revision, proof: held.proof };
      const dispatched = (yield* batch(approved)).report!;
      expect(yield* Effect.isFailure(batch(approved))).toBe(true);
      const paused = (yield* batch({ kind: "pause", revision: dispatched.summary.revision }))
        .report!;
      yield* reopened.batch.drain;
      expect((yield* work.list({ projectId })).cases).toHaveLength(2);
      yield* batch({ kind: "resume", revision: paused.summary.revision });
      yield* reopened.batch.drain;
      const after = (yield* batch({ kind: "report" })).report!;
      expect(after.entries[3]?.status).toBe("excluded");
      expect(after.summary).toMatchObject({ active: 2, done: 2, skipped: 2, waiting: 494 });
      yield* finish(after.entries[4]!.caseId!, "failed");
      yield* reopened.batch.drain;
      const failure = (yield* batch({ kind: "report" })).report!;
      expect(failure.entries[4]?.status).toBe("failed");
      expect(failure.entries[4]?.exceptionTask).toBeTruthy();
      expect((yield* work.list({ projectId })).cases).toHaveLength(4);
      yield* batch({ kind: "stop", revision: failure.summary.revision });
      yield* reopened.batch.drain;
      expect((yield* batch({ kind: "report" })).report?.summary).toMatchObject({
        state: "stopped",
        active: 2,
        waiting: 0,
      });
    }).pipe(Effect.scoped, Effect.provide(services)),
);

it.effect("rechecks the plan at release and can recover only rows which never started", () =>
  Effect.gen(function* () {
    const { work, batch, finish, approve } = yield* build;
    const initial = { ...pilot, rows: pilot.rows.slice(2, 4), pilot: 1 };
    const review = (yield* batch({ kind: "preview", pilot: initial })).preview!;
    yield* batch({ kind: "launch", pilot: initial, proof: review.proof });
    yield* work.batch.drain;
    const sample = (yield* batch({ kind: "report" })).report!.entries[0]!;
    yield* finish(sample.caseId!);
    yield* approve(sample.caseId!);
    const gate = (yield* batch({ kind: "report" })).report!;
    expect(gate.summary.state).toBe("confirm");
    yield* work.save({
      projectId,
      method: { id: methodId, name: "New quote", version: 1, steps: [stage] },
    });
    const stale = (yield* batch({
      kind: "approve",
      revision: gate.summary.revision,
      proof: gate.proof,
      exclude: [],
    })).report!;
    expect(stale.summary).toMatchObject({ state: "stale", waiting: 1, done: 1 });
    const revision = stale.summary.revision;
    const old = { kind: "recover" as const, revision };
    const rows = (yield* batch(old)).unstarted!;
    expect(rows).toEqual(initial.rows.slice(1));
    const draft = {
      ...initial,
      rows,
      recovery: { id: stale.summary.id, revision },
      plan: { ...initial.plan, versions: [{ id: methodId, version: 2 }] },
    };
    const id = "batch_run_3";
    expect(
      yield* Effect.isFailure(
        batch({ kind: "preview", pilot: { ...draft, rows: initial.rows } }, id),
      ),
    ).toBe(true);
    const next = (yield* batch({ kind: "preview", pilot: draft }, id)).preview!;
    yield* batch({ kind: "launch", pilot: draft, proof: next.proof }, id);
    expect(yield* Effect.isFailure(batch(old))).toBe(true);
    yield* work.batch.drain;
    const report = (yield* batch({ kind: "report" }, id)).report!;
    expect(report.summary).toMatchObject({ active: 1, total: 1, waiting: 0 });
    expect(report.entries[0]?.name).toBe(rows[0]?.name);
    expect(report.entries[0]?.caseId).not.toBe(sample.caseId);
    expect((yield* work.list({ projectId })).cases).toHaveLength(2);
  }).pipe(Effect.scoped, Effect.provide(services)),
);

it.effect("keeps cancelled work out of future samples and does not infer a successful pilot", () =>
  Effect.gen(function* () {
    const { work, batch, read } = yield* build;
    const input = { ...pilot, rows: pilot.rows.slice(2, 5), pilot: 1 };
    const preview = (yield* batch({ kind: "preview", pilot: input })).preview!;
    yield* batch({ kind: "launch", pilot: input, proof: preview.proof });
    yield* work.batch.drain;
    const entry = (yield* batch({ kind: "report" })).report!.entries[0]!;
    const record = yield* read(entry.caseId!);
    yield* work.decide({ projectId, ...bound(record), action: "cancel", note: "", files: [] });
    yield* work.batch.drain;
    const report = (yield* batch({ kind: "report" })).report!;
    expect(report.summary).toMatchObject({ state: "incomplete", active: 0, waiting: 2, done: 0 });
    expect(
      yield* Effect.isFailure(
        batch({
          kind: "approve",
          revision: report.summary.revision,
          proof: report.proof,
          exclude: [],
        }),
      ),
    ).toBe(true);
    expect(
      (yield* batch({ kind: "recover", revision: report.summary.revision })).unstarted,
    ).toEqual(input.rows.slice(1));
    expect(
      (yield* batch({ kind: "preview", pilot: input }, "batch_run_4")).preview?.duplicate,
    ).toEqual([1, 2, 3]);
  }).pipe(Effect.scoped, Effect.provide(services)),
);

it.effect(
  "protects the original and verified passages, checks literal evidence and rolls back a stale group",
  () =>
    Effect.gen(function* () {
      const { work, repository, results, read, finish, approve, calls } = yield* build;
      const caseIds = ["case_first", "case_second"];
      for (const id of caseIds) {
        yield* work.start({
          projectId,
          id,
          methodId,
          versions: pilot.plan.versions,
          files: [],
          assignments: pilot.plan.assignments.map((a) => ({ ...a, files: [] })),
          name: id,
          instructions: "Keep this. Price 12. Secret line.",
        });
        yield* finish(id);
      }
      const query = { methodId, previous: "10", next: "$& 12" };
      const before = (yield* results({ kind: "compare", ...query })).peers!;
      expect(before).toHaveLength(2);
      const id = before[1]!.id;
      const initial = yield* read(id);
      const requested = {
        ...bound(initial),
        agentId,
        agentUpdatedAt: at,
        items: [
          { start: 0, text: "Keep this." },
          { start: 11, text: "Price 10." },
          { start: 21, text: "Another line." },
        ],
        sources: [{ key: "brief", name: id, text: "Keep this. Price 12." }],
      };
      const grant = yield* results({ ...requested, kind: "prepare" });
      expect(calls).toHaveLength(0);
      const verify = {
        ...requested,
        kind: "verify" as const,
        ticket: grant.ticket!,
        confirmed: true as const,
      };
      expect(yield* Effect.isFailure(results({ ...verify, items: requested.items.slice(1) }))).toBe(
        true,
      );
      yield* results(verify);
      expect(yield* Effect.isFailure(results(verify))).toBe(true);
      expect(calls).toHaveLength(1);
      expect(calls[0]).not.toContain("Secret line");
      expect(calls[0]).not.toContain("Never forward these");
      const reviewed = yield* read(id);
      expect(reviewed.ownerReview?.assessment?.items.map((r) => r.status)).toEqual([
        "supported",
        "disputed",
        "unverified",
      ]);
      expect(
        yield* Effect.isFailure(
          results({ ...bound(reviewed), kind: "revise", item: 0, next: "Removed." }),
        ),
      ).toBe(true);
      expect(yield* Effect.isFailure(results({ kind: "apply", ...query, choices: before }))).toBe(
        true,
      );
      expect(workspaceResult(yield* read(before[0]!.id))).toBe(output);
      const peers = (yield* results({ kind: "compare", ...query })).peers!;
      yield* results({ kind: "apply", ...query, choices: peers });
      const edited = yield* read(id);
      expect(edited.pending?.result).toBe(output);
      expect(workspaceResult(edited)).toBe("Keep this. Price $& 12. Another line.");
      expect(edited.ownerReview?.assessment?.items[2]?.start).toBe(24);
      expect(edited.ownerReview?.assessment?.items[1]?.status).toBe("revised");
      yield* results({ kind: "revise", ...bound(edited), item: 1, next: "Price 12." });
      const done = yield* approve(id);
      expect(done.history.at(-1)).toMatchObject({
        original: output,
        result: "Keep this. Price 12. Another line.",
      });
      expect(Option.getOrThrow(yield* repository.getById({ id: done.taskId })).output).toBe(output);
      const post = { methodId, previous: "Another", next: "Updated" };
      const copies = (yield* results({ kind: "compare", ...post })).peers!.filter(
        (p) => p.phase === "done",
      );
      yield* results({ kind: "apply", ...post, choices: copies });
      const copy = yield* read(id);
      expect(workspaceResult(copy)).toBe("Keep this. Price 12. Updated line.");
      expect(copy.history.at(-1)?.result).toBe(done.history.at(-1)?.result);
      yield* results({ kind: "restore", ...bound(copy) });
      expect(workspaceResult(yield* read(id))).toBe(done.history.at(-1)?.result);
      const restored = yield* read(id);
      const manual = {
        kind: "record" as const,
        ...bound(restored),
        sources: requested.sources,
        items: [{ start: 11, text: "Price 12." }],
        verdicts: [
          {
            status: "supported" as const,
            source: 0,
            quote: "Price 15.",
            reason: "From the brief",
            suggestion: "",
          },
        ],
      };
      expect(yield* Effect.isFailure(results(manual))).toBe(true);
      yield* results({ ...manual, verdicts: [{ ...manual.verdicts[0]!, quote: "Price 12." }] });
      expect((yield* read(id)).ownerReview?.assessment?.model).toBeNull();
      const locked = (yield* results({
        kind: "compare",
        methodId,
        previous: "12",
        next: "14",
      })).peers!.find((p) => p.id === id);
      expect(locked?.state).toBe("locked");
      expect(calls).toHaveLength(1);
    }).pipe(Effect.scoped, Effect.provide(services)),
);

const linkedServices = ServerConfig.layerTest(process.cwd(), { prefix: "workspace-links-" }).pipe(
  Layer.provideMerge(services),
);
const linked = Effect.gen(function* () {
  const api = yield* build;
  const sql = yield* SqlClient.SqlClient;
  const doc = "pricing_facts";
  yield* sql`INSERT INTO artifacts(id,project_id,title,tags_json,kind,current_version,created_by_json,created_at,updated_at)
  VALUES(${doc},${projectId},'Pricing','[]','markdown',1,'{}',${at},${at})`;
  const edit = Effect.fn("LinkedFixture.edit")(function* (version: number) {
    yield* sql`INSERT INTO artifact_versions(artifact_id,version,content,assets_json,author_json,summary,created_at)
      VALUES(${doc},${version},${"price " + version},'[]','{}','',${at})`;
    yield* sql`UPDATE artifacts SET current_version=${version} WHERE id=${doc}`;
  });
  yield* edit(1);
  const start = (id: string, parent?: WorkspaceCase, independent = false) =>
    api.work.start({
      projectId,
      id,
      name: id,
      methodId,
      versions: [{ id: methodId, version: independent ? 2 : 1 }],
      files: [],
      instructions: "Verify inputs",
      assignments: Array.from({ length: independent ? 2 : 1 }, (_, i) => ({
        agentId,
        agentUpdatedAt: at,
        receivePrevious: false,
        files: i === 0 ? [0] : [],
      })),
      links: [
        parent
          ? { kind: "case", id: parent.id, version: parent.revision }
          : { kind: "artifact", id: doc, version: 1 },
      ],
    });
  const revise = (record: WorkspaceCase, action: "keep" | "update" = "update") =>
    api.work.decide({
      projectId,
      ...bound(record),
      action: "revise",
      note: "Reviewed",
      files: [],
      inputs: {
        proof: record.inputs!.proof,
        choices: record
          .inputs!.items.filter((i) => i.changed || i.retained)
          .map((i) => ({ key: i.key, action })),
      },
    });
  return { ...api, edit, start, revise };
});

it.effect(
  "propagates another edit through accepted cases, pins the actual review and admits one replay",
  () =>
    Effect.gen(function* () {
      const { start, edit, read, approve, finish, revise, work } = yield* linked;
      const a = "source_case",
        b = "follow_case",
        c = "letter_case";
      yield* start(a);
      yield* finish(a);
      yield* approve(a);
      yield* start(b, yield* read(a));
      yield* finish(b);
      yield* approve(b);
      yield* start(c, yield* read(b));
      yield* finish(c);
      yield* edit(2);
      const draft = yield* read(c);
      expect(draft.inputNotice?.count).toBe(1);
      expect((yield* work.list({ projectId, focus: c })).cases[0]?.inputNotice?.token).toBe(
        draft.inputNotice?.token,
      );
      expect(yield* Effect.isFailure(approve(c))).toBe(true);
      expect(yield* Effect.isFailure(revise(draft))).toBe(true);
      const original = yield* read(a);
      yield* edit(3);
      expect((yield* read(c)).inputNotice?.token).not.toBe(draft.inputNotice?.token);
      expect(yield* Effect.isFailure(revise(original))).toBe(true);
      expect(yield* Effect.isFailure(revise(draft, "keep"))).toBe(true);
      const current = yield* read(a);
      yield* revise(current);
      expect(yield* Effect.isFailure(revise(current))).toBe(true);
      expect((yield* read(a)).current).toBe(0);
      expect((yield* read(c)).inputNotice).toBeDefined();
      yield* finish(a);
      yield* approve(a);
      yield* revise(yield* read(b));
      yield* finish(b);
      yield* approve(b);
      yield* revise(yield* read(c));
      const result = yield* read(c);
      expect(result.taskId).not.toBe(draft.taskId);
      expect(result.inputNotice).toBeUndefined();
      expect(result.inputHistory?.[0]?.changes[0]?.latest).toBe((yield* read(b)).revision);
    }).pipe(Effect.scoped, Effect.provide(linkedServices)),
);

it.effect(
  "keeps a second independent review intact through a rewind and restart",
  () =>
    Effect.gen(function* () {
      const { start, read, finish, approve, edit, revise, work, open } = yield* linked;
      const id = "independent_work";
      yield* work.save({
        projectId,
        method: {
          id: methodId,
          name: "Sales",
          version: 1,
          steps: [stage, { ...stage, name: "Delivery" }],
        },
      });
      yield* start(id, undefined, true);
      yield* finish(id);
      yield* approve(id);
      yield* finish(id);
      const second = yield* read(id);
      expect(second.current).toBe(1);
      yield* edit(2);
      yield* revise(yield* read(id));
      const rewound = yield* open().lookup({ id, projectId });
      expect(rewound.current).toBe(0);
      expect(rewound.parked?.[0]?.taskId).toBe(second.taskId);
      yield* finish(id);
      yield* approve(id);
      const restored = yield* read(id);
      expect(restored.taskId).toBe(second.taskId);
      expect(restored.pending?.runId).toBe(second.pending?.runId);
      expect(restored.phase).toBe("review");
      yield* approve(id);
      expect((yield* read(id)).phase).toBe("done");
    }).pipe(Effect.scoped, Effect.provide(linkedServices)),
);
