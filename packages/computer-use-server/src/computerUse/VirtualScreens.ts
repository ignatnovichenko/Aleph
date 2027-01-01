import {
  desktopCapacity,
  provideDesktops,
  workerScreen,
  type DesktopDemand,
  type DesktopLease,
} from "../../../../apps/server/src/agentDesktops.ts";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { dirname, join } from "node:path";
import * as fs from "node:fs";
import type { ScreenAction, ScreenApp, Screens } from "@t3tools/computer-use-contracts/rpc";
import { McpComputerUseClient } from "./McpComputerUseClient.ts";
import { ComputerUseLanes } from "./ComputerUseLanes.ts";
import { DesktopActions } from "./OpenSkydive.ts";

type Packet = {
  ok: boolean;
  env?: Record<string, string>;
  apps?: ScreenApp[];
  target?: { role: string; label: string };
  frame?: string;
};
const failure = () =>
  new Error(
    "The separate display is unavailable. Check Xvfb, GTK, D-Bus and application dependencies.",
  );
const blocked = () =>
  new Error("The separate display is paused or disconnected. No input was sent.");
const helper = join(dirname(process.execPath), "resources", "virtual-display.py");
const available = () =>
  process.platform === "linux" && fs.existsSync(helper) && fs.existsSync("/usr/bin/python3");

// One authenticated local graphics server, one AT-SPI session and one MCP
// connection per screen. Coordinates and frames never use the parent DISPLAY.
function startHelper(onClose: () => void) {
  const child = spawn("/usr/bin/python3", ["-I", "-u", helper], {
    cwd: "/tmp",
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      LANG: process.env.LANG || "C.UTF-8",
      ...(process.env.GI_TYPELIB_PATH ? { GI_TYPELIB_PATH: process.env.GI_TYPELIB_PATH } : {}),
    },
    stdio: ["pipe", "pipe", "ignore"],
  });
  let closed = false;
  const lines = createInterface({ input: child.stdout });
  let pending: ((result: Packet) => void) | undefined;
  const stop = () => {
    if (closed) return;
    closed = true;
    pending?.({ ok: false });
    child.stdin.end();
    if (child.exitCode === null)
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
  const call = (req?: ScreenAction) =>
    new Promise<Packet>((resolve, reject) => {
      if (closed || pending) {
        reject(failure());
        return;
      }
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
    send(req: ScreenAction) {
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
  private locked = false;
  private stopped = false;
  private readonly unbind: () => void;
  private reserved = 0;
  private readonly transfers = new Set<string>();
  private readonly interrupt: (thread: string) => void;
  constructor(settingsPath: string, interrupt: (thread: string) => void) {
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
    this.file = join(dirname(settingsPath), "virtual-displays.json");
    try {
      if (fs.existsSync(this.file)) {
        const names: unknown = JSON.parse(fs.readFileSync(this.file, "utf8"));
        if (!Array.isArray(names) || names.some((n) => typeof n !== "string")) throw blocked();
        for (const n of names) this.bound.add(n);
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
    if (!available() || this.stopped || this.locked) return;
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
        if (!fresh || target.previous !== previous || !workerScreen(target.thread)) throw blocked();
        release();
        const { thread, name, app, taskId, agentId, supervised } = target;
        const worker = { taskId, agentId, supervised };
        if (previous) {
          const row = this.active.get(previous);
          if (!row?.worker || row.transferring || this.active.has(thread) || this.stopped)
            throw blocked();
          row.transferring = true;
          try {
            row.manual = true;
            this.bump(previous);
            row.actions.reset();
            await row.client.stop();
            if (this.active.get(previous) !== row || this.stopped) throw blocked();
            // The old holder remains permanently barred from all displays.
            this.active.delete(previous);
            this.bump(thread);
            row.trace = undefined;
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
          if (this.active.get(thread) !== row || version !== this.version(thread)) throw blocked();
          row.manual = false;
          this.bump(thread);
        } catch (e) {
          row.helper.stop();
          throw e;
        }
      },
    };
  }
  private persist(thread: string, bind: boolean) {
    if (this.locked) throw blocked();
    const next = new Set(this.bound);
    if (bind) next.add(thread);
    else next.delete(thread);
    const tmp = this.file + "." + randomUUID();
    fs.mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(tmp, JSON.stringify([...next]), { flag: "wx", mode: 0o600 });
    fs.renameSync(tmp, this.file);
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
    if (!screen || screen.manual) throw blocked();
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
    const id = randomUUID();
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
      this.active.set(thread, {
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
  agentEvent(thread: string, version: number, tool: string) {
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
    record(row, "agent", kind);
  }
  async request(action: ScreenAction): Promise<Screens> {
    let events: ScreenEvent[] | undefined;
    let frame: string | undefined;
    let target: Packet["target"];
    if (action.kind === "create") await this.create(action);
    else if (action.kind === "release") {
      if (
        this.active.has(action.thread) ||
        this.starting.has(action.thread) ||
        !this.bound.has(action.thread)
      )
        throw blocked();
      this.persist(action.thread, false);
    } else if (action.kind !== "list") {
      const row = [...this.active.values()].find((s) => s.id === action.id);
      if (
        !row ||
        row.transferring ||
        (action.expectedThread && action.expectedThread !== row.thread)
      )
        throw failure();
      if (action.kind === "close") row.helper.stop();
      else if (action.kind === "resume" || action.kind === "take") {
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
        const packet = await row.helper.send(action);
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
        frame = packet.frame;
        target = packet.target;
      }
    }
    return {
      supported: available() && !this.locked,
      ...(action.kind === "frame" || action.kind === "preview"
        ? {}
        : { capacity: this.capacity() }),
      items: [...this.active.values()].map(({ id, thread, name, apps, manual, worker }) => ({
        ...(worker ? { worker } : {}),
        id,
        thread,
        name,
        apps,
        manual,
      })),
      detached: [...this.bound].filter((t) => !this.active.has(t) && !this.starting.has(t)),
      ...(events ? { events } : {}),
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
