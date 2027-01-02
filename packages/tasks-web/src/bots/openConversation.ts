import type { AnyRouter } from "@tanstack/react-router";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { Bot, OpenConversation } from "@t3tools/tasks-contracts/v1";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { msg, type M } from "gt-react";
import { randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { errorToastDescription } from "../../../../apps/web/src/components/errors/ErrorDetails.tsx";
import { toastManager } from "../../../../apps/web/src/components/ui/toast.tsx";
import { waitForThreadShell } from "../../../../apps/web/src/state/entities.ts";
import { buildThreadRouteParams } from "../../../../apps/web/src/threadRoutes.ts";
import { readTasksWebClient } from "../environmentApi.ts";
import { botsChanged } from "./botData.tsx";

export type TopicOptions = {
  environmentId: EnvironmentId;
  bot: Bot;
  mode: OpenConversation["mode"];
  branch?: OpenConversation["branch"];
  openBeside?: (thread: ScopedThreadRef) => void;
};

const pending = new Map<string, Promise<void>>();

export function openAgentConversation(router: AnyRouter, m: M, options: TopicOptions) {
  const { environmentId, bot, mode, branch } = options;
  const key = JSON.stringify([environmentId, bot.agent.id, bot.projectId, mode, branch]);
  const existing = pending.get(key);
  if (existing) return existing;
  const requestId = randomUUID();
  const attempt = async () => {
    const origin = router.latestLocation.pathname;
    try {
      const threadId = await readTasksWebClient(environmentId).bots.openConversation({
        agentId: bot.agent.id,
        projectId: bot.projectId,
        requestId,
        mode,
        ...(branch ? { branch } : {}),
      });
      botsChanged();
      const ref = scopeThreadRef(environmentId, threadId);
      if (!(await waitForThreadShell(ref)))
        throw new Error(m(msg("The conversation is saved. Reconnect to open it.")));
      if (router.latestLocation.pathname === origin && options.openBeside) options.openBeside(ref);
      else if (router.latestLocation.pathname === origin)
        await router.navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(ref),
        });
    } catch (error) {
      botsChanged();
      toastManager.add({
        type: "error",
        title: m(msg("Couldn't open the agent conversation")),
        description: errorToastDescription(error),
        actionProps: { children: m(msg("Retry")), onClick: () => void attempt() },
      });
    } finally {
      pending.delete(key);
    }
  };
  const task = attempt();
  pending.set(key, task);
  return task;
}
