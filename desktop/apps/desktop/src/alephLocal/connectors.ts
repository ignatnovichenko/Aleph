import type { LocalDriver } from "@t3tools/contracts/ipc";
import { containsCredential } from "@t3tools/shared/telemetryScrub";
import {
  digest,
  inspectFile,
  Refused,
  isRefused,
  replaceFile,
  type FileState,
  type Profile,
} from "./profiles.ts";
import { isJson, type Json } from "./pulse/parser.ts";
import { readJson, changeJson } from "./pulse/mcp-json.ts";
import { readToml, changeToml } from "./pulse/mcp-toml.ts";
import { forAgent, toServer, type Dialect } from "./pulse/mcp-kinds.ts";
import { valueAt } from "./pulse/mcp-text.ts";

export type Connector = {
  type: "mcp";
  driver: Dialect;
  raw: Json;
  variant: string;
  revision: string;
  description: string;
};
export type ConfigFile = {
  file: FileState;
  data: Json;
  group: string;
  servers: Json;
  claudeCompatibility: boolean;
};

export async function inspectConfig(profile: Profile): Promise<ConfigFile> {
  const file = await inspectFile(profile.config);
  const claude = profile.account.driver === "claude";
  const data = claude ? readJson(file.text) : readToml(file.text);
  const group = claude ? "mcpServers" : "mcp_servers";
  const servers = data[group];
  if (servers !== undefined && !isJson(servers)) throw new Refused({ issue: "unreadable" });
  return {
    file,
    data,
    group,
    servers: servers ?? {},
    claudeCompatibility:
      profile.account.driver === "grok" && valueAt(data, ["compat", "claude", "mcps"]) !== false,
  };
}

const isRef = (value: string) => /^(?:Bearer )?\$\{[A-Za-z_]\w*\}$/.test(value);
export function readConnector(raw: unknown, driver: Dialect): Connector {
  if (!isJson(raw)) throw new Refused({ issue: "invalid" });
  const encoded = JSON.stringify(raw);
  if (encoded.length > 65536) throw new Refused({ issue: "tooLarge" });
  if (raw.enabled === false || raw.disabled === true) throw new Refused({ issue: "disabled" });
  if (containsCredential(encoded)) throw new Refused({ issue: "sensitive" });
  if ((typeof raw.url === "string") === (typeof raw.command === "string"))
    throw new Refused({ issue: "invalid" });
  if (
    raw.args !== undefined &&
    (!Array.isArray(raw.args) || raw.args.some((v) => typeof v !== "string"))
  )
    throw new Refused({ issue: "invalid" });
  if (
    raw.env_vars !== undefined &&
    (!Array.isArray(raw.env_vars) ||
      raw.env_vars.some((v) => typeof v !== "string" || !/^[A-Za-z_]\w*$/.test(v)))
  )
    throw new Refused({ issue: "unsupported" });
  for (const field of ["env", "headers", "http_headers", "env_http_headers"]) {
    const map = raw[field];
    if (
      map !== undefined &&
      (!isJson(map) || Object.values(map).some((v) => typeof v !== "string"))
    )
      throw new Refused({ issue: "unsupported" });
  }
  for (const key of Object.keys(raw)) {
    if (/^(?:__proto__|constructor|prototype)$/.test(key)) throw new Refused({ issue: "invalid" });
    if (
      !["bearer_token_env_var", "env_vars"].includes(key) &&
      /pass(word)?|secret|token|key|auth|cookie|credential/i.test(key)
    )
      throw new Refused({ issue: "sensitive" });
  }
  const server = toServer(raw, driver);
  let description: string;
  if (server.kind === "program") {
    if (!server.command.trim() || /[\r\n\0]/.test(server.command))
      throw new Refused({ issue: "invalid" });
    if (raw.type !== undefined && raw.type !== "stdio") throw new Refused({ issue: "unsupported" });
    if (
      server.env.some(([, v]) => !isRef(v)) ||
      server.args.some((v) =>
        /(?:^|--?)(?:api[-_]?key|token|pass(word)?|auth|secret|credential|bearer)(?:\b|=)/i.test(v),
      )
    )
      throw new Refused({ issue: "sensitive" });
    description = server.command.split(/[/\\]/).at(-1)?.slice(0, 100) ?? "";
  } else {
    if (raw.type !== undefined && raw.type !== "http" && raw.type !== "sse" && raw.type !== "ws")
      throw new Refused({ issue: "unsupported" });
    const url = URL.parse(server.url);
    if (!url || !["https:", "http:", "ws:", "wss:"].includes(url.protocol))
      throw new Refused({ issue: "invalid" });
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      server.headers.some(([, v]) => !isRef(v))
    )
      throw new Refused({ issue: "sensitive" });
    description = url.hostname;
  }
  const stable = JSON.stringify(raw, (_key, entry: unknown) =>
    isJson(entry)
      ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : entry,
  );
  return {
    type: "mcp",
    raw,
    driver,
    revision: digest(stable),
    variant: digest(JSON.stringify(server)),
    description,
  };
}
export function createConnector(text: string, name: string) {
  let raw: Json;
  const body = text.trim();
  if (/^https?:\/\//i.test(body)) raw = { url: body, type: "http" };
  else
    try {
      raw = readJson(body);
    } catch {
      throw new Refused({ issue: "invalid" });
    }
  if (isJson(raw.mcpServers)) {
    const entries = Object.entries(raw.mcpServers);
    const server = entries.length === 1 ? entries[0]?.[1] : raw.mcpServers[name];
    if (!isJson(server)) throw new Refused({ issue: "invalid" });
    raw = server;
  }
  if (raw.url && !raw.type) raw = { type: "http", ...raw };
  if (raw.command && !raw.type) raw = { type: "stdio", ...raw };
  if (
    Object.keys(raw).some((k) => !["type", "url", "headers", "command", "args", "env"].includes(k))
  )
    throw new Refused({ issue: "unsupported" });
  return readConnector(raw, "claude");
}
export function translateConnector(entry: Connector, driver: LocalDriver) {
  try {
    const converted = forAgent(entry.raw, entry.driver, driver);
    if (converted.left.length > 0) throw new Refused({ issue: "unsupported" });
    return readConnector(converted.raw, driver);
  } catch (error) {
    if (isRefused(error)) throw error;
    throw new Refused({ issue: "unsupported" });
  }
}

export async function installConnector(
  profile: Profile,
  config: ConfigFile,
  name: string,
  after: Connector | null,
) {
  const change = profile.account.driver === "claude" ? changeJson : changeToml;
  const text = change(config.file.text, [config.group, name], after?.raw);
  if (Buffer.byteLength(text) > 4194304) throw new Refused({ issue: "tooLarge" });
  await replaceFile(profile.config, config.file, text);
}
