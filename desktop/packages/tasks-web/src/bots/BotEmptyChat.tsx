import { alephAgentName } from "@t3tools/tasks-contracts/v1";
import { ownsConversation } from "@t3tools/tasks-client/bots/bots";
import { BranchOrigin } from "./BranchOrigin.tsx";
import { T } from "gt-react";
import { isAlephPrincipal } from "../../../../apps/web/src/alephPrincipal.ts";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../../../../apps/web/src/components/ui/empty.tsx";
import type { ExperimentalWebEmptyChatProps } from "../../../../apps/web/src/product/WebFeature.ts";
import { useStartReadyBot } from "./addReadyBots.ts";
import { BotAvatar, useBots } from "./botData.tsx";
import { readRememberedBotChats } from "./rememberedBotChats.ts";

/** A bot's chat before its first message: its face and name. An added ready bot starts here. */
export function BotEmptyChat({ environmentId, threadId, fallback }: ExperimentalWebEmptyChatProps) {
  const { bots, loaded } = useBots(environmentId);
  const bot = bots.find((item) => ownsConversation(item, threadId));
  useStartReadyBot(environmentId, bot?.threadId === threadId ? bot : undefined);
  if (bot === undefined) {
    // A reload knows the chat is a bot's before it knows which bot.
    const loadsBot = !loaded && readRememberedBotChats()[environmentId]?.includes(threadId);
    return loadsBot ? null : fallback;
  }
  const chat = bot.conversations?.find((c) => c.threadId === threadId);
  if (chat)
    return (
      <Empty size="compact" data-aleph-blank="">
        <EmptyHeader>
          <EmptyTitle>{alephAgentName(bot)}</EmptyTitle>
          {chat.parentId && (
            <BranchOrigin chat={chat} environmentId={environmentId} bot={bot} preview />
          )}
          <p data-topic-hint="">
            {chat.mode === "isolated" ? (
              <T>Aleph keeps this conversation out of shared memory.</T>
            ) : bot.memoryMode === "agent" ? (
              <T>Your provider manages memory.</T>
            ) : (
              <T>New conversation, same agent and shared memory.</T>
            )}
          </p>
        </EmptyHeader>
      </Empty>
    );
  if (isAlephPrincipal(bot)) {
    return (
      <Empty size="compact" data-aleph-blank="">
        <EmptyHeader>
          <EmptyTitle>
            <T>What should we work on?</T>
          </EmptyTitle>
        </EmptyHeader>
      </Empty>
    );
  }
  return (
    <Empty size="compact" data-bot-empty-chat="">
      <EmptyMedia>
        <BotAvatar id={bot.agent.id} appearance={bot.appearance} state="idle" size={64} />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>{bot.agent.name}</EmptyTitle>
      </EmptyHeader>
    </Empty>
  );
}
