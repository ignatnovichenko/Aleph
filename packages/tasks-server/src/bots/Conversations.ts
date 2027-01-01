import { CommandId, type MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { DEFAULT_RUNTIME_MODE } from "@t3tools/contracts/providerPolicy";
import {
  type AgentConversation,
  type Bot,
  type OpenConversation,
  TaskError,
  type TaskAgentId,
  botMemoryData,
} from "@t3tools/tasks-contracts/v1";
import { isAttachmentOnlyBootstrapPrompt } from "@t3tools/shared/composerContextReferences";
import { containsCredential } from "@t3tools/shared/telemetryScrub";
import { splitsSurrogatePair } from "@t3tools/shared/assistantCitations";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type { ThreadManagementService } from "../../../../apps/server/src/extensionApi.ts";
import type { TurnContextInput } from "../../../../apps/server/src/orchestration-v2/TurnContext.ts";

export type ConversationBinding = Pick<
  AgentConversation,
  "threadId" | "mode" | "parentId" | "anchorId"
> & {
  agentId: TaskAgentId;
  projectId: Bot["projectId"];
};

const unavailable = () =>
  new TaskError({
    code: "conversation_unavailable",
    message: "This conversation or its agent changed. Reopen the agent and try again.",
  });
const invalidBranch = () =>
  new TaskError({
    code: "conversation_branch",
    message: "Choose a finished response from this agent in the same project and memory mode.",
  });

type Exchange = {
  source: ThreadId;
  title: string;
  at: string;
  question: string;
  answer: string | null;
  messageId: MessageId;
};

function excerpt(raw: string, limit: number) {
  const clean = raw.trim();
  if (isAttachmentOnlyBootstrapPrompt(clean)) return "";
  if (clean.length <= limit) return clean;
  const start = Math.floor(limit * 0.6);
  const end = clean.length - (limit - start);
  return (
    clean.slice(0, splitsSurrogatePair(clean, start) ? start - 1 : start) +
    " […] " +
    clean.slice(splitsSurrogatePair(clean, end) ? end + 1 : end)
  );
}

// A pasted credential can also appear in the generated title or the reply.
const canShare = (row: Exchange) =>
  !/^\s*(?:запомни|remember)\s*:/iu.test(row.question) &&
  !containsCredential(row.title) &&
  !containsCredential(row.question) &&
  !(row.answer && containsCredential(row.answer));

export type ConversationExcerpt = ReturnType<typeof record>;

function record(row: Exchange, size: number) {
  return {
    conversation: row.source,
    title: excerpt(row.title, 100),
    at: row.at,
    owner: excerpt(row.question, size),
    ...(row.answer ? { assistant: excerpt(row.answer, size) } : {}),
  };
}

// Read the authoritative projection instead of copying each message into a second memory
// store. Archive, rollback and deletion then change the next snapshot automatically.
export const makeConversations = (
  sql: SqlClient.SqlClient,
  threads: ThreadManagementService["Service"],
  uuid: Effect.Effect<string>,
) => {
  const columns = sql`thread_id AS threadId, agent_id AS agentId, project_id AS projectId,
    mode, parent_id AS parentId, anchor_id AS anchorId`;
  const binding = Effect.fn("Conversations.binding")(function* (threadId: ThreadId) {
    const [row] =
      yield* sql<ConversationBinding>`SELECT ${columns} FROM aleph_conversations WHERE thread_id=${threadId}`;
    return row;
  });

  // Even an assistant answer must be paired with the local owner's question.
  // Never bring a guest, an incoming @mention, a scheduled task or an interrupted
  // run into another conversation through its reply.
  const owner = sql`q.role='user' AND q.streaming=0
    AND json_extract(q.payload_json,'$.createdBy')='user'
    AND json_extract(q.payload_json,'$.context.guest') IS NULL
    AND json_extract(q.payload_json,'$.senderThreadId') IS NULL
    AND json_extract(q.payload_json,'$.linkedSender') IS NULL
    AND json_extract(q.payload_json,'$.idleCompaction') IS NULL
    AND json_extract(q.payload_json,'$.scheduledTaskId') IS NULL
    AND json_extract(q.payload_json,'$.notification') IS NULL`;
  const isDirect = Effect.fn("Conversations.isDirect")(function* (input: TurnContextInput) {
    const [row] = yield* sql<{
      direct: number;
    }>`SELECT CASE WHEN ${owner} THEN 1 ELSE 0 END AS direct
      FROM orchestration_v2_projection_messages q
      WHERE q.message_id=${input.messageId} AND q.thread_id=${input.threadId}`;
    return row?.direct;
  });
  const active = sql`t.archived_at IS NULL AND t.deleted_at IS NULL
    AND json_extract(t.payload_json,'$.sidebarHidden') IS NOT 1
    AND json_extract(t.payload_json,'$.lineage.relationshipToParent') IS NOT 'subagent'
    AND json_extract(t.payload_json,'$.delegatedFrom') IS NULL
    AND json_extract(t.payload_json,'$.workflowRun') IS NULL
    AND json_extract(t.payload_json,'$.linkOrigin') IS NULL`;
  const exchange = sql`r.thread_id AS source, t.title, q.created_at AS "at", q.message_id AS messageId,
    coalesce(q.search_text,json_extract(q.payload_json,'$.text'),'') AS question,
    (SELECT coalesce(a.search_text,json_extract(a.payload_json,'$.text'))
      FROM orchestration_v2_projection_messages a
      WHERE a.thread_id=r.thread_id AND a.run_id=r.run_id AND a.streaming=0 AND a.role='assistant'
        AND r.status='completed'
      ORDER BY a.created_at DESC, a.message_id DESC LIMIT 1) AS answer`;
  const question = sql`JOIN orchestration_v2_projection_messages q
    ON q.message_id=json_extract(r.payload_json,'$.userMessageId')
      AND q.thread_id=r.thread_id AND q.run_id=r.run_id`;

  const open = Effect.fn("Conversations.open")(function* (bot: Bot, input: OpenConversation) {
    if (bot.projectId !== input.projectId || !bot.agent.enabled || bot.agent.archivedAt)
      return yield* unavailable();
    const [prior] = yield* sql<ConversationBinding>`SELECT ${columns} FROM aleph_conversations
      WHERE agent_id=${input.agentId} AND request_id=${input.requestId}`;
    const branch = input.branch;
    const parentId = branch?.threadId ?? null;
    let anchorId: MessageId | null = null;
    if (branch) {
      const parent = yield* binding(branch.threadId);
      if (
        parent
          ? parent.agentId !== input.agentId ||
            parent.projectId !== input.projectId ||
            parent.mode !== input.mode
          : bot.threadId !== branch.threadId || input.mode !== "shared"
      )
        return yield* invalidBranch();
      const [anchor] = yield* sql<{ id: MessageId }>`SELECT a.message_id AS id
        FROM orchestration_v2_projection_threads t
        JOIN orchestration_v2_projection_runs r ON r.thread_id=t.thread_id
        ${question}
        JOIN orchestration_v2_projection_messages a ON a.run_id=r.run_id AND a.thread_id=t.thread_id
        WHERE t.thread_id=${branch.threadId} AND t.project_id=${bot.projectId}
          AND r.run_id=${branch.runId} AND r.status='completed' AND ${active} AND ${owner}
          AND a.streaming=0 AND a.role='assistant'
          AND (${branch.messageId ?? null} IS NULL OR a.message_id=${branch.messageId ?? null})
        ORDER BY a.created_at DESC,a.message_id DESC LIMIT 1`;
      if (!anchor) return yield* invalidBranch();
      anchorId = anchor.id;
    }
    if (
      prior &&
      (prior.projectId !== input.projectId ||
        prior.mode !== input.mode ||
        prior.parentId !== parentId ||
        prior.anchorId !== anchorId)
    )
      return yield* unavailable();
    // Reserve the identity first so that a turn racing thread.created can never
    // start as a plain chat. Dispatch is idempotent and can finish a lost request.
    const threadId = prior?.threadId ?? ThreadId.make(`aleph-topic:${yield* uuid}`);
    if (!prior) {
      yield* sql`INSERT INTO aleph_conversations(thread_id,agent_id,project_id,request_id,mode,parent_id,anchor_id)
        VALUES(${threadId},${bot.agent.id},${bot.projectId},${input.requestId},${input.mode},${parentId},${anchorId})`;
    }
    const commandId = CommandId.make(`aleph:open:${threadId}`);
    if (!prior || !(yield* threads.hasReceipt(commandId))) {
      yield* threads.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: input.creationSource ?? "web",
        commandId,
        threadId,
        projectId: bot.projectId,
        // The native untitled sentinel lets the first turn name the conversation.
        title: "New thread",
        modelSelection: bot.agent.config.modelSelection,
        runtimeMode: bot.agent.config.runtimeMode ?? DEFAULT_RUNTIME_MODE,
        interactionMode: bot.agent.config.interactionMode ?? "default",
        branch: null,
        worktreePath: null,
      });
    }
    return threadId;
  });

  const anchor = Effect.fn("Conversations.anchor")(function* (b: ConversationBinding) {
    if (!b.parentId || !b.anchorId) return [];
    // The branch carries the selected exchange plus its immediate lead-in, even on a
    // provider without native fork support. It never imports tool calls or permissions.
    const rows = yield* sql<
      Exchange & { selectedText: string; selected: number }
    >`SELECT ${exchange},
        r.run_id=edge.run_id AS selected,
        coalesce(a.search_text,json_extract(a.payload_json,'$.text'),'') AS selectedText
      FROM orchestration_v2_projection_messages a
      JOIN orchestration_v2_projection_threads t ON t.thread_id=a.thread_id
      JOIN orchestration_v2_projection_runs edge ON edge.run_id=a.run_id AND edge.thread_id=t.thread_id
      JOIN orchestration_v2_projection_runs r ON r.thread_id=t.thread_id AND r.ordinal<=edge.ordinal
      ${question}
      WHERE a.message_id=${b.anchorId} AND t.thread_id=${b.parentId} AND t.project_id=${b.projectId}
        AND a.role='assistant' AND a.streaming=0 AND edge.status='completed' AND r.status='completed'
        AND ${active} AND ${owner}
        AND (EXISTS (SELECT 1 FROM bots b WHERE b.thread_id=t.thread_id AND b.agent_id=${b.agentId}
          AND b.project_id=t.project_id AND ${b.mode}='shared')
          OR EXISTS (SELECT 1 FROM aleph_conversations c WHERE c.thread_id=t.thread_id
            AND c.agent_id=${b.agentId} AND c.project_id=t.project_id AND c.mode=${b.mode}))
      ORDER BY r.ordinal DESC LIMIT 3`;
    // A redacted or removed question must never be replaced with a preceding question.
    const [point, ...earlier] = rows;
    if (!point?.selected) return [];
    return [{ ...point, answer: point.selectedText }, ...earlier];
  });

  // Return a bounded opening on demand, even when the parent timeline was evicted.
  // Never accept a different parent or message supplied by the caller.
  const origin = Effect.fn("Conversations.origin")(function* (id: ThreadId) {
    const b = yield* binding(id);
    if (!b?.anchorId) return null;
    const [available] = yield* sql`SELECT 1 FROM orchestration_v2_projection_threads t
      JOIN bots home ON home.agent_id=${b.agentId} AND home.project_id=t.project_id
      WHERE t.thread_id=${id} AND t.project_id=${b.projectId} AND ${active}`;
    if (!available) return null;
    const [point] = yield* anchor(b);
    const text = point?.answer?.trim();
    if (!text) return null;
    return text.slice(0, splitsSurrogatePair(text, 320) ? 319 : 320);
  });

  const connected = (bot: Bot, input: ThreadId) => sql`
    c.agent_id=${bot.agent.id} AND c.project_id=${bot.projectId} AND c.thread_id<>${input}
    AND t.project_id=c.project_id AND ${active}`;

  const search = Effect.fn("Conversations.search")(function* (
    bot: Bot,
    threadId: ThreadId,
    terms: ReadonlyArray<string>,
    limit: number,
    offset = 0,
  ) {
    if (!terms.length) return [];
    const [index] =
      yield* sql`SELECT 1 FROM sqlite_master WHERE name='orchestration_v2_message_search'`;
    if (!index) return [];
    const query = terms.map((word) => '"' + word.replaceAll('"', '""') + '"').join(" OR ");
    return yield* sql<Exchange>`SELECT DISTINCT ${exchange}
      FROM orchestration_v2_message_search f
      JOIN orchestration_v2_projection_messages hit ON hit.rowid=f.rowid
      JOIN orchestration_v2_projection_runs r ON r.run_id=hit.run_id AND r.thread_id=hit.thread_id
      JOIN aleph_shared_chats c ON c.thread_id=r.thread_id
      JOIN orchestration_v2_projection_threads t ON t.thread_id=r.thread_id
      ${question}
      WHERE orchestration_v2_message_search MATCH ${query} AND ${connected(bot, threadId)}
      AND hit.role IN ('user','assistant') AND hit.streaming=0 AND r.status='completed' AND ${owner}
      ORDER BY "at" DESC,messageId DESC LIMIT ${limit} OFFSET ${offset}`;
  });

  const history = Effect.fn("Conversations.history")(function* (
    bot: Bot,
    threadId: ThreadId,
    query: string,
    offset: number,
  ) {
    if (bot.threadId !== threadId || bot.memoryMode === "agent") return [];
    const terms = query.trim().match(/[\p{L}\p{N}]+/gu);
    if (!terms) return [];
    const found = yield* search(bot, threadId, [terms.join(" ")], 4, offset);
    return found.filter(canShare).map((row) => record(row, 900));
  });

  const snapshot = Effect.fn("Conversations.snapshot")(function* (
    bot: Bot,
    input: TurnContextInput,
    b?: ConversationBinding,
  ) {
    if (input.createdBy !== "user" || bot.threadId !== input.threadId) return "";
    const shared = b?.mode !== "isolated" && bot.memoryMode !== "agent";
    if (!b?.anchorId) {
      if (!shared) return "";
      const [other] = yield* sql`SELECT 1 FROM aleph_shared_chats c
        JOIN orchestration_v2_projection_threads t ON t.thread_id=c.thread_id
        WHERE ${connected(bot, input.threadId)} LIMIT 1`;
      if (!other) return "";
    }
    if ((yield* isDirect(input)) !== 1) return "";
    const branch = b?.anchorId ? yield* anchor(b) : [];
    // Only the chosen exchange was explicitly carried into a new branch.
    const seed = branch.filter((row, i) => i === 0 || canShare(row));
    const recent = shared
      ? yield* sql<Exchange>`WITH sources AS (
        SELECT t.thread_id,t.title FROM aleph_shared_chats c
          JOIN orchestration_v2_projection_threads t ON t.thread_id=c.thread_id
          WHERE ${connected(bot, input.threadId)}
          ORDER BY t.updated_at DESC,t.thread_id LIMIT 24
      ) SELECT ${exchange} FROM sources t
      JOIN orchestration_v2_projection_runs r ON r.thread_id=t.thread_id
      ${question}
      WHERE r.status IN ('completed','running','waiting') AND ${owner}
      AND r.ordinal >= (SELECT max(last.ordinal) FROM orchestration_v2_projection_runs last
        WHERE last.thread_id=t.thread_id) - 7
      ORDER BY q.created_at DESC, q.message_id DESC LIMIT 18`
      : [];
    const terms = [...new Set(input.text.toLowerCase().match(/[\p{L}\p{N}]{5,}/gu))]
      .filter((term) => term.length <= 64)
      .slice(0, 4);
    const relevant =
      shared && terms.length
        ? yield* search(bot, input.threadId, terms, 6).pipe(Effect.orElseSucceed(() => []))
        : [];
    const seen = new Set(seed.map((r) => r.messageId));
    // A long thread shouldn't crowd out a newer decision in a different topic.
    // Dedicated memory edits travel via bot_memories, never as stale transcript excerpts.
    const sources = new Set<ThreadId>();
    const latest = [];
    for (const row of recent) {
      if (sources.has(row.source) || seen.has(row.messageId)) continue;
      latest.push(row);
      sources.add(row.source);
      if (latest.length === 3) break;
    }
    const selected = [];
    let left = 5600;
    for (const row of [...latest, ...relevant, ...recent]) {
      if (seen.has(row.messageId)) continue;
      seen.add(row.messageId);
      if (!canShare(row)) continue;
      const item = record(row, 540);
      const size = botMemoryData(item).length;
      if ((!item.owner && !item.assistant) || size > left) continue;
      left -= size;
      selected.push(item);
    }
    if (!selected.length && !seed.length) return "";
    return botMemoryData({
      ...(seed.length
        ? { branchPoint: seed.map((r, i) => record(r, i === 0 ? 1700 : 360)).reverse() }
        : {}),
      otherConversations: selected.sort((x, y) => x.at.localeCompare(y.at)),
    });
  });
  return { binding, open, origin, history, snapshot, isDirect };
};
