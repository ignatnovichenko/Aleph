// Adapted from Pulse packages/bridge/src/mcp-kinds.ts at a7fd233.
// Copyright (c) 2026 TheDudeCommits. MIT, see third-party-licenses/aleph/Pulse.txt.
import { put, same, TextError as SkillError } from "./mcp-text.ts";
import { isJson, str, type Json } from "./parser.ts";
/** The agents write the same server in different words. */
export type Dialect = "claude" | "codex" | "grok" | "gemini" | "cursor";
type Values = Array<[name: string, value: string]>;

/** A server in words of our own. `${NAME}` in a value is a variable of the computer. */
export type Server =
  | { kind: "program"; command: string; args: string[]; env: Values }
  | { kind: "address"; url: string; transport?: "sse" | "ws"; headers: Values };

export const AGENT: Record<Dialect, string> = {
  claude: "Claude",
  codex: "Codex",
  grok: "Grok",
  gemini: "Antigravity",
  cursor: "Cursor",
};

const values = (given: unknown): Values =>
  isJson(given)
    ? Object.entries(given).flatMap(([name, value]): Values =>
        typeof value === "string"
          ? [[name, value]]
          : typeof value === "number" || typeof value === "boolean"
            ? [[name, String(value)]]
            : [],
      )
    : [];
const texts = (given: unknown) =>
  Array.isArray(given)
    ? given.filter((one) => typeof one === "string" || typeof one === "number").map(String)
    : [];
const VARIABLE = /^\$\{([A-Za-z_]\w*)\}$/;
const BEARER = /^Bearer \$\{([A-Za-z_]\w*)\}$/;
/** Codex can take a variable from another computer as well. Those stay what they are. */
const localName = (given: unknown) =>
  str(given) ??
  (isJson(given) && (given.source === undefined || given.source === "local")
    ? str(given.name)
    : undefined);

export function toServer(raw: Json, dialect: Dialect): Server {
  const plain = (text: string) =>
    dialect === "cursor" ? text.replace(/\$\{env:(\w+)\}/g, "$${$1}") : text;
  const url = str(raw.url) ?? (dialect === "gemini" ? str(raw.serverUrl) : undefined);
  if (url !== undefined && str(raw.command) === undefined) {
    const headers: Values = values(dialect === "codex" ? raw.http_headers : raw.headers).map(
      ([name, value]) => [name, plain(value)],
    );
    if (dialect === "codex")
      for (const [name, from] of values(raw.env_http_headers)) headers.push([name, `\${${from}}`]);
    const bearer =
      dialect === "codex" || dialect === "grok" ? str(raw.bearer_token_env_var) : undefined;
    if (bearer) headers.push(["Authorization", `Bearer \${${bearer}}`]);
    const transport = raw.type === "sse" || raw.type === "ws" ? raw.type : undefined;
    return { kind: "address", url: plain(url), ...(transport && { transport }), headers };
  }
  const env = values(raw.env).map(([name, value]): [string, string] => [name, plain(value)]);
  if (dialect === "codex" && Array.isArray(raw.env_vars))
    for (const name of raw.env_vars.map(localName))
      if (name && !env.some(([known]) => known === name)) env.push([name, `\${${name}}`]);
  return {
    kind: "program",
    command: plain(str(raw.command) ?? ""),
    args: texts(raw.args).map(plain),
    env,
  };
}

/** What `toServer` reads. Everything else is a setting of that agent alone. */
const READ: Record<Dialect, string[]> = {
  claude: ["type", "command", "args", "env", "url", "headers"],
  codex: [
    "command",
    "args",
    "env",
    "env_vars",
    "url",
    "http_headers",
    "env_http_headers",
    "bearer_token_env_var",
    "enabled",
  ],
  grok: ["type", "command", "args", "env", "url", "headers", "bearer_token_env_var", "enabled"],
  gemini: ["command", "args", "env", "url", "serverUrl", "headers", "disabled"],
  cursor: ["type", "command", "args", "env", "url", "headers"],
};
/** What an agent only notes down for itself. */
const NOTES = new Set(["discoveryCache"]);
export const alsoIn = (raw: Json, dialect: Dialect) =>
  Object.keys(raw).filter((name) => !READ[dialect].includes(name) && !NOTES.has(name));

const filled = (all: Json) => {
  const kept: Json = {};
  for (const [name, value] of Object.entries(all)) if (value !== undefined) put(kept, name, value);
  return kept;
};
const group = (all: Values) => {
  if (!all.length) return undefined;
  const made: Json = {};
  for (const [name, value] of all) put(made, name, value);
  return made;
};

/** In the words of this agent. `before` is what it has now: its own other settings stay, and so does their order. */
export function toRaw(server: Server, dialect: Dialect, before: Json = {}): Json {
  if (same(server, toServer(before, dialect))) return before;
  const next = inWords(server, dialect, before);
  return filled(
    Object.fromEntries(
      [
        ...Object.keys(before).filter((name) => Object.hasOwn(next, name)),
        ...Object.keys(next).filter((name) => !Object.hasOwn(before, name)),
      ].map((name) => [name, next[name]]),
    ),
  );
}

function inWords(server: Server, dialect: Dialect, before: Json): Json {
  const expands = dialect === "claude" || dialect === "grok";
  const refuse = (why: string): never => {
    throw SkillError.fromMessage(`${AGENT[dialect]} ${why}`);
  };
  const fixed = (text: string, where?: string) =>
    !expands && /\$\{[^}]*\}/.test(text)
      ? refuse(
          where
            ? `can’t fill in ${where} from a variable with another name.`
            : "can’t fill in the ${…} in it.",
        )
      : text;
  const kept = filled({ ...before });
  if (server.kind === "program") {
    for (const name of [
      "type",
      "url",
      "serverUrl",
      "headers",
      "http_headers",
      "env_http_headers",
      "bearer_token_env_var",
    ])
      delete kept[name];
    if (dialect === "claude") {
      if (kept.cwd !== undefined) delete kept.cwd;
      return filled({
        ...(!before.command || before.type ? { type: "stdio" } : {}),
        ...kept,
        command: server.command,
        args: server.args.length || !before.command || before.args ? server.args : undefined,
        env: group(server.env) ?? (!before.command || before.env ? {} : undefined),
      });
    }
    const own =
      dialect === "codex"
        ? server.env
            .filter(([name, value]) => VARIABLE.exec(value)?.[1] === name)
            .map(([name]) => name)
        : [];
    const elsewhere = Array.isArray(before.env_vars)
      ? before.env_vars.filter((one) => localName(one) === undefined)
      : [];
    return filled({
      ...kept,
      command: fixed(server.command),
      args: server.args.length || before.args ? server.args.map((text) => fixed(text)) : undefined,
      env: group(
        server.env
          .filter(([name]) => !own.includes(name))
          .map(([name, value]) => [name, fixed(value, name)]),
      ),
      ...(dialect === "codex"
        ? { env_vars: own.length || elsewhere.length ? [...elsewhere, ...own] : undefined }
        : {}),
    });
  }
  for (const name of ["type", "command", "args", "env", "env_vars", "cwd"]) delete kept[name];
  if (
    server.transport &&
    dialect !== "claude" &&
    !(dialect === "grok" && server.transport === "sse")
  )
    refuse(
      `can’t use an address of this kind (${server.transport === "ws" ? "WebSocket" : "SSE"}).`,
    );
  if (dialect === "codex") {
    const bearer = server.headers.find(
      ([name, value]) => name.toLowerCase() === "authorization" && BEARER.test(value),
    );
    const from = server.headers.filter((header) => header !== bearer && VARIABLE.test(header[1]));
    const plain = server.headers
      .filter((header) => header !== bearer && !from.includes(header))
      .map(([name, value]): [string, string] => [name, fixed(value, name)]);
    return filled({
      ...kept,
      url: fixed(server.url),
      bearer_token_env_var: bearer && BEARER.exec(bearer[1])![1],
      http_headers: group(plain),
      env_http_headers: group(from.map(([name, value]) => [name, VARIABLE.exec(value)![1]!])),
    });
  }
  const type =
    dialect === "claude"
      ? (server.transport ?? (before.type === "streamable-http" ? before.type : "http"))
      : dialect === "grok"
        ? server.transport
        : undefined;
  delete kept.bearer_token_env_var;
  const address = dialect === "gemini" && before.url === undefined ? "serverUrl" : "url";
  return filled({
    ...(type && !kept.type ? { type } : {}),
    ...kept,
    [address]: fixed(server.url),
    headers: group(server.headers.map(([name, value]) => [name, fixed(value, name)])),
  });
}

/** The same server for another account, and the settings that could not come along. */
export function forAgent(raw: Json, from: Dialect, to: Dialect): { raw: Json; left: string[] } {
  const own = filled(raw);
  for (const name of [
    ...NOTES,
    ...(READ[from].includes("enabled") ? ["enabled"] : []),
    ...(from === "gemini" ? ["disabled"] : []),
  ])
    delete own[name];
  if (from === to) return { raw: own, left: [] };
  const server = toServer(own, from);
  // One of the two would put something in its place, and the other would not.
  if (from === "codex" || from === "gemini")
    for (const text of server.kind === "program" ? [server.command, ...server.args] : [server.url])
      if (/\$\{[^}]*\}/.test(text))
        throw SkillError.fromMessage(
          `It has a \${…} in it, which ${AGENT[to]} would read in another way than ${AGENT[from]}.`,
        );
  const next = toRaw(server, to);
  // Codex and Grok have the same words for these.
  const both =
    (from === "codex" && to === "grok") || (from === "grok" && to === "codex")
      ? ["startup_timeout_sec", "tool_timeout_sec"]
      : [];
  const also = alsoIn(own, from);
  for (const name of [...both, ...(to === "claude" ? [] : ["cwd"])])
    if (also.includes(name)) put(next, name, own[name]);
  return { raw: next, left: also.filter((name) => !(name in next)) };
}
