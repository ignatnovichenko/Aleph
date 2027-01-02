import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { request } from "node:https";
import { isAbsolute } from "node:path";
import { env } from "node:process";

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && !!value && !Array.isArray(value);
const positive = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n > 0;
const unavailable = () => new Error("Telegram is unavailable.");
export const telegramConfigured = () => !!env.ALEPH_TELEGRAM_FILE;

export interface TelegramHost {
  readonly userId: number;
  readonly botId: number;
  readonly token: string;
  readonly fingerprint: string;
}

// Open a fresh handle for each deliberate operation so removing the private
// configuration revokes access without a restart. No secrets in RPCs, SQL or
// errors. The path alone, never the token, can appear in the environment.
export async function readTelegramHost(): Promise<TelegramHost | null> {
  const path = env.ALEPH_TELEGRAM_FILE;
  if (!path || !isAbsolute(path)) return null;
  try {
    // On Windows O_NOFOLLOW may be unavailable.
    const before = await lstat(path);
    if (!before.isFile()) return null;
    const fd = await open(
      path,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
    );
    try {
      const file = await fd.stat();
      if (
        !file.isFile() ||
        file.size > 4096 ||
        before.dev !== file.dev ||
        before.ino !== file.ino ||
        (process.platform !== "win32" &&
          ((file.mode & 0o077) !== 0 || file.uid !== process.getuid?.()))
      )
        return null;
      const config: unknown = JSON.parse(await fd.readFile("utf8"));
      if (
        !record(config) ||
        !positive(config.userId) ||
        typeof config.token !== "string" ||
        !/^[1-9]\d{0,15}:[A-Za-z0-9_-]{30,128}$/.test(config.token)
      )
        return null;
      const botId = Number(config.token.split(":")[0]);
      if (!positive(botId) || botId === config.userId) return null;
      return {
        userId: config.userId,
        botId,
        token: config.token,
        fingerprint: createHash("sha256")
          .update(config.token + "|" + config.userId)
          .digest("hex"),
      };
    } finally {
      await fd.close();
    }
  } catch {
    return null;
  }
}

// A single, bounded POST to the official endpoint. Deliberately no redirects,
// automatic retries, external proxy or propagation of errors containing URLs.
function call(
  host: TelegramHost,
  method: "getMe" | "getUpdates" | "sendMessage",
  body: object,
  signal: AbortSignal,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body));
    const failure = () => reject(unavailable());
    const req = request(
      {
        hostname: "api.telegram.org",
        port: 443,
        method: "POST",
        path: "/bot" + host.token + "/" + method,
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
        headers: { "Content-Type": "application/json", "Content-Length": data.byteLength },
        agent: false,
        rejectUnauthorized: true,
      },
      (response) => {
        if (response.statusCode !== 200) {
          response.destroy();
          failure();
          return;
        }
        let size = 0;
        const chunks: Buffer[] = [];
        response.on("error", failure);
        response.on("data", (chunk: Buffer) => {
          size += chunk.byteLength;
          if (size > 2_000_000) {
            response.destroy();
            failure();
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => {
          try {
            const answer: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            if (!record(answer) || answer.ok !== true) return failure();
            resolve(answer.result);
          } catch {
            failure();
          }
        });
      },
    );
    req.on("error", failure);
    req.end(data);
  });
}

export async function identify(host: TelegramHost, signal: AbortSignal) {
  const me = await call(host, "getMe", {}, signal);
  if (
    !record(me) ||
    me.id !== host.botId ||
    me.is_bot !== true ||
    typeof me.username !== "string" ||
    !/^[a-zA-Z0-9_]{1,64}$/.test(me.username)
  )
    throw unavailable();
  return me.username;
}

export const plainShortText = (text: string, max = 1000) =>
  text.length <= max &&
  !!text.trim() &&
  !/[\p{Cf}\p{Cs}\u0000-\u0009\u000b-\u001f\u007f-\u009f]/u.test(text) &&
  !/^\s*\//u.test(text) &&
  !/\b\d{5,16}:[a-zA-Z0-9_-]{30,}\b/u.test(text);

interface Note {
  updateId: number;
  messageId: number;
  at: number;
  text: string;
}
const allowed = new Set(["message_id", "chat", "date", "from", "text"]);
export async function receive(
  host: TelegramHost,
  since: number,
  offset: number | null,
  limit: number,
  signal: AbortSignal,
) {
  const updates = await call(
    host,
    "getUpdates",
    { limit, timeout: 0, allowed_updates: ["message"], ...(offset === null ? {} : { offset }) },
    signal,
  );
  if (!Array.isArray(updates) || updates.length > limit) throw unavailable();
  const notes: Note[] = [];
  let next = offset;
  for (const raw of updates as unknown[]) {
    if (!record(raw) || !positive(raw.update_id) || (next !== null && raw.update_id < next))
      throw unavailable();
    next = raw.update_id + 1;
    const m = raw.message;
    // Fail closed on new envelope shapes. This excludes forwards, captions,
    // reply context, entities, bot-mediated and business/group messages.
    if (
      !record(m) ||
      Object.keys(m).some((k) => !allowed.has(k)) ||
      !record(m.chat) ||
      m.chat.type !== "private" ||
      m.chat.id !== host.userId ||
      !record(m.from) ||
      m.from.id !== host.userId ||
      m.from.is_bot !== false ||
      !positive(m.message_id) ||
      !positive(m.date) ||
      m.date < since ||
      typeof m.text !== "string" ||
      !plainShortText(m.text)
    )
      continue;
    notes.push({ updateId: raw.update_id, messageId: m.message_id, at: m.date, text: m.text });
  }
  return { notes, next, advanced: updates.length > 0 };
}

export async function answer(
  host: TelegramHost,
  messageId: number,
  text: string,
  signal: AbortSignal,
) {
  const sent = await call(
    host,
    "sendMessage",
    {
      chat_id: host.userId,
      text,
      protect_content: true,
      reply_parameters: { message_id: messageId, allow_sending_without_reply: false },
      link_preview_options: { is_disabled: true },
    },
    signal,
  );
  if (
    !record(sent) ||
    !positive(sent.message_id) ||
    !record(sent.chat) ||
    sent.chat.type !== "private" ||
    sent.chat.id !== host.userId ||
    !record(sent.from) ||
    sent.from.id !== host.botId
  )
    throw unavailable();
}
