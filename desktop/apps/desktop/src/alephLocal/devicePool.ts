// oxlint-disable effecttsgo/node-builtin-import -- native application state lives under the desktop profile.
import * as NodePath from "node:path";
import { NativeChannel, nativeProcess } from "./nativeChannel.ts";
import type { PoolRequest, PoolResult, PoolState } from "@t3tools/contracts/ipc";
import {
  ensureDirectory,
  inspectFile,
  profiles,
  replaceFile,
  type ProfileContext,
} from "./profiles.ts";
import { isJson } from "./pulse/parser.ts";

type Packet = { id: number; result: PoolResult; state?: PoolState };
const off: PoolResult = { state: { phase: "off" } };
const failed: PoolResult = { state: { phase: "failed" }, error: "unavailable" };

class Controller {
  private current: NativeChannel<PoolResult> | undefined;
  private init: Promise<void> | undefined;
  private active = false;
  private stopped = false;
  private root: string;
  private preference: string;
  private readonly ctx: ProfileContext;
  constructor(ctx: ProfileContext) {
    this.ctx = ctx;
    this.root = NodePath.join(ctx.state, "aleph-computers");
    this.preference = NodePath.join(ctx.state, "aleph-computers.json");
  }
  async start() {
    if (this.current || this.stopped || !this.active) return;
    if (this.init) return this.init;
    const open = async () => {
      await ensureDirectory(this.root);
      const state = this.root;
      const accounts = (await profiles(this.ctx))
        .filter((p) => p.account.driver === "codex")
        .map((p) => ({ id: p.account.id, name: p.account.name, home: p.home }));
      if (this.stopped || !this.active) return;
      const child = nativeProcess(this.ctx, "pool");
      const instance = new NativeChannel<PoolResult>(
        child,
        () => {
          if (this.current === instance) this.current = undefined;
        },
        (line) => {
          const packet: Packet = JSON.parse(line);
          const loginURL = packet.state?.loginURL;
          if (loginURL && new URL(loginURL).origin !== "https://login.tailscale.com")
            return { id: packet.id, result: failed };
          return {
            id: packet.id,
            result: { ...packet.result, ...(packet.state ? { state: packet.state } : {}) },
          };
        },
      );
      this.current = instance;
      child.stdin.write(JSON.stringify({ state, profiles: accounts }) + "\n");
    };
    this.init = open().finally(() => {
      this.init = undefined;
    });
    return this.init;
  }
  async restore() {
    const pref = await inspectFile(this.preference, 1024);
    if (this.stopped) return;
    this.active = pref.text.trim() === "enabled";
    if (this.active) await this.start();
  }
  private async setActive(on: boolean) {
    const pref = await inspectFile(this.preference, 1024);
    await replaceFile(this.preference, pref, on ? "enabled\n" : "disabled\n");
    this.active = on;
  }
  async run(input: unknown): Promise<PoolResult> {
    if (!isJson(input) || !isJson(input.query) || this.stopped) return failed;
    const op = input.query.op;
    if (
      typeof op !== "string" ||
      !["status", "connect", "pause", "logout", "team", "list", "read", "send"].includes(op)
    )
      return { error: "invalid" };
    if (op === "connect" && !this.active) await this.setActive(true);
    if (!this.active) return op === "status" || op === "pause" ? off : { error: "offline" };
    if (op === "pause" || op === "logout") {
      if (op === "logout") {
        await this.start();
        const reply = await this.current?.request({ query: { op: "logout" } });
        if (!reply || reply.error) return reply ?? failed;
      }
      try {
        await this.setActive(false);
      } finally {
        this.active = false;
        this.current?.end();
      }
      return off;
    }
    await this.start();
    if (!this.current) return failed;
    if (op === "connect") return this.current.request({ query: { op: "status" } });
    // Native decoding uses a closed operation set and validates every field.
    return this.current.request(input as PoolRequest, op === "send");
  }
  close() {
    this.stopped = true;
    this.current?.end();
  }
}

const pools = new Map<string, { controller: Controller; ready: Promise<void>; uses: number }>();

export function acquirePool(ctx: ProfileContext) {
  let entry = pools.get(ctx.state);
  if (!entry) {
    const controller = new Controller(ctx);
    entry = { controller, ready: controller.restore().catch(() => {}), uses: 0 };
    pools.set(ctx.state, entry);
  }
  const link = entry;
  link.uses++;
  return {
    run: async (input: unknown) => {
      await link.ready;
      return link.controller.run(input).catch(() => failed);
    },
    close: () => {
      if (--link.uses !== 0) return;
      pools.delete(ctx.state);
      link.controller.close();
    },
  };
}
