import * as Schema from "effect/Schema";
import { TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";

const id = TrimmedNonEmptyString.check(Schema.isMaxLength(100));
const thread = TrimmedNonEmptyString.check(Schema.isMaxLength(256));
const name = TrimmedNonEmptyString.check(Schema.isMaxLength(80));
const App = Schema.Literals(["browser", "editor", "files", "writer", "calc"]);
export type ScreenApp = typeof App.Type;
export const ScreenAction = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("list") }),
  Schema.Struct({ kind: Schema.Literal("create"), thread, name }),
  Schema.Struct({ kind: Schema.Literal("release"), thread }),
  Schema.Struct({ kind: Schema.Literal("preview"), id }),
  Schema.Struct({ kind: Schema.Literals(["frame", "take", "resume", "close"]), id }),
  Schema.Struct({ kind: Schema.Literal("launch"), id, app: App }),
  Schema.Struct({
    kind: Schema.Literal("click"),
    id,
    x: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1279 })),
    y: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 799 })),
    button: Schema.Literals([1, 3, 4, 5]),
    describe: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({
    kind: Schema.Literal("key"),
    id,
    keys: Schema.Array(Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_]{1,28}$/))).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(5),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("paste"),
    id,
    text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4000)),
  }),
]);
export type ScreenAction = typeof ScreenAction.Type;
export const Screens = Schema.Struct({
  supported: Schema.Boolean,
  items: Schema.Array(
    Schema.Struct({
      id,
      name,
      thread,
      manual: Schema.Boolean,
      apps: Schema.Array(App),
      worker: Schema.optional(
        Schema.Struct({ agentId: thread, taskId: thread, supervised: Schema.Boolean }),
      ),
    }),
  ),
  detached: Schema.Array(thread),
  frame: Schema.optional(Schema.String),
  target: Schema.optional(Schema.Struct({ role: Schema.String, label: Schema.String })),
  capacity: Schema.optional(
    Schema.Struct({
      busy: Schema.Int,
      pending: Schema.Int,
      max: Schema.Int,
      remaining: Schema.Int,
      cores: Schema.Int,
      freeMiB: Schema.Int,
    }),
  ),
});
export type Screens = typeof Screens.Type;
