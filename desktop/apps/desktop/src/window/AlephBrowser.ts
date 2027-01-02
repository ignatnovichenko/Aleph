// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date, effecttsgo/global-timers -- Native messaging is a local IPC boundary owned by the Electron window.
import * as NodeNet from "node:net";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import * as NodeChildProcess from "node:child_process";
import { shell, type BrowserWindow } from "electron";
import type { BrowserCommand, BrowserSnapshot, TabShare, TabField } from "@t3tools/contracts/ipc";
import { ALEPH_BROWSER } from "../ipc/channels.ts";

function share(data: Record<string, unknown>): TabShare | undefined {
  const { origin, token, excerpt, note, fields } = data;
  if (
    typeof token !== "string" ||
    !/^[a-f0-9-]{36}$/.test(token) ||
    typeof origin !== "string" ||
    origin.length > 320 ||
    typeof excerpt !== "string" ||
    excerpt.length > 6000 ||
    typeof note !== "string" ||
    note.length > 1000 ||
    !Array.isArray(fields) ||
    fields.length > 12 ||
    (!fields.length && !excerpt.trim())
  )
    return;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return;
  }
  if (
    url.origin !== origin ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
    )
  )
    return;
  const accepted: TabField[] = [];
  for (const raw of fields) {
    if (
      !raw ||
      typeof raw.id !== "string" ||
      !/^f([1-9]|1[0-2])$/.test(raw.id) ||
      accepted.some((f) => f.id === raw.id) ||
      typeof raw.label !== "string" ||
      !raw.label.trim() ||
      raw.label.length > 90 ||
      !Number.isInteger(raw.max) ||
      raw.max < 1 ||
      raw.max > 3000
    )
      return;
    accepted.push({ id: raw.id, label: raw.label, max: raw.max });
  }
  return { origin, token, excerpt, note, fields: accepted, until: Date.now() + 15 * 60 * 1000 };
}
function write(socket: NodeNet.Socket, payload: unknown) {
  if (socket.destroyed || !socket.writable || socket.writableLength > 131072) return false;
  const bytes = Buffer.from(JSON.stringify(payload));
  const head = Buffer.alloc(4);
  head.writeUInt32LE(bytes.length);
  socket.write(Buffer.concat([head, bytes]));
  return true;
}
function readMessages(
  socket: NodeNet.Socket,
  accept: (message: Record<string, unknown>) => boolean,
) {
  let pending: Buffer = Buffer.alloc(0);
  socket.on("data", (bytes: Buffer) => {
    pending = Buffer.concat([pending, bytes]);
    while (pending.length >= 4) {
      const n = pending.readUInt32LE();
      if (!n || n > 65536) {
        socket.destroy();
        return;
      }
      if (pending.length < n + 4) return;
      const packet = pending.subarray(4, n + 4);
      pending = pending.subarray(n + 4);
      try {
        const value: unknown = JSON.parse(packet.toString("utf8"));
        if (!value || typeof value !== "object" || !accept(value as Record<string, unknown>)) {
          socket.destroy();
          return;
        }
      } catch {
        socket.destroy();
        return;
      }
    }
  });
}
async function clearStale(path: string) {
  const stat = await NodeFSP.lstat(path).catch(() => null);
  if (!stat) return;
  if (!stat.isSocket() || stat.uid !== process.getuid?.()) throw Error();
  const stale = await new Promise<boolean>((resolve) => {
    const probe = NodeNet.createConnection(path);
    probe.once("connect", () => {
      probe.destroy();
      resolve(false);
    });
    probe.once("error", (error: NodeJS.ErrnoException) => resolve(error.code === "ECONNREFUSED"));
    probe.setTimeout(800, () => {
      probe.destroy();
      resolve(false);
    });
  });
  const current = await NodeFSP.lstat(path);
  if (!stale || stat.ino !== current.ino || stat.dev !== current.dev) throw Error();
  await NodeFSP.unlink(path);
}

export function bindAlephBrowser(main: BrowserWindow, resourcesPath: string, origins: string[]) {
  const owner = main.webContents;
  const root = NodePath.join(NodeOS.homedir(), ".cache", "aleph-tabs"),
    path = NodePath.join(root, "bridge.sock");
  const host = NodePath.join(resourcesPath, "browser-host.py");
  const clients = new Set<NodeNet.Socket>();
  const shared = new Map<
    string,
    { socket: NodeNet.Socket; item: TabShare; timer: ReturnType<typeof setTimeout> }
  >();
  let scope = "",
    folder = "",
    server: NodeNet.Server | undefined,
    serial = 0,
    changing = false;
  const snapshot = (): BrowserSnapshot => ({
    enabled: !!server?.listening,
    scope,
    folder,
    tabs: [...shared.values()].map((v) => v.item),
  });
  const trusted = () =>
    !owner.isDestroyed() && origins.some((origin) => owner.getURL().startsWith(origin + "/"));
  function push() {
    if (trusted()) owner.send(ALEPH_BROWSER, snapshot());
  }
  function remove(token: string, notify = true) {
    const record = shared.get(token);
    if (!record) return;
    shared.delete(token);
    clearTimeout(record.timer);
    if (notify) write(record.socket, { kind: "drop", token });
    push();
  }
  function close() {
    serial++;
    for (const e of shared.values()) clearTimeout(e.timer);
    shared.clear();
    for (const socket of clients) socket.destroy();
    clients.clear();
    server?.close();
    server = undefined;
    scope = "";
  }
  function joinClient(socket: NodeNet.Socket) {
    if (!server || !trusted() || clients.size >= 5) {
      socket.destroy();
      return;
    }
    clients.add(socket);
    socket.on("error", () => socket.destroy());
    socket.setTimeout(16 * 60000, () => socket.destroy());
    socket.once("close", () => {
      clients.delete(socket);
      for (const [id, p] of shared) if (p.socket === socket) remove(id, false);
    });
    write(socket, { kind: "connected" });
    readMessages(socket, (msg) => {
      if (!trusted() || !clients.has(socket) || typeof msg.token !== "string") return false;
      const t = msg.token;
      if (msg.kind === "share") {
        const item = share(msg);
        if (!item || shared.has(t) || shared.size >= 8) return false;
        shared.set(t, { item, socket, timer: setTimeout(() => remove(t), 15 * 60000) });
        write(socket, { kind: "ack", token: t });
        push();
        return true;
      }
      const record = shared.get(t);
      if (!record) return true;
      if (record.socket !== socket) return false;
      if (msg.kind === "drop") {
        remove(t, false);
        return true;
      }
      const field = record.item.fields.find((f) => f.id === msg.id);
      if (
        msg.kind !== "receipt" ||
        !field ||
        !record.item.sent ||
        !["inserted", "changed", "check"].includes(String(msg.state))
      )
        return false;
      if (field.state === "inserted" || field.state === "check") return false;
      field.state =
        msg.state === "inserted" ? "inserted" : msg.state === "changed" ? "changed" : "check";
      push();
      return true;
    });
  }
  function configure(remove: boolean) {
    return new Promise<string>((resolve, reject) => {
      NodeChildProcess.execFile(
        "/usr/bin/python3",
        ["-I", host, remove ? "--remove" : "--register"],
        { timeout: 4000, maxBuffer: 16384, encoding: "utf8" },
        (err, text) => {
          if (err) reject(err);
          else resolve(text.trim());
        },
      );
    });
  }
  owner.ipc.handle(ALEPH_BROWSER, async (event, cmd: BrowserCommand): Promise<BrowserSnapshot> => {
    if (!trusted() || event.senderFrame !== owner.mainFrame) throw Error("Untrusted window");
    if (!cmd || cmd.kind === "status") return snapshot();
    if (cmd.kind === "disconnect") {
      close();
      push();
      return snapshot();
    }
    if (cmd.kind === "folder") {
      if (!folder || (await shell.openPath(folder))) return { ...snapshot(), error: "setup" };
      return snapshot();
    }
    if (cmd.kind === "drop" || cmd.kind === "draft") {
      const entry = shared.get(cmd.token);
      if (!entry || entry.item.until <= Date.now() || scope !== cmd.scope)
        return { ...snapshot(), error: "changed" };
      if (cmd.kind === "drop") {
        remove(cmd.token);
        return snapshot();
      }
      if (
        typeof cmd.answer !== "string" ||
        cmd.answer.length > 6000 ||
        !Array.isArray(cmd.values) ||
        cmd.values.length > 12 ||
        !cmd.values.every((v) => {
          const f = entry.item.fields.find((a) => a.id === v.id);
          return (
            f &&
            f.state !== "inserted" &&
            f.state !== "check" &&
            typeof v.value === "string" &&
            v.value.length <= f.max
          );
        }) ||
        !write(entry.socket, {
          kind: "draft",
          token: cmd.token,
          answer: cmd.answer,
          values: cmd.values.map((v) => ({ id: v.id, value: v.value })),
        })
      )
        return { ...snapshot(), error: "changed" };
      entry.item.sent = true;
      push();
      return snapshot();
    }
    if (changing || server) return { ...snapshot(), error: "busy" };
    if (cmd.kind !== "connect" && cmd.kind !== "remove") return { ...snapshot(), error: "setup" };
    changing = true;
    const epoch = ++serial;
    try {
      if (cmd.kind === "remove") {
        await configure(true);
        folder = "";
        return snapshot();
      }
      if (
        cmd.kind !== "connect" ||
        !cmd.scope ||
        typeof cmd.scope !== "string" ||
        cmd.scope.length > 1024
      )
        return { ...snapshot(), error: "setup" };
      await NodeFSP.access(host);
      await NodeFSP.mkdir(root, { mode: 0o700, recursive: true });
      const dir = await NodeFSP.lstat(root);
      if (
        !dir.isDirectory() ||
        dir.uid !== process.getuid?.() ||
        dir.mode & 0o077 ||
        Buffer.byteLength(path) > 105
      )
        return { ...snapshot(), error: "unsupported" };
      await clearStale(path);
      folder = await configure(false);
      if (epoch !== serial || !trusted()) return snapshot();
      scope = cmd.scope;
      const srv = NodeNet.createServer(joinClient);
      server = srv;
      await new Promise<void>((ok, fail) => {
        srv.once("error", fail);
        srv.listen(path, () => {
          srv.removeListener("error", fail);
          ok();
        });
      });
      srv.on("error", () => {
        if (srv === server) {
          close();
          push();
        }
      });
      if (epoch !== serial || !trusted()) {
        srv.close();
        return snapshot();
      }
      push();
      return snapshot();
    } catch {
      if (epoch === serial) close();
      return { ...snapshot(), error: "setup" };
    } finally {
      changing = false;
    }
  });
  owner.on("did-start-navigation", (event) => {
    if (event.isMainFrame && !event.isSameDocument) close();
  });
  owner.on("render-process-gone", close);
  return close;
}
