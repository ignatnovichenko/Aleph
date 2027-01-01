import * as Clock from "effect/Clock";
import { desktopFault, desktopFailure } from "./DesktopFault.ts";
import { CommandId, ThreadId, type MessageId } from "@t3tools/contracts/baseSchemas";
import type { DesktopDecision, DesktopReply } from "@t3tools/computer-use-contracts/rpc";
import * as Effect from "effect/Effect";
import { ThreadManagementService } from "../../../../apps/server/src/extensionApi.ts";
import type { ComputerUseServiceShape } from "../computerUse/ComputerUseService.ts";

type Start = Extract<DesktopDecision, { kind: "start" }>;
const busy = new Set<string>();

function textFor({ target, assignment }: Start) {
  if (!assignment) return "";
  const { request, language } = assignment;
  const { app, anchor, mode } = target;
  const labels =
    language === "ru"
      ? { guide: "Подскажи", together: "Вместе", perform: "Сделай за меня" }
      : { guide: "Guide me", together: "Together", perform: "Do it for me" };
  const scope = [app, anchor, labels[mode]].filter(Boolean).join(" · ");
  return `${request}\n\n${scope}`;
}

// Only a signed-in operator can start an assignment. A user command and its
// desktop restriction target exactly one existing conversation, never a fan-out.
export const startDesktopAssignment = Effect.fn("ComputerUse.startDesktopAssignment")(function* (
  service: ComputerUseServiceShape,
  command: Start,
  settingsPath: string,
) {
  const key = settingsPath + "\\0" + command.target.thread;
  if (busy.has(key))
    return yield* desktopFault("A desktop assignment is already starting in this chat.");
  const threads = yield* ThreadManagementService;
  const threadId = ThreadId.make(command.target.thread);
  const apply = (d: DesktopDecision) =>
    Effect.tryPromise({ try: () => service.desktopDecide!(d), catch: desktopFailure });
  const run = Effect.gen(function* () {
    const chat = yield* threads.getThreadShell(threadId);
    if (
      !chat ||
      chat.linkOrigin ||
      chat.delegatedFrom ||
      chat.workflowRun ||
      chat.pendingRuntimeRequest ||
      chat.activeRunId ||
      chat.handoffBlocked ||
      chat.runningSubagentCount
    ) {
      return yield* desktopFault("Choose a local conversation with no active or waiting work.");
    }
    if (
      (chat.runtimeMode === "approval-required" && !command.assignment) ||
      (chat.interactionMode === "plan" && command.target.mode !== "guide")
    ) {
      return yield* desktopFault(
        "The access mode of this conversation does not allow this desktop session.",
      );
    }
    const task = command.assignment;
    if (task && task.request.length > 8000)
      return yield* desktopFault("Use a request of up to 8000 characters.");
    if (task && (yield* threads.hasReceipt(CommandId.make("desktop:" + task.messageId)))) {
      return yield* desktopFault(
        "This desktop command has already been submitted. Check the conversation.",
      );
    }
    const board = yield* apply(command);
    if (!task) return board;
    const stop = apply({ kind: "pause", thread: threadId }).pipe(Effect.ignore);
    yield* threads
      .sendToThread({
        projectId: chat.projectId,
        commandId: CommandId.make(`desktop:${task.messageId}`),
        threadId,
        messageId: task.messageId,
        text: textFor(command),
        attachments: [],
        mode: "queue",
        createdBy: "user",
        creationSource: "web",
      })
      .pipe(
        Effect.flatMap((sent) =>
          sent.delivery === "queued" || sent.run.userMessageId !== task.messageId
            ? Effect.fail(
                desktopFault("Another task started first. Desktop access has been paused."),
              )
            : Effect.void,
        ),
        Effect.onError(() => stop),
      );
    return board;
  });
  busy.add(key);
  return yield* run.pipe(
    Effect.ensuring(
      Effect.sync(() => {
        busy.delete(key);
      }),
    ),
  );
});

// Follow the exact accepted turn, even if the user has switched to a different
// chat. No generic transcript endpoint and no streaming tool output on the OS
// surface. A user correction or rewind requires opening the chat to disambiguate.
export const desktopReply = Effect.fn("ComputerUse.desktopReply")(function* (
  service: ComputerUseServiceShape,
  { thread, messageId }: { thread: string; messageId: MessageId },
) {
  const threads = yield* ThreadManagementService;
  const id = ThreadId.make(thread);
  const stillCurrent = Effect.flatMap(Clock.currentTimeMillis, (now) =>
    Effect.tryPromise({
      try: async () =>
        (await service.desktopBoard!()).sessions.some(
          (s) => s.thread === thread && s.assignmentId === messageId && !s.paused && s.until > now,
        ),
      catch: desktopFailure,
    }),
  );
  const finish = (answer: DesktopReply) => {
    service.finishDesktop?.(thread, messageId);
    return answer;
  };
  if (!(yield* stillCurrent)) return { status: "paused" } as const;
  if (!(yield* threads.hasAcceptedReceipt(CommandId.make("desktop:" + messageId))))
    return finish({ status: "check" });
  const { thread: chat, messages } = yield* threads.getThreadRecords(id, ["messages"], {
    messageIds: [messageId],
  });
  const owner = messages.find(
    (m) => m.role === "user" && m.id === messageId && m.createdBy === "user",
  );
  if (
    !owner?.runId ||
    chat.deletedAt ||
    chat.archivedAt ||
    owner.scheduledTaskId ||
    owner.senderThreadId ||
    owner.context?.guest
  )
    return finish({ status: "check" });
  const state = yield* threads.waitForThread({
    threadId: id,
    projectId: chat.projectId,
    runId: owner.runId,
    timeoutMs: 16500,
  });
  if (!(yield* stillCurrent)) return { status: "paused" } as const;
  if (state.timedOut) return { status: "active" } as const;
  if (
    !state.run ||
    state.run.id !== owner.runId ||
    state.run.userMessageId !== messageId ||
    state.run.status !== "completed"
  )
    return finish({ status: "check" });
  const records = yield* threads.getThreadRecords(id, ["runs", "messages"], {
    runIds: [owner.runId],
    messageRunIds: [owner.runId],
  });
  if (
    records.thread.projectId !== chat.projectId ||
    records.thread.archivedAt ||
    records.thread.deletedAt ||
    !records.runs.some(
      (run) =>
        run.id === owner.runId && run.status === "completed" && run.userMessageId === messageId,
    ) ||
    records.messages.some((m) => m.role === "user" && m.id !== messageId)
  )
    return finish({ status: "check" });
  const final = records.messages
    .filter(
      (m) => m.role === "assistant" && m.runId === owner.runId && !m.streaming && m.text.trim(),
    )
    .at(-1)
    ?.text.trim();
  if (!final) return finish({ status: "check" });
  if (!(yield* stillCurrent)) return { status: "paused" } as const;
  return finish({
    status: "ready",
    text: final.length > 4000 ? final.slice(0, 3999) + "…" : final,
  });
});
