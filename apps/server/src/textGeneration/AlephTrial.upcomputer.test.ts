import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { expect } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { CodexSettings } from "@t3tools/contracts/settings";
import { writeFakeCli } from "@t3tools/provider-testing/fakeCli";
import { createModelSelection } from "@t3tools/shared/model";
import * as ServerConfig from "../config.ts";
import { makeCodexTextGeneration, readTrialUsage } from "./CodexTextGeneration.ts";

const testLayer = ServerConfig.ServerConfig.layerTest(process.cwd(), {
  prefix: "aleph-copy-review-",
}).pipe(Layer.provideMerge(NodeServices.layer));
const config = Schema.decodeSync(CodexSettings);
const selection = createModelSelection(ProviderInstanceId.make("codex"), "gpt-5.4-mini");
it.layer(testLayer)("Isolated Codex trials", (test) => {
  test.effect(
    "pins the model, disables tools, and bills actual usage from the CLI protocol only",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const directory = yield* fs.makeTempDirectoryScoped();
        const cwd = yield* fs.makeTempDirectoryScoped();
        const binaryPath = writeFakeCli({
          name: "codex",
          directory,
          source: `
      import * as NodeFS from "node:fs";
      const flags=process.argv.slice(2);
      if(flags.includes("mcp")) {console.log('[{"name":"untrusted","enabled":true}]');process.exit(0);}
      const required=["exec","--ephemeral","--ignore-user-config","--ignore-rules","--json","features.apps=false","--strict-config","features.shell_tool=false","features.view_image=false","features.goals=false","features.unified_exec=false","features.plugins=false","features.hooks=false","features.multi_agent=false","read-only","mcp_servers.untrusted.enabled=false","gpt-5.4-mini"];
      if(!required.every(flag=>flags.includes(flag))||flags.includes("--image")||flags.includes("features.codex_hooks=false")||flags.includes("features.connectors=false"))process.exit(2);
      if(!flags.includes('mcp_servers={"untrusted"={enabled=false,command="/dev/null"}}'))process.exit(4);
      let body="";
      for await(const chunk of process.stdin)body+=chunk;
      if(!body.includes("Owner excerpt") || NodeFS.readdirSync(".").length)process.exit(3);
      NodeFS.writeFileSync(flags[flags.indexOf("--output-last-message")+1],'{"answer":"Private draft"}');
      console.log('{"type":"item.completed","item":{"type":"agent_message"}}');
      console.log('{"type":"turn.completed","usage":{"input_tokens":11,"output_tokens":5,"cached_input_tokens":9}}');
    `,
        });
        const service = yield* makeCodexTextGeneration(
          config({ binaryPath }),
          undefined,
          Effect.succeed({
            version: "0.170.0",
            models: [
              {
                slug: selection.model,
                name: selection.model,
                isCustom: false,
                isDefault: true,
                capabilities: null,
              },
            ],
          }),
        );
        const input = {
          projectId: ProjectId.make("lab"),
          modelSelection: selection,
          cwd,
          text: "Owner excerpt",
        };
        expect(yield* service.generateWorkspaceTrial!(input)).toEqual({
          answer: "Private draft",
          tokens: 16,
        });
        const other = {
          ...input,
          modelSelection: createModelSelection(selection.instanceId, "unavailable-model"),
        };
        expect(Exit.isFailure(yield* Effect.exit(service.generateWorkspaceTrial!(other)))).toBe(
          true,
        );
      }).pipe(Effect.scoped),
  );
  test("does not accept an unchecked tool call or a missing completion event", () => {
    expect(
      readTrialUsage(
        '{"type":"item.completed","item":{"type":"command_execution"}}\n{"type":"turn.completed"}',
      ),
    ).toBeNull();
    const metadata =
      '{"type":"item.completed","item":{"type":"error","message":"Model metadata for `gpt-5.4` not found. Defaulting to fallback metadata; this can degrade performance and cause issues."}}';
    expect(
      readTrialUsage(metadata + '\n{"type":"turn.started"}\n{"type":"turn.completed"}'),
    ).toEqual({ tokens: null });
    expect(
      readTrialUsage('{"type":"turn.started"}\n' + metadata + '\n{"type":"turn.completed"}'),
    ).toBeNull();
    expect(readTrialUsage('{"type":"turn.started"}')).toBeNull();
    expect(readTrialUsage('{"type":"turn.completed"}')).toEqual({ tokens: null });
  });
});
