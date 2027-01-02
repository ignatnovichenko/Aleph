import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import {
  COMPUTER_USE_RPC_METHODS,
  COMPUTER_USE_RPC_NAMESPACE,
  ComputerUseRpcError,
  ComputerUseRpcGroup,
  type ComputerUseSettingsInput,
  type ComputerUseStateSnapshot,
} from "@t3tools/computer-use-contracts/rpc";
import * as Effect from "effect/Effect";

import { ServerConfig } from "../../../../apps/server/src/config.ts";
import { defineNamespacedRpcContribution } from "../../../../apps/server/src/extensionApi.ts";
import {
  BrowserAutomationService,
  type BrowserAutomationServiceShape,
} from "../browser/BrowserAutomationService.ts";
import {
  browserUseSettingsSection,
  readBrowserUseSettings,
} from "../browser/BrowserUseSettings.ts";
import {
  ComputerUseService,
  type ComputerUseServiceShape,
} from "../computerUse/ComputerUseService.ts";
import { desktopWatchAction } from "./DesktopWatchRpc.ts";
import { startDesktopAssignment, desktopReply } from "./DesktopAssignment.ts";
import { localSuggestion } from "./LocalSuggestion.ts";
import { desktopPocket } from "./DesktopPocket.ts";
import { updateSettingsSection } from "../settings/ComputerUseSettingsFile.ts";

interface RuntimeServices {
  readonly browser: BrowserAutomationServiceShape;
  readonly computerUse: ComputerUseServiceShape;
  readonly settingsPath: string;
}

const runtimeServices = Effect.gen(function* () {
  return {
    browser: yield* BrowserAutomationService,
    computerUse: yield* ComputerUseService,
    settingsPath: (yield* ServerConfig).settingsPath,
  } satisfies RuntimeServices;
});

function messageFromDoctor(stdout: string, stderr: string): string | undefined {
  const message = [stdout.trim(), stderr.trim()].filter(Boolean).join("\n").slice(0, 2_000);
  return message || undefined;
}

async function snapshotFor(services: RuntimeServices): Promise<ComputerUseStateSnapshot> {
  const [browser, browserUse, computerUse] = await Promise.all([
    services.browser.snapshot(),
    readBrowserUseSettings(services.settingsPath),
    services.computerUse.snapshot(),
  ]);
  return {
    browser: {
      status: browser.status,
      alwaysUseChrome: browserUse.browserForAgents === "chrome",
      browserForAgents: browserUse.browserForAgents,
      profilePath: browser.profilePath,
      installed: browser.installed,
      ...(browser.launchError ? { launchError: browser.launchError } : {}),
      ...(browser.browserName ? { browserName: browser.browserName } : {}),
      ...(browser.currentUrl ? { currentUrl: browser.currentUrl } : {}),
      ...(browser.currentTitle ? { currentTitle: browser.currentTitle } : {}),
    },
    computerUse: {
      status: computerUse.status,
      managed: computerUse.settings.engine !== "openskydive",
      command: computerUse.command,
      args: computerUse.args,
      mode: computerUse.settings.mode,
      actionApproval: computerUse.settings.requireActionApproval,
      settings: computerUse.settings,
      tools: computerUse.tools,
      missingRequiredTools: computerUse.missingRequiredTools,
      ...(computerUse.lastError ? { lastError: computerUse.lastError } : {}),
      ...(computerUse.doctor
        ? {
            doctorStatus: computerUse.doctor.status,
            checkedAt: computerUse.doctor.checkedAt,
            ...(messageFromDoctor(computerUse.doctor.stdout, computerUse.doctor.stderr)
              ? {
                  doctorMessage: messageFromDoctor(
                    computerUse.doctor.stdout,
                    computerUse.doctor.stderr,
                  ),
                }
              : {}),
          }
        : {}),
    },
  };
}

function normalizeComputerUseSettings(
  settings: ComputerUseSettingsInput,
): ComputerUseSettingsInput {
  const binaryPath = settings.binaryPath.trim();
  if (!binaryPath) throw new Error("Computer Use backend command is required.");
  return {
    ...settings,
    binaryPath,
    mcpArgs: settings.mcpArgs.map((arg) => arg.trim()).filter(Boolean),
    allowedApps: [...new Set(settings.allowedApps.map((app) => app.trim()).filter(Boolean))],
  };
}

const rpcError = (cause: unknown) =>
  new ComputerUseRpcError({
    message: cause instanceof Error ? cause.message : String(cause),
  });

// The RPCs return a typed, redacted error. Upstream causes can contain page text,
// credentials and local filenames, so never serialize or log them here.
const pocketFailure = new ComputerUseRpcError({
  message: "Check the computer and the current request.",
});
const suggestionFailure = new ComputerUseRpcError({
  message: "Isolated suggestion unavailable. Check the selected Codex provider and project.",
});
const toReply = <A, E, R>(operation: Effect.Effect<A, E, R>, redact?: ComputerUseRpcError) =>
  operation.pipe(Effect.mapError(redact ? () => redact : rpcError));

const runtimeAction = Effect.fn("ComputerUseRpc.runtimeAction")(function* (
  action: (services: RuntimeServices) => Promise<unknown>,
) {
  const services = yield* runtimeServices;
  yield* Effect.tryPromise({ try: () => action(services), catch: rpcError });
  return yield* Effect.tryPromise({ try: () => snapshotFor(services), catch: rpcError });
});

export const COMPUTER_USE_RPC_CONTRIBUTION = defineNamespacedRpcContribution({
  id: "computer-use-rpc-v1",
  ownerId: "upcomputer.computer-use",
  version: 1,
  namespace: COMPUTER_USE_RPC_NAMESPACE,
  group: ComputerUseRpcGroup,
  // Reading the state is a read; everything that starts, stops or saves operates.
  requiredScopes: {
    [COMPUTER_USE_RPC_METHODS.desktopPocket]: AuthOrchestrationOperateScope,
    [COMPUTER_USE_RPC_METHODS.snapshot]: AuthOrchestrationReadScope,
    [COMPUTER_USE_RPC_METHODS.localSuggestion]: AuthOrchestrationOperateScope,
    [COMPUTER_USE_RPC_METHODS.desktopReply]: AuthOrchestrationOperateScope,
    [COMPUTER_USE_RPC_METHODS.desktopBoard]: AuthOrchestrationOperateScope,
    [COMPUTER_USE_RPC_METHODS.desktopDecide]: AuthOrchestrationOperateScope,
    [COMPUTER_USE_RPC_METHODS.screen]: AuthOrchestrationOperateScope,
    [COMPUTER_USE_RPC_METHODS.desktopWatch]: AuthOrchestrationOperateScope,
    [COMPUTER_USE_RPC_METHODS.openBrowser]: AuthOrchestrationOperateScope,
    [COMPUTER_USE_RPC_METHODS.closeBrowser]: AuthOrchestrationOperateScope,
    [COMPUTER_USE_RPC_METHODS.clearBrowserProfile]: AuthOrchestrationOperateScope,
    [COMPUTER_USE_RPC_METHODS.updateBrowserSettings]: AuthOrchestrationOperateScope,
    [COMPUTER_USE_RPC_METHODS.startComputerUse]: AuthOrchestrationOperateScope,
    [COMPUTER_USE_RPC_METHODS.stopComputerUse]: AuthOrchestrationOperateScope,
    [COMPUTER_USE_RPC_METHODS.doctorComputerUse]: AuthOrchestrationOperateScope,
    [COMPUTER_USE_RPC_METHODS.refreshComputerUseTools]: AuthOrchestrationOperateScope,
    [COMPUTER_USE_RPC_METHODS.updateComputerUseSettings]: AuthOrchestrationOperateScope,
  },
  handlers: ({ currentSessionId }) =>
    ComputerUseRpcGroup.toLayer(
      ComputerUseRpcGroup.of({
        [COMPUTER_USE_RPC_METHODS.desktopPocket]: Effect.fn("ComputerUseRpc.desktopPocket")(
          function* ({
            sessionId,
            action,
          }: {
            sessionId: string;
            action: Parameters<typeof desktopPocket>[2];
          }) {
            if (currentSessionId !== sessionId)
              return yield* new ComputerUseRpcError({ message: "The session changed." });
            const { computerUse, settingsPath } = yield* runtimeServices;
            return yield* toReply(desktopPocket(computerUse, settingsPath, action), pocketFailure);
          },
        ),
        [COMPUTER_USE_RPC_METHODS.snapshot]: () => runtimeAction(async () => undefined),
        [COMPUTER_USE_RPC_METHODS.localSuggestion]: (input) =>
          toReply(localSuggestion(input), suggestionFailure),
        [COMPUTER_USE_RPC_METHODS.desktopReply]: (input) =>
          Effect.flatMap(ComputerUseService, (svc) => toReply(desktopReply(svc, input))),
        [COMPUTER_USE_RPC_METHODS.desktopBoard]: Effect.fn("ComputerUseRpc.desktopBoard")(
          function* ({ cursor }: { cursor?: string | undefined }) {
            const { computerUse } = yield* runtimeServices;
            return yield* Effect.tryPromise({
              try: (signal) => computerUse.desktopBoard!(cursor, signal),
              catch: rpcError,
            });
          },
        ),
        [COMPUTER_USE_RPC_METHODS.screen]: ({ action }) =>
          Effect.flatMap(ComputerUseService, (svc) =>
            Effect.tryPromise({
              try: () => svc.screen!(action),
              catch: rpcError,
            }),
          ),
        [COMPUTER_USE_RPC_METHODS.desktopWatch]: Effect.fn("ComputerUseRpc.desktopWatch")(
          function* ({ action }: { action: Parameters<typeof desktopWatchAction>[1] }) {
            const { computerUse } = yield* runtimeServices;
            return yield* toReply(desktopWatchAction(computerUse, action));
          },
        ),
        [COMPUTER_USE_RPC_METHODS.desktopDecide]: Effect.fn("ComputerUseRpc.desktopDecide")(
          function* ({
            decision,
          }: {
            decision: Parameters<NonNullable<ComputerUseServiceShape["desktopDecide"]>>[0];
          }) {
            const { computerUse, settingsPath } = yield* runtimeServices;
            if (decision.kind === "start")
              return yield* toReply(startDesktopAssignment(computerUse, decision, settingsPath));
            return yield* Effect.tryPromise({
              try: () => computerUse.desktopDecide!(decision),
              catch: rpcError,
            });
          },
        ),
        [COMPUTER_USE_RPC_METHODS.openBrowser]: ({ url }) =>
          runtimeAction((services) =>
            services.browser.openLoginWindow(url === undefined ? {} : { url }),
          ),
        [COMPUTER_USE_RPC_METHODS.closeBrowser]: () =>
          runtimeAction((services) => services.browser.closeBrowser()),
        [COMPUTER_USE_RPC_METHODS.clearBrowserProfile]: () =>
          runtimeAction((services) => services.browser.clearProfileData()),
        [COMPUTER_USE_RPC_METHODS.updateBrowserSettings]: ({ alwaysUseChrome, browserForAgents }) =>
          runtimeAction(async (services) => {
            const choice = browserForAgents ?? (alwaysUseChrome ? "chrome" : "builtin");
            await updateSettingsSection(
              services.settingsPath,
              "browser",
              browserUseSettingsSection(choice),
            );
          }),
        [COMPUTER_USE_RPC_METHODS.startComputerUse]: () =>
          runtimeAction((services) => services.computerUse.restart()),
        [COMPUTER_USE_RPC_METHODS.stopComputerUse]: () =>
          runtimeAction((services) => services.computerUse.stop()),
        [COMPUTER_USE_RPC_METHODS.doctorComputerUse]: () =>
          runtimeAction((services) => services.computerUse.doctor()),
        [COMPUTER_USE_RPC_METHODS.refreshComputerUseTools]: () =>
          runtimeAction((services) => services.computerUse.refreshTools()),
        [COMPUTER_USE_RPC_METHODS.updateComputerUseSettings]: ({ settings }) =>
          runtimeAction(async (services) => {
            const normalizedSettings = normalizeComputerUseSettings(settings);
            await updateSettingsSection(services.settingsPath, "computerUse", normalizedSettings);
            // Revoke pending and cached interactions on every policy change.
            await services.computerUse.stop();
            if (!normalizedSettings.enabled) services.computerUse.watches?.pause();
          }),
      }),
    ),
});
