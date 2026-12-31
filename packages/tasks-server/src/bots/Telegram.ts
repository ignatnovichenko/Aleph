import { CommandId, MessageId, type AuthSessionId } from "@t3tools/contracts/baseSchemas";
import {
  TaskError,
  type TelegramRequest,
  type TelegramView,
  type TelegramItem,
} from "@t3tools/tasks-contracts/v1";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import { ThreadManagementService } from "../../../../apps/server/src/extensionApi.ts";
import {
  readTelegramHost,
  telegramConfigured,
  plainShortText,
  identify,
  receive,
  answer,
  type TelegramHost,
} from "./TelegramTransport.ts";

const changed = () =>
  new TaskError({
    code: "telegram_changed",
    message: "Reopen the Telegram inbox before continuing.",
  });
const unavailable = () =>
  new TaskError({ code: "telegram_unavailable", message: "Could not contact Telegram." });
const remote = <A>(send: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({ try: send, catch: unavailable });
const second = Effect.map(Clock.currentTimeMillis, (t) => Math.floor(t / 1000));
const capacity = 30;
interface Binding {
  id: string;
  credential: string;
  bot: string;
  since: number;
  checkedAt: number | null;
  offset: number | null;
  advancedAt: number | null;
}

// No MCP surface, background queue, guest route or webhook. The browser never
// chooses a destination. Require the authenticated host administrator in
// addition to the RPC's operate permission, including after any network wait.
export const makeTelegram = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const threads = yield* ThreadManagementService;
  const uuid = (yield* SecureRandom.SecureRandom).uuidV4();
  const lock = yield* Semaphore.make(1);
  let invitation: { key: string; nonce: string; until: number } | null = null;
  const authorize = Effect.fn("Telegram.authorize")(function* (
    session: AuthSessionId,
    x: TelegramRequest,
  ) {
    const authorized = yield* sql`SELECT 1 FROM auth_sessions s
      JOIN aleph_lead l ON l.agent_id=${x.agentId} AND l.revision=${x.leadRevision}
      JOIN bots b ON b.agent_id=l.agent_id AND b.project_id=${x.projectId} AND b.thread_id=${x.threadId}
      JOIN task_agents a ON a.id=b.agent_id AND a.enabled=1 AND a.archived_at IS NULL
      WHERE s.session_id=${session} AND s.subject IN ('desktop-bootstrap','administrative-bootstrap')
        AND s.revoked_at IS NULL AND unixepoch(s.expires_at)>unixepoch()
        AND EXISTS(SELECT 1 FROM json_each(s.scopes) WHERE value='relay:configure')`;
    if (!authorized.length) return yield* changed();
  });
  const bound = (x: TelegramRequest) =>
    Effect.map(
      sql<Binding>`SELECT id,credential,bot,since,
    checked_at AS checkedAt,next_offset AS offset,advanced_at AS advancedAt FROM aleph_telegram
    WHERE project_id=${x.projectId} AND agent_id=${x.agentId} AND thread_id=${x.threadId}
      AND lead_revision=${x.leadRevision}`,
      (rows) => rows[0],
    );
  const requireCurrent = Effect.fn("Telegram.requireCurrent")(function* (
    session: AuthSessionId,
    x: TelegramRequest,
    host: TelegramHost,
  ) {
    const { thread } = yield* threads.getThreadRecords(x.threadId, []);
    if (
      thread.projectId !== x.projectId ||
      thread.archivedAt ||
      thread.deletedAt ||
      thread.sidebarHidden ||
      thread.lineage.relationshipToParent === "subagent"
    )
      return yield* changed();
    if ((yield* Effect.promise(readTelegramHost))?.fingerprint !== host.fingerprint)
      return yield* changed();
    yield* authorize(session, x);
  });
  const inbox = Effect.fn("Telegram.inbox")(function* (
    session: AuthSessionId,
    x: TelegramRequest,
    host: TelegramHost,
    id: string,
  ) {
    yield* requireCurrent(session, x, host);
    const binding = yield* bound(x);
    if (!binding || binding.id !== id || binding.credential !== host.fingerprint)
      return yield* changed();
    const items =
      yield* sql<TelegramItem>`SELECT id,body AS text,sent_at AS at,state FROM aleph_telegram_items
       WHERE binding=${id} AND body IS NOT NULL ORDER BY sent_at DESC,update_id DESC LIMIT ${capacity}`;
    return {
      kind: "linked",
      userId: String(host.userId),
      bot: binding.bot,
      binding: id,
      checkedAt: binding.checkedAt,
      items,
    } satisfies TelegramView;
  });

  // Even a lost response leaves a claimed item, never a permission to resend.
  // The actual user text is never inferred from the agent's chat or output.
  const submit = Effect.fn("Telegram.submit")(function* (
    session: AuthSessionId,
    x: TelegramRequest,
    host: TelegramHost,
    id: string,
  ) {
    const cmd = x.command;
    if (cmd.action !== "assign" && cmd.action !== "reply") return yield* changed();
    const assign = cmd.action === "assign";
    if (!plainShortText(cmd.text, assign ? 1000 : 500)) return yield* changed();
    const [item] = yield* sql<{ messageId: number }>`UPDATE aleph_telegram_items
      SET state=${assign ? "assignUncertain" : "replyUncertain"}
      WHERE binding=${id} AND id=${cmd.id} AND body IS NOT NULL AND state=${assign ? "new" : "assigned"}
      RETURNING message_id AS messageId`;
    if (!item) return yield* changed();
    yield* requireCurrent(session, x, host);
    const binding = yield* bound(x);
    if (binding?.id !== id) return yield* changed();
    const sent = assign
      ? yield* threads
          .sendToThread({
            projectId: x.projectId,
            threadId: x.threadId,
            commandId: CommandId.make("telegram:assign:" + cmd.id),
            messageId: MessageId.make("telegram:" + cmd.id),
            text: cmd.text,
            attachments: [],
            createdBy: "user",
            creationSource: "web",
            mode: "queue",
          })
          .pipe(Effect.isSuccess)
      : yield* remote((signal) => answer(host, item.messageId, cmd.text, signal)).pipe(
          Effect.isSuccess,
        );
    if (sent)
      yield* sql`UPDATE aleph_telegram_items SET state=${assign ? "assigned" : "replied"}
      WHERE binding=${id} AND id=${cmd.id} AND body IS NOT NULL`;
  });

  return Effect.fn("Telegram.channel")(
    function* (session: AuthSessionId, x: TelegramRequest) {
      const cmd = x.command;
      if (cmd.action === "available" && !telegramConfigured()) return { kind: "hidden" } as const;
      yield* authorize(session, x);
      if (cmd.action === "available") return { kind: "available" } as const;
      const existing = yield* bound(x);
      if (cmd.action === "revoke") {
        invitation = null;
        if (existing?.id !== cmd.binding) return yield* changed();
        yield* sql`DELETE FROM aleph_telegram WHERE id=${cmd.binding}`;
        return { kind: "available" } as const;
      }
      const host = yield* Effect.promise(readTelegramHost);
      if (existing && host?.fingerprint !== existing.credential) {
        yield* sql`DELETE FROM aleph_telegram WHERE id=${existing.id}`;
        invitation = null;
        if (cmd.action !== "open") return yield* changed();
      }
      if (!host) return { kind: "invalid" } as const;
      const key = JSON.stringify([
        session,
        x.projectId,
        x.agentId,
        x.threadId,
        x.leadRevision,
        host.fingerprint,
      ]);
      const now = yield* second;
      if (cmd.action === "open") {
        if (existing && existing.credential === host.fingerprint)
          return yield* inbox(session, x, host, existing.id);
        const approval = yield* uuid;
        invitation = { nonce: approval, key, until: now + 300 };
        return {
          kind: "ready",
          userId: String(host.userId),
          botId: String(host.botId),
          approval,
        } as const;
      }
      if (cmd.action === "connect") {
        if (
          existing ||
          !invitation ||
          invitation.key !== key ||
          invitation.nonce !== cmd.approval ||
          invitation.until <= now
        )
          return yield* changed();
        invitation = null;
        const bot = yield* remote((signal) => identify(host, signal));
        const id = yield* uuid;
        yield* requireCurrent(session, x, host);
        const since = (yield* second) + 1;
        const rows =
          yield* sql`INSERT INTO aleph_telegram(singleton,id,agent_id,thread_id,project_id,lead_revision,credential,bot,since)
          SELECT 1,${id},b.agent_id,b.thread_id,b.project_id,l.revision,${host.fingerprint},${bot},${since}
          FROM bots b JOIN aleph_lead l ON b.agent_id=l.agent_id
          WHERE b.agent_id=${x.agentId} AND b.thread_id=${x.threadId} AND b.project_id=${x.projectId}
            AND l.revision=${x.leadRevision} ON CONFLICT DO NOTHING RETURNING id`;
        if (!rows.length) return yield* changed();
        return yield* inbox(session, x, host, id);
      }
      if (!("binding" in cmd) || !existing || cmd.binding !== existing.id) return yield* changed();
      const id = existing.id;
      if (cmd.action === "check") {
        const before = yield* inbox(session, x, host, id);
        const remaining = capacity - before.items.length;
        if (remaining <= 0) return yield* changed();
        // Telegram may choose a new random update id after a week of inactivity.
        // It retains updates for at most 24 hours. Avoid acknowledging a newer,
        // lower id with an old cursor after a long break.
        const offset =
          existing.advancedAt && now - existing.advancedAt < 6 * 86400 ? existing.offset : null;
        const page = yield* remote((signal) =>
          receive(host, existing.since, offset, Math.min(remaining, 10), signal),
        );
        yield* requireCurrent(session, x, host);
        yield* sql.withTransaction(
          Effect.gen(function* () {
            const reserved =
              yield* sql`UPDATE aleph_telegram SET next_offset=${page.next},checked_at=${yield* second},
          advanced_at=${page.advanced ? now : existing.advancedAt}
          WHERE id=${id} AND next_offset IS ${existing.offset} RETURNING id`;
            if (!reserved.length) return yield* changed();
            for (const m of page.notes)
              yield* sql`INSERT INTO aleph_telegram_items
          (id,binding,update_id,message_id,state,body,sent_at)
          VALUES(${yield* uuid},${id},${m.updateId},${m.messageId},'new',${m.text},${m.at})
          ON CONFLICT DO NOTHING`;
          }),
        );
      } else if (cmd.action === "dismiss") {
        yield* sql`UPDATE aleph_telegram_items SET body=NULL WHERE binding=${id} AND id=${cmd.id}`;
      } else yield* submit(session, x, host, id);
      return yield* inbox(session, x, host, id);
    },
    lock.withPermits(1),
    Effect.mapError((error) =>
      error instanceof TaskError && error.code === "telegram_unavailable"
        ? unavailable()
        : changed(),
    ),
  );
});
