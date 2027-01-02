// oxlint-disable effecttsgo/node-builtin-import -- own one packaged child and its private stdin/stdout pair.
// oxlint-disable effecttsgo/global-timers -- each IPC request has a deadline tied to its child's lifecycle.
import * as NodeChildProcess from "node:child_process";
import type * as NodeStream from "node:stream";
import * as NodeReadline from "node:readline";
import * as NodePath from "node:path";
import type { ProfileContext } from "./profiles.ts";

export function nativeProcess(ctx: ProfileContext, mode: "pool" | "dot-link" | "mail") {
  const { home, env } = ctx;
  // Do not inherit auth keys, Node flags, arbitrary control URLs, or provider
  // tokens. Codex reads its own local login. Mail is a separate short-lived
  // process, with credentials passed through stdin only.
  return NodeChildProcess.spawn(
    NodePath.join(process.resourcesPath, "aleph-pool", "aleph-pool"),
    mode === "pool" ? [] : [mode],
    {
      cwd: home,
      stdio: ["pipe", "pipe", "ignore"],
      env: {
        HOME: home,
        PATH: env.PATH || "/usr/local/bin:/usr/bin:/bin",
        USER: env.USER,
        LANG: env.LANG || "C.UTF-8",
        XDG_CONFIG_HOME: env.XDG_CONFIG_HOME,
        XDG_DATA_HOME: env.XDG_DATA_HOME,
        XDG_RUNTIME_DIR: env.XDG_RUNTIME_DIR,
        DBUS_SESSION_BUS_ADDRESS: env.DBUS_SESSION_BUS_ADDRESS,
        GOMAXPROCS: "2",
        GOMEMLIMIT: "128MiB",
      },
    },
  );
}

type Transport = NodeChildProcess.ChildProcessByStdio<
  NodeStream.Writable,
  NodeStream.Readable,
  null
>;
type Failure = { error: "busy" | "invalid" | "uncertain" | "offline" };
type Waiter<R> = { settle: (r: R | Failure) => void; send: boolean };

export class NativeChannel<R> {
  private serial = 0;
  private requests = new Map<number, Waiter<R>>();
  private ended = false;
  private readonly child: Transport;
  private readonly onExit: () => void;
  constructor(
    child: Transport,
    onExit: () => void,
    decode: (line: string) => { id: number; result: R },
  ) {
    this.child = child;
    this.onExit = onExit;
    child.once("close", () => this.end());
    child.once("error", () => this.end());
    child.stdin.on("error", () => this.end());
    child.stdout.on("error", () => this.end());
    const lines = NodeReadline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on("error", () => this.end());
    lines.on("line", (line) => {
      try {
        const packet = decode(line);
        this.requests.get(packet.id)?.settle(packet.result);
      } catch {
        this.end();
      }
    });
  }
  end() {
    if (this.ended) return;
    this.ended = true;
    this.onExit();
    for (const { send, settle } of this.requests.values())
      settle({ error: send ? "uncertain" : "offline" });
    this.child.stdin.end();
    const child = this.child;
    if (child.exitCode !== null || child.signalCode !== null) return;
    const stop = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill();
    }, 3500);
    stop.unref();
    child.once("close", () => clearTimeout(stop));
  }
  request(input: object, send = false): Promise<R | Failure> {
    if (this.ended) return Promise.resolve({ error: "offline" });
    if (this.requests.size >= 48) return Promise.resolve({ error: "busy" });
    const id = ++this.serial;
    const line = JSON.stringify({ ...input, id }) + "\n";
    if (Buffer.byteLength(line) > 2 * 1024 * 1024) return Promise.resolve({ error: "invalid" });
    return new Promise((resolve) => {
      const timeout = setTimeout(
        () => settle({ error: send ? "uncertain" : "offline" }),
        send ? 28000 : 15000,
      );
      const settle = (result: R | Failure) => {
        clearTimeout(timeout);
        this.requests.delete(id);
        resolve(result);
      };
      this.requests.set(id, { settle, send });
      this.child.stdin.write(line);
    });
  }
}
