// oxlint-disable effecttsgo/node-builtin-import -- Own native filesystem watchers only while an Electron window is observing.
// oxlint-disable effecttsgo/global-timers -- Native file watcher callbacks share cancellable timers with the owning Electron window.
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { LocalChat, LocalChatList } from "@t3tools/contracts/ipc";
import {
  inspectFile,
  missing,
  profiles,
  replaceFile,
  type Profile,
  type ProfileContext,
} from "./profiles.ts";
import { isJson } from "./pulse/parser.ts";
import { transcript, type Location } from "./transcript.ts";

const MAX_FILES = 14000;
const MAX_SHOWN = 1750;
const MAX_WATCHERS = 720;
// undefined has not been inspected yet; null is an intentionally skipped
// file. Unchanged internal rollouts must not be reparsed on every catch-up.
type Entry = Location & { stamp: string; mtime: number; chat: LocalChat | null | undefined };
const empty = (): LocalChatList => ({ enabled: false, chats: [], limited: false, unavailable: 0 });
const recent = (a: Entry, b: Entry) => b.mtime - a.mtime;
const allowed = (p: Profile, path: string, depth: number) => {
  switch (p.account.driver) {
    case "claude":
      return depth === 1 && path.endsWith(".jsonl");
    case "grok":
      return depth === 2 && path === "chat_history.jsonl";
    case "codex":
      return depth <= 3 && path.endsWith(".jsonl");
  }
};
const depthLimit = { codex: 3, claude: 1, grok: 2 };

async function codexTitles(profile: Profile) {
  const index = await inspectFile(NodePath.join(profile.home, "session_index.jsonl")).catch(
    () => null,
  );
  const names = new Map<string, string>();
  for (const line of index?.text.split("\n") ?? []) {
    if (!line || line.length > 8192) continue;
    try {
      const item: unknown = JSON.parse(line);
      if (!isJson(item) || typeof item.id !== "string" || typeof item.thread_name !== "string")
        continue;
      const title = item.thread_name
        .replace(/[\u202a-\u202e\u2066-\u2069]/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 128);
      if (title) names.set(item.id, title);
    } catch {
      /* Codex can be in the middle of appending the last line. */
    }
  }
  return names;
}

// One private, short-lived index per trusted desktop window. File paths and
// tool payloads never cross IPC. No watchers survive closing the list.
export class LiveChats {
  private readonly ctx: ProfileContext;
  private readonly notify: () => void;
  private readonly preference: string;
  private enabled = false;
  private audience = false;
  private disposed = false;
  private generation = 0;
  private readonly watchers = new Map<string, NodeFS.FSWatcher>();
  private entries = new Map<string, Entry>();
  private ids = new Map<string, Entry>();
  private readonly names = new Map<string, Map<string, string>>();
  private limited = false;
  private unavailable = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pulse: ReturnType<typeof setTimeout> | undefined;
  private scan: Promise<void> | null = null;
  private dirty = false;
  private readonly changed = new Set<string>();
  constructor(ctx: ProfileContext, notify: () => void) {
    this.ctx = ctx;
    this.notify = notify;
    this.preference = NodePath.join(ctx.state, "aleph-show-external-chats.json");
  }

  private clear() {
    this.generation++;
    clearTimeout(this.timer);
    clearTimeout(this.pulse);
    this.pulse = this.timer = undefined;
    this.dirty = false;
    this.scan = null;
    this.changed.clear();
    for (const watcher of this.watchers.values()) watcher.close();
    this.watchers.clear();
    this.ids.clear();
    this.entries.clear();
    this.names.clear();
  }

  dispose() {
    this.disposed = true;
    this.clear();
  }
  observe(on: boolean) {
    if (this.disposed) return;
    if (this.audience && !on) this.clear();
    this.audience = on;
  }
  async connect(enabled: boolean) {
    const state = await inspectFile(this.preference, 256);
    await replaceFile(this.preference, state, enabled ? "true\n" : "false\n");
    this.clear();
    this.enabled = enabled;
    return this.list();
  }
  async list(): Promise<LocalChatList> {
    if (this.disposed) return empty();
    const flag = await inspectFile(this.preference, 256);
    this.enabled = flag.text.trim() === "true";
    if (!this.enabled || this.disposed) {
      this.clear();
      return empty();
    }
    if (this.scan) await this.scan;
    else if (!this.audience || !this.pulse) await this.refresh(true);
    if (!this.enabled || this.disposed) return empty();
    const now = Effect.runSync(Clock.currentTimeMillis);
    const chats = Array.from(this.ids.values())
      .flatMap((e) =>
        e.chat
          ? [
              {
                ...e.chat,
                title: this.names.get(e.profile.account.id)?.get(e.chat.session) ?? e.chat.title,
                active: e.chat.active && now - e.mtime < 120000,
              },
            ]
          : [],
      )
      .sort((a, b) => b.updated - a.updated);
    return { enabled: true, chats, limited: this.limited, unavailable: this.unavailable };
  }

  async messages(id: string) {
    const entry = this.ids.get(id);
    if (!this.enabled || this.disposed || !entry) return null;
    const generation = this.generation;
    const result = await transcript(entry, true).catch(() => null);
    return result?.chat.id === id && generation === this.generation ? result.detail : null;
  }

  private observeFolder(path: string, root = false) {
    if (!this.audience || this.watchers.has(path) || this.watchers.size >= MAX_WATCHERS) return;
    try {
      const watcher = NodeFS.watch(path, { persistent: false }, (_type, name) => {
        if (this.watchers.get(path) !== watcher) return;
        if (
          root &&
          name &&
          name !== "session_index.jsonl" &&
          name !== "sessions" &&
          name !== "projects"
        )
          return;
        if (!name || name.includes("/") || name.includes("\\")) {
          this.schedule();
          return;
        }
        const file = NodePath.join(path, name === "summary.json" ? "chat_history.jsonl" : name);
        if (
          _type === "change" &&
          !this.entries.has(file) &&
          !name.endsWith(".jsonl") &&
          name !== "summary.json"
        )
          return;
        this.schedule(this.entries.has(file) ? file : undefined);
      });
      watcher.on("error", () => {
        watcher.close();
        if (this.watchers.get(path) === watcher) {
          this.watchers.delete(path);
          this.schedule();
        }
      });
      this.watchers.set(path, watcher);
    } catch {
      /* The catch-up scan covers unavailable filesystem watches. */
    }
  }

  private schedule(path?: string) {
    if (this.disposed || !this.audience || !this.enabled) return;
    if (path) this.changed.add(path);
    else this.dirty = true;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.scan) {
        this.schedule();
        return;
      }
      const full = this.dirty;
      this.dirty = false;
      const batch = [...this.changed];
      this.changed.clear();
      const epoch = this.generation;
      void this.refresh(full, batch)
        .then(() => {
          if (this.audience && this.generation === epoch) this.notify();
        })
        .catch(() => {});
    }, 220);
  }

  private refresh(full: boolean, changes: string[] = []) {
    const epoch = this.generation;
    clearTimeout(this.pulse);
    this.pulse = undefined;
    this.scan = this.read(epoch, full, changes).finally(() => {
      if (this.generation !== epoch) return;
      this.scan = null;
      if (this.audience && !this.disposed)
        this.pulse = setTimeout(() => this.schedule(), this.entries.size ? 30000 : 5000);
    });
    return this.scan;
  }

  private async read(epoch: number, full: boolean, changes: string[]) {
    const alive = () => this.generation === epoch && !this.disposed && this.enabled;
    const entries = full ? new Map<string, Entry>() : new Map(this.entries);
    let unavailable = full ? 0 : this.unavailable;
    let limited = full ? false : this.limited;
    const watched = new Set<string>();
    const ctx = this.ctx;
    const discover = async (profile: Profile, folder: string, depth: number): Promise<void> => {
      if (!alive() || entries.size >= MAX_FILES || watched.size > 5000) {
        limited = true;
        return;
      }
      try {
        const stat = await NodeFSP.lstat(folder);
        if (!stat.isDirectory() || (await NodeFSP.realpath(folder)) !== folder) {
          unavailable++;
          return;
        }
        if (!alive()) return;
        watched.add(folder);
        this.observeFolder(folder);
        const dir = await NodeFSP.opendir(folder);
        const children: string[] = [];
        for await (const file of dir) {
          if (!alive()) return;
          if (entries.size >= MAX_FILES || children.length > 5000) {
            limited = true;
            break;
          }
          if (file.name.startsWith(".")) continue;
          if (file.isDirectory() && depth < depthLimit[profile.account.driver])
            children.push(file.name);
          if (!file.isFile() || !allowed(profile, file.name, depth)) continue;
          const path = NodePath.join(folder, file.name);
          const info = await NodeFSP.lstat(path).catch(() => null);
          if (!info?.isFile() || info.nlink !== 1) continue;
          const summary =
            profile.account.driver === "grok"
              ? await NodeFSP.lstat(NodePath.join(folder, "summary.json")).catch(() => null)
              : null;
          const stamp = `${info.ino}/${info.mtimeMs}/${info.size}/${summary?.mtimeMs ?? 0}`;
          const prior = this.entries.get(path);
          entries.set(path, {
            profile,
            path,
            stamp,
            mtime: info.mtimeMs,
            chat:
              prior?.stamp === stamp && prior.profile.account.name === profile.account.name
                ? prior.chat
                : undefined,
          });
        }
        // Newest Codex date directories get watches first.
        for (const child of children.sort().reverse()) {
          if (!alive() || entries.size >= MAX_FILES || watched.size > 5000) {
            limited = true;
            break;
          }
          await discover(profile, NodePath.join(folder, child), depth + 1);
        }
      } catch (e) {
        if (!missing(e)) unavailable++;
      }
    };
    if (full) {
      for (const profile of await profiles(ctx)) {
        if (!alive()) return;
        watched.add(profile.home);
        this.observeFolder(profile.home, true);
        if (profile.account.driver === "codex") {
          const names = await codexTitles(profile);
          if (!alive()) return;
          this.names.set(profile.account.id, names);
        }
        await discover(profile, profile.sessions, 0);
      }
      if (!alive()) return;
      for (const [path, watcher] of this.watchers)
        if (!watched.has(path)) {
          watcher.close();
          this.watchers.delete(path);
        }
    }
    const forced = new Set(changes);
    const sorted = [...entries.values()].sort(recent);
    if (sorted.length > MAX_SHOWN) limited = true;
    const pending = full
      ? sorted.filter((e, i) => (i < MAX_SHOWN && e.chat === undefined) || forced.has(e.path))
      : sorted.filter((e) => forced.has(e.path));
    let index = 0;
    const drain = async () => {
      while (alive() && index < pending.length) {
        const item = pending[index++];
        if (!item) continue;
        try {
          const view = await transcript(item, false);
          if (!alive()) return;
          if (view) {
            entries.set(item.path, { ...item, chat: view.chat, mtime: view.chat.updated });
          } else entries.set(item.path, { ...item, chat: null });
        } catch (e) {
          entries.delete(item.path);
          if (!missing(e)) unavailable++;
        }
      }
    };
    await Promise.all(Array.from({ length: 4 }, drain));
    if (!alive()) return;
    const ids = new Map<string, Entry>();
    const sessions = new Set<string>();
    for (const e of [...entries.values()].sort(recent).slice(0, MAX_SHOWN)) {
      if (!e.chat) continue;
      const source = e.profile.account.id + "\n" + (e.chat.session || NodePath.basename(e.path));
      if (sessions.has(source)) continue;
      ids.set(e.chat.id, e);
      sessions.add(source);
    }
    this.entries = entries;
    this.ids = ids;
    this.limited = limited;
    this.unavailable = unavailable;
  }
}
