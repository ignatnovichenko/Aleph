import * as Schema from "effect/Schema";
import { TrimmedNonEmptyString, MessageId } from "@t3tools/contracts/baseSchemas";

export const DesktopMode = Schema.Literals(["guide", "together", "perform"]);
export type DesktopMode = typeof DesktopMode.Type;

export const DesktopTarget = Schema.Struct({
  thread: TrimmedNonEmptyString,
  app: TrimmedNonEmptyString,
  anchor: Schema.String,
  mode: DesktopMode,
  durationMinutes: Schema.Literals([5, 15, 30, 60]),
  maxActions: Schema.Number,
});
export type DesktopTarget = typeof DesktopTarget.Type;

export const DesktopDecision = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("start"),
    target: DesktopTarget,
    assignment: Schema.optional(
      Schema.Struct({
        messageId: MessageId,
        request: TrimmedNonEmptyString,
        language: Schema.Literals(["ru", "en"]),
      }),
    ),
  }),
  Schema.Struct({ kind: Schema.Literals(["pause", "release"]), thread: TrimmedNonEmptyString }),
  Schema.Struct({
    kind: Schema.Literal("respond"),
    id: TrimmedNonEmptyString,
    allow: Schema.Boolean,
  }),
  Schema.Struct({ kind: Schema.Literal("halt") }),
]);
export type DesktopDecision = typeof DesktopDecision.Type;

export const DesktopRequest = Schema.Struct({
  id: Schema.String,
  thread: Schema.String,
  app: Schema.String,
  action: Schema.String,
  preview: Schema.String,
  until: Schema.Number,
});
export type DesktopRequest = typeof DesktopRequest.Type;

export const DesktopActivity = Schema.Struct({
  id: Schema.String,
  thread: Schema.String,
  app: Schema.String,
  action: Schema.String,
  at: Schema.Number,
  duration: Schema.Number,
  outcome: Schema.Literals([
    "reading",
    "changing",
    "review",
    "read",
    "returned",
    "blocked",
    "interrupted",
  ]),
});
export type DesktopActivity = typeof DesktopActivity.Type;

export const DesktopReply = Schema.Struct({
  status: Schema.Literals(["active", "ready", "check", "paused"]),
  text: Schema.optional(Schema.String),
});
export type DesktopReply = typeof DesktopReply.Type;

export const DesktopSession = Schema.Struct({
  assignmentId: Schema.optional(MessageId),
  thread: Schema.String,
  app: Schema.String,
  anchor: Schema.String,
  mode: DesktopMode,
  until: Schema.Number,
  remaining: Schema.Number,
  paused: Schema.Boolean,
});
export type DesktopSession = typeof DesktopSession.Type;

export const DesktopBoard = Schema.Struct({
  cursor: Schema.String,
  pending: Schema.Array(DesktopRequest),
  recent: Schema.Array(DesktopActivity),
  sessions: Schema.Array(DesktopSession),
});
export type DesktopBoard = typeof DesktopBoard.Type;

export const WatchCriteria = Schema.Struct({
  thread: TrimmedNonEmptyString,
  app: TrimmedNonEmptyString,
  anchor: TrimmedNonEmptyString,
  find: TrimmedNonEmptyString,
  request: TrimmedNonEmptyString,
  everyMinutes: Schema.Literals([15, 60, 240, 1440]),
  maxChanges: Schema.Literals([1, 5, 20, 50]),
  language: Schema.Literals(["ru", "en"]),
});
export type WatchCriteria = typeof WatchCriteria.Type;
export const DesktopWatchAction = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("preview"), criteria: WatchCriteria }),
  Schema.Struct({ kind: Schema.Literal("subscribe"), receipt: TrimmedNonEmptyString }),
  Schema.Struct({ kind: Schema.Literal("revoke"), id: TrimmedNonEmptyString }),
  Schema.Struct({ kind: Schema.Literal("list"), thread: TrimmedNonEmptyString }),
]);
export type DesktopWatchAction = typeof DesktopWatchAction.Type;
export const WatchRule = Schema.Struct({
  id: Schema.String,
  criteria: WatchCriteria,
  until: Schema.Number,
  left: Schema.Number,
  checkedAt: Schema.NullOr(Schema.Number),
  state: Schema.Literals(["armed", "unavailable", "expired", "paused", "exhausted"]),
});
export type WatchRule = typeof WatchRule.Type;
export const DesktopWatchResponse = Schema.Struct({
  rules: Schema.Array(WatchRule),
  preview: Schema.optional(Schema.Struct({ receipt: Schema.String, line: Schema.String })),
});
export type DesktopWatchResponse = typeof DesktopWatchResponse.Type;
