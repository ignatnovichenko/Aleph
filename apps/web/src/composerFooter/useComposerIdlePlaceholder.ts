import { alephAgentName } from "@t3tools/tasks-contracts/v1";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useChatBot } from "@t3tools/tasks-web/feature";
import { useGT, useMessages } from "gt-react";

import { isAlephPrincipal } from "../alephPrincipal";
import { threadHasStarted } from "../lib/chatThreadActions";
import type { Thread } from "../types";
import { composerIdlePlaceholder } from "./composerFooterSurface";

/** The idle prompt's text. A chat without messages has nothing to follow up on: it asks for the first one. */
export function useComposerIdlePlaceholder(
  thread: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId },
  activeThread: Thread | undefined,
  isExistingThread: boolean,
) {
  const gt = useGT();
  const m = useMessages();
  const empty = isExistingThread && activeThread !== undefined && !threadHasStarted(activeThread);
  const bot = useChatBot(
    empty || (import.meta.env.VITE_ALEPH_DISTRIBUTION === "1" && isExistingThread) ? thread : null,
  );
  const principalName = bot && isAlephPrincipal(bot) ? alephAgentName(bot) : null;
  return {
    messageTarget: principalName ?? activeThread?.title,
    placeholder:
      principalName === "Aleph"
        ? gt`Message Aleph…`
        : import.meta.env.VITE_ALEPH_DISTRIBUTION === "1" && bot
          ? gt`Message ${{ name: bot.agent.name }}…`
          : empty && bot
            ? gt`Send ${{ name: bot.agent.name }} a message to start.`
            : m(composerIdlePlaceholder(isExistingThread && !empty)),
  };
}
