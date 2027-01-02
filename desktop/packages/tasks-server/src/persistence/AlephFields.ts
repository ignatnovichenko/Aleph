import * as Schema from "effect/Schema";
import { DirectionBrief, DirectionRun } from "@t3tools/tasks-contracts/v1";

// Kept at module scope. These both feed json_each and persist task evidence.
// A bad field fails its enclosing transaction instead of throwing in SQL.
export const encodeKeys = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));
export const encodeSteps = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.Int)));
export const encodeRun = Schema.encodeEffect(Schema.fromJsonString(DirectionRun));
export const encodeBrief = Schema.encodeEffect(Schema.fromJsonString(DirectionBrief));
