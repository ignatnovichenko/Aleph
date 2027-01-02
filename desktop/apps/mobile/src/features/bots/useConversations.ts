import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { conversationRows } from "@t3tools/tasks-client/bots/bots";
import type { Bot, OpenConversation } from "@t3tools/tasks-contracts/v1";
import { useGT } from "gt-react-native";
import { useState } from "react";

import type { AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import * as Dialog from "../../components/ui/Dialog";
import { uuidv4 } from "../../lib/uuid";
import { useEnvironmentScope } from "../../state/session";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { readTasksAccess, readTasksClient } from "../tasks/tasksRpc";
import { waitForThreadShell, watchShownPage } from "../threads/threadForkNavigation";
import { botLists, useThreadBot } from "./botsData";

const opening = new Set<string>();

export function useOpenConversation(environmentId: EnvironmentId) {
  const gt = useGT();
  const selectDetail = useSelectWorkspaceDetail();
  const [busy, setBusy] = useState(false);
  const open = async (
    bot: Bot,
    mode: OpenConversation["mode"],
    branch?: OpenConversation["branch"],
  ) => {
    const key = JSON.stringify([environmentId, bot.agent.id, bot.projectId, mode, branch]);
    if (busy || opening.has(key)) return;
    opening.add(key);
    setBusy(true);
    const stillHere = watchShownPage();
    try {
      const threadId = await readTasksClient(environmentId).bots.openConversation({
        agentId: bot.agent.id,
        projectId: bot.projectId,
        mode,
        requestId: uuidv4(),
        creationSource: "mobile",
        ...(branch ? { branch } : {}),
      });
      botLists.refreshShown();
      if (!(await waitForThreadShell(scopeThreadRef(environmentId, threadId)))) {
        Dialog.alert(gt`Conversation saved`, gt`Reconnect and open it from the agent's menu.`);
        return;
      }
      if (stillHere()) selectDetail({ name: "Thread", params: { environmentId, threadId } });
    } catch (error) {
      botLists.refreshShown();
      Dialog.alert(
        gt`Couldn't open the agent conversation`,
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      opening.delete(key);
      setBusy(false);
    }
  };
  return { open, busy };
}

export function useAgentConversationItems(
  environmentId: EnvironmentId,
  bot: Bot | null,
  active?: ThreadId,
) {
  const gt = useGT();
  const { open, busy } = useOpenConversation(environmentId);
  const select = useSelectWorkspaceDetail();
  const canWrite = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  if (!bot?.conversations) return [];
  const items: Array<Extract<AppBarMenuItem, { onPress: () => void }>> = [];
  if (
    canWrite &&
    bot.agent.enabled &&
    !bot.agent.archivedAt &&
    readTasksAccess(environmentId).canMutateAgents
  ) {
    items.push(
      {
        id: "new-topic",
        title: gt`New conversation`,
        icon: "square.and.pencil",
        disabled: busy,
        onPress: () => void open(bot, "shared"),
      },
      {
        id: "separate-topic",
        title: gt`Separate conversation`,
        icon: "lock",
        disabled: busy,
        onPress: () => void open(bot, "isolated"),
      },
    );
  }
  const go = (threadId: ThreadId) =>
    select({ name: "Thread", params: { environmentId, threadId } });
  if (bot.conversations.length && active) {
    const parent = bot.conversations.find((c) => c.threadId === active)?.parentId;
    const source = bot.conversations.find((c) => c.threadId === parent);
    if (parent && (source || parent === bot.threadId)) {
      const title = source
        ? source.title === "New thread"
          ? gt`New conversation`
          : source.title
        : bot.agent.name;
      items.push({
        id: "agent-source",
        title: gt`Branch from ${{ title }}`,
        icon: "arrow.up.left",
        onPress: () => go(parent),
      });
    }
    items.push({
      id: "agent-home",
      title: bot.agent.name,
      icon: "person",
      selected: active === bot.threadId,
      onPress: () => go(bot.threadId),
    });
  }
  for (const { chat, depth } of conversationRows(bot, active, Infinity)) {
    const title =
      chat.title === "New thread"
        ? chat.parentId
          ? gt`New branch`
          : gt`New conversation`
        : chat.title;
    items.push({
      id: `topic-${chat.threadId}`,
      title: "  ".repeat(Math.min(depth, 3)) + title,
      selected: active === chat.threadId,
      icon:
        chat.mode === "isolated" ? "lock" : chat.parentId ? "arrow.turn.down.right" : "bubble.left",
      onPress: () => go(chat.threadId),
    });
  }
  return items;
}

export function useConversationMenu(
  menu: AppBarMenu | null,
  environmentId: EnvironmentId,
  threadId: ThreadId,
): AppBarMenu | null {
  const gt = useGT();
  const bot = useThreadBot(environmentId, threadId);
  const items = useAgentConversationItems(environmentId, bot, threadId);
  if (!items.length) return menu;
  if (!menu) return { title: gt`Conversations`, icon: "ellipsis", items };
  return {
    ...menu,
    items: [
      {
        id: "agent-conversations",
        title: gt`Conversations`,
        icon: "bubble.left.and.bubble.right",
        items,
      },
      ...menu.items,
    ],
  };
}
