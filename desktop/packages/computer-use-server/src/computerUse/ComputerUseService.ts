import {
  COMPUTER_USE_DEFAULT_BINARY_PATH,
  COMPUTER_USE_DEFAULT_MCP_ARGS,
  ComputerUseSettings as ComputerUseSettingsSchema,
  type ComputerUseDoctorResult,
  type ComputerUseSettings,
  type ComputerUseSnapshot,
  type ComputerUseToolSnapshot,
} from "@t3tools/computer-use-contracts/settings";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { registerTurnNote } from "../../../../apps/server/src/extensionApi.ts";
import { ServerConfig } from "../../../../apps/server/src/config.ts";
import { collectUint8StreamText } from "@t3tools/provider-core/server/collectStreamText";
import { readSettingsSections } from "../settings/ComputerUseSettingsFile.ts";
import { evaluateComputerUsePolicy, type ComputerUseInteractionMode } from "./ComputerUsePolicy.ts";
import type {
  DesktopDecision,
  DesktopBoard,
  DesktopSession,
} from "@t3tools/computer-use-contracts/rpc";
import { DesktopWatches } from "./DesktopWatches.ts";
import { DesktopRequests, type DesktopGuard } from "./DesktopRequests.ts";
import type { ScreenAction, Screens } from "@t3tools/computer-use-contracts/rpc";
import { provideEmergencyStop, workPaused } from "../../../../apps/server/src/agentPause.ts";
import { VirtualScreens } from "./VirtualScreens.ts";
import { DesktopActions, OPEN_SKYDIVE_URL, desktopBackendName } from "./OpenSkydive.ts";
import { ComputerUseLanes } from "./ComputerUseLanes.ts";
import { normalizeComputerUseBackendArgs } from "./ComputerUseBackendArgs.ts";
import {
  COMPUTER_USE_TOOLS,
  COMPUTER_USE_TOOL_PREFIX,
  getComputerUseToolDefinition,
} from "./ComputerUseToolDefinitions.ts";
import {
  linuxDesktopSession,
  McpComputerUseClient,
  type McpToolCallResult,
  type McpToolContent,
} from "./McpComputerUseClient.ts";
import { stopComputerUseAppAgent } from "./ComputerUseAppAgent.ts";
import { resolveManagedComputerUseBinaryPath } from "./ManagedComputerUseSidecar.ts";
import { isMacScreenLocked, SCREEN_LOCKED_MESSAGE } from "./MacScreenLock.ts";

const decodeSettings = Schema.decodeUnknownSync(ComputerUseSettingsSchema);
const DOCTOR_TIMEOUT = "20 seconds" as const;
const DOCTOR_MAX_OUTPUT_BYTES = 1024 * 1024;

type ComputerUseContent =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "image"; readonly data: string; readonly mimeType: string };

interface ComputerUseServiceDependencies {
  readonly childProcessSpawner: ChildProcessSpawner.ChildProcessSpawner["Service"];
  readonly stopAppAgent?: (executablePath: string) => Promise<unknown>;
  readonly isScreenLocked?: () => Promise<boolean>;
}

export interface ComputerUseToolResult {
  readonly content: ReadonlyArray<ComputerUseContent>;
  readonly details: Record<string, unknown>;
  readonly isError: boolean;
  readonly persistenceScreenshot?: {
    readonly data: string;
    readonly mimeType: string;
    readonly app?: string;
  };
}

export interface ComputerUseServiceShape {
  readonly watches?: DesktopWatches;
  readonly screen?: (action: ScreenAction) => Promise<Screens>;
  readonly closeScreens?: () => void;
  readonly assignmentNote?: (threadId: string, messageId: string) => string | undefined;
  readonly desktopBoard?: (cursor?: string, signal?: AbortSignal) => Promise<DesktopBoard>;
  readonly finishDesktop?: (thread: string, messageId: string) => void;
  readonly desktopDecide?: (
    decision: DesktopDecision,
    guard?: DesktopGuard,
  ) => Promise<DesktopBoard>;
  readonly snapshot: () => Promise<ComputerUseSnapshot>;
  readonly restart: () => Promise<ComputerUseSnapshot>;
  readonly stop: () => Promise<ComputerUseSnapshot>;
  readonly refreshTools: () => Promise<ComputerUseSnapshot>;
  readonly doctor: () => Promise<ComputerUseDoctorResult>;
  readonly callTool: (input: {
    readonly signal?: AbortSignal;
    readonly actor?: string;
    readonly thread?: string;
    readonly assignmentId?: string;
    readonly subagent?: boolean;
    readonly supervised?: boolean;
    readonly ensureLive?: () => Promise<boolean>;
    readonly toolName: string;
    readonly args: Record<string, unknown>;
    readonly interactionMode?: ComputerUseInteractionMode;
  }) => Promise<ComputerUseToolResult>;
  readonly shouldRequireApproval: (input: {
    readonly toolName: string;
    readonly args: Record<string, unknown>;
    readonly interactionMode?: ComputerUseInteractionMode;
  }) => Promise<{ readonly required: boolean; readonly detail: string }>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeSettings(settings: ComputerUseSettings): ComputerUseSettings {
  return {
    ...settings,
    binaryPath: settings.binaryPath.trim() || COMPUTER_USE_DEFAULT_BINARY_PATH,
    mcpArgs:
      settings.mcpArgs.length > 0
        ? settings.mcpArgs.map((arg) => arg.trim()).filter(Boolean)
        : [...COMPUTER_USE_DEFAULT_MCP_ARGS],
  };
}

function executionSettings(settings: ComputerUseSettings): ComputerUseSettings {
  if (settings.engine === "openskydive")
    return { ...settings, binaryPath: OPEN_SKYDIVE_URL, mcpArgs: [] };
  return {
    ...settings,
    binaryPath: resolveManagedComputerUseBinaryPath({ configuredPath: settings.binaryPath }),
  };
}

async function readComputerUseSettings(settingsPath: string): Promise<ComputerUseSettings> {
  const { computerUse } = await readSettingsSections(settingsPath);
  try {
    return normalizeSettings(decodeSettings(computerUse ?? {}));
  } catch {
    // A partially written or unknown provider configuration must never silently
    // grant full control via the native fallback.
    return normalizeSettings(decodeSettings({ enabled: false, mode: "observe" }));
  }
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function currentIsoTimestamp(): Promise<string> {
  return Effect.runPromise(DateTime.now.pipe(Effect.map(DateTime.formatIso)));
}

async function runComputerUseDoctor(
  settings: ComputerUseSettings,
  dependencies: ComputerUseServiceDependencies,
) {
  const program = Effect.scoped(
    Effect.gen(function* () {
      const child = yield* dependencies.childProcessSpawner.spawn(
        ChildProcess.make(settings.binaryPath, ["doctor"], {
          env: linuxDesktopSession(settings.binaryPath),
          extendEnv: true,
        }),
      );
      const [stdout, stderr, exitCode] = yield* Effect.all(
        [
          collectUint8StreamText({
            stream: child.stdout,
            maxBytes: DOCTOR_MAX_OUTPUT_BYTES,
          }),
          collectUint8StreamText({
            stream: child.stderr,
            maxBytes: DOCTOR_MAX_OUTPUT_BYTES,
          }),
          child.exitCode.pipe(Effect.map(Number)),
        ],
        { concurrency: "unbounded" },
      );
      return {
        ...(exitCode === 0 ? {} : { exitCode }),
        stdout: stdout.text,
        stderr: stderr.text,
      };
    }).pipe(Effect.timeout(DOCTOR_TIMEOUT)),
  );

  return Effect.runPromise(program).catch((error) => ({
    exitCode: 1,
    stdout: "",
    stderr: formatError(error),
  }));
}

function textContent(text: string): ComputerUseContent {
  return { type: "text", text };
}

function stringifyUnknown(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function normalizeMcpContent(
  content: ReadonlyArray<McpToolContent> | undefined,
): ComputerUseContent[] {
  const normalized: ComputerUseContent[] = [];
  for (const item of content ?? []) {
    if (!isRecord(item)) {
      normalized.push(textContent(stringifyUnknown(item)));
      continue;
    }
    if (item.type === "text" && typeof item.text === "string") {
      normalized.push(textContent(item.text));
      continue;
    }
    if (item.type === "image" && typeof item.data === "string") {
      normalized.push({
        type: "image",
        data: item.data,
        mimeType: typeof item.mimeType === "string" ? item.mimeType : "image/png",
      });
      continue;
    }
    normalized.push(textContent(stringifyUnknown(item)));
  }
  return normalized;
}

function resultFromMcp(input: {
  readonly toolName: string;
  readonly backendName: string;
  readonly args: Record<string, unknown>;
  readonly result: McpToolCallResult;
}): ComputerUseToolResult {
  const content = normalizeMcpContent(input.result.content);
  const fallbackContent =
    content.length > 0 ? content : [textContent(stringifyUnknown(input.result))];
  const firstImage = fallbackContent.find(
    (item): item is Extract<ComputerUseContent, { type: "image" }> => item.type === "image",
  );
  return {
    content: fallbackContent,
    details: {
      kind: "computerUse",
      action: input.toolName,
      backendName: input.backendName,
      args: input.args,
    },
    isError: input.result.isError === true,
    ...(firstImage
      ? {
          persistenceScreenshot: {
            data: firstImage.data,
            mimeType: firstImage.mimeType,
            ...(typeof input.args.app === "string" ? { app: input.args.app } : {}),
          },
        }
      : {}),
  };
}

function blockedResult(input: {
  readonly toolName: string;
  readonly reason: string;
  readonly args: Record<string, unknown>;
}): ComputerUseToolResult {
  return {
    content: [textContent(input.reason)],
    details: {
      kind: "computerUse",
      action: input.toolName,
      blocked: true,
      reason: input.reason,
      args: input.args,
    },
    isError: true,
  };
}

export function doctorStatus(result: {
  readonly exitCode?: number;
  readonly stdout: string;
  readonly stderr: string;
}): ComputerUseDoctorResult["status"] {
  if (result.exitCode !== undefined && result.exitCode !== 0) {
    return "error";
  }
  // The macOS sidecar prints `Permissions: accessibility=granted, screenRecording=missing`, then
  // Locked Use diagnostics that are not about the agent. Windows and Linux print no such line.
  const permissions = /^Permissions:(.*)$/m.exec(`${result.stdout}\n${result.stderr}`)?.[1];
  return permissions !== undefined && /=(?!granted\b)/.test(permissions) ? "warning" : "ok";
}

function toolSnapshots(
  backendToolNames: ReadonlySet<string>,
  sky: boolean,
): ComputerUseToolSnapshot[] {
  if (sky)
    return COMPUTER_USE_TOOLS.map((tool) => {
      const name = desktopBackendName(tool);
      return {
        name: tool.name,
        mode: tool.mode,
        backendName: name ?? "unsupported",
        available: name !== null && (name === "permitted_apps" || backendToolNames.has(name)),
      };
    });
  return COMPUTER_USE_TOOLS.map((tool) => ({
    name: tool.name,
    backendName: tool.backendName,
    mode: tool.mode,
    available:
      (tool.backendName === "act" &&
        backendToolNames.has("get_app_state") &&
        backendToolNames.has("click")) ||
      backendToolNames.has(tool.backendName) ||
      (tool.name === "computer_screenshot" && backendToolNames.has("get_app_state")),
  }));
}

function missingRequiredTools(backendToolNames: ReadonlySet<string>): string[] {
  return COMPUTER_USE_TOOLS.filter(
    (tool) => tool.required && !backendToolNames.has(tool.backendName),
  ).map((tool) => tool.backendName);
}

export function createComputerUseService(
  serverConfig: ServerConfig["Service"],
  dependencies: ComputerUseServiceDependencies,
): ComputerUseServiceShape {
  const client = new McpComputerUseClient({
    doctorRunner: (settings) => runComputerUseDoctor(settings, dependencies),
  });
  const desk = new DesktopRequests(serverConfig.settingsPath);
  const desktopActions = new DesktopActions(client);
  const screens = new VirtualScreens(serverConfig.settingsPath, (thread) => desk.interrupt(thread));
  let status: ComputerUseSnapshot["status"] = "stopped";
  let lastError: string | undefined;
  let lastDoctor: ComputerUseDoctorResult | undefined;
  let lastBackendToolNames = new Set<string>();

  const readSettings = () => readComputerUseSettings(serverConfig.settingsPath);
  const stopAppAgent =
    dependencies.stopAppAgent ??
    ((executablePath: string) => stopComputerUseAppAgent({ executablePath }));
  const isScreenLocked =
    dependencies.isScreenLocked ?? (() => isMacScreenLocked(dependencies.childProcessSpawner));

  const snapshotFor = async (settings: ComputerUseSettings): Promise<ComputerUseSnapshot> => {
    const sky = settings.engine === "openskydive";
    const effectiveStatus: ComputerUseSnapshot["status"] = settings.enabled ? status : "disabled";
    let command = settings.binaryPath;
    try {
      command = executionSettings(settings).binaryPath;
    } catch {
      // Keep settings inspectable when a managed binary is missing. Start/doctor
      // still report the actionable resolution error through the normal status path.
    }
    return {
      status: effectiveStatus,
      command,
      args: sky ? [] : [...settings.mcpArgs],
      tools: toolSnapshots(lastBackendToolNames, sky),
      missingRequiredTools: sky
        ? ["observe", "act"].filter((name) => !lastBackendToolNames.has(name))
        : missingRequiredTools(lastBackendToolNames),
      ...(lastError ? { lastError } : {}),
      ...(lastDoctor ? { doctor: lastDoctor } : {}),
      settings,
    };
  };

  const rememberTools = (
    tools: ReadonlyArray<{ readonly name: string }>,
    settings: ComputerUseSettings,
  ) => {
    lastBackendToolNames = new Set(tools.map((tool) => tool.name));
    if (
      settings.engine === "openskydive" &&
      (!lastBackendToolNames.has("observe") || !lastBackendToolNames.has("act"))
    ) {
      throw new Error("OpenSkydive must expose both observe and act. Check the local service.");
    }
  };
  const refreshTools = async () => {
    const settings = await readSettings();
    if (!settings.enabled) {
      status = "stopped";
      lastBackendToolNames = new Set();
      return snapshotFor(settings);
    }
    try {
      status = "starting";
      const tools = await client.listTools(executionSettings(settings), { refresh: true });
      rememberTools(tools, settings);
      status = "ready";
      lastError = undefined;
    } catch (error) {
      status = "error";
      lastError = error instanceof Error ? error.message : String(error);
    }
    return snapshotFor(settings);
  };

  type Request = Parameters<ComputerUseServiceShape["callTool"]>[0];
  const service: Omit<ComputerUseServiceShape, "callTool"> & {
    callTool: (
      input: Request,
      permit?: { approved: boolean; target?: DesktopSession },
      screenVersion?: number,
    ) => Promise<ComputerUseToolResult>;
  } = {
    finishDesktop: (thread, id) => desk.finish(thread, id),
    assignmentNote: (thread, message) =>
      [screens.note(thread), desk.assignmentNote(thread, message)].filter(Boolean).join("\n") ||
      undefined,
    screen: (request) =>
      request.kind === "resume" && workPaused(serverConfig.settingsPath)
        ? Promise.reject(new Error("Work is paused."))
        : screens.request(request),
    closeScreens: () => {
      unregister();
      screens.close();
    },
    desktopBoard: (cursor, signal) => desk.board(cursor, signal),
    desktopDecide: async (decision, guard) => {
      const current = desk.decide(decision, await readSettings(), guard);
      if (decision.kind === "pause") {
        watches.pause(decision.thread);
        await screens.take(decision.thread);
      }
      if (decision.kind === "halt") {
        watches.pause();
        await screens.pauseAll();
      }
      return current;
    },
    snapshot: async () => snapshotFor(await readSettings()),
    restart: async () => {
      desktopActions.reset();
      const settings = await readSettings();
      if (!settings.enabled) {
        await client.stop();
        status = "stopped";
        lastBackendToolNames = new Set();
        return snapshotFor(settings);
      }
      try {
        status = "starting";
        const resolvedSettings = executionSettings(settings);
        await client.restart(resolvedSettings);
        const tools = await client.listTools(resolvedSettings, { refresh: true });
        rememberTools(tools, settings);
        status = "ready";
        lastError = undefined;
      } catch (error) {
        status = "error";
        lastError = error instanceof Error ? error.message : String(error);
      }
      return snapshotFor(settings);
    },
    stop: async () => {
      desktopActions.reset();
      lastDoctor = undefined;
      lastError = undefined;
      await client.stop();
      status = "stopped";
      lastBackendToolNames = new Set();
      const settings = await readSettings();
      if (settings.engine === "openskydive") return snapshotFor(settings);
      // Doctor alone also starts the helper's app agent, so stop it even if
      // the MCP client never ran.
      try {
        await stopAppAgent(executionSettings(settings).binaryPath);
      } catch {
        // A missing managed binary has no agent to stop.
      }
      return snapshotFor(settings);
    },
    refreshTools,
    doctor: async () => {
      const settings = await readSettings();
      if (settings.engine === "openskydive") {
        const current = await refreshTools();
        const ready = current.status === "ready" && current.missingRequiredTools.length === 0;
        lastDoctor = {
          status: !ready ? "error" : !current.settings.allowedApps.length ? "warning" : "ok",
          checkedAt: await currentIsoTimestamp(),
          stdout: ready ? "OpenSkydive · observe + act" : "",
          stderr: !ready
            ? (current.lastError ?? "OpenSkydive is disabled.")
            : !current.settings.allowedApps.length
              ? "No applications allowed."
              : "",
        };
        return lastDoctor;
      }
      const result = await client.doctor(executionSettings(settings));
      lastDoctor = {
        status: doctorStatus(result),
        checkedAt: await currentIsoTimestamp(),
        ...(result.exitCode !== undefined ? { exitCode: result.exitCode } : {}),
        stdout: result.stdout,
        stderr: result.stderr,
      };
      return lastDoctor;
    },
    shouldRequireApproval: async (input) => {
      const settings = await readSettings();
      const decision = evaluateComputerUsePolicy({ ...input, settings });
      return { required: decision.requiresApproval, detail: decision.detail };
    },
    callTool: async (input, permit, screenVersion = 0) => {
      const settings = await readSettings();
      input.signal?.throwIfAborted();
      const tool = getComputerUseToolDefinition(input.toolName);
      if (!tool || !input.toolName.startsWith(COMPUTER_USE_TOOL_PREFIX)) {
        return blockedResult({
          toolName: input.toolName,
          reason: `Unknown computer-use tool: ${input.toolName}.`,
          args: {},
        });
      }
      const decision = evaluateComputerUsePolicy({ ...input, settings });
      // The settings may have changed since the caller checked for approval.
      if (
        !decision.allowed ||
        ((input.supervised || decision.requiresApproval) && !permit?.approved)
      ) {
        return blockedResult({
          toolName: input.toolName,
          reason:
            decision.requiresApproval || input.supervised
              ? "Computer control requires approval. No action was sent."
              : (decision.reason ?? "Computer-use tool call blocked."),
          args: decision.sanitizedArgs,
        });
      }
      try {
        const sky = settings.engine === "openskydive";
        if (input.ensureLive && !(await input.ensureLive()))
          return blockedResult({
            toolName: input.toolName,
            reason: "The chat changed during approval. No action was sent.",
            args: decision.sanitizedArgs,
          });
        input.signal?.throwIfAborted();
        if (sky && (!input.actor || !desktopBackendName(tool)))
          return blockedResult({
            toolName: input.toolName,
            reason:
              "This desktop operation requires a live thread and support from the selected engine.",
            args: decision.sanitizedArgs,
          });
        if (workPaused(serverConfig.settingsPath)) throw new Error("Aleph is paused.");
        const screen = screens.route(input.thread, screenVersion);
        if (
          screen &&
          (sky || settings.binaryPath !== COMPUTER_USE_DEFAULT_BINARY_PATH || input.subagent)
        ) {
          throw new Error(
            "Separate screens require the built-in Linux executor in the assigned chat.",
          );
        }
        // Never reconstruct potentially irreversible display input after failure.
        if (screen?.worker && tool.mode === "action") screen.touched = true;
        const targetClient = screen?.client ?? client;
        const targetActions = screen?.actions ?? desktopActions;
        status = "starting";
        const resolvedSettings = executionSettings(settings);
        if (sky && !lastBackendToolNames.has("observe"))
          rememberTools(await client.listTools(resolvedSettings), settings);
        input.signal?.throwIfAborted();
        const observed =
          screen?.learning &&
          input.thread &&
          (tool.backendName === "type_text" || tool.backendName === "paste")
            ? await screens.probe(input.thread, screenVersion ?? 0)
            : undefined;
        if (screen) screens.route(input.thread, screenVersion);
        input.signal?.throwIfAborted();
        const result =
          sky || (input.actor && tool.backendName !== "list_apps")
            ? await targetActions.call({
                tool,
                settings: resolvedSettings,
                actor: input.actor!,
                args: input.args,
                selective: settings.binaryPath === COMPUTER_USE_DEFAULT_BINARY_PATH,
                ...(permit?.target ? { target: permit.target } : {}),
                ...(input.signal ? { signal: input.signal } : {}),
              })
            : await targetClient.callTool({
                settings: resolvedSettings,
                backendName: tool.backendName,
                args: normalizeComputerUseBackendArgs(tool.backendName, input.args),
                ...(input.signal ? { signal: input.signal } : {}),
              });
        // The owner may have reclaimed the desktop or applied a private mask
        // while the executor was collecting pixels or accessibility text.
        if (screen) screens.route(input.thread, screenVersion);
        if (workPaused(serverConfig.settingsPath)) throw new Error("Aleph is paused.");
        if (screen && input.thread && tool.mode === "action" && !result.isError)
          screens.agentEvent(
            input.thread,
            screenVersion,
            tool.backendName,
            observed,
            typeof input.args.x === "number" || typeof input.args.fromX === "number",
          );
        if (input.signal?.aborted) {
          return resultFromMcp({
            toolName: input.toolName,
            backendName: sky ? (desktopBackendName(tool) ?? tool.backendName) : tool.backendName,
            args: decision.sanitizedArgs,
            result,
          });
        }
        status = "ready";
        lastError = undefined;
        // On a locked Mac the helper fails with its own Locked Use errors, such as a bare
        // "unapproved", which read like a missing approval setting.
        if (result.isError === true && (await isScreenLocked())) {
          return blockedResult({
            toolName: input.toolName,
            reason: SCREEN_LOCKED_MESSAGE,
            args: decision.sanitizedArgs,
          });
        }
        if (lastBackendToolNames.size === 0) {
          // A call can be what starts the backend, so record its tools once here.
          // A failed listing must not fail a call that already ran.
          lastBackendToolNames = await targetClient
            .listTools(resolvedSettings)
            .then((tools) => new Set(tools.map((backendTool) => backendTool.name)))
            .catch(() => lastBackendToolNames);
        }
        return resultFromMcp({
          toolName: input.toolName,
          backendName: sky ? (desktopBackendName(tool) ?? tool.backendName) : tool.backendName,
          args: decision.sanitizedArgs,
          result,
        });
      } catch (error) {
        if (input.signal?.aborted) throw error;
        status = "error";
        lastError = (await isScreenLocked())
          ? SCREEN_LOCKED_MESSAGE
          : error instanceof Error
            ? error.message
            : String(error);
        return blockedResult({
          toolName: input.toolName,
          reason: lastError,
          args: decision.sanitizedArgs,
        });
      }
    },
  };

  const lanes = new ComputerUseLanes();
  const watches = new DesktopWatches(
    serverConfig.settingsPath,
    (): ComputerUseServiceShape => live,
  );
  const live: ComputerUseServiceShape = {
    ...service,
    watches,
    stop: () => {
      desk.reset();
      watches.cancelAll();
      return screens.pauseAll().then(() => lanes.reset(service.stop));
    },
    restart: () => {
      desk.reset();
      watches.cancelAll();
      return screens.pauseAll().then(() => lanes.reset(service.restart));
    },
    callTool: (request) => {
      if (workPaused(serverConfig.settingsPath))
        return Promise.resolve(
          blockedResult({ toolName: request.toolName, reason: "Aleph is paused.", args: {} }),
        );
      const tool = getComputerUseToolDefinition(request.toolName);
      if (!tool) return service.callTool(request);
      const input = { ...request, args: structuredClone(request.args) };
      const version = screens.version(request.thread);
      return readSettings()
        .then((settings) => {
          const policy = evaluateComputerUsePolicy({ ...input, settings });
          if (!policy.allowed)
            return blockedResult({
              toolName: input.toolName,
              reason: policy.reason ?? "Blocked.",
              args: policy.sanitizedArgs,
            });
          const route = screens.route(input.thread, version);
          if (route?.worker?.supervised) input.supervised = true;
          return desk.run(
            {
              ...input,
              tool,
              requireApproval: input.supervised || policy.requiresApproval,
              ...(route ? { separateScreen: route.name } : {}),
            },
            (outerSignal, permit) =>
              (route?.lanes ?? lanes).run(tool, input.args.app, outerSignal, (signal) =>
                service.callTool({ ...input, signal }, permit, version),
              ),
          );
        })
        .catch((error: unknown) =>
          blockedResult({
            toolName: input.toolName,
            reason: error instanceof Error ? error.message : "Desktop request interrupted.",
            args: {},
          }),
        );
    },
  };
  const unregister = provideEmergencyStop(serverConfig.settingsPath, async () => {
    desk.reset();
    watches.pause();
    desktopActions.reset();
    await Promise.all([screens.pauseAll(), lanes.reset(() => client.stop())]);
  });
  return live;
}

/** Desktop computer use for the server: settings, the sidecar's lifecycle and policy-checked calls. */
export class ComputerUseService extends Context.Service<
  ComputerUseService,
  ComputerUseServiceShape
>()("@t3tools/computer-use-server/computerUse/ComputerUseService") {}

/** The sidecar starts on first use and stops with the server. */
export const ComputerUseServiceLive = Layer.effect(
  ComputerUseService,
  Effect.gen(function* () {
    const serverConfig = yield* ServerConfig;
    const childProcessSpawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const live = yield* Effect.acquireRelease(
      Effect.sync(() => {
        const service = createComputerUseService(serverConfig, { childProcessSpawner });
        service.watches?.bind();
        return service;
      }),
      (service) =>
        Effect.promise(() => {
          service.watches?.close();
          service.closeScreens?.();
          return service.stop().catch(() => undefined);
        }),
    );
    yield* registerTurnNote(({ threadId, messageId, createdBy }) =>
      createdBy === "user" || /^task-agent-(?:team|workspace)-desk-/.test(threadId)
        ? live.assignmentNote?.(threadId, messageId)
        : undefined,
    );
    return live;
  }),
);
