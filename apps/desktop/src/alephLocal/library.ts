// oxlint-disable effecttsgo/node-builtin-import -- Local account paths are resolved by the same native adapter as the CLI files.
import type {
  LocalCatalog,
  LocalChange,
  LocalChangeReport,
  LocalCopy,
  LocalTool,
  LocalToolKind,
} from "@t3tools/contracts/ipc";
import * as NodePath from "node:path";
import {
  inspectFile,
  issueOf,
  profiles,
  Refused,
  replaceFile,
  type Profile,
  type ProfileContext,
} from "./profiles.ts";
import { isJson } from "./pulse/parser.ts";
import {
  createConnector,
  inspectConfig,
  installConnector,
  readConnector,
  translateConnector,
  type Connector,
  type ConfigFile,
} from "./connectors.ts";
import { createSkill, folderEntries, installSkill, readSkill, type Skill } from "./skills.ts";
import { disabledServers, inheritedServers, skillPreferences } from "./preferences.ts";

const validName = (v: unknown): v is string =>
  typeof v === "string" &&
  /^[a-z0-9][a-z0-9._-]{0,80}$/i.test(v) &&
  !v.endsWith(".") &&
  !Object.hasOwn(Object.prototype, v);
const key = (id: string, kind: LocalToolKind, name: string) => [id, kind, name].join(":");
const pathOf = (ctx: ProfileContext) => NodePath.join(ctx.state, "aleph-shared-tools.json");
async function journal(ctx: ProfileContext) {
  const before = await inspectFile(pathOf(ctx));
  const parsed: unknown = before.exists ? JSON.parse(before.text) : {};
  if (!isJson(parsed)) throw new Refused({ issue: "unreadable" });
  const entries = new Map(
    Object.entries(parsed).flatMap(([k, v]) => (typeof v === "string" ? [[k, v] as const] : [])),
  );
  return { before, entries };
}

const defaultClaude = (ctx: ProfileContext, all: Profile[]) =>
  all.find(
    (p) => p.account.driver === "claude" && p.config === NodePath.join(ctx.home, ".claude.json"),
  );

export async function listTools(ctx: ProfileContext): Promise<LocalCatalog> {
  const accounts = await profiles(ctx);
  const known = await journal(ctx).catch(() => null);
  const tools = new Map<string, LocalTool>();
  const unavailable: LocalCatalog["unavailable"] = [];
  function add(p: Profile, kind: LocalToolKind, name: string, details: Partial<LocalCopy>) {
    const id = p.account.id;
    const k = kind + ":" + name;
    const tool = tools.get(k) ?? { kind, name, copies: [] };
    if (tool.copies.some((c) => c.account === id)) return;
    const managed =
      !details.inherited &&
      !details.issue &&
      !!details.revision &&
      known?.entries.get(key(id, kind, name)) === details.revision;
    tool.copies.push({ account: id, managed, revision: "", ...details });
    tools.set(k, tool);
  }
  const cache = new Map<string, Partial<LocalCopy>>();
  for (const p of accounts) {
    const standard = defaultClaude(ctx, accounts);
    let config: ConfigFile | undefined;
    try {
      config = await inspectConfig(p);
      const disabled = disabledServers(p, config.data);
      if (disabled.length) p.account.disabled = { mcp: disabled };
      if (config.claudeCompatibility && standard)
        p.account.alsoReads = { mcp: standard.account.id };
      for (const { servers, driver, inherited } of [
        { servers: config.servers, driver: p.account.driver, inherited: undefined },
        ...(await inheritedServers(ctx, p, config.data)),
      ]) {
        for (const [name, raw] of Object.entries(servers)) {
          if (!validName(name)) continue;
          const layer = inherited ? { inherited } : {};
          try {
            if (disabled.includes(name)) throw new Refused({ issue: "disabled" });
            const { revision, description, variant } = readConnector(raw, driver);
            add(p, "mcp", name, { ...layer, description, revision, variant });
          } catch (e) {
            add(p, "mcp", name, { ...layer, issue: issueOf(e) });
          }
        }
      }
    } catch {
      unavailable.push({ account: p.account.id, kind: "mcp" });
    }
    const prefs = await skillPreferences(ctx, p, config?.data).catch(() => null);
    if (!prefs) {
      unavailable.push({ account: p.account.id, kind: "skill" });
      continue;
    }
    if (prefs.disabled.size)
      p.account.disabled = { ...p.account.disabled, skill: [...prefs.disabled] };
    if (standard && prefs.shelves.some((s) => s.base === standard.skills && s.owner))
      p.account.alsoReads = { ...p.account.alsoReads, skill: standard.account.id };
    for (const shelf of prefs.shelves) {
      try {
        const items = await folderEntries(shelf.base);
        if (!items) continue;
        if (items.length > 1000) throw new Refused({ issue: "tooLarge" });
        for (const entry of items) {
          if (!validName(entry.name) || (!entry.isDirectory() && !entry.isSymbolicLink())) continue;
          if (prefs.disabled.has(entry.name)) {
            add(p, "skill", entry.name, { issue: "disabled" });
            continue;
          }
          const path = NodePath.join(shelf.base, entry.name);
          if (!cache.has(path)) {
            try {
              const skill = await readSkill(path);
              if (!skill) continue;
              cache.set(path, {
                revision: skill.revision,
                description: skill.description,
                variant: skill.revision,
              });
            } catch (e) {
              cache.set(path, { issue: issueOf(e) });
            }
          }
          add(p, "skill", entry.name, {
            ...cache.get(path),
            ...(shelf.owner ? { inherited: shelf.owner } : {}),
          });
        }
      } catch {
        unavailable.push({ account: p.account.id, kind: "skill" });
      }
    }
  }
  return {
    profiles: accounts.map((p) => p.account),
    tools: [...tools.values()].sort((a, b) => a.name.localeCompare(b.name)),
    unavailable,
  };
}

function isChange(input: unknown): input is LocalChange {
  if (
    !isJson(input) ||
    !validName(input.name) ||
    (input.kind !== "skill" && input.kind !== "mcp") ||
    !Array.isArray(input.changes) ||
    !input.changes.length ||
    input.changes.length > 128
  )
    return false;
  const ids = new Set<string>();
  for (const change of input.changes) {
    if (
      !isJson(change) ||
      typeof change.account !== "string" ||
      ids.has(change.account) ||
      typeof change.install !== "boolean" ||
      (change.revision !== null && typeof change.revision !== "string")
    )
      return false;
    ids.add(change.account);
  }
  const src = input.source;
  return (
    isJson(src) &&
    ((src.from === "account" &&
      typeof src.account === "string" &&
      typeof src.revision === "string") ||
      (src.from === "editor" &&
        typeof src.body === "string" &&
        !!src.body.trim() &&
        src.body.length <= 131072))
  );
}

type Material = Skill | Connector;
async function readMaterial(
  ctx: ProfileContext,
  profile: Profile,
  kind: LocalToolKind,
  name: string,
  config?: ConfigFile,
) {
  if (kind === "skill") {
    const prefs = await skillPreferences(ctx, profile);
    if (prefs.disabled.has(name)) throw new Refused({ issue: "disabled" });
    for (const shelf of prefs.shelves) {
      const skill = await readSkill(NodePath.join(shelf.base, name));
      if (skill) return { entry: skill, inherited: !!shelf.owner };
    }
  } else {
    const primary = config ?? (await inspectConfig(profile));
    if (disabledServers(profile, primary.data).includes(name))
      throw new Refused({ issue: "disabled" });
    if (Object.hasOwn(primary.servers, name))
      return {
        entry: readConnector(primary.servers[name], profile.account.driver),
        inherited: false,
      };
    for (const inherited of await inheritedServers(ctx, profile, primary.data)) {
      if (Object.hasOwn(inherited.servers, name))
        return { entry: readConnector(inherited.servers[name], inherited.driver), inherited: true };
    }
  }
  return null;
}

// Serialize changes per desktop. The journal stores hashes only. An account
// with its own version, or a copy edited elsewhere, always takes precedence.
export async function saveTool(ctx: ProfileContext, input: unknown): Promise<LocalChangeReport> {
  if (!isChange(input)) return { changed: [], errors: [{ account: "", issue: "invalid" }] };
  const { name, kind, changes, source } = input;
  const report: LocalChangeReport = { changed: [], errors: [] };
  const all = await profiles(ctx);
  const account = (id: string) => {
    const p = all.find((p) => p.account.id === id);
    if (!p) throw new Refused({ issue: "missing" });
    return p;
  };
  let material: Material | null = null;
  try {
    if (changes.some((c) => c.install)) {
      if (source.from === "editor") {
        material =
          kind === "skill" ? createSkill(name, source.body) : createConnector(source.body, name);
      } else {
        const current = await readMaterial(ctx, account(source.account), kind, name);
        if (!current || current.entry.revision !== source.revision)
          throw new Refused({ issue: "changed" });
        material = current.entry;
      }
    }
  } catch (e) {
    return { changed: [], errors: [{ account: "", issue: issueOf(e) }] };
  }
  const ledger = await journal(ctx);
  // If Grok sees Claude's configuration, install into Claude first. It
  // immediately covers Grok too and avoids shadowing the inherited entry.
  const sorted = changes.toSorted(
    (a, b) =>
      Number(all.some((p) => p.account.id === a.account && p.account.driver === "grok")) -
      Number(all.some((p) => p.account.id === b.account && p.account.driver === "grok")),
  );
  for (const change of sorted) {
    try {
      const p = account(change.account);
      const id = key(p.account.id, kind, name);
      const config = kind === "mcp" ? await inspectConfig(p) : undefined;
      const before = await readMaterial(ctx, p, kind, name, config);
      const next = change.install ? material : null;
      if (change.install && !next) throw new Refused({ issue: "invalid" });
      if (
        before?.inherited &&
        next &&
        change.revision === null &&
        (before.entry.revision === next.revision ||
          (before.entry.type === "mcp" &&
            next.type === "mcp" &&
            before.entry.variant === next.variant))
      )
        continue;
      if ((before?.entry.revision ?? null) !== change.revision)
        throw new Refused({ issue: "changed" });
      if (before && (before.inherited || ledger.entries.get(id) !== before.entry.revision))
        throw new Refused({ issue: "conflict" });
      if (!before && !next) continue;
      let revision: string | undefined;
      if (config) {
        if (next && next.type !== "mcp") throw new Refused({ issue: "invalid" });
        const translated = next ? translateConnector(next, p.account.driver) : null;
        await installConnector(p, config, name, translated);
        revision = translated?.revision;
      } else {
        const previous = before?.entry ?? null;
        if ((next && next.type !== "skill") || (previous && previous.type !== "skill"))
          throw new Refused({ issue: "invalid" });
        await installSkill(p.skills, name, previous, next);
        revision = next?.revision;
      }
      if (revision) ledger.entries.set(id, revision);
      else ledger.entries.delete(id);
      report.changed.push(change.account);
    } catch (e) {
      report.errors.push({ account: change.account, issue: issueOf(e) });
    }
  }
  if (report.changed.length) {
    try {
      await replaceFile(
        pathOf(ctx),
        ledger.before,
        JSON.stringify(Object.fromEntries(ledger.entries)) + "\n",
      );
    } catch (e) {
      report.errors.push({ account: "", issue: issueOf(e) });
    }
  }
  return report;
}
