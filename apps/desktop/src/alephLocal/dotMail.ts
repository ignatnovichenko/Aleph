// oxlint-disable effecttsgo/node-builtin-import -- local storage and private mail process streams.
// oxlint-disable effecttsgo/global-timers -- abort a stuck SMTP or IMAP process without retrying deliveries.
import * as NodePath from "node:path";
import { safeStorage } from "electron";
import type { DotCommand, DotError, DotMail, DotResult } from "@t3tools/contracts/ipc";
import { isLinuxKeyringEncryptionAvailable } from "../electron/ElectronSafeStorage.ts";
import { inspectFile, replaceFile, type FileState, type ProfileContext } from "./profiles.ts";
import { nativeProcess } from "./nativeChannel.ts";
import { isJson } from "./pulse/parser.ts";

type Incoming = Pick<DotMail, "id" | "subject" | "text" | "at" | "clipped"> & {
  verified: boolean;
  refs?: string[];
};
type Reply = {
  error?: DotError;
  validity?: number;
  after?: number;
  more?: boolean;
  messages?: Incoming[];
};
type Account = {
  address: string;
  dot: string;
  after: number;
  validity: number;
  since: number;
  checked: number;
  encrypted?: string;
  messages: DotMail[];
};

const MAX_LOG = 16 * 1024 * 1024;
const MAX_VISIBLE = 2000;
const addressPattern = /^[a-z0-9._+-]{1,64}@(gmail\.com|googlemail\.com)$/u;
const dotPattern = /^[a-z0-9._+-]{1,64}@([a-z0-9-]{1,63}\.)?dotmail\.com$/u;

// Only authenticated replies with an explicit reference can join a conversation.
// Matching by subject would merge unrelated tasks with the same title.
function appendReplies(messages: DotMail[], updates: Incoming[]) {
  const known = new Map(messages.map((m) => [m.id, m]));
  for (const mail of updates) {
    if (known.has(mail.id)) continue;
    const previous = mail.verified
      ? mail.refs?.map((id) => known.get(id)).find((m) => m && m.from !== "unverified")
      : undefined;
    const next: DotMail = {
      id: mail.id,
      at: mail.at,
      text: mail.text,
      subject: mail.subject,
      thread: previous?.thread ?? mail.id,
      from: mail.verified ? "dot" : "unverified",
      ...(mail.clipped ? { clipped: true } : {}),
    };
    if (previous?.uncertain) delete previous.uncertain;
    messages.push(next);
    known.set(mail.id, next);
  }
}

export class DotMailbox {
  private readonly ctx: ProfileContext & { now: () => number };
  private readonly path: string;
  private account: Account | undefined;
  private secret = "";
  private before: FileState | undefined;
  private vault = false;
  private closed = false;
  private child: ReturnType<typeof nativeProcess> | undefined;
  private busy = false;
  constructor(ctx: ProfileContext & { now: () => number }) {
    this.ctx = ctx;
    this.path = NodePath.join(ctx.state, "aleph-dot.json");
  }
  close() {
    this.closed = true;
    this.secret = "";
    this.child?.kill();
  }
  private async load() {
    if (this.before) return;
    const state = await inspectFile(this.path, MAX_LOG, true);
    this.vault = await isLinuxKeyringEncryptionAvailable().catch(() => false);
    if (state.text) {
      const account: Account = JSON.parse(state.text);
      if (
        !addressPattern.test(account.address) ||
        !dotPattern.test(account.dot) ||
        !Array.isArray(account.messages) ||
        !account.validity ||
        !account.since
      )
        throw new Error("storage");
      this.account = account;
      if (account.encrypted && this.vault) {
        const data = Buffer.from(account.encrypted, "base64");
        if (data.toString("latin1", 0, 3) === "v11") {
          this.secret = await safeStorage.decryptStringAsync(data).then(
            (r) => r.result,
            () => "",
          );
        }
      }
    }
    this.before = state;
  }
  private async save(next?: Account) {
    if (!this.before) throw new Error("storage");
    // Only the local cache is bounded. Mail remains in the owner's Gmail.
    if (next) next.messages = next.messages.slice(-MAX_VISIBLE);
    let serialized = next ? JSON.stringify(next) : "";
    while (next && next.messages.length && Buffer.byteLength(serialized) > MAX_LOG) {
      next.messages = next.messages.slice(32);
      serialized = JSON.stringify(next);
    }
    await replaceFile(this.path, this.before, serialized, MAX_LOG);
    this.before = { text: serialized, exists: true, mode: 0o600 };
    this.account = next;
  }
  private info(): DotResult {
    const a = this.account;
    return {
      vault: this.vault,
      messages: a?.messages ?? [],
      ...(a
        ? {
            account: {
              address: a.address,
              dot: a.dot,
              connected: !!this.secret,
              remembered: !!a.encrypted,
              lastCheck: a.checked,
            },
          }
        : {}),
    };
  }
  private exchange(payload: object, posting = false): Promise<Reply> {
    if (this.closed) return Promise.resolve({ error: "offline" });
    const child = nativeProcess(this.ctx, "mail");
    this.child = child;
    return new Promise((resolve) => {
      let done = false;
      let data = "";
      const invalid: Reply = { error: posting ? "uncertain" : "network" };
      const complete = (r: Reply) => {
        if (done) return;
        done = true;
        clearTimeout(limit);
        if (this.child === child) this.child = undefined;
        if (child.exitCode === null && child.signalCode === null) child.kill();
        resolve(r);
      };
      const limit = setTimeout(() => complete(invalid), 60000);
      child.once("error", () => complete(invalid));
      child.stdin.once("error", () => complete(invalid));
      child.stdout.once("error", () => complete(invalid));
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        data += chunk;
        if (data.length > 3 * 1024 * 1024) complete(invalid);
      });
      child.once("close", (code) => {
        if (done) return;
        try {
          const result: Reply = JSON.parse(data);
          complete(code === 0 && isJson(result) ? result : invalid);
        } catch {
          complete(invalid);
        }
      });
      child.stdin.end(JSON.stringify(payload));
    });
  }
  private async connect(input: Extract<DotCommand, { op: "connect" }>): Promise<DotResult> {
    if (
      typeof input.address !== "string" ||
      typeof input.dot !== "string" ||
      typeof input.password !== "string" ||
      typeof input.remember !== "boolean"
    )
      return { error: "invalid" };
    const address = input.address.trim().toLowerCase(),
      dot = input.dot.trim().toLowerCase(),
      secret = input.password.replaceAll(" ", "");
    if (
      !addressPattern.test(address) ||
      !dotPattern.test(dot) ||
      !/^[a-zA-Z0-9]{16}$/u.test(secret)
    )
      return { error: "invalid" };
    const old = this.account;
    if (old && (old.address !== address || old.dot !== dot)) return { error: "changed" };
    const since = this.ctx.now();
    const r = await this.exchange({ op: "verify", address, dot, secret });
    if (r.error || !r.validity || this.closed) return { error: r.error ?? "network" };
    const account: Account = old
      ? { ...old }
      : {
          address,
          dot,
          validity: r.validity,
          after: r.after ?? 0,
          checked: since,
          since,
          messages: [],
        };
    delete account.encrypted;
    if (input.remember) {
      if (!this.vault) return { error: "storage" };
      const encrypted = await safeStorage.encryptStringAsync(secret);
      if (encrypted.toString("latin1", 0, 3) !== "v11") return { error: "storage" };
      account.encrypted = encrypted.toString("base64");
    }
    await this.save(account);
    if (!this.closed) this.secret = secret;
    return this.info();
  }
  private async check(a: Account): Promise<DotResult> {
    const { address, dot, after, validity, since } = a;
    const r = await this.exchange({
      op: "check",
      address,
      dot,
      secret: this.secret,
      after,
      validity,
      since,
    });
    if (r.error || !r.validity) return { error: r.error ?? "imap" };
    const messages = a.messages.map((m) => ({ ...m }));
    appendReplies(messages, r.messages ?? []);
    await this.save({
      ...a,
      messages,
      after: r.after ?? 0,
      validity: r.validity,
      checked: this.ctx.now(),
    });
    return { ...this.info(), more: r.more === true };
  }
  private async send(a: Account, input: Extract<DotCommand, { op: "send" }>): Promise<DotResult> {
    if (
      typeof input.body !== "string" ||
      !input.body.trim() ||
      Buffer.byteLength(input.body) > 40000 ||
      typeof input.thread !== "string" ||
      typeof input.token !== "string" ||
      !/^[a-f0-9]{32}$/u.test(input.token)
    )
      return { error: "invalid" };
    const id = "aleph-" + input.token + "@gmail.com";
    const duplicate = a.messages.find((m) => m.id === id);
    if (duplicate)
      return {
        ...this.info(),
        thread: duplicate.thread,
        ...(duplicate.uncertain ? { error: "uncertain" as const } : {}),
      };
    const prev = input.thread ? a.messages.findLast((m) => m.thread === input.thread) : undefined;
    if (input.thread && (!prev || prev.from === "unverified")) return { error: "missing" };
    const body = input.body.trim();
    const title = prev?.subject || body.split(/\r?\n/u)[0] || body;
    const subject =
      Array.from(title.replace(/[\u0000-\u001f]/gu, " ").trim())
        .slice(0, 86)
        .join("") || "Aleph";
    const thread = prev?.thread ?? id;
    const message: DotMail = {
      id,
      thread,
      at: this.ctx.now(),
      text: body,
      from: "me",
      subject,
      uncertain: true,
    };
    // Persist the id before SMTP DATA. A crash or timeout must never cause a
    // second delivery. A human can check Sent before composing another message.
    await this.save({ ...a, messages: [...a.messages, message] });
    try {
      const r = await this.exchange(
        {
          op: "send",
          address: a.address,
          dot: a.dot,
          secret: this.secret,
          id,
          subject: prev && !/^re:/iu.test(subject) ? "Re: " + subject : subject,
          body,
          replyTo: prev?.id,
          root: prev?.thread,
        },
        true,
      );
      if (r.error === "uncertain") return { ...this.info(), error: "uncertain", thread };
      if (r.error) {
        await this.save(a);
        return { error: r.error };
      }
      const final = { ...message };
      delete final.uncertain;
      await this.save({ ...a, messages: [...a.messages, final] });
      return { ...this.info(), thread };
    } catch {
      return { ...this.info(), error: "uncertain", thread };
    }
  }
  async run(input: DotCommand): Promise<DotResult> {
    if (this.busy || this.closed) return { error: "busy" };
    this.busy = true;
    try {
      await this.load();
      if (this.closed) return { error: "offline" };
      if (input.op === "info") return this.info();
      if (input.op === "forget") {
        this.secret = "";
        await this.save();
        return this.info();
      }
      if (input.op === "connect") return await this.connect(input);
      const a = this.account;
      if (!a) return { error: "missing" };
      if (input.op === "signOut") {
        this.secret = "";
        const account = { ...a };
        delete account.encrypted;
        await this.save(account);
        return this.info();
      }
      if (!this.secret) return { error: "auth" };
      if (input.op === "send") return await this.send(a, input);
      if (input.op === "check") return await this.check(a);
      return { error: "invalid" };
    } catch {
      return { error: "storage" };
    } finally {
      this.busy = false;
    }
  }
}
