import { desktopFault, desktopFailure } from "./DesktopFault.ts";
import type {
  DesktopBoard,
  DesktopDecision,
  PocketAction,
  PocketBoard,
} from "@t3tools/computer-use-contracts/rpc";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type { ComputerUseServiceShape } from "../computerUse/ComputerUseService.ts";
import { startDesktopAssignment } from "./DesktopAssignment.ts";

// An operator has explicitly opened this computer. Use the same input lane,
// request IDs, expiry, settings and per-thread restrictions as the desktop.
// Do not give the phone settings, watch registration or release operations.
const boardFor = Effect.fn("ComputerUse.pocketBoard")(function* (
  service: ComputerUseServiceShape,
  settingsPath: string,
  action: PocketAction,
) {
  const read = (cursor?: string) =>
    Effect.tryPromise({
      try: (signal) => service.desktopBoard!(cursor, signal),
      catch: desktopFailure,
    });
  const reply = (decision: DesktopDecision) =>
    Effect.tryPromise({
      try: () =>
        service.desktopDecide!(
          decision,
          action.kind === "pause" || action.kind === "take" ? action : undefined,
        ),
      catch: desktopFailure,
    });
  switch (action.kind) {
    case "list":
      return yield* read(action.cursor);
    case "inspect":
      return yield* read();
    case "respond":
      return yield* reply(action);
    case "pause":
    case "take":
      return yield* reply({ kind: "pause", thread: action.thread });
    case "start": {
      // No ambient session, silent input or shared grant. A second tap keeps
      // the same message receipt, and may not replace an active conversation.
      if (action.mode === "together" && !action.anchor.trim())
        return yield* desktopFault("Choose a visible document.");
      return yield* startDesktopAssignment(
        {
          ...service,
          desktopDecide: (d) =>
            service.desktopDecide!(
              d,
              d.kind === "start"
                ? action
                : { kind: "abandon", thread: action.thread, assignmentId: action.messageId },
            ),
        },
        {
          kind: "start",
          target: {
            thread: action.thread,
            app: action.app,
            anchor: action.anchor.trim(),
            mode: action.mode,
            durationMinutes: 5,
            maxActions: action.mode === "guide" ? 1 : 5,
          },
          assignment: {
            messageId: action.messageId,
            request: action.request,
            language: action.language,
          },
        },
        settingsPath,
      );
    }
  }
});

export const desktopPocket = Effect.fn("ComputerUse.desktopPocket")(function* (
  service: ComputerUseServiceShape,
  settingsPath: string,
  action: PocketAction,
) {
  const board: DesktopBoard = yield* boardFor(service, settingsPath, action);
  const config = yield* Effect.tryPromise({
    try: async () => (await service.snapshot()).settings,
    catch: desktopFailure,
  }).pipe(Effect.orElseSucceed(() => null));
  const now = DateTime.toEpochMillis(yield* DateTime.now);
  const pending = board.pending.filter((item) => item.until > now);
  const active = board.sessions.filter((session) => !session.paused && session.until > now);
  const request =
    action.kind === "inspect" ? pending.find((item) => item.id === action.id) : undefined;
  const anchor = request ? active.find((s) => s.thread === request.thread)?.anchor : undefined;
  return {
    cursor: board.cursor,
    now,
    pending: pending.map(({ id, thread, app, action, until }) => ({
      id,
      thread,
      app,
      action,
      until,
    })),
    sessions: active.map(({ thread, app, mode, until, remaining, assignmentId }) => ({
      thread,
      app,
      mode,
      until,
      remaining,
      assignmentId,
    })),
    ...(request ? { review: { ...request, anchor: anchor ?? "" } } : {}),
    enabled: config?.enabled === true,
    canInput: config?.enabled === true && config.mode === "control",
    apps: config?.enabled ? config.allowedApps.filter((a) => a.trim() && a.length <= 256) : [],
  } satisfies PocketBoard;
});
