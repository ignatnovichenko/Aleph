import { TextGenerationError } from "@t3tools/contracts/git";
import type * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
} from "@t3tools/provider-core/server/driver";
import { ProviderDriverError } from "@t3tools/provider-core/server/errors";
import {
  mergeProviderInstanceEnvironment,
  withVendorCliInstallPath,
} from "@t3tools/provider-core/server/instanceEnvironment";
import { withInstanceIdentity } from "@t3tools/provider-core/server/instanceIdentity";
import { makeManualOnlyProviderMaintenanceCapabilities } from "@t3tools/provider-core/server/maintenanceResolver";
import { makeManagedServerProvider } from "@t3tools/provider-core/server/managedProvider";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import {
  haveProviderSnapshotSettingsChanged,
  makeProviderSnapshotSettingsSource,
  type ProviderSnapshotSettings,
} from "@t3tools/provider-core/server/snapshotSettings";
import type { ProviderTextGeneration } from "@t3tools/provider-core/server/textGeneration";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { CLOUD_DRIVER, CodexCloudSettings } from "../settings.ts";
import { makeCloudAdapter } from "./adapter.ts";
import { cloudSnapshot } from "./status.ts";

export type CodexCloudDriverEnv =
  | ProviderHost.ProviderHost
  | ChildProcessSpawner.ChildProcessSpawner
  | FileSystem.FileSystem;

const unsupported = (operation: string) =>
  Effect.fail(
    new TextGenerationError({
      operation,
      detail: "Codex Cloud only runs explicit conversation turns.",
    }),
  );
const textGeneration: ProviderTextGeneration = {
  generateCommitMessage: () => unsupported("generateCommitMessage"),
  generatePrContent: () => unsupported("generatePrContent"),
  generateBranchName: () => unsupported("generateBranchName"),
  generateThreadTitle: () => unsupported("generateThreadTitle"),
  generateReviewGuide: () => unsupported("generateReviewGuide"),
  generateTranscriptionPostProcessing: () => unsupported("generateTranscriptionPostProcessing"),
};

const decode = Schema.decodeSync(CodexCloudSettings);
export const CodexCloudDriver: ProviderDriver<CodexCloudSettings, CodexCloudDriverEnv> = {
  driverKind: CLOUD_DRIVER,
  metadata: { displayName: "Codex Cloud", supportsMultipleInstances: true },
  configSchema: CodexCloudSettings,
  defaultConfig: () => decode({}),
  create: Effect.fn("CodexCloudDriver.create")(function* ({
    instanceId,
    displayName,
    accentColor,
    environment,
    enabled,
    config,
  }) {
    const home = yield* HostProcess.HomeDirectory;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const base = yield* withVendorCliInstallPath(
      yield* mergeProviderInstanceEnvironment(environment, yield* HostProcess.Environment),
    );
    // Only the CLI's ChatGPT sign-in may pay for a Cloud chat. Never pass an inherited API key.
    const env = Object.fromEntries(
      Object.entries(base).filter(
        ([key]) =>
          !/^(?:CODEX_API_KEY|OPENAI_API_KEY|OPENAI_BASE_URL|OPENAI_ORG_ID|OPENAI_PROJECT_ID|CODEX_THREAD_ID|T3CODE_.*)$/i.test(
            key,
          ),
      ),
    );
    if (config.homePath) env.CODEX_HOME = expandHomePath(config.homePath, home);
    const launch = {
      cwd: home,
      env,
      config: { ...config, enabled, binaryPath: expandHomePath(config.binaryPath, home) },
    };
    const continuationIdentity = defaultProviderContinuationIdentity({
      driverKind: CLOUD_DRIVER,
      instanceId,
    });
    const stamp = withInstanceIdentity({
      instanceId,
      driverKind: CLOUD_DRIVER,
      displayName,
      accentColor,
      continuationGroupKey: continuationIdentity.continuationKey,
    });
    const source = yield* makeProviderSnapshotSettingsSource(launch.config);
    const snapshot = yield* makeManagedServerProvider<ProviderSnapshotSettings<CodexCloudSettings>>(
      {
        resolveMaintenance: () =>
          Effect.succeed(
            makeManualOnlyProviderMaintenanceCapabilities({
              provider: CLOUD_DRIVER,
              packageName: null,
            }),
          ),
        getSettings: source.getSettings,
        streamSettings: source.streamSettings,
        haveSettingsChanged: haveProviderSnapshotSettingsChanged,
        initialSnapshot: () =>
          cloudSnapshot(launch, true).pipe(
            Effect.map(stamp),
            Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          ),
        checkProvider: cloudSnapshot(launch).pipe(
          Effect.map(stamp),
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        ),
      },
    ).pipe(
      Effect.mapError(
        (cause) =>
          new ProviderDriverError({
            driver: CLOUD_DRIVER,
            instanceId,
            detail: "Could not check Codex Cloud.",
            cause,
          }),
      ),
    );
    return {
      instanceId,
      driverKind: CLOUD_DRIVER,
      continuationIdentity,
      displayName,
      accentColor,
      enabled,
      snapshot,
      orchestrationAdapter: yield* makeCloudAdapter(instanceId, launch),
      textGeneration,
    };
  }),
};
