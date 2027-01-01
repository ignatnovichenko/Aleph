import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { AgentConversation, Bot, TaskAgent } from "@t3tools/tasks-contracts/v1";

/** A bot's own agent: its one trigger is the tag the bot was saved with. */
export const isBotAgent = (agent: Pick<TaskAgent, "id" | "startTags">) =>
  agent.startTags.length === 1 && agent.startTags[0] === `bot:${agent.id}`;

/** An archived bot leaves the lists that offer bots and starts no new work; its chat still answers. */
export const isBotArchived = (bot: { readonly agent: Pick<TaskAgent, "archivedAt"> }) =>
  bot.agent.archivedAt !== null;

/** The bots a list offers: every one that is not archived. */
export const activeBots = <B extends { readonly agent: Pick<TaskAgent, "archivedAt"> }>(
  bots: ReadonlyArray<B>,
) => bots.filter((bot) => !isBotArchived(bot));

/**
 * The bots a chat's `@` offers: all but archived ones and the chat's own bot, which is written
 * to as is.
 */
export const addressableBots = <
  B extends Pick<Bot, "threadId" | "conversations"> & {
    readonly agent: Pick<TaskAgent, "archivedAt">;
  },
>(
  bots: ReadonlyArray<B>,
  threadId: ThreadId | null,
) => activeBots(bots).filter((bot) => threadId === null || !ownsConversation(bot, threadId));

/**
 * Whether a thread may be offered as a bot's chat. This leaves out what the server always
 * refuses: hidden threads such as task runs, subagents, archived chats and chats a bot
 * already owns. A busy chat is offered, and the bot page explains why it must wait.
 */
export function canBecomeBotChat(
  thread: Pick<
    EnvironmentThreadShell,
    "id" | "sidebarHidden" | "archivedAt" | "deletedAt" | "lineage"
  >,
  bots: ReadonlyArray<Pick<Bot, "threadId" | "conversations" | "latestTaskRun">>,
) {
  return (
    thread.sidebarHidden !== true &&
    thread.archivedAt === null &&
    thread.deletedAt === null &&
    thread.lineage.relationshipToParent !== "subagent" &&
    !bots.some(
      (bot) => ownsConversation(bot, thread.id) || bot.latestTaskRun?.threadId === thread.id,
    )
  );
}

export function ownsConversation(bot: Pick<Bot, "threadId" | "conversations">, threadId: ThreadId) {
  return bot.threadId === threadId || !!bot.conversations?.some((c) => c.threadId === threadId);
}

export const conversationIds = (bot: Bot) => [
  bot.threadId,
  ...(bot.conversations ?? []).map((c) => c.threadId),
];

// Chat-local offers belong only to the thread in which they were prepared.
// The agent record and permanent address used for scheduling never change.
export function botInConversation(bot: Bot, threadId: ThreadId): Bot | undefined {
  if (bot.threadId === threadId) return bot;
  const chat = bot.conversations?.find((item) => item.threadId === threadId);
  return chat ? conversationBot(bot, chat) : undefined;
}

export function conversationBot(bot: Bot, chat: AgentConversation): Bot {
  const threadId = chat.threadId;
  const {
    workspaceOfferId,
    workspaceCaseId,
    workspaceDiscussion,
    workspaceConsultation,
    mandateOffer,
  } = chat;
  return {
    ...bot,
    threadId,
    ...(bot.lead
      ? {
          lead: {
            selected: bot.lead.selected,
            revision: bot.lead.revision,
            ...(chat.teamProposalId ? { teamProposalId: chat.teamProposalId } : {}),
            ...(workspaceOfferId ? { workspaceOfferId } : {}),
            ...(workspaceCaseId ? { workspaceCaseId } : {}),
            ...(workspaceDiscussion ? { workspaceDiscussion } : {}),
            ...(workspaceConsultation ? { workspaceConsultation } : {}),
            ...(mandateOffer ? { mandateOffer } : {}),
          },
        }
      : {}),
  };
}

// A conversation tree is only a way to navigate. A missing or archived parent
// must never make its descendants disappear. Keep every family together.
export function conversationRows(bot: Bot, active?: string, limit = 6) {
  const conversations = bot.conversations ?? [];
  const byId = new Map(conversations.map((c) => [c.threadId, c]));
  const children = new Map<ThreadId | null, AgentConversation[]>();
  for (const chat of conversations) {
    const parent = chat.parentId && byId.has(chat.parentId) ? chat.parentId : null;
    const items = children.get(parent) ?? [];
    items.push(chat);
    children.set(parent, items);
  }
  const visible = new Set<string>();
  for (const chat of conversations) {
    if (visible.size >= limit && chat.threadId !== active) continue;
    let current: AgentConversation | undefined = chat;
    while (current && !visible.has(current.threadId)) {
      visible.add(current.threadId);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
  }
  const rows: { chat: AgentConversation; depth: number }[] = [];
  const stack = (children.get(null) ?? []).map((chat) => ({ chat, depth: 0 })).reverse();
  while (stack.length) {
    const row = stack.pop()!;
    if (!visible.delete(row.chat.threadId)) continue;
    rows.push(row);
    const list = children.get(row.chat.threadId) ?? [];
    for (let i = list.length - 1; i >= 0; i--) stack.push({ chat: list[i]!, depth: row.depth + 1 });
  }
  return rows;
}
