import {
  desktopCapacity,
  provideDesktops,
  workerScreen,
  type DesktopDemand,
  type DesktopLease,
} from "../../../../apps/server/src/agentDesktops.ts";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Local screen IDs and atomic temporary filenames are created outside Effect.
import * as NodeCrypto from "node:crypto";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- A duplex helper process is bound to the desktop session.
import * as NodeChildProcess from "node:child_process";
import * as NodeReadline from "node:readline";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Resolve the helper relative to the installed Electron executable.
import * as NodePath from "node:path";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Publish display names atomically before accepting desktop clients.
import * as NodeFS from "node:fs";
import { workPaused } from "../../../../apps/server/src/agentPause.ts";
import * as Schema from "effect/Schema";
import { PrivateLayout } from "@t3tools/computer-use-contracts/rpc";
import type {
  ScreenAction,
  ScreenApp,
  Screens,
  FieldAddress,
  RecipeResult,
} from "@t3tools/computer-use-contracts/rpc";
import { McpComputerUseClient } from "./McpComputerUseClient.ts";
import { ComputerUseLanes } from "./ComputerUseLanes.ts";
import { DesktopActions } from "./OpenSkydive.ts";

type Regions = (typeof PrivateLayout.Type)["regions"];
const decodeLayouts = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(PrivateLayout)));
const validRegions = (regions: Regions) =>
  regions.length <= 12 &&
  regions.every(
    (r) => r.width > 0 && r.height > 0 && r.x + r.width <= 1280 && r.y + r.height <= 800,
  );
function publishSettings(file: string, data: unknown) {
  const tmp = file + "." + NodeCrypto.randomUUID();
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true, mode: 0o700 });
  try {
    NodeFS.writeFileSync(tmp, JSON.stringify(data), { flag: "wx", mode: 0o600 });
    NodeFS.renameSync(tmp, file);
  } finally {
    NodeFS.rmSync(tmp, { force: true });
  }
}

type Activity = NonNullable<Screens["cursor"]>;
type Marker = Omit<Activity, "remaining" | "point" | "box"> & {
  point?: Activity["point"];
  box?: Activity["box"];
  at: number;
  sample?: "point" | "field" | undefined;
  version: number;
};
type Packet = {
  point?: Activity["point"];
  box?: Activity["box"];
  ok: boolean;
  env?: Record<string, string>;
  apps?: ScreenApp[];
  target?: { role: string; label: string };
  frame?: string;
  address?: FieldAddress;
  recipe?: RecipeResult;
};
const failure = () =>
  new Error(
    "The separate display is unavailable. Check Xvfb, GTK, D-Bus and application dependencies.",
  );
const blocked = () =>
  new Error("The separate display is paused or disconnected. No input was sent.");
const helper = NodePath.join(NodePath.dirname(process.execPath), "resources", "virtual-display.py");
const available = () =>
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Native helper availability is probed before the Effect runtime starts.
  process.platform === "linux" &&
  NodeFS.existsSync(helper) &&
  NodeFS.existsSync("/usr/bin/python3");

// One authenticated local graphics server, one AT-SPI session and one MCP
// connection per screen. Coordinates and frames never use the parent DISPLAY.
function startHelper(onClose: () => void) {
  const child = NodeChildProcess.spawn("/usr/bin/python3", ["-I", "-u", helper], {
    cwd: "/tmp",
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      LANG: process.env.LANG || "C.UTF-8",
      ...(process.env.GI_TYPELIB_PATH ? { GI_TYPELIB_PATH: process.env.GI_TYPELIB_PATH } : {}),
    },
    stdio: ["pipe", "pipe", "ignore"],
  });
  let closed = false;
  const lines = NodeReadline.createInterface({ input: child.stdout });
  let pending: ((result: Packet) => void) | undefined;
  const stop = () => {
    if (closed) return;
    closed = true;
    pending?.({ ok: false });
    child.stdin.end();
    if (child.exitCode === null)
      // oxlint-disable-next-line effecttsgo/global-timers -- Force-close a child that has ignored stdin EOF without keeping Node alive.
      setTimeout(() => {
        if (child.exitCode === null) child.kill("SIGTERM");
      }, 2300).unref();
    onClose();
  };
  child.once("error", stop);
  child.once("exit", stop);
  child.stdin.on("error", stop);
  lines.on("line", (line) => {
    try {
      pending?.(JSON.parse(line) as Packet);
    } catch {
      stop();
    }
  });
  const call = (req?: ScreenAction | { kind: "probe" }) =>
    new Promise<Packet>((resolve, reject) => {
      if (closed || pending) {
        reject(failure());
        return;
      }
      // oxlint-disable-next-line effecttsgo/global-timers -- A single watchdog covers each pending response on this native pipe.
      const timer = setTimeout(
        () => {
          stop();
        },
        req ? 5500 : 12000,
      );
      pending = (response) => {
        clearTimeout(timer);
        pending = undefined;
        if (response.ok) resolve(response);
        else reject(failure());
      };
      if (req) child.stdin.write(JSON.stringify(req) + "\n");
    });
  const init = call();
  let tail = Promise.resolve();
  let count = 0;
  return {
    init,
    stop,
    send(req: ScreenAction | { kind: "probe" }) {
      if (count > 20) return Promise.reject(failure());
      count++;
      const next = tail.then(() => call(req));
      tail = next.then(
        () => {
          count--;
        },
        () => {
          count--;
        },
      );
      return next;
    },
  };
}
type ScreenEvent = NonNullable<Screens["events"]>[number];
function record(row: Screen, actor: ScreenEvent["actor"], kind: ScreenEvent["kind"]) {
  const tape = row.trace;
  if (!tape || tape.until < performance.now()) return;
  tape.events.push({ seq: ++tape.seq, actor, kind });
  if (tape.events.length > 24) tape.events.shift();
}
type Screen = {
  marker?: Marker | undefined;
  learning?: boolean;
  observations?: Array<FieldAddress | null> | undefined;
  program?: boolean;
  approval?: string | undefined;
  privacy?: Screens["items"][number]["privacy"];
  trace?: { token: string; until: number; seq: number; events: ScreenEvent[] } | undefined;
  thread: string;
  name: string;
  id: string;
  apps: ScreenApp[];
  lanes: ComputerUseLanes;
  helper: ReturnType<typeof startHelper>;
  manual: boolean;
  worker?: { taskId: string; agentId: string; supervised: boolean };
  touched?: boolean;
  transferring?: boolean;
  client: McpComputerUseClient;
  actions: DesktopActions;
};
export class VirtualScreens {
  private readonly active = new Map<string, Screen>();
  private readonly bound = new Set<string>();
  private readonly starting = new Set<string>();
  private readonly versions = new Map<string, number>();
  private readonly file: string;
  // Personal displays can be recreated after a restart. Store only their rectangles
  // separately so older clients still treat the chat as bound to a separate display.
  private layouts = new Map<string, Regions>();
  private readonly settingsPath: string;
  private locked = false;
  private stopped = false;
  private readonly unbind: () => void;
  private reserved = 0;
  private readonly transfers = new Set<string>();
  private readonly interrupt: (thread: string) => void;
  constructor(settingsPath: string, interrupt: (thread: string) => void) {
    this.settingsPath = settingsPath;
    this.interrupt = interrupt;
    this.unbind = provideDesktops(settingsPath, {
      capacity: () => this.capacity(),
      reserve: (previous) => this.reserve(previous),
      has: (thread) => this.active.has(thread),
      touched: (thread) => this.active.get(thread)?.touched ?? false,
      pause: (thread) => this.take(thread),
      finish: (thread) => {
        const live = this.active.get(thread);
        if (live?.worker) live.helper.stop();
      },
    });
    this.file = NodePath.join(NodePath.dirname(settingsPath), "virtual-displays.json");
    try {
      if (NodeFS.existsSync(this.file)) {
        const names: unknown = JSON.parse(NodeFS.readFileSync(this.file, "utf8"));
        if (!Array.isArray(names) || names.some((n) => typeof n !== "string")) throw blocked();
        for (const n of names) this.bound.add(n);
      }
      const masks = this.file + ".privacy";
      if (NodeFS.existsSync(masks)) {
        for (const layout of decodeLayouts(NodeFS.readFileSync(masks, "utf8"))) {
          if (!validRegions(layout.regions) || this.layouts.has(layout.thread)) throw blocked();
          this.layouts.set(layout.thread, layout.regions);
        }
      }
    } catch {
      this.locked = true;
    }
  }
  private capacity() {
    return desktopCapacity(
      this.active.size,
      this.reserved + this.starting.size,
      available() && !this.locked && !this.stopped,
    );
  }
  // Acquire before claiming a task so a queue for displays cannot occupy
  // any provider, MCP connection, or task-agent turn.
  private reserve(previous: string | null): DesktopLease | undefined {
    if (!available() || this.stopped || this.locked || workPaused(this.settingsPath)) return;
    if (previous) {
      if (!this.active.get(previous)?.worker || this.transfers.has(previous)) return;
      this.transfers.add(previous);
    } else {
      if (!this.capacity().remaining) return;
      this.reserved++;
    }
    let fresh = true;
    const release = () => {
      if (!fresh) return;
      fresh = false;
      if (previous) this.transfers.delete(previous);
      else this.reserved--;
    };
    return {
      release,
      open: async (target: DesktopDemand) => {
        if (
          !fresh ||
          target.previous !== previous ||
          !workerScreen(target.thread) ||
          workPaused(this.settingsPath)
        ) {
          release();
          throw blocked();
        }
        release();
        const { thread, name, app, taskId, agentId, supervised } = target;
        const worker = { taskId, agentId, supervised };
        if (previous) {
          const row = this.active.get(previous);
          if (
            !row?.worker ||
            row.transferring ||
            row.program ||
            row.privacy?.regions.length ||
            this.active.has(thread) ||
            this.stopped
          )
            throw blocked();
          row.transferring = true;
          try {
            row.manual = true;
            this.bump(previous);
            row.actions.reset();
            await row.client.stop();
            if (this.active.get(previous) !== row || this.stopped || workPaused(this.settingsPath))
              throw blocked();
            // The old holder remains permanently barred from all displays.
            this.active.delete(previous);
            this.bump(thread);
            row.trace = undefined;
            row.learning = false;
            row.observations = undefined;
            row.approval = undefined;
            row.thread = thread;
            row.name = name;
            row.worker = worker;
            row.manual = false;
            row.touched = false;
            row.lanes = new ComputerUseLanes();
            row.actions = new DesktopActions(row.client);
            this.active.set(thread, row);
          } finally {
            row.transferring = false;
          }
          return;
        }
        await this.create({ kind: "create", thread, name }, worker);
        const row = this.active.get(thread);
        if (!row) throw failure();
        try {
          if (!row.apps.includes(app))
            throw new Error("Requested application is missing on this machine.");
          const version = this.version(thread);
          await row.helper.send({ kind: "launch", id: row.id, app });
          if (
            this.active.get(thread) !== row ||
            version !== this.version(thread) ||
            workPaused(this.settingsPath)
          )
            throw blocked();
          row.manual = false;
          this.bump(thread);
        } catch (e) {
          row.helper.stop();
          throw e;
        }
      },
    };
  }
  private saveLayout(thread: string, regions: Regions) {
    if (!regions.length && !this.layouts.has(thread)) return;
    const next = new Map(this.layouts);
    if (regions.length) next.set(thread, regions);
    else next.delete(thread);
    publishSettings(
      this.file + ".privacy",
      [...next].map(([key, areas]) => ({ thread: key, regions: areas })),
    );
    this.layouts = next;
  }
  private persist(thread: string, bind: boolean) {
    if (this.locked) throw blocked();
    const next = new Set(this.bound);
    if (bind) next.add(thread);
    else next.delete(thread);
    publishSettings(this.file, [...next]);
    if (bind) this.bound.add(thread);
    else this.bound.delete(thread);
    this.bump(thread);
  }
  private bump(thread: string) {
    this.versions.set(thread, this.version(thread) + 1);
    this.interrupt(thread);
  }
  version(thread?: string) {
    return thread ? (this.versions.get(thread) ?? 0) : 0;
  }
  route(thread: string | undefined, version: number) {
    if (this.locked || this.stopped || version !== this.version(thread)) throw blocked();
    if (!thread || (!this.bound.has(thread) && !workerScreen(thread))) return undefined;
    const screen = this.active.get(thread);
    if (!screen || screen.manual || screen.privacy?.regions.length) throw blocked();
    return screen;
  }
  note(thread: string) {
    if (!this.bound.has(thread) && !workerScreen(thread)) return undefined;
    if (thread.includes("-duty-") && workerScreen(thread))
      return "No computer display has been allocated to this task. Do not control a desktop.";
    const live = this.active.get(thread);
    return live && !live.manual
      ? "The owner assigned this chat a separate Linux screen. For screen actions use the computer-use tools only. Use list_apps to identify the actual target. The shell, ordinary browser tools and other chats DO NOT use this screen. Never fall back to those tools to control it."
      : "Your separate Linux screen is paused or disconnected. Do not try another display or use a different tool to continue. Wait for the owner.";
  }
  private async create(
    action: Extract<ScreenAction, { kind: "create" }>,
    worker?: Screen["worker"],
  ) {
    const { thread, name } = action;
    if (
      !available() ||
      this.stopped ||
      this.starting.has(thread) ||
      this.active.has(thread) ||
      (!worker && !this.capacity().remaining)
    )
      throw failure();
    if (worker) this.bump(thread);
    else {
      if (workerScreen(thread)) throw blocked();
      this.persist(thread, true);
    }
    this.starting.add(thread);
    const id = NodeCrypto.randomUUID();
    const helper = startHelper(() => {
      // A replacement may own this same helper by the time Xvfb exits.
      const old = [...this.active.values()].find((s) => s.id === id);
      if (old) {
        this.active.delete(old.thread);
        this.bump(old.thread);
        void old.client.stop().catch(() => undefined);
      }
    });
    try {
      const data = await helper.init;
      if (!data.env?.DISPLAY || !data.env.DBUS_SESSION_BUS_ADDRESS || this.stopped) throw failure();
      const client = new McpComputerUseClient({
        virtual: {
          ...data.env,
          PATH: "/usr/bin:/bin",
          LANG: process.env.LANG || "C.UTF-8",
          ...(process.env.GI_TYPELIB_PATH ? { GI_TYPELIB_PATH: process.env.GI_TYPELIB_PATH } : {}),
        },
      });
      const regions = worker ? undefined : this.layouts.get(thread);
      this.active.set(thread, {
        ...(regions ? { privacy: { revision: 1, regions } } : {}),
        thread,
        name,
        id,
        apps: data.apps ?? [],
        ...(worker ? { worker } : {}),
        helper,
        lanes: new ComputerUseLanes(),
        manual: true,
        client,
        actions: new DesktopActions(client),
      });
    } catch (err) {
      helper.stop();
      throw err;
    } finally {
      this.starting.delete(thread);
    }
  }
  // Learn only during an explicit, visible opt-in. The helper supplies a
  // structural field address, never the entered value, URL or window title.
  async probe(thread: string, version: number) {
    const row = this.active.get(thread);
    if (!row?.learning || row.privacy?.regions.length || version !== this.version(thread)) return;
    const packet = await row.helper.send({ kind: "probe" }).catch(() => null);
    if (this.active.get(thread) !== row || this.version(thread) !== version || !row.learning)
      throw blocked();
    return packet?.address ?? null;
  }
  private observe(row: Screen, address: FieldAddress | null) {
    const samples = (row.observations ??= []);
    samples.push(address);
    if (samples.length > 96) samples.shift();
  }
  agentEvent(
    thread: string,
    version: number,
    tool: string,
    observed?: FieldAddress | null,
    pointer = false,
  ) {
    const row = this.active.get(thread);
    if (!row || row.manual || version !== this.version(thread)) return;
    const kind =
      tool === "click" || tool === "drag" || tool === "scroll"
        ? tool
        : /key|paste|type|text/.test(tool)
          ? "input"
          : /open|launch/.test(tool)
            ? "launch"
            : "action";
    if (row.learning && observed !== undefined) this.observe(row, observed);
    row.marker = {
      actor: "agent",
      seq: (row.marker?.seq ?? 0) + 1,
      version,
      at: performance.now(),
      kind,
      sample:
        kind === "input"
          ? "field"
          : pointer && (kind === "click" || kind === "scroll" || kind === "drag")
            ? "point"
            : undefined,
    };
    record(row, "agent", kind);
  }
  async request(action: ScreenAction): Promise<Screens> {
    let cursor: Screens["cursor"];
    let events: ScreenEvent[] | undefined;
    let frame: string | undefined;
    let target: Packet["target"];
    let observations: Screens["observations"], recipe: RecipeResult | undefined;
    if (action.kind === "create") await this.create(action);
    else if (action.kind === "release") {
      if (
        this.active.has(action.thread) ||
        this.starting.has(action.thread) ||
        !this.bound.has(action.thread)
      )
        throw blocked();
      this.saveLayout(action.thread, []);
      this.persist(action.thread, false);
    } else if (action.kind !== "list") {
      const row = [...this.active.values()].find((s) => s.id === action.id);
      if (
        !row ||
        row.transferring ||
        (action.expectedThread && action.expectedThread !== row.thread) ||
        (action.expectedControl !== undefined &&
          this.version(row.thread) !== action.expectedControl)
      )
        throw failure();
      if (row.program && action.kind !== "frame" && action.kind !== "preview") throw blocked();
      if (action.kind !== "frame" && action.kind !== "preview" && action.kind !== "recipe")
        row.approval = undefined;
      if (action.kind === "learn") {
        if (
          row.privacy?.regions.length ||
          (action.mode === "start" && workPaused(this.settingsPath))
        )
          throw blocked();
        if (action.mode === "start" && !row.learning && row.observations?.length)
          this.observe(row, null);
        row.learning = action.mode === "start";
        if (action.mode === "clear") row.observations = undefined;
      } else if (action.kind === "recipe") {
        if (
          !row.manual ||
          row.worker?.supervised ||
          row.privacy?.regions.length ||
          workPaused(this.settingsPath) ||
          (action.token !== undefined && (!row.approval || action.token !== row.approval))
        )
          throw blocked();
        const generation = this.version(row.thread);
        row.approval = undefined;
        row.program = true;
        try {
          if (action.token) row.touched = true;
          const reply = await row.helper.send(action);
          if (
            !reply.recipe ||
            this.active.get(action.expectedThread) !== row ||
            this.version(row.thread) !== generation
          )
            throw blocked();
          recipe = reply.recipe;
          if (recipe.status === "ready" && !action.token) {
            if (
              !reply.frame ||
              !recipe.token ||
              !recipe.boxes ||
              recipe.boxes.length !== action.steps.length
            )
              throw blocked();
            frame = reply.frame;
            row.approval = recipe.token;
          }
          if (action.token && recipe.written > 0) record(row, "person", "input");
        } finally {
          row.program = false;
        }
      } else if (action.kind === "privacy") {
        if (
          !row.manual ||
          (row.privacy?.revision ?? 0) !== action.expectedRevision ||
          !validRegions(action.regions)
        )
          throw blocked();
        // Keep private areas in the capture path itself. An unfiltered AX tree
        // or app-local screenshot has no safe mapping to screen coordinates.
        if (!row.worker) this.saveLayout(row.thread, action.regions);
        row.privacy = { revision: action.expectedRevision + 1, regions: action.regions };
        row.learning = false;
        row.observations = undefined;
        row.trace = undefined;
        this.bump(row.thread);
      } else if (action.kind === "close") {
        // Do not admit queued clicks while the helper is exiting.
        row.manual = true;
        this.bump(row.thread);
        this.active.delete(row.thread);
        row.helper.stop();
        await row.client.stop().catch(() => undefined);
      } else if (action.kind === "resume" || action.kind === "take") {
        if (action.kind === "resume" && row.privacy?.regions.length) throw blocked();
        record(row, "person", action.kind);
        row.manual = action.kind === "take";
        this.bump(row.thread);
        row.actions.reset();
        if (row.manual) await row.client.stop();
      } else {
        if (action.kind !== "frame" && action.kind !== "preview") {
          if (!row.manual) throw blocked();
          row.touched = true;
        }
        const holder = row.thread;
        const generation = this.version(holder);
        const probe =
          action.kind === "paste" && row.learning
            ? await this.probe(holder, generation)
            : undefined;
        if (this.active.get(holder) !== row || this.version(holder) !== generation) throw blocked();
        const mark = row.marker;
        const requested = (action.kind === "frame" || action.kind === "preview") && action.cursor;
        const visible =
          requested &&
          !row.privacy?.regions.length &&
          mark &&
          mark.version === generation &&
          performance.now() - mark.at < 4500;
        // Sample at most once per successful action, piggybacking on a frame
        // the owner requested. No polling, OCR or extra captures in the agent.
        const packet = await row.helper.send(
          action.kind === "frame" || action.kind === "preview"
            ? Object.assign({}, action, {
                regions: row.privacy?.regions ?? [],
                sample: visible ? mark?.sample : undefined,
              })
            : action,
        );
        if (visible && mark && mark === row.marker) {
          if (mark.sample === "point" && packet.point) mark.point = packet.point;
          if (mark.sample === "field" && packet.box) mark.box = packet.box;
          mark.sample = undefined;
          const remaining = Math.ceil(4500 - (performance.now() - mark.at));
          if (remaining > 0)
            cursor = {
              seq: mark.seq,
              actor: mark.actor,
              kind: mark.kind,
              remaining,
              ...(mark.point ? { point: mark.point } : {}),
              ...(mark.box ? { box: mark.box } : {}),
            };
        }
        if (
          row.thread !== holder ||
          this.active.get(holder) !== row ||
          this.version(holder) !== generation
        )
          throw blocked();
        if (action.kind === "frame" && action.trace) {
          const now = performance.now();
          if (!row.trace || row.trace.token !== action.trace)
            row.trace = { token: action.trace, seq: 0, events: [], until: 0 };
          if (row.trace.until < now) row.trace.events = [];
          row.trace.until = now + 5000;
          events = row.trace.events.slice();
        } else if (action.kind !== "frame" && action.kind !== "preview") {
          if (action.kind === "click" && !row.privacy?.regions.length)
            row.marker = {
              actor: "person",
              at: performance.now(),
              version: generation,
              seq: (row.marker?.seq ?? 0) + 1,
              kind: action.button >= 4 ? "scroll" : "click",
              point: { x: action.x, y: action.y },
            };
          else if (
            (action.kind === "paste" || action.kind === "key") &&
            !row.privacy?.regions.length
          )
            row.marker = {
              actor: "person",
              at: performance.now(),
              version: generation,
              seq: (row.marker?.seq ?? 0) + 1,
              kind: action.kind === "key" && action.keys.includes("Tab") ? "switch" : "input",
              sample: "field",
            };
          else row.marker = undefined;
          record(
            row,
            "person",
            action.kind === "launch"
              ? "launch"
              : action.kind === "click"
                ? action.button >= 4
                  ? "scroll"
                  : "click"
                : action.kind === "key" && action.keys.includes("Tab")
                  ? "switch"
                  : "input",
          );
        }
        if (probe !== undefined && row.learning) this.observe(row, probe);
        if (action.kind === "frame" && row.observations) observations = row.observations.slice();
        frame = packet.frame;
        target = packet.target;
      }
    }
    return {
      supported: available() && !this.locked,
      ...(action.kind === "frame" || action.kind === "preview"
        ? {}
        : { capacity: this.capacity() }),
      items: [...this.active.values()].map(
        ({ id, thread, name, apps, manual, worker, privacy, learning }) => ({
          ...(learning ? { learning } : {}),
          ...(privacy ? { privacy } : {}),
          ...(worker ? { worker } : {}),
          id,
          thread,
          name,
          apps,
          manual,
          controlVersion: this.version(thread),
        }),
      ),
      protectedDetached: [...this.layouts.keys()].filter(
        (t) => this.bound.has(t) && !this.active.has(t) && !this.starting.has(t),
      ),
      detached: [...this.bound].filter((t) => !this.active.has(t) && !this.starting.has(t)),
      ...(events ? { events } : {}),
      ...(observations ? { observations } : {}),
      ...(recipe ? { recipe } : {}),
      ...(frame && cursor ? { cursor } : {}),
      ...(frame ? { frame } : {}),
      ...(target ? { target } : {}),
    };
  }
  async take(thread: string) {
    const row = this.active.get(thread);
    if (row && !row.manual) await this.request({ kind: "take", id: row.id });
  }
  async pauseAll() {
    await Promise.all(
      [...this.active.values()].map(async (row) => {
        row.manual = true;
        row.approval = undefined;
        row.learning = false;
        this.bump(row.thread);
        row.actions.reset();
        await row.client.stop().catch(() => undefined);
      }),
    );
  }
  close() {
    this.stopped = true;
    this.unbind();
    for (const row of this.active.values()) row.helper.stop();
  }
}
