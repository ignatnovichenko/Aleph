import type { TurnContextInput } from "../../../../apps/server/src/orchestration-v2/TurnContext.ts";
import { workPaused } from "../../../../apps/server/src/agentPause.ts";
import { CommandId, MessageId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import { containsCredential } from "@t3tools/shared/telemetryScrub";
import {
  type AskSwarm,
  type Bot,
  type SaveSwarm,
  type SwarmAddress,
  type SwarmPreferences,
  type SwarmScope,
  type SwarmSeat,
  type SwarmStep,
  type TaskAgentId,
  alephAgentName,
  SwarmPlan,
  SwarmResult,
  TaskError,
  validSwarm,
  swarmCallCount,
} from "@t3tools/tasks-contracts/v1";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import {
  isActiveRun,
  type ThreadManagementService,
} from "../../../../apps/server/src/extensionApi.ts";
import {
  clip,
  liveStep,
  openStep,
  outcome,
  readiness,
  swarmExcerpt,
  swarmPrompt,
  swarmSteps,
} from "./SwarmSteps.ts";

const Inputs = Schema.Struct({
  plan: SwarmPlan,
  // Revision snapshots prevent a reassigned or edited bot from unexpectedly
  // receiving work that was meant for the previous one.
  versions: Schema.Record(Schema.String, Schema.String),
  history: Schema.String,
});
type Inputs = typeof Inputs.Type;
const readInputs = Schema.decodeUnknownEffect(Schema.fromJsonString(Inputs));
const writeInputs = Schema.encodeEffect(Schema.fromJsonString(Inputs));
const readPlan = Schema.decodeUnknownEffect(Schema.fromJsonString(SwarmPlan));
const writePlan = Schema.encodeEffect(Schema.fromJsonString(SwarmPlan));
const readResult = Schema.decodeUnknownEffect(Schema.fromJsonString(SwarmResult));
const writeResult = Schema.encodeEffect(Schema.fromJsonString(SwarmResult));
const refuse = (message: string, code = "swarm_unavailable") => new TaskError({ message, code });
const stale = () =>
  refuse(
    "The bot, project or swarm changed. Reopen the swarm and check its members.",
    "swarm_changed",
  );
const writeContext = Schema.encodeEffect(Schema.fromJsonString(Schema.Json));
const activityKey = (project: string, agent: string) => JSON.stringify([project, agent]);
const isTaskError = Schema.is(TaskError);
const asError = (cause: unknown) =>
  isTaskError(cause)
    ? cause
    : new TaskError({
        message:
          "Aleph couldn't read or save this swarm. Check the original conversation before retrying.",
        cause,
      });
type Row = {
  seq: number;
  origin: ThreadId;
  request_key: string;
  owner: TaskAgentId | null;
  project_id: ProjectId;
  revision: number;
  running: number;
  announced: number;
  inputs: string;
  result: string;
};
const createId = (id: ThreadId) => CommandId.make(`aleph:swarm:create:${id}`);

export const makeSwarms = Effect.fn("Swarms.make")(function* (
  sql: SqlClient.SqlClient,
  threads: ThreadManagementService["Service"],
  get: (agentId: TaskAgentId) => Effect.Effect<Bot, TaskError>,
  forThread: (threadId: ThreadId) => Effect.Effect<Bot | null, TaskError>,
  uuid: Effect.Effect<string>,
  agentsChanged: Effect.Effect<void>,
  settingsPath?: string,
) {
  const locks = yield* KeyedLock.make<ThreadId>();
  const wake = yield* Queue.sliding<void>(1);
  const notify = Queue.offer(wake, undefined);

  const origin = Effect.fn("Swarms.origin")(function* (scope: SwarmScope) {
    const { thread } = yield* threads.getProjectThreadRecords(scope, []);
    if (
      thread.deletedAt ||
      thread.archivedAt ||
      thread.sidebarHidden ||
      thread.worktreePath ||
      thread.linkOrigin ||
      thread.delegatedFrom ||
      thread.workflowRun ||
      thread.lineage.relationshipToParent === "subagent"
    )
      return yield* stale();
    const owner = yield* forThread(scope.threadId);
    if (
      (owner?.agent.id ?? null) !== scope.agentId ||
      (owner &&
        (owner.threadId !== scope.threadId ||
          owner.projectId !== scope.projectId ||
          !owner.agent.enabled ||
          owner.agent.archivedAt))
    )
      return yield* stale();
    return thread;
  });

  const member = Effect.fn("Swarms.member")(function* (projectId: ProjectId, seat: SwarmSeat) {
    const bot = seat.kind === "bot" ? yield* get(seat.agentId) : null;
    if (
      bot &&
      (bot.projectId !== projectId || !bot.agent.enabled || bot.agent.archivedAt || bot.agent.runOn)
    )
      return yield* stale();
    const selection = seat.kind === "model" ? seat.selection : bot!.agent.config.modelSelection;
    if (
      !(yield* threads.isProviderInstanceEnabledForProject({
        projectId,
        instanceId: selection.instanceId,
      }))
    )
      return yield* refuse(
        "A provider in this swarm is off. Choose an available model.",
        "swarm_provider",
      );
    const agent = bot?.agent;
    return {
      name: bot ? alephAgentName(bot) : selection.model,
      ...(agent ? { agentId: agent.id } : {}),
      ...(bot?.lead?.selected ? { principal: true } : {}),
      model: agent ? selection.model : String(selection.instanceId),
      selection,
      agent,
    };
  });

  const resolve = Effect.fn("Swarms.resolve")(function* (projectId: ProjectId, plan: SwarmPlan) {
    if (!validSwarm(plan))
      return yield* refuse(
        "Choose distinct participants and a valid order for this swarm.",
        "swarm_plan",
      );
    const members = yield* Effect.forEach(plan.members, (seat) => member(projectId, seat));
    const coordinator = plan.coordinator ? yield* member(projectId, plan.coordinator) : undefined;
    const versions = Object.fromEntries(
      [...members, coordinator].flatMap((m) => (m?.agent ? [[m.agent.id, m.agent.updatedAt]] : [])),
    );
    return { members, coordinator, versions };
  });

  const defaults = Effect.fn("Swarms.defaults")(function* (scope: SwarmScope) {
    const [row] = yield* sql<{
      revision: number;
      plan: string | null;
    }>`SELECT revision,plan FROM aleph_swarm_defaults
      WHERE agent_id=${scope.agentId} AND project_id=${scope.projectId}`;
    return {
      revision: row?.revision ?? 0,
      plan: row?.plan ? yield* readPlan(row.plan) : null,
    } satisfies SwarmPreferences;
  });
  const preferences = (scope: SwarmScope) =>
    origin(scope).pipe(Effect.andThen(defaults(scope)), Effect.mapError(asError));
  const save = Effect.fn("Swarms.save")(function* (input: SaveSwarm) {
    yield* origin(input);
    if (!input.agentId) return yield* stale();
    if (input.plan) yield* resolve(input.projectId, input.plan);
    const plan = input.plan ? yield* writePlan(input.plan) : null;
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const current = yield* defaults(input);
        if (current.revision !== input.revision) return yield* stale();
        const revision = current.revision + 1;
        yield* sql`INSERT INTO aleph_swarm_defaults(agent_id,project_id,revision,plan)
        VALUES(${input.agentId},${input.projectId},${revision},${plan})
        ON CONFLICT(agent_id,project_id) DO UPDATE SET revision=excluded.revision, plan=excluded.plan`;
        return { plan: input.plan, revision };
      }),
    );
  }, Effect.mapError(asError));

  const find = (address: SwarmAddress) =>
    sql<Row>`SELECT * FROM aleph_swarm_runs
    WHERE origin=${address.threadId} AND request_key=${address.requestId}`.pipe(
      Effect.map((rows) => rows[0]),
    );
  const result = Effect.fn("Swarms.result")(function* (address: SwarmAddress) {
    const row = yield* find(address);
    if (!row) return yield* stale();
    const { thread } = yield* threads.getProjectThreadRecords(
      { threadId: row.origin, projectId: row.project_id },
      [],
    );
    if (thread.deletedAt) return yield* stale();
    return yield* readResult(row.result);
  }, Effect.mapError(asError));

  // Same conversation only. No global memory, sibling conversation,
  // attachment path or tool transcript is copied into another model.
  const history = Effect.fn("Swarms.history")(function* (threadId: ThreadId, projectId: ProjectId) {
    const rows = yield* sql<{ result: string }>`SELECT result FROM aleph_swarm_runs
      WHERE origin=${threadId} AND project_id=${projectId} AND running=0 AND announced=1 ORDER BY seq DESC LIMIT 2`;
    const exchanges = yield* Effect.forEach(rows, (r) =>
      readResult(r.result).pipe(Effect.map(swarmExcerpt)),
    );
    return exchanges.reverse().filter((row) => row.contributions.length);
  });
  const context = Effect.fn("Swarms.context")(function* (threadId: ThreadId, projectId: ProjectId) {
    const completed = yield* history(threadId, projectId);
    return completed.length ? yield* writeContext(completed) : "";
  }, Effect.mapError(asError));
  const excerpt = Effect.fn("Swarms.excerpt")(function* (scope: SwarmScope) {
    const page = yield* threads.getTimelinePage(scope.threadId, {
      view: "messages",
      limit: 12,
      beforePosition: Number.POSITIVE_INFINITY,
    });
    const ids = page.items.flatMap(({ item, sourceThreadId }) =>
      (!sourceThreadId || sourceThreadId === scope.threadId) &&
      (item.type === "user_message" || item.type === "assistant_message")
        ? [item.messageId]
        : [],
    );
    const messages = ids.length ? yield* threads.getMessagesById(scope.threadId, ids) : null;
    const recent = ids.flatMap((id) => {
      const m = messages?.get(id);
      if (
        !m ||
        (m.role === "user" &&
          (m.createdBy !== "user" || m.senderThreadId || m.linkedSender || m.scheduledTaskId)) ||
        !m.text.trim() ||
        containsCredential(m.text)
      )
        return [];
      return [{ role: m.role, text: clip(m.text, 1100) }];
    });
    return yield* writeContext({ recent, swarm: yield* history(scope.threadId, scope.projectId) });
  });

  // One idempotent, non-waking timeline item. Its view reads this receipt
  // instead of posting another message every time a participant finishes.
  const announce = Effect.fn("Swarms.announce")(function* (receipt: SwarmResult) {
    yield* threads.dispatch({
      type: "thread.notification.record",
      commandId: CommandId.make(`aleph:swarm:receipt:${receipt.steps[0]!.threadId}`),
      threadId: receipt.threadId,
      notification: {
        source: { kind: "aleph_swarm", threadId: receipt.threadId, requestId: receipt.requestId },
        outcome: "updated",
        summary: clip(receipt.question, 180),
      },
    });
    // A swarm posts a receipt, so the usual first-user-message auto-title
    // never runs. Name only a new topic, never the main agent or a renamed
    // conversation. A title failure must not submit the question again.
    if (receipt.threadId.startsWith("aleph-topic:") && !containsCredential(receipt.question)) {
      yield* Effect.gen(function* () {
        const { thread } = yield* threads.getThreadRecords(receipt.threadId, []);
        if (thread.title !== "New thread" || thread.deletedAt || thread.titleRegeneration != null)
          return;
        const words = receipt.question
          .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\s]+/g, " ")
          .trim();
        if (!words) return;
        const short = Array.from(words);
        yield* threads.dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make(`aleph:swarm:name:${receipt.threadId}`),
          threadId: receipt.threadId,
          title: short.length > 70 ? short.slice(0, 69).join("").trimEnd() + "…" : words,
        });
      }).pipe(Effect.catch(() => Effect.logWarning("Could not name a new swarm conversation.")));
    }
    yield* sql`UPDATE aleph_swarm_runs SET announced=1 WHERE origin=${receipt.threadId} AND request_key=${receipt.requestId}`;
  });

  const submit = Effect.fn("Swarms.submit")(function* (input: AskSwarm) {
    const existing = yield* find(input);
    if (existing) {
      const prior = yield* result(input);
      const request = yield* readInputs(existing.inputs);
      if (
        prior.question !== input.question ||
        existing.project_id !== input.projectId ||
        existing.owner !== input.agentId ||
        (yield* writePlan(input.plan)) !== (yield* writePlan(request.plan))
      )
        return yield* stale();
      if (!existing.announced) yield* announce(prior);
      return prior;
    }
    yield* origin(input);
    const { members, coordinator, versions } = yield* resolve(input.projectId, input.plan);
    const ids = yield* Effect.forEach(Array.from({ length: swarmCallCount(input.plan) }), () =>
      uuid.pipe(Effect.map((value) => ThreadId.make(`aleph-swarm:${value}`))),
    );
    const receipt: SwarmResult = {
      threadId: input.threadId,
      requestId: input.requestId,
      question: input.question,
      mode: input.plan.mode,
      status: "running",
      steps: swarmSteps(input.plan.mode, members, coordinator, ids),
    };
    const inputs = yield* writeInputs({
      plan: input.plan,
      versions,
      history: input.plan.history ? yield* excerpt(input) : "",
    });
    const data = yield* writeResult(receipt);
    yield* sql.withTransaction(
      Effect.gen(function* () {
        if (input.revision !== null) {
          const current = yield* defaults(input);
          if (
            !current.plan ||
            input.revision !== current.revision ||
            (yield* writePlan(input.plan)) !== (yield* writePlan(current.plan))
          )
            return yield* stale();
        }
        yield* sql`INSERT INTO aleph_swarm_runs (origin,request_key,project_id,owner,inputs,result)
        VALUES (${input.threadId},${input.requestId},${input.projectId},${input.agentId},${inputs},${data})`;
      }),
    );
    yield* announce(receipt);
    return receipt;
  });
  const ask = (input: AskSwarm) =>
    locks
      .withLock(input.threadId, submit(input))
      .pipe(Effect.ensuring(notify), Effect.mapError(asError));

  const inspect = Effect.fn("Swarms.inspect")(function* (
    step: SwarmStep,
    projectId: ProjectId,
    stopping: boolean,
  ) {
    const records = yield* threads.getProjectThreadRecords(
      { threadId: step.threadId, projectId },
      ["runs", "runtimeRequests"],
      { runtimeRequestStatuses: ["pending"] },
    );
    if (records.thread.deletedAt)
      return { ...step, opened: false, status: "failed", issue: "removed" } as const;
    // A manual follow-up in the member's thread is never a handoff, even
    // when it finishes before the wake-up for the first turn is handled.
    const run = records.runs.toSorted((a, b) => a.ordinal - b.ordinal)[0];
    if (!run) return { ...step, status: "failed", issue: "failed" } as const;
    if (isActiveRun(run) || run.status === "queued") {
      if (stopping) {
        yield* threads.dispatch({
          type: "thread.stop",
          commandId: CommandId.make(`aleph:swarm:stop:${step.threadId}:${run.id}`),
          threadId: step.threadId,
          reason: "Stopped the swarm.",
        });
      }
      return records.runtimeRequests.some((request) => request.status === "pending")
        ? ({ ...step, status: "waiting" } as const)
        : ({ ...step, status: "running" } as const);
    }
    if (run.status !== "completed")
      return stopping
        ? ({ ...step, status: "stopped" } as const)
        : ({ ...step, status: "failed", issue: "failed" } as const);

    const { messages } = yield* threads.getThreadRecords(step.threadId, ["messages"], {
      messageRoles: ["assistant"],
      messageRunIds: [run.id],
    });
    const reply = messages
      .filter((m) => m.runId === run.id && m.text.trim())
      .toSorted(
        (a, b) =>
          DateTime.toEpochMillis(b.createdAt) - DateTime.toEpochMillis(a.createdAt) ||
          DateTime.toEpochMillis(b.updatedAt) - DateTime.toEpochMillis(a.updatedAt),
      )[0]
      ?.text.trim();
    // Credentials or a partial stream should never become another provider's prompt.
    if (!reply) return { ...step, status: "failed", issue: "empty" } as const;
    if (containsCredential(reply))
      return { ...step, status: "failed", issue: "sensitive" } as const;
    return { ...step, status: "done", output: clip(reply, 64000) } as const;
  });

  function stepSeat(plan: SwarmPlan, receipt: SwarmResult, index: number) {
    const step = receipt.steps[index]!;
    return step.kind === "brief" || step.kind === "synthesis"
      ? plan.coordinator!
      : plan.members[(index - (plan.coordinator ? 1 : 0)) % plan.members.length]!;
  }

  // The participant sees the ordinary question in the timeline. Only the
  // intended turn receives the role and previous contributions, via the same
  // server context hook as bot instructions. A new message, a fork or a client
  // supplying an arbitrary message id cannot replay the private context.
  const assignment = Effect.fn("Swarms.assignment")(function* (input: TurnContextInput) {
    const key = /^aleph:swarm:prompt:(\d+):(\d+)$/.exec(input.messageId);
    if (!key) return { text: "" };
    const [row] = yield* sql<Row>`SELECT * FROM aleph_swarm_runs WHERE
        seq=${Number(key[1])} AND running=1 AND project_id=${input.projectId}`;
    if (!row || workPaused(settingsPath)) return yield* stale();
    const receipt = yield* readResult(row.result);
    const index = Number(key[2]);
    const step = receipt.steps[index];
    if (
      !step ||
      step.threadId !== input.threadId ||
      !openStep(step) ||
      receipt.status !== "running" ||
      input.text.trim() !== receipt.question ||
      readiness(step, receipt.steps) !== "ready"
    )
      return yield* stale();
    const inputs = yield* readInputs(row.inputs);
    const { agent } = yield* member(input.projectId, stepSeat(inputs.plan, receipt, index));
    if (agent && agent.updatedAt !== inputs.versions[agent.id]) return yield* stale();
    const instructions = agent
      ? `Your assigned role: ${agent.config.role}\n${agent.config.instructions}`
      : "";
    return { text: swarmPrompt(receipt, step, instructions, inputs.history) };
  }, Effect.mapError(asError));

  // One committed thread.create also commits its first message. Both IDs
  // are stable before any model can start. Recovery checks the receipt and
  // reads that thread instead of issuing a replacement API call.
  const launch = Effect.fn("Swarms.launch")(function* (
    row: Row,
    inputs: Inputs,
    receipt: SwarmResult,
    index: number,
    planOnly: boolean,
  ) {
    const step = receipt.steps[index]!;
    const seat = stepSeat(inputs.plan, receipt, index);
    const { agent, selection } = yield* member(row.project_id, seat);
    if (agent && agent.updatedAt !== inputs.versions[agent.id]) return yield* stale();
    if (workPaused(settingsPath)) return yield* stale();
    yield* threads.dispatch({
      type: "thread.create",
      createdBy: "agent",
      creationSource: "server",
      commandId: createId(step.threadId),
      threadId: step.threadId,
      projectId: row.project_id,
      title: clip(step.name + " · " + receipt.question.replace(/\s+/gu, " "), 95),
      modelSelection: selection,
      runtimeMode: "approval-required",
      interactionMode: planOnly || agent?.config.interactionMode === "plan" ? "plan" : "default",
      sidebarHidden: true,
      branch: null,
      worktreePath: null,
      initialMessage: {
        messageId: MessageId.make(`aleph:swarm:prompt:${row.seq}:${index}`),
        text: receipt.question,
        attachments: [],
      },
    });
  });
  const persist = Effect.fn("Swarms.persist")(function* (row: Row, value: SwarmResult) {
    const data = yield* writeResult(value);
    if (data === row.result) return;
    const running = value.status === "running" || value.status === "stopping";
    const saved =
      yield* sql`UPDATE aleph_swarm_runs SET revision=revision+1,running=${running ? 1 : 0},
      result=${data},inputs=${running ? row.inputs : yield* writeInputs({ ...(yield* readInputs(row.inputs)), history: "" })}
      WHERE origin=${row.origin} AND request_key=${row.request_key} AND revision=${row.revision} RETURNING seq`;
    if (!saved.length) return yield* stale();
    yield* agentsChanged;
    if (running) yield* notify;
  });

  const advance = Effect.fn("Swarms.advance")(function* (address: SwarmAddress) {
    const row = yield* find(address);
    if (!row?.running) return;
    const inputs = yield* readInputs(row.inputs);
    const receipt = yield* readResult(row.result);
    const source = yield* origin({
      projectId: row.project_id,
      threadId: row.origin,
      agentId: row.owner,
    }).pipe(Effect.option);
    const stopping =
      receipt.status === "stopping" || Option.isNone(source) || workPaused(settingsPath);
    if (!row.announced && !stopping) yield* announce(receipt);
    const steps: SwarmStep[] = yield* Effect.forEach(
      receipt.steps,
      (step) =>
        Effect.gen(function* () {
          if (!openStep(step)) return step;
          if (!liveStep(step) && !(yield* threads.hasAcceptedReceipt(createId(step.threadId))))
            return stopping ? ({ ...step, status: "stopped" } as const) : step;
          return yield* inspect({ ...step, opened: true }, row.project_id, stopping).pipe(
            Effect.catchTags({
              ThreadManagementThreadNotFoundError: () =>
                Effect.succeed({
                  ...step,
                  status: "failed",
                  opened: false,
                  issue: "removed",
                } as const),
            }),
          );
        }),
      { concurrency: 6 },
    );

    const pending: number[] = [];
    if (!stopping)
      for (const [index, step] of steps.entries()) {
        if (step.status !== "pending") continue;
        if (step.kind === "review" && steps.some((s) => s.kind === "answer" && openStep(s)))
          continue;
        switch (readiness(step, steps)) {
          case "skip":
            steps[index] = { ...step, status: "skipped" };
            break;
          case "ready":
            pending.push(index);
            break;
        }
      }
    // Publish completed dependencies before the next provider requests
    // its context. This also survives a restart between the two commits.
    if (
      pending.length &&
      steps.some((step, index) => step.status !== receipt.steps[index]?.status)
    ) {
      yield* persist(row, { ...receipt, steps });
      return;
    }
    const planOnly = Option.isSome(source) && source.value.interactionMode === "plan";
    // Dispatches only wait for the local durable receipt. Independent
    // models run concurrently, without holding the save or stop locks.
    yield* Effect.forEach(
      pending,
      (index) =>
        Effect.gen(function* () {
          const step = steps[index]!;
          const accepted = yield* launch(row, inputs, { ...receipt, steps }, index, planOnly).pipe(
            Effect.as(true),
            Effect.catch(() => threads.hasAcceptedReceipt(createId(step.threadId))),
          );
          steps[index] = accepted
            ? { ...step, opened: true, status: "running" }
            : { ...step, status: "failed", issue: "unavailable" };
        }),
      { concurrency: 6, discard: true },
    );
    yield* persist(row, { ...receipt, steps, status: outcome(steps, stopping) });
  });

  const stop = (address: SwarmAddress) =>
    locks
      .withLock(
        address.threadId,
        Effect.gen(function* () {
          const row = yield* find(address);
          if (!row) return yield* stale();
          const before = yield* result(address);
          if (!row.running || before.status === "stopping") return before;
          const stopping = { ...before, status: "stopping" } as const;
          yield* persist(row, stopping);
          return stopping;
        }),
      )
      .pipe(Effect.mapError(asError));

  // Events coalesce while dispatches commit. The timeout covers missed
  // events during provider recovery. No database polling when idle.
  const follow = Effect.scoped(
    Effect.gen(function* () {
      yield* threads.streamDomainEvents.pipe(
        Stream.runForEach((event) =>
          (event.type === "run.updated" ||
            event.type === "runtime-request.updated" ||
            event.type === "run.created") &&
          event.threadId.startsWith("aleph-swarm:")
            ? notify
            : Effect.void,
        ),
        Effect.forkScoped,
      );
      for (;;) {
        const active =
          yield* sql<SwarmAddress>`SELECT origin AS "threadId",request_key AS "requestId" FROM aleph_swarm_runs
        WHERE running=1 ORDER BY seq`;
        yield* Effect.forEach(
          active,
          (address) =>
            locks
              .withLock(address.threadId, advance(address))
              .pipe(
                Effect.catch(() =>
                  Effect.logWarning("Aleph will reconcile an unfinished swarm again."),
                ),
              ),
          { concurrency: 4, discard: true },
        );
        if (active.length) yield* Queue.take(wake).pipe(Effect.timeoutOption("4 seconds"));
        else yield* Queue.take(wake);
      }
    }),
  ).pipe(Effect.mapError(asError));

  // Only live worker ids go to the sidebar. Query once per directory
  // snapshot. Streaming tokens don't change this index or wake the list.
  const activity = Effect.gen(function* () {
    const active = yield* sql<{
      origin: ThreadId;
      owner: TaskAgentId | null;
      project: ProjectId;
      agent: TaskAgentId | null;
      worker: ThreadId;
      state: string;
    }>`SELECT r.origin,r.owner,r.project_id AS project,
       json_extract(s.value,'$.agentId') AS agent,
       json_extract(s.value,'$.threadId') AS worker,
       json_extract(s.value,'$.status') AS state
       FROM aleph_swarm_runs r, json_each(r.result,'$.steps') s
       WHERE r.running=1 AND json_extract(s.value,'$.status') IN ('waiting','running') ORDER BY r.seq,s.key`;
    const presence = new Map<string, NonNullable<Bot["swarmActivity"]>[number][]>();
    for (const step of active) {
      for (const id of new Set([step.agent, step.owner])) {
        if (!id) continue;
        const key = activityKey(step.project, id);
        const items = presence.get(key) ?? [];
        items.push({
          origin: step.origin,
          worker: step.worker,
          participant: id === step.agent,
          waiting: step.state === "waiting",
        });
        presence.set(key, items);
      }
    }
    return (bot: Bot) => presence.get(activityKey(bot.projectId, bot.agent.id));
  });
  return { preferences, save, ask, result, stop, follow, context, assignment, activity };
});
