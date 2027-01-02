import { existsSync } from "node:fs";
import type { ComputerUseSettings } from "@t3tools/computer-use-contracts/settings";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { OPEN_SKYDIVE_URL } from "./OpenSkydive.ts";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { assertCoordinateClickSupported } from "./ComputerUseBackendArgs.ts";

// The SDK's POSIX allowlist omits the display and accessibility bus. A
// healthy CLI can otherwise silently fail to find any window via MCP.
// Do not forward the server's environment (provider keys, credentials).
export function linuxDesktopSession(binaryPath: string): Record<string, string> {
  const values: Record<string, string> = {};
  if (process.platform !== "linux") return values;
  for (const key of [
    "DISPLAY",
    "XAUTHORITY",
    "WAYLAND_DISPLAY",
    "XDG_RUNTIME_DIR",
    "XDG_SESSION_TYPE",
    "DBUS_SESSION_BUS_ADDRESS",
    "AT_SPI_BUS_ADDRESS",
    "GI_TYPELIB_PATH",
    "GDK_BACKEND",
    "LANG",
    "LC_CTYPE",
  ]) {
    const value = process.env[key];
    if (value && !value.startsWith("()")) values[key] = value;
  }
  // The bundled Linux executor runs python3 with PyGObject. Login shells
  // frequently prepend a project Python which cannot import distro packages.
  if (
    binaryPath.endsWith("/open-computer-use") &&
    existsSync("/usr/bin/python3") &&
    (existsSync("/etc/arch-release") || existsSync("/usr/lib/python3/dist-packages/gi/__init__.py"))
  ) {
    values.PATH = [
      "/usr/bin",
      ...(process.env.PATH ?? "").split(":").filter((dir) => dir && dir !== "/usr/bin"),
    ].join(":");
  }
  return values;
}

interface McpTool {
  readonly name: string;
  readonly description?: string;
  readonly inputSchema?: unknown;
}

export type McpToolContent =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "image"; readonly data: string; readonly mimeType?: string }
  | Record<string, unknown>;

export interface McpToolCallResult {
  readonly content?: ReadonlyArray<McpToolContent>;
  readonly isError?: boolean;
  readonly [key: string]: unknown;
}

export interface ComputerUseDoctorCommandResult {
  readonly exitCode?: number;
  readonly stdout: string;
  readonly stderr: string;
}

export type ComputerUseDoctorRunner = (
  settings: ComputerUseSettings,
) => Promise<ComputerUseDoctorCommandResult>;

export class McpComputerUseClient {
  private readonly doctorRunner: ComputerUseDoctorRunner;
  private client: Client | null = null;
  private transport: StdioClientTransport | StreamableHTTPClientTransport | null = null;
  private epoch = 0;
  private pending: Client | null = null;
  private starting: Promise<void> | null = null;
  private cachedTools: ReadonlyArray<McpTool> | null = null;
  private lastCommandKey = "";

  private readonly virtual: Record<string, string>|undefined;
  constructor(options?: {
    readonly doctorRunner?: ComputerUseDoctorRunner;
    readonly virtual?: Record<string, string>;
  }) {
    this.virtual = options?.virtual;
    this.doctorRunner =
      options?.doctorRunner ??
      (async () => ({
        exitCode: 1,
        stdout: "",
        stderr: "Computer-use doctor runner is unavailable.",
      }));
  }

  async start(settings: ComputerUseSettings): Promise<void> {
    const sky = settings.engine === "openskydive";
    const commandKey = sky
      ? OPEN_SKYDIVE_URL
      : JSON.stringify([settings.binaryPath, settings.mcpArgs]);
    if (this.client && this.lastCommandKey === commandKey) {
      return;
    }
    if (this.starting) {
      await this.starting;
      if (this.lastCommandKey !== commandKey)
        throw new Error("Desktop executor changed. Read the app again.");
      return;
    }

    const epoch = ++this.epoch;
    const starting = (async () => {
      await this.closeConnections();
      if (this.epoch !== epoch) throw new Error("Desktop connection cancelled.");
      const client = new Client({
        name: "upcomputer-computer-use",
        version: "0.0.0",
      });
      this.pending = client;
      const token = sky ? process.env.ALEPH_OPENSKYDIVE_TOKEN?.trim() : undefined;
      const transport = sky
        ? new StreamableHTTPClientTransport(new URL(OPEN_SKYDIVE_URL), {
            requestInit: {
              redirect: "error",
              ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
            },
            // No configurable URL or redirects, including the optional event stream.
            // Never forward the host's credential or desktop content to another endpoint.
            fetch: async (target, init) => {
              const href = typeof target === "string" ? target : target.href;
              if (href !== OPEN_SKYDIVE_URL)
                throw new Error("Only the local OpenSkydive service is allowed.");
              return fetch(target, { ...init, redirect: "error" });
            },
          })
        : new StdioClientTransport({
            command: settings.binaryPath,
            args: [...settings.mcpArgs],
            env: this.virtual ?? linuxDesktopSession(settings.binaryPath),
          });
      try {
        await client.connect(transport, sky ? { timeout: 6500 } : undefined);
        if (this.epoch !== epoch) throw new Error("Desktop connection cancelled.");
      } catch (error) {
        await maybeClose(client);
        await maybeClose(transport);
        if (sky)
          throw new Error(
            "OpenSkydive did not connect. Start its local service on port 18790 and check the app token on this computer.",
          );
        throw error;
      } finally {
        if (this.pending === client) this.pending = null;
      }
      // If the sidecar exits or crashes, forget it so the next call starts a
      // fresh one instead of failing on the dead connection until a manual
      // restart. The failed call itself is not retried: it may already have
      // clicked or typed.
      client.onclose = () => {
        if (this.client !== client) return;
        this.client = null;
        this.transport = null;
        this.cachedTools = null;
        this.lastCommandKey = "";
      };
      this.client = client;
      this.transport = transport;
      this.cachedTools = null;
      this.lastCommandKey = commandKey;
    })().finally(() => {
      if (this.epoch === epoch) this.starting = null;
    });
    this.starting = starting;
    return starting;
  }

  async stop(): Promise<void> {
    this.epoch++;
    this.starting = null;
    await this.closeConnections();
  }

  private async closeConnections(): Promise<void> {
    const pending = this.pending;
    this.pending = null;
    const client = this.client;
    const transport = this.transport;
    this.client = null;
    this.transport = null;
    this.cachedTools = null;
    this.lastCommandKey = "";

    await Promise.all([maybeClose(pending), maybeClose(client)]);
    await maybeClose(transport);
  }

  async restart(settings: ComputerUseSettings): Promise<void> {
    await this.stop();
    await this.start(settings);
  }

  async listTools(settings: ComputerUseSettings, options?: { readonly refresh?: boolean }) {
    await this.start(settings);
    if (this.cachedTools && !options?.refresh) {
      return this.cachedTools;
    }

    const client = this.requireClient();
    const response = await client.listTools(undefined, { timeout: 8000 });
    if (this.client !== client) throw new Error("Desktop link was closed.");
    const tools = Array.isArray(response.tools) ? (response.tools as ReadonlyArray<McpTool>) : [];
    this.cachedTools = tools;
    return tools;
  }

  async callTool(input: {
    readonly settings: ComputerUseSettings;
    readonly backendName: string;
    readonly args: Record<string, unknown>;
    readonly signal?: AbortSignal;
  }): Promise<McpToolCallResult> {
    input.signal?.throwIfAborted();
    await this.start(input.settings);
    if (input.backendName === "click" && typeof input.args.click_method === "string") {
      const tools = await this.listTools(input.settings);
      assertCoordinateClickSupported(
        tools.find((tool) => tool.name === "click")?.inputSchema,
        input.args.click_method,
      );
    }
    input.signal?.throwIfAborted();
    const client = this.requireClient();
    try {
      return (await client.callTool(
        {
          name: input.backendName,
          arguments: input.args,
        },
        undefined,
        input.signal ? { signal: input.signal } : undefined,
      )) as McpToolCallResult;
    } catch (error) {
      if (input.settings.engine !== "openskydive" || input.signal?.aborted) throw error;
      // Do not leak protocol payloads or replay a write whose response was lost.
      if (this.client === client) await this.stop();
      throw new Error(
        "OpenSkydive did not return a result. Inspect the app again before any further action.",
      );
    }
  }

  async doctor(settings: ComputerUseSettings): Promise<ComputerUseDoctorCommandResult> {
    return this.doctorRunner(settings);
  }

  private requireClient(): Client {
    if (!this.client) {
      throw new Error("Computer-use MCP client is not running.");
    }
    return this.client;
  }
}

async function maybeClose(target: unknown): Promise<void> {
  const close =
    target && typeof target === "object" && "close" in target ? target.close : undefined;
  if (typeof close !== "function") {
    return;
  }
  await Promise.resolve(close.call(target)).catch(() => undefined);
}
