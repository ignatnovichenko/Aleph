import { useState, useEffect } from "react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { AgentConversation, Bot } from "@t3tools/tasks-contracts/v1";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowUpLeftIcon } from "lucide-react";
import { useThreadShell, readVisibleChatItems } from "../../../../apps/web/src/state/entities.ts";
import { captureAssistantMessageOpening } from "../../../../apps/web/src/lib/assistantTextSelection.ts";
import { openAssistantCitation } from "../../../../apps/web/src/lib/assistantCitationNavigation.ts";

import { readTasksWebClient } from "../environmentApi.ts";

function useOriginOpening(
  environmentId: EnvironmentId,
  threadId: AgentConversation["threadId"],
  needed: boolean,
) {
  const [result, setResult] = useState<{ key: string; opening: string }>();
  const key = JSON.stringify([environmentId, threadId]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetch only the selected source from the server when this device has no parent timeline
  useEffect(() => {
    if (!needed) return;
    let cancelled = false;
    const load = async () => {
      const opening = await readTasksWebClient(environmentId).bots.conversationOrigin({ threadId });
      if (!cancelled && opening) setResult({ key, opening });
    };
    // Offline, a link to the original conversation remains usable.
    void load().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [environmentId, threadId, needed, key]);
  return result?.key === key ? result.opening : "";
}

// Never persist a second copy of the message or send it to every client
// subscribed to the agent list. Use the source already in the reader's cache.
export function BranchOrigin({
  chat,
  bot,
  environmentId,
  preview = false,
  close,
}: {
  chat: AgentConversation;
  bot: Bot;
  environmentId: EnvironmentId;
  preview?: boolean;
  close?: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const parent = chat.parentId;
  const ref = parent ? scopeThreadRef(environmentId, parent) : null;
  const shell = useThreadShell(ref);
  const available =
    !!parent &&
    !!ref &&
    !shell?.archivedAt &&
    !shell?.deletedAt &&
    (parent === bot.threadId || !!bot.conversations?.some((c) => c.threadId === parent));
  const item =
    available && ref
      ? readVisibleChatItems(ref).find(
          ({ item, sourceThreadId, visibility }) =>
            sourceThreadId === parent &&
            visibility === "local" &&
            item.type === "assistant_message" &&
            item.messageId === chat.anchorId,
        )?.item
      : null;
  const cached = item?.type === "assistant_message" ? item.text.trim() : "";
  const fetched = useOriginOpening(environmentId, chat.threadId, available && !cached);
  if (!available || !parent || !ref) return null;
  const source = cached || fetched;
  const opening = captureAssistantMessageOpening(null, source);
  const title =
    parent === bot.threadId
      ? bot.lead?.selected
        ? gt`Aleph`
        : bot.agent.name
      : shell?.title && shell.title !== "New thread"
        ? shell.title
        : gt`New conversation`;
  return (
    <button
      type="button"
      data-topic-origin={preview ? "preview" : "link"}
      onClick={() => {
        close?.();
        if (opening && chat.anchorId) {
          openAssistantCitation(
            navigate,
            { version: 1, environmentId, threadId: parent, messageId: chat.anchorId, ...opening },
            null,
          );
        } else {
          void navigate({ to: "/$environmentId/$threadId", params: ref });
        }
      }}
    >
      <ArrowUpLeftIcon aria-hidden />
      <span className="min-w-0">
        <span
          className={preview ? "block truncate" : "line-clamp-2"}
        >{gt`Branch from ${{ title }}`}</span>
        {preview && source && (
          <span dir="auto" className="line-clamp-2">
            {source.slice(0, 320)}
          </span>
        )}
      </span>
    </button>
  );
}
