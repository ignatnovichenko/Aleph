import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { BOTS_RPC_METHODS } from "@t3tools/tasks-contracts/v1";
import { addressableBots, ownsConversation } from "@t3tools/tasks-client/bots/bots";
import { msg } from "gt-react";
import { BotIcon } from "lucide-react";
import { newMessageId } from "../../../../apps/web/src/lib/utils.ts";
import {
  readExperimentalFeatureRpcPermission,
  subscribeExperimentalFeatureRpcPermission,
} from "../../../../apps/web/src/extensionApi.ts";
import type {
  ExperimentalWebComposerRecipient,
  ExperimentalWebComposerRecipientContext,
  ExperimentalWebThreadAccessoryProps,
} from "../../../../apps/web/src/product/WebFeature.ts";
import {
  readTasksWebAccess,
  readTasksWebClient,
  subscribeTasksWebAccess,
} from "../environmentApi.ts";
import { readShownBots, subscribeBots } from "./botData.tsx";

export { addressableBots };

/**
 * Follows the environment's bot list and mention permission while a composer is open, so `@`
 * offers the bots with the sidebar closed or showing other computers, and reacts when session
 * scopes settle. The list is the one the Bots section shares.
 */
export function subscribeBotRecipients(environmentId: EnvironmentId, onChange: () => void) {
  let stopBots: (() => void) | undefined;
  const sync = (notify: boolean) => {
    const canRead = readTasksWebAccess(environmentId).canReadAgents;
    if (canRead && stopBots === undefined) stopBots = subscribeBots(environmentId, onChange);
    if (!canRead && stopBots !== undefined) {
      stopBots();
      stopBots = undefined;
    }
    if (notify) onChange();
  };
  const stopAccess = subscribeTasksWebAccess(() => sync(true));
  const stopPermission = subscribeExperimentalFeatureRpcPermission(
    environmentId,
    BOTS_RPC_METHODS.mention,
    onChange,
  );
  sync(false);
  return () => {
    stopAccess();
    stopPermission();
    stopBots?.();
  };
}

export function conversationTarget(
  environmentId: EnvironmentId,
  thread?: ExperimentalWebThreadAccessoryProps | null,
) {
  if (!readExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.openConversation))
    return null;
  const bot =
    (thread?.environmentId === environmentId ? readChatBot(thread) : null) ??
    readShownBots(environmentId)?.find((b) => b.lead?.selected);
  if (!bot?.conversations || !bot.agent.enabled || bot.agent.archivedAt) return null;
  // A new conversation started inside a separate one stays separate. The agent's
  // explicit Shared action is always available if the user wants to switch back.
  const mode =
    bot.conversations.find((chat) => chat.threadId === thread?.threadId)?.mode ?? "shared";
  return { bot, environmentId, mode };
}

/** The bot whose own chat this is, from the same list as the sidebar. */
export function readChatBot({ environmentId, threadId }: ExperimentalWebThreadAccessoryProps) {
  return readShownBots(environmentId)?.find((bot) => ownsConversation(bot, threadId)) ?? null;
}

/**
 * Reads the shared bot list, so typing `@` needs no request. The message
 * goes to the bot's chat, queued behind a busy turn, and the server posts the bot's reply back
 * in the chat it was sent from.
 */
export function botComposerRecipients({
  environmentId,
  threadId,
}: ExperimentalWebComposerRecipientContext): ReadonlyArray<ExperimentalWebComposerRecipient> {
  if (
    !readTasksWebAccess(environmentId).canReadAgents ||
    !readExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.mention)
  ) {
    return [];
  }
  return addressableBots(readShownBots(environmentId) ?? [], threadId).map((bot) => ({
    id: bot.agent.id,
    name: bot.agent.name,
    description: msg("Ask this bot here"),
    icon: BotIcon,
    chatThreadId: bot.threadId,
    send: (text) =>
      readTasksWebClient(environmentId).bots.mention({
        agentId: bot.agent.id,
        threadId: threadId ?? bot.threadId,
        messageId: newMessageId(),
        text,
      }),
    open: ({ navigate }) =>
      void navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId, threadId: bot.threadId },
      }),
  }));
}
