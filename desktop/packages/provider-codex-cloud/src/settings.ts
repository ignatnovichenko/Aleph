import { TrimmedString } from "@t3tools/contracts/baseSchemas";
import { CODEX_CLOUD_MANAGED_MODEL, ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { makeBinaryPathSetting, makeProviderSettingsSchema } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const CLOUD_DRIVER = ProviderDriverKind.make("codex-cloud");
export const CLOUD_MODEL = CODEX_CLOUD_MANAGED_MODEL;

// Only a native UUID is safe to pass to resume. Never substitute --last or a human title.
export function isCloudThreadId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
}

export const CodexCloudSettings = makeProviderSettingsSchema(
  {
    enabled: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(false)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    cloudEnvironmentId: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Cloud environment ID",
        description:
          "Optional saved Codex Cloud environment for new chats. Existing chats keep their environment.",
        providerSettingsForm: { placeholder: "Automatic", clearWhenEmpty: "omit" },
      }),
    ),
    binaryPath: makeBinaryPathSetting("codex").pipe(
      Schema.annotateKey({
        title: "Binary path",
        description: "Path to the Codex binary used by this instance.",
        providerSettingsForm: { placeholder: "codex", clearWhenEmpty: "omit" },
      }),
    ),
    homePath: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "CODEX_HOME path",
        description: "Use the same Codex home as your ChatGPT sign-in.",
        providerSettingsForm: { placeholder: "~/.codex", clearWhenEmpty: "omit" },
      }),
    ),
  },
  { order: ["cloudEnvironmentId", "binaryPath", "homePath"] },
);
export type CodexCloudSettings = typeof CodexCloudSettings.Type;
