// oxlint-disable effecttsgo/node-builtin-import -- Bounded, offset-based reads from a no-follow file descriptor in the Electron adapter.
// File formats cross-checked against the Pulse bridge (a7fd233) and
// AgentSessionScanner. This local reader never imports a project, tool I/O,
// private reasoning, images or system prompts into the conversation store.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { LocalChat, LocalMessage, LocalTranscript } from "@t3tools/contracts/ipc";
import { digest, inspectFile, Refused, type Profile } from "./profiles.ts";
import { isJson, str, type Json } from "./pulse/parser.ts";
export type Location = { profile: Profile; path: string };
const MAX_LINE = 1024 * 1024;
const parse = (line: string) => {
  if (line.length < 2 || line.length > MAX_LINE) return null;
  try {
    const item: unknown = JSON.parse(line);
    return isJson(item) ? item : null;
  } catch {
    return null;
  }
};
const clean = (text: string, n: number) =>
  text
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, n);
const textOf = (content: unknown) => {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter(isJson)
    .flatMap((part) =>
      !part.type || ["text", "input_text", "output_text"].includes(String(part.type))
        ? [str(part.text) ?? ""]
        : [],
    )
    .join("\n");
};
const epoch = (at: unknown) => {
  if (typeof at === "string") {
    const ms = Date.parse(at);
    if (Number.isFinite(ms)) return ms;
  }
  return null;
};
function messageText(value: string, role: LocalMessage["role"]) {
  const text = value.trim();
  if (role === "assistant") return text;
  if (
    /^<(?:system-reminder|system_reminder|task-notification|local-command|command-name|user_info|environment|permissions|ide_opened_file|turn_aborted|subagent_notification|skill|developer_instructions|system_instructions|permissions_instructions|tools)\b/i.test(
      text,
    )
  )
    return "";
  let typed = text.replace(/^<user_query>([\s\S]+?)<\/user_query>\s*$/, "$1").trim();
  if (typed.startsWith("# AGENTS.md instructions") || typed.startsWith("<INSTRUCTIONS>")) {
    const end = typed.indexOf("</INSTRUCTIONS>");
    if (end < 0) return "";
    typed = typed.slice(end + "</INSTRUCTIONS>".length).trim();
  }
  typed = typed.replace(
    /^(?:<(?:environment_context|user_instructions|system-reminder|in-app-browser-context|recommended_plugins)\b[^>]*>[\s\S]*?<\/(?:environment_context|user_instructions|system-reminder|in-app-browser-context|recommended_plugins)>\s*)+/i,
    "",
  );
  return typed.replace(/^## My request for Codex:\s*/, "").trim();
}

function decode(file: Location, parts: string[], summary: Json | null) {
  const driver = file.profile.account.driver;
  let id =
    driver === "grok"
      ? NodePath.basename(NodePath.dirname(file.path))
      : NodePath.basename(file.path, ".jsonl").replace(/^rollout-.{19}-/, "");
  let title = "";
  let cwd = "";
  let omit = false;
  let firstSession = true;
  let running = false;
  let working = false;
  let truncated = false;
  let latest = "";
  const formats = new Set<string>();
  const messages: LocalMessage[] = [];
  if (driver === "grok") {
    const info = isJson(summary?.info) ? summary.info : null;
    id = str(info?.id) || id;
    title = str(summary?.generated_title) || str(summary?.session_summary) || "";
    cwd = str(info?.cwd) ?? "";
    if (!cwd)
      try {
        const folder = decodeURIComponent(
          NodePath.basename(NodePath.dirname(NodePath.dirname(file.path))),
        );
        if (NodePath.isAbsolute(folder)) cwd = folder;
      } catch {
        /* Grok also uses opaque folder names. */
      }
  }
  function push(role: unknown, content: unknown, at: unknown, from = "") {
    if (role !== "user" && role !== "assistant") return;
    const raw = textOf(content);
    if (
      role === "user" &&
      /^\s*<(?:t3_code_instructions|upcomputer_bot|upcomputer_instructions)\b/i.test(raw)
    ) {
      // Older local drivers used a generic originator. Their native
      // conversation or hidden work item already belongs to this ADE.
      omit = true;
      return;
    }
    const value = messageText(raw, role);
    if (!value) return;
    // Some Codex versions persist the same reply as response_item AND
    // event_msg. Preserve separate equal prompts written by the user.
    const token = role + "\n" + value;
    if (from && latest === token && !formats.has(from)) {
      formats.add(from);
      return;
    }
    latest = token;
    formats.clear();
    formats.add(from);
    if (value.length > 128 * 1024) truncated = true;
    messages.push({
      role,
      text: value.length > 128 * 1024 ? value.slice(0, 128 * 1024) + "…" : value,
      at: epoch(at),
    });
    working = role === "user";
  }
  for (const part of parts)
    for (const line of part.split("\n")) {
      if (line.length > MAX_LINE) {
        truncated = true;
        continue;
      }
      const row = parse(line);
      if (!row) continue;
      if (driver === "grok") {
        if (!row.synthetic_reason) push(row.type ?? row.role, row.content, row.timestamp);
        if (row.type === "assistant" && Array.isArray(row.tool_calls) && row.tool_calls.length)
          working = true;
      } else if (driver === "claude") {
        if (row.isSidechain || row.isMeta || row.isApiErrorMessage || row.isCompactSummary)
          continue;
        if (row.type === "custom-title" || row.type === "ai-title")
          title = str(row.customTitle) ?? str(row.aiTitle) ?? title;
        if (row.type !== "user" && row.type !== "assistant") continue;
        id = str(row.sessionId) || id;
        cwd = str(row.cwd) ?? cwd;
        if (isJson(row.message)) push(row.type, row.message.content, row.timestamp);
        if (isJson(row.message) && row.message.stop_reason === "tool_use") working = true;
      } else if (isJson(row.payload)) {
        const p = row.payload;
        if (row.type === "session_meta" && firstSession) {
          firstSession = false;
          id = str(p.id) || str(p.session_id) || id;
          cwd = str(p.cwd) ?? cwd;
          if (
            (isJson(p.source) && ("subagent" in p.source || "subAgent" in p.source)) ||
            /subagent|guardian/i.test(str(p.thread_source) ?? "") ||
            /^(t3[ _-]?code|up[ ._-]?computer|aleph)$/i.test(str(p.originator) ?? "")
          )
            omit = true;
        }
        if (row.type === "turn_context") {
          cwd = str(p.cwd) ?? cwd;
          if (str(p.developer_instructions)?.includes("You are a participant in an Aleph swarm."))
            omit = true;
        }
        if (row.type === "response_item" && p.type === "message")
          push(p.role, p.content, row.timestamp, "item");
        if (row.type === "event_msg") {
          if (p.type === "user_message" || p.type === "agent_message")
            push(
              p.type === "user_message" ? "user" : "assistant",
              p.message,
              row.timestamp,
              "event",
            );
          if (
            p.type === "item_completed" &&
            isJson(p.item) &&
            (p.item.type === "UserMessage" || p.item.type === "AgentMessage")
          )
            push(
              p.item.type === "UserMessage" ? "user" : "assistant",
              p.item.content,
              row.timestamp,
              "v2",
            );
          if (
            p.type === "task_complete" ||
            p.type === "turn_complete" ||
            p.type === "turn_aborted" ||
            p.type === "error"
          )
            running = working = false;
          if (p.type === "task_started" || p.type === "turn_started") running = true;
        }
      }
    }
  if (omit || !messages.length) return null;
  const firstUser = messages.find((m) => m.role === "user");
  return {
    id,
    title: clean(title || firstUser?.text || messages[0]?.text || id, 128),
    cwd,
    working: working || running,
    messages,
    truncated,
  };
}

const commandName = { codex: "codex resume", claude: "claude --resume", grok: "grok --resume" };
const envName = { codex: "CODEX_HOME", claude: "CLAUDE_CONFIG_DIR", grok: "GROK_HOME" };
const quoted = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
function resume(profile: Profile, session: string, cwd: string) {
  if (
    !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,180}$/.test(session) ||
    /[\n\r\0\u202a-\u202e\u2066-\u2069]/.test(profile.home + cwd)
  )
    return null;
  const driver = profile.account.driver;
  const change = NodePath.isAbsolute(cwd) ? `cd -- ${quoted(cwd)} && ` : "";
  return `${change}${envName[driver]}=${quoted(profile.home)} ${commandName[driver]} ${session}`;
}

export async function transcript(
  file: Location,
  detail: boolean,
): Promise<{ chat: LocalChat; detail: LocalTranscript } | null> {
  const { path, profile } = file;
  const info = await NodeFSP.lstat(path);
  if (!info.isFile() || info.nlink !== 1 || (await NodeFSP.realpath(path)) !== path)
    throw new Refused({ issue: "unreadable" });
  const handle = await NodeFSP.open(
    path,
    NodeFS.constants.O_RDONLY | NodeFS.constants.O_NOFOLLOW | NodeFS.constants.O_NONBLOCK,
  );
  const parts: string[] = [];
  let gap = false;
  try {
    const stat = await handle.stat();
    if (stat.ino !== info.ino || stat.dev !== info.dev || !stat.isFile())
      throw new Refused({ issue: "changed" });
    const start = detail ? 256 * 1024 : 64 * 1024;
    const end = detail ? 4096 * 1024 : 32 * 1024;
    gap = stat.size > start + end;
    const chunk = async (at: number, len: number, keep: "head" | "tail" | "all") => {
      const buf = Buffer.alloc(len);
      let offset = 0;
      while (offset < len) {
        const { bytesRead } = await handle.read(buf, offset, len - offset, at + offset);
        if (!bytesRead) break;
        offset += bytesRead;
      }
      const text = buf.toString("utf8", 0, offset);
      if (keep === "head") return text.slice(0, Math.max(text.lastIndexOf("\n"), 0));
      if (keep === "tail") return text.includes("\n") ? text.slice(text.indexOf("\n") + 1) : "";
      return text;
    };
    if (gap) {
      // Some Codex rollouts start with a large instructions block. Never
      // classify one from its tail alone, which could be a private worker.
      let head = await chunk(0, start, "head");
      if (profile.account.driver === "codex") {
        // A long project introduction can fill the first chunk while the
        // tail contains only command output. Read up to the first prompt,
        // keeping a hard per-file cap, without ever parsing a broken line.
        let size = start;
        const request = /"(?:role|type)"\s*:\s*"(?:user|user_message|UserMessage)"/;
        while (size < Math.min(stat.size, MAX_LINE) && (!head || !request.test(head))) {
          size = Math.min(stat.size, MAX_LINE, size * 2);
          head = await chunk(0, size, "head");
        }
        if (!head) return null;
      }
      if (Buffer.byteLength(head) >= stat.size - end - 1) {
        parts.push(await chunk(0, stat.size, "all"));
        gap = false;
      } else {
        parts.push(head);
        parts.push(await chunk(stat.size - end, end, "tail"));
      }
    } else parts.push(await chunk(0, stat.size, "all"));
  } finally {
    await handle.close();
  }
  const summary =
    profile.account.driver === "grok"
      ? await inspectFile(NodePath.join(NodePath.dirname(path), "summary.json"), 128 * 1024)
          .then((s) => parse(s.text))
          .catch(() => null)
      : null;
  const decoded = decode(file, parts, summary);
  if (!decoded) return null;
  const { title, cwd, messages, working, id: session } = decoded;
  const id = digest(profile.account.id + "\n" + path).slice(0, 32);
  const updated = info.mtimeMs;
  const chat = {
    id,
    session: clean(session, 220),
    title,
    driver: profile.account.driver,
    account: profile.account.name,
    project: clean(NodePath.basename(cwd), 90),
    updated,
    active: working,
  };
  return {
    chat,
    detail: {
      id,
      messages: detail ? messages.slice(-300) : [],
      earlier: gap || messages.length > 300 || decoded.truncated,
      resume: detail ? resume(profile, session, cwd) : null,
    },
  };
}
