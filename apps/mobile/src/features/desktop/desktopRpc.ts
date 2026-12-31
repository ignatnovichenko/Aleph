import { EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
import { createEnvironmentCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  COMPUTER_USE_RPC_METHODS,
  type PocketAction,
  type PocketBoard,
} from "@t3tools/computer-use-contracts/rpc";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import { readEnvironmentScope } from "../../state/session";
import type { PocketClient } from "../tasks/tasksSessionRpc";

export interface Device {
  readonly environmentId: EnvironmentId;
  readonly sessionId: string;
}

const command = createEnvironmentCommand(connectionAtomRuntime, {
  label: "desktop-review",
  execute: Effect.fn("DesktopPocket.execute")(function* (
    input: { readonly sessionId: string; readonly action: PocketAction },
    _registry,
    environmentId: EnvironmentId,
  ) {
    const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
    const session = yield* SubscriptionRef.get(supervisor.session);
    if (
      Option.isNone(session) ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
      !readEnvironmentScope(environmentId, AuthOrchestrationReadScope)
    )
      return yield* Effect.fail(new Error("Device access unavailable."));
    const client = session.value.client as unknown as PocketClient;
    return yield* client[COMPUTER_USE_RPC_METHODS.desktopPocket](input);
  }),
});

// Reuse the paired WebSocket. The operator session is checked again by the
// host. Never retry a decision or put request text in the app diagnostics.
export async function desktopRpc(
  { environmentId, sessionId }: Device,
  action: PocketAction,
  signal?: AbortSignal,
): Promise<PocketBoard> {
  const result = await runAtomCommand(
    appAtomRegistry,
    command,
    { environmentId, input: { sessionId, action } },
    { reportFailure: false, reportDefect: false, ...(signal ? { signal } : {}) },
  );
  if (result._tag !== "Success") throw new Error("Desktop request failed.");
  return result.value;
}
