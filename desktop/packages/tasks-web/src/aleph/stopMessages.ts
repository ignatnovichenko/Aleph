import { msg } from "gt-react";
import type { DirectionTask } from "@t3tools/tasks-contracts/v1";

type Stop = NonNullable<DirectionTask["latestStop"]>;

export const REASONS = {
  agent_disabled: msg("Worker was turned off"),
  agent_archived: msg("Worker was archived"),
  agent_deleted: msg("Worker was deleted"),
  task_archived: msg("Task was archived"),
  stop_requested: msg("Stopped on request"),
  session_stopped: msg("Session ended"),
  turn_interrupted: msg("Work was interrupted"),
  finalization_incomplete: msg("Result could not be saved"),
  thread_missing: msg("Chat is unavailable"),
  start_timeout: msg("Start timed out"),
  startup_failed: msg("Could not start"),
  startup_interrupted: msg("Start was interrupted"),
  continuation_failed: msg("Could not resume"),
  continuation_interrupted: msg("Interrupted while resuming"),
  provider_failed: msg("Model provider returned an error"),
  computer_unreachable: msg("Linked computer is unreachable"),
  no_result: msg("No result was returned"),
} satisfies Record<NonNullable<Stop["reason"]>, string>;
