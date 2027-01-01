import type { ServerProviderStatusReason } from "@t3tools/contracts/server";
import {
  buildServerProvider,
  isCommandMissingCause,
  parseCliVersionResult,
  providerProbeEnvironment,
  spawnAndCollect,
  type ProviderProbeResult,
} from "@t3tools/provider-core/server/snapshotProbe";
import { createModelCapabilities } from "@t3tools/shared/model";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";

import { CLOUD_MODEL, type CodexCloudSettings } from "../settings.ts";

export interface CloudLaunch {
  readonly config: CodexCloudSettings;
  readonly env: NodeJS.ProcessEnv;
  readonly cwd: string;
}

export const hasCloudFlag = (help: string) => /^\s*--cloud(?:\s|$)/m.test(help);
export const hasChatGPTLogin = (code: number, output: string) =>
  code === 0 && /^\s*Logged in using ChatGPT\s*$/im.test(output);

export const validEnvironment = (id: string) =>
  id === "" || /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,255}$/.test(id);

type Probe = ProviderProbeResult & { reason?: ServerProviderStatusReason };

const check = Effect.fn("CodexCloud.probe")(function* (launch: CloudLaunch) {
  const { binaryPath, cloudEnvironmentId } = launch.config;
  const env = providerProbeEnvironment(launch.env);
  const run = Effect.fn("CodexCloud.checkCli")(function* (args: string[]) {
    const cmd = yield* resolveSpawnCommand(binaryPath, args, { env });
    return yield* spawnAndCollect(
      binaryPath,
      ChildProcess.make(cmd.command, cmd.args, {
        env,
        shell: cmd.shell,
        cwd: launch.cwd,
        stdin: "ignore",
        extendEnv: false,
      }),
      { maxStdoutBytes: 128 * 1024 },
    );
  });
  const version = parseCliVersionResult(yield* run(["--version"]));
  const base = { installed: true, version, status: "error", auth: { status: "unknown" } } as const;
  if (!validEnvironment(cloudEnvironmentId))
    return {
      ...base,
      reason: "config_invalid",
      message: "Enter the saved Codex Cloud environment ID, or clear it for automatic selection.",
    } satisfies Probe;
  const help = yield* run(["exec", "--help"]);
  if (help.code !== 0 || !hasCloudFlag(help.stdout)) {
    return {
      ...base,
      reason: "version_unsupported",
      message: "Update Codex CLI to a version with codex exec --cloud (tested with 0.180.0).",
    } satisfies Probe;
  }
  const login = yield* run(["login", "status"]);
  if (!hasChatGPTLogin(login.code, login.stderr + "\n" + login.stdout))
    return {
      ...base,
      auth: { status: "unauthenticated" },
      reason: "auth",
      message: "Run codex login on this computer and sign in with ChatGPT for Codex Cloud.",
    } satisfies Probe;
  return {
    ...base,
    status: "ready",
    auth: { status: "authenticated", type: "chatgpt", label: "ChatGPT" },
  } satisfies Probe;
});

export const checkCloudCli = (launch: CloudLaunch) =>
  check(launch).pipe(
    Effect.timeout("12 seconds"),
    Effect.catch((error) => {
      const missing = isCommandMissingCause(error);
      return Effect.succeed<Probe>({
        installed: !missing,
        version: null,
        status: "error",
        auth: { status: "unknown" },
        message: missing
          ? "Install Codex CLI on this computer and sign in with ChatGPT."
          : "Could not check Codex CLI. Verify the binary path and refresh.",
      });
    }),
  );

export const cloudSnapshot = Effect.fn("CodexCloud.snapshot")(function* (
  launch: CloudLaunch,
  pending = false,
) {
  const enabled = launch.config.enabled;
  const probe: Probe =
    enabled && !pending
      ? yield* checkCloudCli(launch)
      : { installed: false, version: null, status: "warning", auth: { status: "unknown" } };
  return {
    ...buildServerProvider({
      presentation: {
        displayName: "Codex Cloud",
        showInteractionModeToggle: false,
        reportsContextWindow: false,
        supportsConversationRollback: false,
        // A managed VM owns its permissions. A lower local ceiling cannot be guaranteed there.
        supportedRuntimeModes: ["full-access"],
      },
      enabled,
      probe,
      checkedAt: DateTime.formatIso(yield* DateTime.now),
      statusPending: enabled && pending,
      ...(probe.reason ? { statusReason: probe.reason } : {}),
      models: [
        {
          slug: CLOUD_MODEL,
          name: "Codex Cloud",
          isCustom: false,
          isDefault: true,
          supportsTextGeneration: false,
          capabilities: createModelCapabilities({ optionDescriptors: [] }),
        },
      ],
    }),
    supportsTextGeneration: false,
  };
});
