import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { dirname, join } from "node:path";
import * as fs from "node:fs";
import type { ScreenAction, ScreenApp, Screens } from "@t3tools/computer-use-contracts/rpc";
import { McpComputerUseClient } from "./McpComputerUseClient.ts";
import { ComputerUseLanes } from "./ComputerUseLanes.ts";
import { DesktopActions } from "./OpenSkydive.ts";

type Packet = { ok: boolean; env?: Record<string, string>; apps?: ScreenApp[]; frame?: string };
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
type Screen = {
  thread: string;
  name: string;
  id: string;
  apps: ScreenApp[];
  lanes: ComputerUseLanes;
  helper: ReturnType<typeof startHelper>;
  manual: boolean;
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
  private readonly interrupt:(thread:string)=>void;
  constructor(settingsPath:string,interrupt:(thread:string)=>void){
    this.interrupt=interrupt;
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
    if (!thread || !this.bound.has(thread)) return undefined;
    const screen = this.active.get(thread);
    if (!screen || screen.manual) throw blocked();
    return screen;
  }
  note(thread: string) {
    if (!this.bound.has(thread)) return undefined;
    const live = this.active.get(thread);
    return live && !live.manual
      ? "The owner assigned this chat a separate Linux screen. For screen actions use the computer-use tools only. Use list_apps to identify the actual target. The shell, ordinary browser tools and other chats DO NOT use this screen. Never fall back to those tools to control it."
      : "Your separate Linux screen is paused or disconnected. Do not try another display or use a different tool to continue. Wait for the owner.";
  }
  private async create(action: Extract<ScreenAction, { kind: "create" }>) {
    const { thread, name } = action;
    if (!available() || this.stopped || this.starting.has(thread) || this.active.has(thread))
      throw failure();
    this.persist(thread, true);
    this.starting.add(thread);
    const id = randomUUID();
    const helper = startHelper(() => {
      const old = this.active.get(thread);
      if (old?.id === id) {
        this.active.delete(thread);
        this.bump(thread);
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
  async request(action: ScreenAction): Promise<Screens> {
    let frame: string | undefined;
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
      if (!row) throw failure();
      if (action.kind === "close") row.helper.stop();
      else if (action.kind === "resume" || action.kind === "take") {
        row.manual = action.kind === "take";
        this.bump(row.thread);
        row.actions.reset();
        if (row.manual) await row.client.stop();
      } else {
        if (action.kind !== "frame" && !row.manual) throw blocked();
        const generation = this.version(row.thread);
        const packet = await row.helper.send(action);
        if (this.version(row.thread) !== generation) throw blocked();
        frame = packet.frame;
      }
    }
    return {
      supported: available() && !this.locked,
      items: [...this.active.values()].map(({ id, thread, name, apps, manual }) => ({
        id,
        thread,
        name,
        apps,
        manual,
      })),
      detached: [...this.bound].filter((t) => !this.active.has(t) && !this.starting.has(t)),
      ...(frame ? { frame } : {}),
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
    for (const row of this.active.values()) row.helper.stop();
  }
}
