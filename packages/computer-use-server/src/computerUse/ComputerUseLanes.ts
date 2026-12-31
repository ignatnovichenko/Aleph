import { Lanes } from "./opensky/lanes.js";
import type { ComputerUseToolDefinition } from "./ComputerUseToolDefinitions.ts";

/**
 * A service controls one desktop. Only app-specific observations can overlap.
 * Names are scheduling hints, never authorization. If a name and a bundle ID
 * alias one app, both can read, but neither can overlap a click or typing.
 */
export class ComputerUseLanes {
  private readonly lanes = new Lanes();
  private generation = new AbortController();
  private resets = 0;

  async run<T>(
    tool: Pick<ComputerUseToolDefinition, "mode" | "backendName">,
    app: unknown,
    caller: AbortSignal | undefined,
    perform: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    if (this.resets > 0) throw new Error("Desktop control is restarting or stopping.");
    const signal = caller
      ? AbortSignal.any([this.generation.signal, caller])
      : this.generation.signal;
    const lane =
      tool.mode === "observe" && tool.backendName === "get_app_state" && typeof app === "string"
        ? app.trim().toLowerCase() || null
        : null;
    return this.lanes.run(
      lane,
      () => {
        signal.throwIfAborted();
        return perform(signal);
      },
      { signal },
    );
  }

  // Invalidate queued work immediately. Closing the helper does not wait behind
  // a stuck tool call. Never retry a gesture already sent to the desktop.
  async reset<T>(operation: () => Promise<T>): Promise<T> {
    this.resets++;
    this.generation.abort();
    try {
      return await operation();
    } finally {
      if (--this.resets === 0) this.generation = new AbortController();
    }
  }
}
