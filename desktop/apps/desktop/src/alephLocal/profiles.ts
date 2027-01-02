// oxlint-disable effecttsgo/node-builtin-import -- Read and replace CLI files with descriptor-level no-follow, inode and mode checks.
import * as Schema from "effect/Schema";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { LocalAccount, LocalDriver, LocalIssue } from "@t3tools/contracts/ipc";
import { isJson, str, type Json } from "./pulse/parser.ts";

export type ProfileContext = {
  home: string;
  state: string;
  settings: string;
  env: Readonly<Record<string, string | undefined>>;
};
export type Profile = {
  account: LocalAccount;
  home: string;
  config: string;
  sessions: string;
  skills: string;
};
export type FileState = { text: string; mode: number; exists: boolean };
export const digest = (text: string | Buffer) =>
  NodeCrypto.createHash("sha256").update(text).digest("hex");
export class Refused extends Schema.TaggedError<Refused>()("LocalProfileRefused", {
  issue: Schema.Literals([
    "changed",
    "unsupported",
    "unreadable",
    "sensitive",
    "conflict",
    "invalid",
    "missing",
    "disabled",
    "tooLarge",
  ]),
}) {}
export const missing = (e: unknown) => isJson(e) && e.code === "ENOENT";
export const isRefused = Schema.is(Refused);
export const issueOf = (e: unknown): LocalIssue => (isRefused(e) ? e.issue : "unreadable");
const under = (base: string, path: string) => {
  const part = NodePath.relative(base, path);
  return (
    !!part && !NodePath.isAbsolute(part) && part !== ".." && !part.startsWith(".." + NodePath.sep)
  );
};

// Never follow a profile's file into a symlink, pipe or device. A config
// is allowed to be absent but not unreadable, malformed or oversized.
export async function inspectBytes(path: string, max = 4194304, ownerOnly = false) {
  const info = await NodeFSP.lstat(path).catch((e: unknown) => {
    if (!missing(e)) throw e;
  });
  if (!info) return null;
  if (!info.isFile() || info.nlink !== 1 || (await NodeFSP.realpath(path)) !== path)
    throw new Refused({ issue: "unreadable" });
  if (info.size > max) throw new Refused({ issue: "tooLarge" });
  const file = await NodeFSP.open(
    path,
    NodeFS.constants.O_RDONLY | NodeFS.constants.O_NOFOLLOW | NodeFS.constants.O_NONBLOCK,
  );
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > max || stat.ino !== info.ino || stat.dev !== info.dev)
      throw new Refused({ issue: "changed" });
    if (
      ownerOnly &&
      ((stat.mode & 0o077) !== 0 || stat.nlink !== 1 || stat.uid !== process.getuid?.())
    )
      throw new Refused({ issue: "unreadable" });
    const buffer = Buffer.alloc(stat.size + 1);
    let at = 0;
    while (at < buffer.length) {
      const read = await file.read(buffer, at, buffer.length - at, at);
      if (!read.bytesRead) break;
      at += read.bytesRead;
    }
    if (at !== stat.size) throw new Refused({ issue: "changed" });
    return { bytes: buffer.subarray(0, at), mode: stat.mode & 0o700 };
  } finally {
    await file.close();
  }
}

export async function inspectFile(
  path: string,
  max = 4194304,
  ownerOnly = false,
): Promise<FileState> {
  const file = await inspectBytes(path, max, ownerOnly);
  if (!file) return { text: "", mode: 0o600, exists: false };
  const text = file.bytes.toString("utf8");
  if (!Buffer.from(text).equals(file.bytes)) throw new Refused({ issue: "unreadable" });
  return { text, mode: file.mode, exists: true };
}

export async function ensureDirectory(dir: string): Promise<void> {
  const info = await NodeFSP.lstat(dir).catch((e: unknown) => {
    if (!missing(e)) throw e;
  });
  if (!info) {
    if (dir === NodePath.dirname(dir)) throw new Refused({ issue: "unreadable" });
    await ensureDirectory(NodePath.dirname(dir));
    try {
      await NodeFSP.mkdir(dir, { mode: 0o700 });
    } catch (e) {
      if (!isJson(e) || e.code !== "EEXIST") throw e;
    }
  }
  if (!(await NodeFSP.lstat(dir)).isDirectory() || (await NodeFSP.realpath(dir)) !== dir)
    throw new Refused({ issue: "unreadable" });
}

// Check for simultaneous edits immediately before the atomic rename.
// Never back up a whole account config into Aleph: it may hold secrets.
export async function replaceFile(path: string, before: FileState, after: string, max?: number) {
  const dir = NodePath.dirname(path);
  await ensureDirectory(dir);
  const tmp = NodePath.join(dir, ".aleph-" + NodeCrypto.randomUUID());
  const file = await NodeFSP.open(tmp, "wx", before.mode || 0o600);
  try {
    try {
      await file.writeFile(after);
      await file.sync();
    } finally {
      await file.close();
    }
    const now = await inspectFile(path, max);
    if (now.text !== before.text || now.exists !== before.exists || now.mode !== before.mode)
      throw new Refused({ issue: "changed" });
    await NodeFSP.rename(tmp, path);
  } catch (e) {
    await NodeFSP.unlink(tmp).catch(() => {});
    throw e;
  }
}

const known = {
  codex: { folder: ".codex", variable: "CODEX_HOME", name: "Codex" },
  claude: { folder: ".claude", variable: "CLAUDE_CONFIG_DIR", name: "Claude Code" },
  grok: { folder: ".grok", variable: "GROK_HOME", name: "Grok" },
} as const;
function localPath(base: string, raw: string) {
  const path = raw.replace(/^(?:~|\$HOME|\$\{HOME\})(?=[/\\]|$)/, () => base);
  if (!path.trim() || !NodePath.isAbsolute(path) || !under(base, NodePath.resolve(path)))
    return null;
  return NodePath.resolve(path);
}

// Paths come exclusively from the trusted process environment and local
// settings. No web request, chat, tool, or remote host can supply a path.
export async function profiles(ctx: ProfileContext): Promise<Profile[]> {
  const result = new Map<string, Profile>();
  const add = async (driver: LocalDriver, raw: string, label?: string) => {
    const path = localPath(ctx.home, raw);
    if (!path) return;
    const home = await NodeFSP.realpath(path).catch(() => null);
    if (
      !home ||
      home !== path ||
      !under(ctx.home, home) ||
      !(await NodeFSP.lstat(home).catch(() => null))?.isDirectory()
    )
      return;
    const key = driver + "\0" + home;
    const id = digest(key).slice(0, 24);
    const name = label?.trim().slice(0, 90) || known[driver].name;
    const previous = result.get(key);
    if (previous) {
      if (label?.trim() && !previous.account.name.split(" · ").includes(name))
        previous.account.name = (previous.account.name + " · " + name).slice(0, 160);
      return;
    }
    result.set(key, {
      account: {
        id,
        name,
        driver,
        folder: "~/" + NodePath.relative(ctx.home, home).split(NodePath.sep).join("/"),
      },
      home,
      config:
        driver === "claude"
          ? NodePath.join(
              home === NodePath.join(ctx.home, ".claude") ? ctx.home : home,
              ".claude.json",
            )
          : NodePath.join(home, "config.toml"),
      sessions: NodePath.join(home, driver === "claude" ? "projects" : "sessions"),
      skills: NodePath.join(home, "skills"),
    });
  };
  const settings = await inspectFile(ctx.settings).catch(() => null);
  let sources: Json = {};
  if (settings?.text)
    try {
      const src: unknown = JSON.parse(settings.text);
      if (isJson(src) && isJson(src.providerInstances)) sources = src.providerInstances;
    } catch {
      /* The standard profiles remain available during startup. */
    }
  for (const instance of Object.values(sources)) {
    if (!isJson(instance) || instance.enabled === false) continue;
    const config = isJson(instance.config) ? instance.config : {};
    const driver =
      instance.driver === "claudeAgent"
        ? "claude"
        : instance.driver === "acpRegistry" &&
            [config.registryId, config.agentId, config.commandPath].some(
              (k) => typeof k === "string" && /(?:^|[/\\])grok(?:-cli)?(?:\.exe)?$/i.test(k),
            )
          ? "grok"
          : instance.driver;
    if (driver !== "codex" && driver !== "claude" && driver !== "grok") continue;
    const key = known[driver].variable;
    const overrides = Array.isArray(instance.environment)
      ? instance.environment.filter(isJson)
      : [];
    const env = overrides.findLast((v) => v.name === key && !v.sensitive && !v.secret);
    const home = str(config.homePath)?.trim();
    await add(
      driver,
      home || str(env?.value) || ctx.env[key] || NodePath.join(ctx.home, known[driver].folder),
      str(instance.displayName),
    );
  }
  for (const driver of ["codex", "claude", "grok"] as const) {
    const name = known[driver];
    const env = ctx.env[name.variable];
    if (env) await add(driver, env);
    await add(driver, NodePath.join(ctx.home, name.folder));
  }
  return [...result.values()];
}
