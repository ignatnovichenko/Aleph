import { setTimeout as delay } from "node:timers/promises";
import type { ComputerUseSettings } from "@t3tools/computer-use-contracts/settings";
import type { McpComputerUseClient, McpToolCallResult } from "./McpComputerUseClient.ts";
import { normalizeComputerUseBackendArgs } from "./ComputerUseBackendArgs.ts";

type Fields = Record<string, unknown>;
type Input = {
  readonly settings: ComputerUseSettings;
  readonly signal?: AbortSignal;
  readonly target?: { readonly anchor: string };
  readonly selective?: boolean;
};
type Caller = Pick<McpComputerUseClient, "callTool">;
export function appText(result: McpToolCallResult) {
  return (result.content ?? [])
    .flatMap((item) =>
      item.type === "text" && "text" in item && typeof item.text === "string" ? [item.text] : [],
    )
    .join("\n");
}

function stopped(reason: string): McpToolCallResult {
  return { content: [{ type: "text", text: reason }], isError: true };
}

function isTarget(input: Input, text: string) {
  return !input.target?.anchor || text.includes(input.target.anchor);
}

export async function readNative(client: Caller, input: Input, app: string, pixels: boolean) {
  const result = await client.callTool({
    settings: input.settings,
    backendName: "get_app_state",
    args: { app, ...(input.selective ? { include_ax: true, include_screenshot: pixels } : {}) },
    ...(input.signal ? { signal: input.signal } : {}),
  });
  input.signal?.throwIfAborted();
  const text = appText(result);
  if (result.isError && /No module named ['"]gi['"]|Namespace Atspi not available/.test(text)) {
    throw new Error(
      "Linux accessibility is unavailable. Check Python 3, PyGObject and the AT-SPI 2.0 bindings on this computer.",
    );
  }
  if (result.isError)
    throw new Error(
      "Cannot read the selected application. Open it and check desktop accessibility.",
    );
  if (!isTarget(input, text))
    throw new Error("The selected document is not visible. No window content was shared.");
  return {
    text,
    images: pixels ? (result.content ?? []).filter((item) => item.type === "image") : [],
  };
}

export async function nativeAction(
  client: Caller,
  input: Input,
  app: string,
  backendName: string,
  args: Fields,
): Promise<McpToolCallResult> {
  const result = await client.callTool({
    settings: input.settings,
    backendName,
    args: normalizeComputerUseBackendArgs(backendName, { ...args, app }),
    ...(input.signal ? { signal: input.signal } : {}),
  });
  input.signal?.throwIfAborted();
  // Native tools may attach a new picture even when the caller did not
  // request it. Read it only on an explicit app screenshot.
  const text = appText(result);
  if (input.target && !isTarget(input, text))
    return stopped(
      "The action may have run but the intended document could not be verified. Read it again before continuing.",
    );
  if (!text.trim())
    return stopped("No app state was returned. Inspect the result. Do not retry automatically.");
  return { content: [{ type: "text", text }], isError: result.isError === true };
}

function nativeStep(app: string, step: Fields) {
  if ("click" in step && typeof step.click === "number")
    return { name: "click", args: { app, elementIndex: step.click } };
  if ("type" in step) return { name: "type_text", args: { app, text: step.type } };
  if ("key" in step) return { name: "press_key", args: { app, key: step.key } };
  if ("scroll" in step) {
    const scroll = step.scroll as Fields;
    return {
      name: "scroll",
      args: { app, direction: scroll.direction, elementIndex: scroll.target },
    };
  }
  throw new Error("Unsupported native sequence step.");
}

// Runs the same validated action vocabulary on the bundled cross-platform
// backend. There is no model round trip for status polling or the final check.
export async function nativeSequence(
  client: Caller,
  input: Input,
  app: string,
  steps: Fields[],
  before: string,
  expected: string,
  initial: string,
) {
  const start = Date.now();
  let state = initial;
  let completed = 0;
  let stepIndex = 0;
  const waitFor = async (text: string, ms: number) => {
    const deadline = Date.now() + ms;
    for (;;) {
      input.signal?.throwIfAborted();
      if (state.includes(text)) return true;
      if (Date.now() >= deadline) return false;
      await delay(240, undefined, input.signal ? { signal: input.signal } : undefined);
      state = (await readNative(client, input, app, false)).text;
    }
  };
  try {
    for (const step of steps) {
      input.signal?.throwIfAborted();
      stepIndex++;
      if (step.wait) {
        if (!(await waitFor(String((step.wait as Fields).ax_contains), 3000)))
          throw new Error("The expected label did not appear.");
        continue;
      }
      // Never reuse a pre-navigation accessibility index when the window was
      // replaced. Observe again locally before each subsequent input.
      if (completed > 0) state = (await readNative(client, input, app, false)).text;
      if (!state.includes(before)) throw new Error("The document identifier changed.");
      if (state.includes(expected)) break;
      const { name, args } = nativeStep(app, step);
      const result = await nativeAction(client, input, app, name, args);
      if (result.isError) throw new Error("The application did not acknowledge a step.");
      completed++;
      state = appText(result);
    }
    state = (await readNative(client, input, app, false)).text;
    if (!(await waitFor(expected, 4500)) || !state.includes(before))
      throw new Error("Result unconfirmed in the intended document.");
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            confirmed: true,
            app,
            completed,
            visibleText: state,
            elapsedMs: Date.now() - start,
          }),
        },
      ],
    };
  } catch (error) {
    input.signal?.throwIfAborted();
    return stopped(
      JSON.stringify({
        confirmed: false,
        app,
        completed,
        stepIndex,
        reason: error instanceof Error ? error.message : "Desktop operation interrupted.",
        next: "Some steps may have run. Inspect the document and do not replay this action.",
      }),
    );
  }
}
