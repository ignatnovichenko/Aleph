import { MessageId, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import { DesktopMode, DesktopRequest } from "./desktop.ts";

// An operator on a paired device can inspect one request. A list never
// carries text typed into other apps, the browser snapshot or tool output.
export const PocketAction = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("list"), cursor: Schema.optional(Schema.String) }),
  Schema.Struct({ kind: Schema.Literal("inspect"), id: TrimmedNonEmptyString }),
  Schema.Struct({
    kind: Schema.Literal("respond"),
    id: TrimmedNonEmptyString,
    allow: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("pause"),
    thread: TrimmedNonEmptyString,
    until: Schema.Number,
    assignmentId: Schema.optional(MessageId),
  }),
  Schema.Struct({
    kind: Schema.Literal("take"),
    thread: TrimmedNonEmptyString,
    id: TrimmedNonEmptyString,
  }),
  Schema.Struct({
    kind: Schema.Literal("start"),
    thread: TrimmedNonEmptyString,
    cursor: TrimmedNonEmptyString,
    app: TrimmedNonEmptyString,
    anchor: Schema.String,
    mode: Schema.Literals(["guide", "together"]),
    request: TrimmedNonEmptyString.check(Schema.isMaxLength(2000)),
    messageId: MessageId,
    language: Schema.Literals(["ru", "en"]),
  }),
]);
export type PocketAction = typeof PocketAction.Type;

const PendingInput = Schema.Struct({
  id: Schema.String,
  thread: Schema.String,
  app: Schema.String,
  action: Schema.String,
  until: Schema.Number,
});
const Access = Schema.Struct({
  thread: Schema.String,
  app: Schema.String,
  mode: DesktopMode,
  until: Schema.Number,
  remaining: Schema.Number,
  assignmentId: Schema.optional(MessageId),
});
export const PocketBoard = Schema.Struct({
  cursor: Schema.String,
  now: Schema.Number,
  pending: Schema.Array(PendingInput),
  sessions: Schema.Array(Access),
  review: Schema.optional(Schema.Struct({ ...DesktopRequest.fields, anchor: Schema.String })),
  enabled: Schema.Boolean,
  canInput: Schema.Boolean,
  apps: Schema.Array(Schema.String),
});
export type PocketBoard = typeof PocketBoard.Type;
