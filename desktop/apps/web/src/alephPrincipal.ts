import { readChatBot } from "@t3tools/tasks-web/feature";
import { msg, useMessages } from "gt-react";
import type { MessageResolver } from "./i18n/messages";

type ChatBot = ReturnType<typeof readChatBot>;

export function isAlephPrincipal(bot: ChatBot) {
  return (
    import.meta.env.VITE_ALEPH_DISTRIBUTION === "1" &&
    !!(bot?.lead?.selected && bot.agent.enabled && !bot.agent.archivedAt)
  );
}

/** Keep work history, agent routing and custom names intact when opening an old lead chat. */
export function alephConversationTitle(
  title: string,
  principal: boolean,
  m: MessageResolver,
  topic?: { parentId: string | null },
) {
  if (topic && title === "New thread")
    return topic.parentId ? m(msg("New branch")) : m(msg("New conversation"));
  return principal &&
    (title === m(msg("Lead agent")) || title === "Lead agent" || title === "Главный агент")
    ? m(msg("Aleph"))
    : title;
}

/** Background desktop controls can refer to a different chat than the foreground tab. */
export function readAlephConversationTitle(
  ref: Parameters<typeof readChatBot>[0],
  title: string,
  m: MessageResolver,
) {
  if (import.meta.env.VITE_ALEPH_DISTRIBUTION !== "1" || !title) return title;
  const owner = readChatBot(ref);
  return alephConversationTitle(
    title,
    isAlephPrincipal(owner),
    m,
    owner?.conversations?.find((c) => c.threadId === ref?.threadId),
  );
}

/** Present the same legacy name in the lead's tools without rewriting agent records. */
export function useAlephDisplayName(bot: ChatBot | undefined) {
  const m = useMessages();
  return bot ? alephConversationTitle(bot.agent.name, isAlephPrincipal(bot), m) : "";
}
