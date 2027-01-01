import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  OrchestrationV2ProviderSession,
  OrchestrationV2ProviderThread,
  OrchestrationV2ProviderTurn,
} from "@t3tools/contracts/orchestrationV2";
import { derive } from "@t3tools/provider-core/server/IdAllocator";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import { turnScopedSelectionTransition } from "@t3tools/provider-core/server/selectionTransition";
import { collectStreamAsString } from "@t3tools/provider-core/server/snapshotProbe";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import type * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { CLOUD_DRIVER as driver, CLOUD_MODEL, isCloudThreadId } from "../settings.ts";
import { cloudCapabilities } from "./capabilities.ts";
import { prepareInput } from "./input.ts";
import { makeCloudItems } from "./items.ts";
import { cloudArguments, cloudFailure, decodeEvent, type CloudEvent } from "./protocol.ts";
import { checkCloudCli, type CloudLaunch } from "./status.ts";

const refuse = (detail: string) =>
  Effect.fail(new ProviderAdapter.ProviderAdapterProtocolError({ driver, detail }));
interface Running {
  readonly turn: OrchestrationV2ProviderTurn;
  stopRequested: boolean;
  stopSent: boolean;
  started: boolean;
  child?: ChildProcessSpawner.ChildProcessHandle;
}

const signalStop = Effect.fn("CodexCloud.signalStop")(function* (run: Running) {
  // Before turn.started the CLI has no turn ID to interrupt. Giving the process SIGINT
  // then could leave a submitted job without an observer.
  if (!run.stopRequested || !run.child || !run.started || run.stopSent) return;
  run.stopSent = true;
  yield* run.child.kill({ killSignal: "SIGINT", forceKillAfter: "12 seconds" }).pipe(
    Effect.catch(() =>
      Effect.sync(() => {
        run.stopSent = false;
      }),
    ),
  );
});

// Bound an unterminated line *before* splitLines accumulates it. CLI tool items include
// output and can be quite large even when an answer is short.
function limitLines() {
  let pending = 0;
  return (text: string) => {
    let i = 0;
    for (;;) {
      const end = text.indexOf("\n", i);
      pending += (end < 0 ? text.length : end) - i;
      if (pending > 8 * 1024 * 1024)
        return Effect.fail("Codex Cloud output exceeded the line limit");
      if (end < 0) return Effect.void;
      pending = 0;
      i = end + 1;
    }
  };
}

export const makeCloudAdapter = Effect.fn("CodexCloud.adapter")(function* (
  instanceId: ProviderInstanceId,
  launch: CloudLaunch,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const host = yield* ProviderHost.ProviderHost;
  const fs = yield* FileSystem.FileSystem;
  const { config, env } = launch;
  return ProviderAdapter.ProviderAdapter.of({
    driver,
    instanceId,
    getCapabilities: Effect.fn("CodexCloud.capabilities")(() => Effect.succeed(cloudCapabilities)),
    planSelectionTransition: Effect.fn("CodexCloud.selection")(() =>
      Effect.succeed(turnScopedSelectionTransition()),
    ),
    openSession: Effect.fn("CodexCloud.open")(function* (
      input: ProviderAdapter.ProviderAdapterOpenSessionInput,
    ) {
      if (!config.enabled) return yield* refuse("Enable Codex Cloud in Providers before using it");
      const scope = yield* Effect.scope;
      const commands = yield* Semaphore.make(1);
      const now = yield* DateTime.now;
      const session: OrchestrationV2ProviderSession = {
        id: input.providerSessionId,
        driver,
        providerInstanceId: instanceId,
        status: "ready",
        cwd: input.runtimePolicy.cwd ?? launch.cwd,
        model: input.modelSelection.model,
        capabilities: cloudCapabilities,
        createdAt: now,
        updatedAt: now,
        lastError: null,
      };
      const events = yield* Queue.unbounded<ProviderAdapter.ProviderAdapterEvent, Cause.Done>();
      yield* Effect.addFinalizer(() => Queue.end(events));
      const emit = (event: ProviderAdapter.ProviderAdapterEvent) => Queue.offer(events, event);
      let active: Running | undefined;
      let bound: OrchestrationV2ProviderThread | undefined;
      const register = Effect.fn("CodexCloud.bind")(function* (
        args: ProviderAdapter.ProviderAdapterEnsureThreadInput,
      ) {
        const previous = args.forceNewNativeThread ? undefined : args.existingProviderThread;
        if (active) return yield* refuse("A request is already running on this Codex Cloud chat");
        if (
          args.threadId !== input.threadId ||
          (previous &&
            (previous.providerInstanceId !== instanceId ||
              previous.driver !== driver ||
              (previous.appThreadId && previous.appThreadId !== args.threadId)))
        )
          return yield* refuse("Cloud chat belongs to another bot or provider");
        const nativeId =
          previous?.nativeThreadRef?.nativeId ??
          (args.forceNewNativeThread ? undefined : input.initialNativeThreadId);
        if (nativeId != null && !isCloudThreadId(nativeId))
          return yield* refuse("Invalid Codex Cloud thread ID");
        const time = yield* DateTime.now;
        const id =
          previous?.id ??
          derive.providerThread({
            driver,
            providerInstanceId: instanceId,
            nativeThreadId: nativeId ?? `pending:${session.id}:${args.threadId}`,
          });
        if (bound?.id === id && !args.forceNewNativeThread) {
          if (
            bound.nativeThreadRef?.nativeId &&
            nativeId &&
            bound.nativeThreadRef.nativeId !== nativeId
          )
            return yield* refuse(
              "The saved cloud chat changed. Reopen this chat before continuing",
            );
        }
        const thread: OrchestrationV2ProviderThread = {
          ownerNodeId: null,
          nativeConversationHeadRef: null,
          firstRunOrdinal: null,
          lastRunOrdinal: null,
          handoffIds: [],
          forkedFrom: null,
          createdAt: time,
          ...previous,
          id,
          driver,
          providerInstanceId: instanceId,
          appThreadId: args.threadId,
          providerSessionId: session.id,
          status: "idle",
          updatedAt: time,
          nativeThreadRef: nativeId
            ? { driver, nativeId, strength: "strong" }
            : !args.forceNewNativeThread && bound?.id === id
              ? bound.nativeThreadRef
              : null,
        };
        bound = thread;
        return thread;
      });
      const observe = Effect.fn("CodexCloud.observe")(function* (
        turn: ProviderAdapter.ProviderAdapterTurnInput,
        run: Running,
        thread: OrchestrationV2ProviderThread,
        command: ChildProcess.Command,
      ) {
        const { id: providerTurnId } = run.turn;
        const items = makeCloudItems(turn, providerTurnId, emit);
        let remote = thread.nativeThreadRef?.nativeId;
        let failureDetail = "";
        let completed = false;
        let identified = false;
        let usage: CloudEvent["usage"];
        const publishThread = Effect.fnUntraced(function* (status: "active" | "idle") {
          bound = {
            ...thread,
            status,
            updatedAt: yield* DateTime.now,
            nativeThreadRef: remote ? { driver, nativeId: remote, strength: "strong" } : null,
          };
          yield* emit({ type: "provider_thread.updated", driver, providerThread: bound });
        });
        const receive = Effect.fnUntraced(function* (line: string) {
          if (!line.trim()) return;
          const parsed = decodeEvent(line);
          if (Option.isNone(parsed))
            return yield* Effect.fail("Unexpected response from Codex Cloud CLI");
          const event = parsed.value;
          switch (event.type) {
            case "thread.started":
              if (!isCloudThreadId(event.thread_id) || (remote && event.thread_id !== remote))
                return yield* Effect.fail("Mismatched cloud thread ID");
              identified = true;
              remote = event.thread_id;
              yield* publishThread("active");
              return;
            case "turn.started":
              if (!identified) return yield* Effect.fail("Missing cloud thread ID");
              run.started = true;
              if (run.stopRequested) yield* signalStop(run).pipe(Effect.forkIn(scope));
              return;
            case "item.started":
            case "item.updated":
            case "item.completed":
              if (!identified || !event.item)
                return yield* Effect.fail("Missing cloud item or thread ID");
              yield* items.record(
                event.item,
                event.type !== "item.completed"
                  ? "running"
                  : event.item.status === "failed" || event.item.status === "declined"
                    ? "failed"
                    : "completed",
              );
              return;
            case "turn.completed":
              if (!identified || !run.started) return yield* Effect.fail("Unconfirmed cloud turn");
              completed = true;
              usage = event.usage;
              return;
            case "error":
            case "turn.failed":
              failureDetail = event.error?.message ?? event.message ?? "Cloud turn failed";
              return;
          }
        });
        const process = Effect.gen(function* () {
          const child = yield* spawner.spawn(command);
          run.child = child;
          const [, stderr, code] = yield* Effect.all(
            [
              child.stdout.pipe(
                Stream.decodeText(),
                Stream.tap(limitLines()),
                Stream.splitLines,
                Stream.runForEach(receive),
              ),
              collectStreamAsString(child.stderr, { maxBytes: 32768 }),
              child.exitCode.pipe(Effect.map(Number)),
            ],
            { concurrency: "unbounded" },
          );
          return { stderr, code };
        }).pipe(
          Effect.scoped,
          Effect.catchCause(() => Effect.succeed({ stderr: "", code: -1 })),
        );
        const result = yield* process;
        const status = completed
          ? "completed"
          : run.stopSent && !failureDetail && (result.code === 0 || result.code === 130)
            ? "interrupted"
            : "failed";
        yield* items.finish(completed);
        yield* emit({
          type: "provider_turn.updated",
          driver,
          threadId: turn.threadId,
          providerTurn: {
            ...run.turn,
            status,
            completedAt: yield* DateTime.now,
            ...(usage
              ? {
                  turnTokenUsage: {
                    usageScope: "main_agent",
                    usageStatus: "complete",
                    hasSubagents: false,
                    inputTokens: usage.input_tokens,
                    outputTokens: usage.output_tokens,
                    cachedInputTokens: usage.cached_input_tokens,
                    reasoningTokens: usage.reasoning_output_tokens,
                    cacheCreationTokens: usage.cache_write_input_tokens,
                  },
                }
              : {}),
          },
        });
        yield* publishThread("idle");
        const terminal = {
          type: "turn.terminal" as const,
          driver,
          providerThreadId: thread.id,
          providerTurnId,
          runOrdinal: turn.runOrdinal,
          threadDisposition: "reusable" as const,
        };
        active = undefined;
        if (status === "failed") {
          yield* emit({
            ...terminal,
            status,
            failure: cloudFailure(failureDetail + "\n" + result.stderr),
            failureItemOrdinal: items.nextOrdinal,
            ...(!identified ? { promptDropped: true as const } : {}),
          });
        } else yield* emit({ ...terminal, status, failure: null });
      });

      const startTurn = Effect.fn("CodexCloud.start")(function* (
        turn: ProviderAdapter.ProviderAdapterTurnInput,
      ) {
        if (active) return yield* refuse("A request is already running on this Codex Cloud chat");
        if (turn.restartContinuationOfRunId || turn.resume)
          return yield* refuse(
            "Check the existing conversation in Codex Cloud before sending another message",
          );
        if (
          turn.runtimePolicy.maxRuntimeMode &&
          turn.runtimePolicy.maxRuntimeMode !== "full-access"
        )
          return yield* refuse("This administrator policy cannot be enforced inside Codex Cloud");
        if (turn.runtimePolicy.interactionMode === "plan")
          return yield* refuse("Codex Cloud does not support a dedicated plan mode");
        if (
          turn.modelSelection.model !== CLOUD_MODEL ||
          turn.modelSelection.instanceId !== instanceId
        )
          return yield* refuse("Select the Codex Cloud model for this chat");
        if (
          !bound ||
          bound.id !== turn.providerThread.id ||
          turn.threadId !== input.threadId ||
          turn.providerThread.providerInstanceId !== instanceId
        )
          return yield* refuse("This request does not belong to the connected cloud chat");
        const nativeId =
          bound.nativeThreadRef?.nativeId ?? turn.providerThread.nativeThreadRef?.nativeId;
        if (
          (nativeId && !isCloudThreadId(nativeId)) ||
          (turn.providerThread.nativeThreadRef?.nativeId &&
            turn.providerThread.nativeThreadRef.nativeId !== nativeId)
        )
          return yield* refuse("Check the original Codex Cloud thread before continuing");
        if (!nativeId && turn.nativeThreadHasTurns)
          return yield* refuse(
            "The previous cloud thread ID is missing. Open Codex Cloud before continuing",
          );
        const thread = {
          ...turn.providerThread,
          nativeThreadRef: bound.nativeThreadRef ?? turn.providerThread.nativeThreadRef,
        };
        const payload = yield* prepareInput(turn, host, fs).pipe(Effect.catch(refuse));
        const checked = yield* checkCloudCli(launch).pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        );
        if (checked.status !== "ready")
          return yield* refuse(checked.message ?? "Check Codex Cloud in Providers");
        const cmd = yield* resolveSpawnCommand(
          config.binaryPath,
          cloudArguments({
            threadId: nativeId ?? undefined,
            environmentId: config.cloudEnvironmentId,
            images: payload.images,
          }),
          { env },
        );
        const command = ChildProcess.make(cmd.command, cmd.args, {
          cwd: turn.runtimePolicy.cwd ?? launch.cwd,
          env,
          extendEnv: false,
          shell: cmd.shell,
          forceKillAfter: "3 seconds",
          stdin: Stream.make(payload.bytes),
        });
        const run: Running = {
          started: false,
          stopRequested: false,
          stopSent: false,
          turn: {
            id: derive.providerTurn({ driver, nativeTurnId: `${instanceId}:${turn.attemptId}` }),
            providerThreadId: thread.id,
            nodeId: turn.rootNodeId,
            runAttemptId: turn.attemptId,
            nativeTurnRef: null,
            ordinal: turn.providerTurnOrdinal,
            status: "running",
            startedAt: yield* DateTime.now,
            completedAt: null,
          },
        };
        yield* turn.onPromptOffer ?? Effect.void;
        yield* Effect.uninterruptible(
          Effect.gen(function* () {
            active = run;
            yield* emit({
              type: "provider_turn.updated",
              driver,
              threadId: turn.threadId,
              providerTurn: run.turn,
            });
            yield* observe(turn, run, thread, command).pipe(
              Effect.interruptible,
              Effect.forkIn(scope),
            );
          }),
        );
      });
      const runtime: ProviderAdapter.ProviderAdapterSessionRuntime = {
        driver,
        instanceId,
        providerSessionId: session.id,
        providerSession: session,
        canResumeAfterRestart: true,
        events: Stream.fromQueue(events),
        ensureThread: (args) => register(args).pipe(commands.withPermits(1)),
        resumeThread: (args) => {
          if (args.restartContinuationRunId)
            return refuse("A Codex Cloud run may still be active. Check its conversation in Codex");
          return register({
            threadId: args.threadId ?? args.providerThread.appThreadId ?? input.threadId,
            modelSelection: args.modelSelection ?? input.modelSelection,
            runtimePolicy: args.runtimePolicy ?? input.runtimePolicy,
            existingProviderThread: args.providerThread,
          }).pipe(commands.withPermits(1));
        },
        startTurn: (args) => startTurn(args).pipe(commands.withPermits(1)),
        interruptTurn: Effect.fn("CodexCloud.stop")(function* (args) {
          const run = active;
          if (
            !run ||
            run.turn.id !== args.providerTurnId ||
            run.turn.providerThreadId !== args.providerThread.id
          )
            return;
          if (run.stopRequested) return;
          run.stopRequested = true;
          if (run.started) return yield* signalStop(run);
          // After a start event we can interrupt the specific turn. If the CLI never
          // receives an acknowledgement, detach instead of leaving Stop stuck forever.
          yield* Effect.gen(function* () {
            yield* Effect.sleep("10 seconds");
            if (active !== run || run.started || !run.child) return;
            yield* run.child
              .kill({ killSignal: "SIGTERM", forceKillAfter: "3 seconds" })
              .pipe(Effect.ignore);
          }).pipe(Effect.forkIn(scope));
        }),
        steerTurn: () => refuse("Queue a message until the cloud turn finishes"),
        readThreadSnapshot: () =>
          refuse("Open the conversation in Codex to read its remote history"),
        respondToRuntimeRequest: () => refuse("Open this chat in Codex Cloud to respond"),
        rollbackThread: () => refuse("Cloud chats cannot be rolled back from Aleph"),
        forkThread: () => refuse("Cloud chats cannot be forked from Aleph"),
      };
      return runtime;
    }),
  });
});
