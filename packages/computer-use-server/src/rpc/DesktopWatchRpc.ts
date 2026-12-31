import { ScheduledTaskId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { DesktopWatchAction, DesktopWatchResponse } from "@t3tools/computer-use-contracts/rpc";
import * as Effect from "effect/Effect";
import { ThreadManagementService } from "../../../../apps/server/src/extensionApi.ts";
import { ScheduledTaskService } from "../../../../apps/server/src/scheduledTasks/ScheduledTaskService.ts";
import type { ComputerUseServiceShape } from "../computerUse/ComputerUseService.ts";

const safe = <T>(fn: () => T) =>
  Effect.try({
    try: fn,
    catch: (reason) => (reason instanceof Error ? reason : new Error("Could not save this check.")),
  });

export const desktopWatchAction = Effect.fn("DesktopWatch.action")(function* (
  service: ComputerUseServiceShape,
  action: DesktopWatchAction,
) {
  const store = service.watches;
  if (!store) return yield* Effect.fail(new Error("Local watch unavailable."));
  const tasks = yield* ScheduledTaskService;
  const threads = yield* ThreadManagementService;
  if (action.kind === "list") {
    const rows = yield* safe(() => store.list(action.thread));
    const rules = yield* Effect.forEach(
      rows,
      (rule) =>
        tasks
          .find(ScheduledTaskId.make(rule.id))
          .pipe(
            Effect.map((task) => (task?.enabled ? rule : { ...rule, state: "paused" as const })),
          ),
      { concurrency: 4 },
    );
    return { rules } satisfies DesktopWatchResponse;
  }
  if (action.kind === "revoke") {
    const thread = yield* safe(() => store.revoke(action.id));
    const id = ScheduledTaskId.make(action.id);
    // Stopping access takes effect before a possibly queued scheduler write.
    // Keep the disabled prompt in Up so earlier deliveries are still traceable.
    if ((yield* tasks.find(id))?.enabled) yield* tasks.setEnabled({ id, enabled: false });
    return { rules: yield* safe(() => store.list(thread)) } satisfies DesktopWatchResponse;
  }
  const receipt =
    action.kind === "subscribe" ? yield* safe(() => store.claim(action.receipt)) : undefined;
  const criteria = action.kind === "preview" ? action.criteria : receipt!.criteria;
  const threadId = ThreadId.make(criteria.thread);
  const chat = yield* threads.getThreadShell(threadId);
  if (
    !chat ||
    chat.runtimeMode === "approval-required" ||
    chat.linkOrigin ||
    chat.delegatedFrom ||
    chat.workflowRun ||
    (receipt && receipt.project !== chat.projectId)
  ) {
    return yield* Effect.fail(new Error("This check requires the original local conversation."));
  }
  if (!receipt) {
    const preview = yield* Effect.tryPromise({
      try: (signal) => store.preview(criteria, chat.projectId, signal),
      catch: (reason) => reason,
    });
    return {
      rules: yield* safe(() => store.list(threadId)),
      preview,
    } satisfies DesktopWatchResponse;
  }

  const id = ScheduledTaskId.make(receipt.id);
  if (yield* tasks.find(id))
    return yield* Effect.fail(new Error("This check was already registered."));
  const ru = criteria.language === "ru";
  const result = yield* tasks.upsert({
    id,
    projectId: chat.projectId,
    threadId,
    threadMode: "continue",
    sendMode: "queue",
    title: (ru ? "Изменение в " : "Change in ") + criteria.app + " · " + criteria.find,
    prompt: [
      criteria.request,
      ru
        ? "Сообщи об изменении только в этой беседе. Используй приведённые данные. Ничего не открывай, не изменяй и не отправляй."
        : "Report the change here using only the supplied data. Do not open, change or send anything.",
    ].join("\n"),
    enabled: true,
    schedule: { type: "interval", everyMs: criteria.everyMinutes * 60_000 },
    modelSelection: chat.modelSelection,
    runtimeMode: chat.runtimeMode,
    interactionMode: "plan",
    workspaceStrategy: chat.worktreePath
      ? { type: "existing_worktree", worktreePath: chat.worktreePath }
      : { type: "root" },
    createdBy: "user",
    creationSource: "web",
  });
  yield* safe(() => store.arm(result.task, receipt)).pipe(
    Effect.onError(() => tasks.setEnabled({ id, enabled: false }).pipe(Effect.ignore)),
  );
  return { rules: yield* safe(() => store.list(threadId)) } satisfies DesktopWatchResponse;
});
