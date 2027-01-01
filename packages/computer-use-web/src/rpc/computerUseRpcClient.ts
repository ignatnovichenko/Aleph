import {
  type LocalSuggestion,
  type ScreenAction,
  type Screens,
  type DesktopReply,
  type DesktopWatchAction,
  type DesktopWatchResponse,
  type DesktopBoard,
  type DesktopDecision,
  type BrowserForAgents,
  COMPUTER_USE_RPC_METHODS,
  ComputerUseRpcGroup,
  type ComputerUseSettingsInput,
  type ComputerUseStateSnapshot,
} from "@t3tools/computer-use-contracts/rpc";
import type { EnvironmentId, MessageId } from "@t3tools/contracts/baseSchemas";
import type * as Effect from "effect/Effect";

import {
  requestExperimentalFeatureRpc,
  type ExperimentalFeatureRpcClient,
} from "../../../../apps/web/src/extensionApi.ts";

export interface ComputerUseWebRpcClient {
  readonly screen: (action: ScreenAction) => Promise<Screens>;
  readonly desktopWatch: (action: DesktopWatchAction) => Promise<DesktopWatchResponse>;
  readonly localSuggestion: (
    input: LocalSuggestion,
  ) => Promise<{ answer: string; tokens: number | null }>;
  readonly desktopReply: (thread: string, messageId: MessageId) => Promise<DesktopReply>;
  readonly desktopBoard: (cursor?: string) => Promise<DesktopBoard>;
  readonly desktopDecide: (decision: DesktopDecision) => Promise<DesktopBoard>;
  readonly stopComputerUse: () => Promise<ComputerUseStateSnapshot>;
  readonly snapshot: () => Promise<ComputerUseStateSnapshot>;
  readonly openBrowser: (url?: string) => Promise<ComputerUseStateSnapshot>;
  readonly closeBrowser: () => Promise<ComputerUseStateSnapshot>;
  readonly clearBrowserProfile: () => Promise<ComputerUseStateSnapshot>;
  readonly updateBrowserSettings: (input: {
    readonly browserForAgents: BrowserForAgents;
  }) => Promise<ComputerUseStateSnapshot>;
  readonly doctorComputerUse: () => Promise<ComputerUseStateSnapshot>;
  readonly updateComputerUseSettings: (
    settings: ComputerUseSettingsInput,
  ) => Promise<ComputerUseStateSnapshot>;
}

/** The browser and computer-use settings methods of one environment's server. */
export function createComputerUseWebRpcClient(
  environmentId: EnvironmentId,
): ComputerUseWebRpcClient {
  const request = <A, E>(
    execute: (
      client: ExperimentalFeatureRpcClient<typeof ComputerUseRpcGroup>,
    ) => Effect.Effect<A, E>,
  ) => requestExperimentalFeatureRpc(environmentId, ComputerUseRpcGroup, execute);
  return {
    screen: (action) => request((client) => client[COMPUTER_USE_RPC_METHODS.screen]({ action })),
    desktopWatch: (action) =>
      request((client) => client[COMPUTER_USE_RPC_METHODS.desktopWatch]({ action })),
    localSuggestion: (input) =>
      request((client) => client[COMPUTER_USE_RPC_METHODS.localSuggestion](input)),
    desktopReply: (thread, messageId) =>
      request((client) => client[COMPUTER_USE_RPC_METHODS.desktopReply]({ thread, messageId })),
    desktopBoard: (cursor) =>
      request((client) => client[COMPUTER_USE_RPC_METHODS.desktopBoard](cursor ? { cursor } : {})),
    desktopDecide: (decision) =>
      request((client) => client[COMPUTER_USE_RPC_METHODS.desktopDecide]({ decision })),
    stopComputerUse: () =>
      request((client) => client[COMPUTER_USE_RPC_METHODS.stopComputerUse]({})),
    snapshot: () => request((client) => client[COMPUTER_USE_RPC_METHODS.snapshot]({})),
    openBrowser: (url) =>
      request((client) => client[COMPUTER_USE_RPC_METHODS.openBrowser](url ? { url } : {})),
    closeBrowser: () => request((client) => client[COMPUTER_USE_RPC_METHODS.closeBrowser]({})),
    clearBrowserProfile: () =>
      request((client) => client[COMPUTER_USE_RPC_METHODS.clearBrowserProfile]({})),
    // An older server reads only `alwaysUseChrome`.
    updateBrowserSettings: ({ browserForAgents }) =>
      request((client) =>
        client[COMPUTER_USE_RPC_METHODS.updateBrowserSettings]({
          browserForAgents,
          alwaysUseChrome: browserForAgents === "chrome",
        }),
      ),
    doctorComputerUse: () =>
      request((client) => client[COMPUTER_USE_RPC_METHODS.doctorComputerUse]({})),
    updateComputerUseSettings: (settings) =>
      request((client) => client[COMPUTER_USE_RPC_METHODS.updateComputerUseSettings]({ settings })),
  };
}
