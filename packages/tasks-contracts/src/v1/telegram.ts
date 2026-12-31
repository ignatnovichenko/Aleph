import { ThreadId, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import { LeadScope } from "./leadDirections.ts";

const Key = TrimmedNonEmptyString.check(Schema.isMaxLength(100));
const Binding = { binding: Key };
const Receipt = { ...Binding, id: Key };
const Message = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(1000));
export const TelegramCommand = Schema.Union([
  Schema.Struct({ action: Schema.Literals(["available", "open"]) }),
  Schema.Struct({ action: Schema.Literal("connect"), approval: Key }),
  Schema.Struct({ action: Schema.Literals(["check", "revoke"]), ...Binding }),
  Schema.Struct({ action: Schema.Literal("dismiss"), ...Receipt }),
  Schema.Struct({ action: Schema.Literal("assign"), ...Receipt, text: Message }),
  Schema.Struct({
    action: Schema.Literal("reply"),
    ...Receipt,
    text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500)),
  }),
]);
export type TelegramCommand = typeof TelegramCommand.Type;
export const TelegramRequest = Schema.Struct({
  ...LeadScope.fields,
  threadId: ThreadId,
  command: TelegramCommand,
});
export type TelegramRequest = typeof TelegramRequest.Type;

export const TelegramState = Schema.Literals([
  "new",
  "assignUncertain",
  "assigned",
  "replyUncertain",
  "replied",
]);
export type TelegramState = typeof TelegramState.Type;
const Item = Schema.Struct({ id: Key, text: Message, at: Schema.Int, state: TelegramState });
export type TelegramItem = typeof Item.Type;

// Never expose the host credential, raw provider envelope or another Up chat.
export const TelegramView = Schema.Union([
  Schema.Struct({ kind: Schema.Literals(["hidden", "available", "invalid"]) }),
  Schema.Struct({ kind: Schema.Literal("ready"), userId: Key, botId: Key, approval: Key }),
  Schema.Struct({
    kind: Schema.Literal("linked"),
    userId: Key,
    bot: Key,
    ...Binding,
    items: Schema.Array(Item),
    checkedAt: Schema.NullOr(Schema.Int),
  }),
]);
export type TelegramView = typeof TelegramView.Type;
