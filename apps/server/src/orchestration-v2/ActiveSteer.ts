import {
  CommandId,
  MessageId,
  type ProjectId,
  type ProviderTurnId,
  type RunAttemptId,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

// A reserved id only disables fallback. A client cannot supply the server-side commit gate.
const PREFIX = "active-only:";
export const isActiveOnlyId = (id: MessageId | CommandId) => id.startsWith(PREFIX);
export const activeSteerIds = (nonce: string) => ({
  commandId: CommandId.make(PREFIX + nonce),
  messageId: MessageId.make(PREFIX + nonce),
});

export interface ActiveSteerTarget {
  readonly projectId: ProjectId;
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly attemptId: RunAttemptId;
  readonly providerTurnId: ProviderTurnId;
}

interface Guard extends ActiveSteerTarget {
  readonly commandId: CommandId;
  readonly messageId: MessageId;
  /** A local read in the dispatch transaction, after reserving the command id. */
  readonly stillAssigned: Effect.Effect<boolean>;
}

export const ActiveSteer = Context.Reference<Guard | undefined>(
  "upcomputer/orchestration-v2/ActiveSteer",
  { defaultValue: () => undefined },
);

/** An explicit continuation must still own the reservation and find its chat idle. */
export const ReviewedStart = Context.Reference<
  | {
      readonly commandId: CommandId;
      readonly threadId: ThreadId;
      readonly stillIdle: Effect.Effect<boolean>;
    }
  | undefined
>("upcomputer/orchestration-v2/ReviewedStart", { defaultValue: () => undefined });
