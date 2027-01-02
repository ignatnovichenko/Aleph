// oxlint-disable effecttsgo/node-builtin-import -- CLI path preferences use the native path rules of this computer.
// Account preferences are read again on apply. A newly installed copy
// must never silently undo a deliberate opt-out in the other CLI.
import * as NodePath from "node:path";
import { inspectFile, type Profile, type ProfileContext } from "./profiles.ts";
import { readJson } from "./pulse/mcp-json.ts";
import { readToml } from "./pulse/mcp-toml.ts";
import { valueAt } from "./pulse/mcp-text.ts";
import { isJson, type Json } from "./pulse/parser.ts";

const names = (v: unknown) =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length <= 81) : [];

export async function skillPreferences(ctx: ProfileContext, p: Profile, config?: Json) {
  const { driver } = p.account;
  const disabled = new Set<string>();
  const shelves = [{ base: p.skills, owner: undefined as string | undefined }];
  const add = (name: string) =>
    shelves.push({ base: NodePath.join(ctx.home, name, "skills"), owner: "~/" + name + "/skills" });
  if (driver === "claude") {
    const data = readJson((await inspectFile(NodePath.join(p.home, "settings.json"))).text);
    if (isJson(data.skillOverrides)) {
      for (const [name, value] of Object.entries(data.skillOverrides))
        if (value === "off") disabled.add(name);
    }
  } else {
    const data = config ?? readToml((await inspectFile(p.config)).text);
    add(".agents");
    if (driver === "grok") {
      for (const name of names(valueAt(data, ["skills", "disabled"]))) disabled.add(name);
      for (const vendor of ["claude", "cursor"]) {
        if (valueAt(data, ["compat", vendor, "skills"]) !== false) add("." + vendor);
      }
    } else {
      const entries = valueAt(data, ["skills", "config"]);
      if (Array.isArray(entries))
        for (const item of entries) {
          if (!isJson(item) || item.enabled !== false) continue;
          if (typeof item.name === "string") disabled.add(item.name);
          if (typeof item.path !== "string") continue;
          const path = NodePath.normalize(item.path.replace(/^~(?=[/\\])/, () => ctx.home));
          const dir = NodePath.basename(path) === "SKILL.md" ? NodePath.dirname(path) : path;
          if (shelves.some((s) => s.base === NodePath.dirname(dir)))
            disabled.add(NodePath.basename(dir));
        }
    }
  }
  return { shelves, disabled };
}

export function disabledServers(p: Profile, config: Json) {
  return p.account.driver === "grok" ? names(config.disabled_mcp_servers) : [];
}

// Grok can additionally read the standard Claude and Cursor configs even
// when no account for that app has been connected to Aleph.
export async function inheritedServers(ctx: ProfileContext, p: Profile, config: Json) {
  if (p.account.driver !== "grok") return [];
  const files = [];
  for (const driver of ["claude", "cursor"] as const) {
    if (valueAt(config, ["compat", driver, "mcps"]) === false) continue;
    const path = driver === "claude" ? ".claude.json" : ".cursor/mcp.json";
    const file = await inspectFile(NodePath.join(ctx.home, path));
    if (!file.exists) continue;
    const { mcpServers } = readJson(file.text);
    if (mcpServers === undefined) continue;
    if (!isJson(mcpServers)) throw new Error("Unreadable MCP settings");
    files.push({ driver, servers: mcpServers, inherited: "~/" + path });
  }
  return files;
}
