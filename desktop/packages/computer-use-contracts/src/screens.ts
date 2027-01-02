import * as Schema from "effect/Schema";
import { TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";

const id = TrimmedNonEmptyString.check(Schema.isMaxLength(100));
const thread = TrimmedNonEmptyString.check(Schema.isMaxLength(256));
const name = TrimmedNonEmptyString.check(Schema.isMaxLength(80));
// The same display can be taken and returned to the *same* thread.
// Ownership of the current control interval matters in addition to the ID.
const control = Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)));
const guard = { expectedThread: Schema.optional(thread), expectedControl: control };
const coordinate = (max: number) =>
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: max }));
export const PrivateRegion = Schema.Struct({
  x: coordinate(1279),
  y: coordinate(799),
  width: coordinate(1280),
  height: coordinate(800),
});
export type PrivateRegion = typeof PrivateRegion.Type;
export const PrivateLayout = Schema.Struct({
  thread,
  regions: Schema.Array(PrivateRegion).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
});
const App = Schema.Literals(["browser", "editor", "files", "writer", "calc"]);
export type ScreenApp = typeof App.Type;
// A compiled recipe has only one write primitive. No source text, arbitrary
// selectors, key presses or application commands cross this boundary.
export const FieldAddress = Schema.Struct({
  app: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9._-]{1,48}$/)),
  role: Schema.Literals(["entry", "text", "editable text", "paragraph"]),
  route: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4096 }))).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(32),
  ),
  signature: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
});
export type FieldAddress = typeof FieldAddress.Type;
export const RecipeStep = Schema.Struct({
  op: Schema.Literal("fill-empty"),
  target: FieldAddress,
  value: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2000)),
});
export const RecipeResult = Schema.Struct({
  status: Schema.Literals([
    "ready",
    "done",
    "wrong-window",
    "not-empty",
    "unsupported",
    "stale",
    "unverified",
    "partial",
  ]),
  written: Schema.Int,
  position: Schema.Int,
  boxes: Schema.optional(Schema.Array(PrivateRegion).check(Schema.isMaxLength(8))),
  token: Schema.optional(id),
});
export type RecipeResult = typeof RecipeResult.Type;
export const ScreenAction = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("list") }),
  Schema.Struct({
    kind: Schema.Literal("learn"),
    id,
    expectedThread: thread,
    expectedControl: control,
    mode: Schema.Literals(["start", "stop", "clear"]),
  }),
  Schema.Struct({
    kind: Schema.Literal("recipe"),
    id,
    expectedThread: thread,
    expectedControl: control,
    steps: Schema.Array(RecipeStep).check(Schema.isMinLength(1), Schema.isMaxLength(8)),
    token: Schema.optional(id),
  }),
  Schema.Struct({ kind: Schema.Literal("create"), thread, name }),
  Schema.Struct({ kind: Schema.Literal("release"), thread }),
  Schema.Struct({
    kind: Schema.Literal("privacy"),
    id,
    expectedThread: thread,
    expectedControl: control,
    expectedRevision: Schema.Int,
    regions: Schema.Array(PrivateRegion).check(Schema.isMaxLength(12)),
  }),
  Schema.Struct({
    kind: Schema.Literal("preview"),
    id,
    cursor: Schema.optional(Schema.Boolean),
    ...guard,
  }),
  Schema.Struct({
    kind: Schema.Literals(["frame", "take", "resume", "close"]),
    id,
    ...guard,
    trace: Schema.optional(id),
    cursor: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({ kind: Schema.Literal("launch"), id, ...guard, app: App }),
  Schema.Struct({
    kind: Schema.Literal("click"),
    id,
    ...guard,
    x: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1279 })),
    y: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 799 })),
    button: Schema.Literals([1, 3, 4, 5]),
    describe: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({
    kind: Schema.Literal("key"),
    id,
    ...guard,
    keys: Schema.Array(Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_]{1,28}$/))).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(5),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("paste"),
    id,
    ...guard,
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
      controlVersion: control,
      learning: Schema.optional(Schema.Boolean),
      privacy: Schema.optional(
        Schema.Struct({ revision: Schema.Int, regions: Schema.Array(PrivateRegion) }),
      ),
      apps: Schema.Array(App),
      worker: Schema.optional(
        Schema.Struct({ agentId: thread, taskId: thread, supervised: Schema.Boolean }),
      ),
    }),
  ),
  detached: Schema.Array(thread),
  protectedDetached: Schema.optional(Schema.Array(thread)),
  observations: Schema.optional(Schema.Array(Schema.NullOr(FieldAddress))),
  recipe: Schema.optional(RecipeResult),
  // Events carry only the type of interaction. Typed text and tool arguments
  // never travel with a screen recording.
  events: Schema.optional(
    Schema.Array(
      Schema.Struct({
        seq: Schema.Int,
        actor: Schema.Literals(["person", "agent"]),
        kind: Schema.Literals([
          "click",
          "scroll",
          "drag",
          "input",
          "launch",
          "switch",
          "take",
          "resume",
          "action",
        ]),
      }),
    ),
  ),
  // Only for the current consenting viewer. An action can lack a graphical
  // target, so the UI must never invent a coordinate in that case.
  cursor: Schema.optional(
    Schema.Struct({
      seq: Schema.Int,
      actor: Schema.Literals(["agent", "person"]),
      kind: Schema.Literals(["click", "scroll", "drag", "input", "launch", "switch", "action"]),
      remaining: Schema.Int,
      point: Schema.optional(Schema.Struct({ x: coordinate(1279), y: coordinate(799) })),
      box: Schema.optional(PrivateRegion),
    }),
  ),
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
