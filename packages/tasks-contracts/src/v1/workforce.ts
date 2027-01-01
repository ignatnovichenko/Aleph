import {
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
  IsoDateTime,
} from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import { TaskAgentId } from "./agents.ts";
import { TaskId } from "./tasks.ts";

const title = TrimmedNonEmptyString.check(Schema.isMaxLength(140));
const detail = TrimmedNonEmptyString.check(Schema.isMaxLength(4000));
const note = Schema.String.check(Schema.isMaxLength(4000));
const key = TrimmedNonEmptyString.check(Schema.isPattern(/^[a-zA-Z0-9_-]{8,100}$/));
export const StationApp = Schema.Literals(["none", "browser", "editor", "files", "writer", "calc"]);
export type StationApp = typeof StationApp.Type;

export const StaffDesign = Schema.Struct({
  name: title,
  purpose: detail,
  roles: Schema.Array(
    Schema.Struct({
      name: title,
      responsibility: title,
      instructions: detail,
      deliverable: detail,
      app: StationApp,
      reuse: Schema.NullOr(TaskAgentId),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(24)),
});
export type StaffDesign = typeof StaffDesign.Type;
export const DutyNote = Schema.Struct({
  done: note,
  result: note,
  sources: note,
  decisions: note,
  next: detail,
  effect: Schema.Literals(["none", "pending", "confirmed", "unknown"]),
  operation: note,
});
export type DutyNote = typeof DutyNote.Type;
export const WorkerRef = Schema.Struct({ id: TaskAgentId, version: IsoDateTime });
export type WorkerRef = typeof WorkerRef.Type;
export const RosterSeat = Schema.Struct({
  worker: WorkerRef,
  app: StationApp,
  responsibility: title,
  deliverable: detail,
  backup: Schema.NullOr(WorkerRef),
  automatic: Schema.Boolean,
});
export type RosterSeat = typeof RosterSeat.Type;
export const Roster = Schema.Struct({
  id: key,
  name: title,
  purpose: detail,
  members: Schema.Array(RosterSeat).check(Schema.isMinLength(1), Schema.isMaxLength(48)),
});
export type Roster = typeof Roster.Type;

const assignment = Schema.Struct({
  worker: WorkerRef,
  backup: Schema.NullOr(WorkerRef),
  automatic: Schema.Boolean,
  app: StationApp,
  instructions: detail,
  supervised: Schema.Boolean,
});
export type DutyAssignment = typeof assignment.Type;
const order = { projectId: ProjectId };
const item = { taskId: TaskId, revision: Schema.Int };
export const WorkControl = Schema.Union([
  Schema.Struct({ kind: Schema.Literals(["status", "pause"]) }),
  Schema.Struct({ kind: Schema.Literal("resume"), receipt: key }),
]);
export type WorkControl = typeof WorkControl.Type;
export const WorkState = Schema.Struct({
  receipt: Schema.NullOr(key),
  active: Schema.Int,
  unconfirmed: Schema.Int,
  stopping: Schema.Boolean,
});
export type WorkState = typeof WorkState.Type;
const RosterReceipt = Schema.Struct({ id: key, revision: Schema.Int });
export const StaffQuery = Schema.Struct({
  ...order,
  before: Schema.optional(Schema.Int),
  summary: Schema.optional(Schema.Boolean),
  includeDirectory: Schema.optional(Schema.Boolean),
  focus: Schema.optional(TaskId),
  comparison: Schema.optional(key),
});
export const StaffAction = Schema.Struct({
  ...order,
  change: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("save"),
      roster: Roster,
      proposal: Schema.NullOr(key),
      expected: Schema.Int,
    }),
    Schema.Struct({ kind: Schema.Literal("dismiss"), id: key }),
    Schema.Struct({ kind: Schema.Literal("retire"), id: key, expected: Schema.Int }),
    Schema.Struct({
      kind: Schema.Literal("dispatch"),
      fromRoster: Schema.optional(RosterReceipt),
      key,
      goal: detail,
      priority: Schema.Boolean,
      tasks: Schema.Array(assignment).check(Schema.isMinLength(1), Schema.isMaxLength(48)),
    }),
    Schema.Struct({
      kind: Schema.Literal("variants"),
      key,
      goal: detail,
      workers: Schema.Array(WorkerRef).check(Schema.isMinLength(2), Schema.isMaxLength(48)),
    }),
    Schema.Struct({
      kind: Schema.Literal("chooseVariant"),
      key,
      expected: Schema.Int,
      choice: Schema.NullOr(Schema.Struct(item)),
    }),
    Schema.Struct({
      kind: Schema.Literal("combineVariants"),
      key,
      expected: Schema.Int,
      lead: WorkerRef,
      leadRevision: Schema.Int,
      note,
      inputs: Schema.Array(Schema.Struct(item)).check(
        Schema.isMinLength(2),
        Schema.isMaxLength(48),
      ),
    }),
    Schema.Struct({ kind: Schema.Literal("stop"), ...item }),
    Schema.Struct({ kind: Schema.Literal("finish"), ...item }),
    Schema.Struct({
      kind: Schema.Literal("handover"),
      ...item,
      to: WorkerRef,
      resolution: note,
      resume: detail,
      fresh: Schema.Boolean,
      caseRevision: Schema.optional(Schema.Int),
    }),
  ]),
});
export type StaffAction = typeof StaffAction.Type;
export const DutyState = Schema.Literals([
  "queued",
  "active",
  "stopping",
  "held",
  "complete",
  "replaced",
  "closed",
]);
export type DutyState = typeof DutyState.Type;
export const StaffItem = Schema.Struct({
  seq: Schema.Int,
  taskId: TaskId,
  revision: Schema.Int,
  group: key,
  title: Schema.String,
  goal: Schema.String,
  instructions: Schema.String,
  worker: WorkerRef,
  backup: Schema.NullOr(WorkerRef),
  app: StationApp,
  automatic: Schema.Boolean,
  priority: Schema.Boolean,
  supervised: Schema.Boolean,
  thread: Schema.NullOr(ThreadId),
  status: DutyState,
  reason: Schema.String,
  note: Schema.NullOr(DutyNote),
  previous: Schema.NullOr(TaskId),
  updated: IsoDateTime,
  risk: Schema.Boolean,
  screen: Schema.Boolean,
  output: Schema.String,
  plan: Schema.String,
  workspace: Schema.Boolean,
});
export type StaffItem = typeof StaffItem.Type;
export const DutyActivity = Schema.Struct({
  fromRoster: Schema.optional(RosterReceipt),
  taskId: TaskId,
  status: DutyState,
  screen: Schema.Boolean,
  priority: Schema.Boolean,
  worker: TaskAgentId,
  resumed: Schema.Boolean,
  needsScreen: Schema.Boolean,
});
export type DutyActivity = typeof DutyActivity.Type;
export const VariantSet = Schema.Struct({
  key,
  revision: Schema.Int,
  winner: Schema.NullOr(TaskId),
  merged: Schema.NullOr(TaskId),
  inputs: Schema.Array(TaskId),
  tasks: Schema.Array(TaskId),
});
export type VariantSet = typeof VariantSet.Type;
export const StaffSnapshot = Schema.Struct({
  directoryIncluded: Schema.optional(Schema.Boolean),
  comparisons: Schema.optional(Schema.Array(VariantSet)),
  activity: Schema.optional(Schema.Array(DutyActivity)),
  crews: Schema.Array(
    Schema.Struct({ roster: Roster, revision: Schema.Int, archived: Schema.Boolean }),
  ),
  proposals: Schema.Array(Schema.Struct({ id: key, source: Schema.String, design: StaffDesign })),
  items: Schema.Array(StaffItem),
  more: Schema.Boolean,
});
export type StaffSnapshot = typeof StaffSnapshot.Type;
