// oxlint-disable effecttsgo/node-builtin-import -- the private link identity belongs to this desktop profile.
import * as NodePath from "node:path";
import type { DotCommand, DotResult } from "@t3tools/contracts/ipc";
import { ensureDirectory, type ProfileContext } from "./profiles.ts";
import { isJson } from "./pulse/parser.ts";
import { NativeChannel, nativeProcess } from "./nativeChannel.ts";
import { DotMailbox } from "./dotMail.ts";

const off: DotResult = { link: { phase: "off" } };
const failed: DotResult = { link: { phase: "failed" }, error: "unavailable" };
class DotController {
  private readonly ctx: ProfileContext & { now: () => number };
  private readonly mail: DotMailbox;
  private current: NativeChannel<DotResult> | undefined;
  private starting: Promise<void> | undefined;
  private generation = 0;
  private closed = false;
  constructor(ctx: ProfileContext & { now: () => number }) {
    this.ctx = ctx;
    this.mail = new DotMailbox(ctx);
  }
  private async start() {
    if (this.current || this.closed) return;
    if (this.starting) return this.starting;
    const generation = this.generation;
    const state = NodePath.join(this.ctx.state, "aleph-dot-link");
    this.starting = ensureDirectory(state)
      .then(() => {
        if (this.closed || generation !== this.generation) return;
        const child = nativeProcess(this.ctx, "dot-link");
        const instance = new NativeChannel<DotResult>(
          child,
          () => {
            if (this.current === instance) this.current = undefined;
          },
          (line) => {
            const packet: { id: number; result: DotResult } = JSON.parse(line);
            const link = packet.result.link;
            if (
              !link ||
              (link.loginURL && new URL(link.loginURL).origin !== "https://login.tailscale.com") ||
              (link.endpoint &&
                !/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+\.ts\.net\/mcp$/u.test(link.endpoint))
            )
              return { id: packet.id, result: failed };
            return packet;
          },
        );
        this.current = instance;
        child.stdin.write(JSON.stringify({ state }) + "\n");
      })
      .finally(() => {
        this.starting = undefined;
      });
    await this.starting;
  }
  private stop() {
    this.generation++;
    this.current?.end();
  }
  close() {
    this.closed = true;
    this.stop();
    this.mail.close();
  }
  async run(input: unknown): Promise<DotResult> {
    if (this.closed || !isJson(input) || typeof input.op !== "string") return { error: "invalid" };
    const op = input.op;
    if (["info", "check", "connect", "signOut", "forget", "send"].includes(op))
      return this.mail.run(input as DotCommand);
    if (op === "stopLink") {
      this.stop();
      return off;
    }
    if (op === "startLink") await this.start();
    const link = this.current;
    if (op === "badge") {
      if (!link) return { badge: -1 };
      const r: DotResult = await link.request({ op: "status" });
      if (r.error) return { error: r.error };
      if (r.link?.published || r.link?.phase === "published")
        return { badge: r.link.inbox?.length ?? 0 };
      return r.link?.phase === "off" ? { badge: -1 } : {};
    }
    if (!link) return op === "link" ? off : failed;
    switch (op) {
      case "startLink":
      case "link":
        return link.request({ op: "status" });
      case "publish":
      case "rotate":
        return link.request({ op });
      case "share": {
        const e = input.entry;
        if (
          !isJson(e) ||
          typeof e.kind !== "string" ||
          !["file", "note", "result", "task"].includes(e.kind) ||
          typeof e.title !== "string" ||
          typeof e.text !== "string" ||
          Buffer.byteLength(e.title) > 280 ||
          Buffer.byteLength(e.text) > 48000 ||
          e.text.includes("\0")
        )
          return { error: "invalid" };
        return link.request({ op, entry: { kind: e.kind, title: e.title, text: e.text } });
      }
      case "remove":
        if (typeof input.id === "string" && /^[\w-]{24}$/u.test(input.id))
          return link.request({ op, entry: { id: input.id } });
    }
    return { error: "invalid" };
  }
}
const controllers = new Map<string, { controller: DotController; uses: number }>();
export function acquireDot(ctx: ProfileContext & { now: () => number }) {
  let current = controllers.get(ctx.state);
  if (!current) {
    current = { controller: new DotController(ctx), uses: 0 };
    controllers.set(ctx.state, current);
  }
  const entry = current;
  entry.uses++;
  return {
    run: (arg: unknown) => entry.controller.run(arg).catch(() => failed),
    close: () => {
      if (--entry.uses === 0) {
        controllers.delete(ctx.state);
        entry.controller.close();
      }
    },
  };
}
