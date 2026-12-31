import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { LeadDirection, LeadScope } from "@t3tools/tasks-contracts/v1";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { useEnvironmentScope } from "../../state/session";
import { readTasksClient } from "../tasks/tasksRpc";
import { botLists, useBotSections } from "./botsData";

/** A read-only section in this chat's existing Tasks sheet. Do not query other projects. */
export function LeadDirections(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const { environmentId, threadId } = props;
  const allowed = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const [section] = useBotSections(allowed ? [environmentId] : []);
  if (
    !allowed ||
    section?.state !== "ready" ||
    section.saved ||
    botLists.read(environmentId).failed
  )
    return null;
  const bot = section.bots.find((item) => item.threadId === threadId);
  if (!bot?.lead?.selected || !bot.agent.enabled || bot.agent.archivedAt !== null) return null;
  const scope = {
    projectId: bot.projectId,
    agentId: bot.agent.id,
    leadRevision: bot.lead.revision,
  };
  return (
    <AssignedDirections
      key={JSON.stringify([environmentId, scope.agentId, scope.projectId, scope.leadRevision])}
      environmentId={environmentId}
      scope={scope}
    />
  );
}

function AssignedDirections(props: {
  readonly environmentId: EnvironmentId;
  readonly scope: LeadScope;
}) {
  const gt = useGT();
  const {
    environmentId,
    scope: { agentId, projectId, leadRevision },
  } = props;
  const [directions, setDirections] = useState<readonly LeadDirection[] | "error" | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- this open sheet follows Up's bot changes; no polling or persisted direction cache
  useEffect(() => {
    const client = readTasksClient(environmentId);
    let latest = 0;
    // Up shares one stream per computer. It sends a sync on subscribe and on reconnect.
    const unsubscribe = client.tasks.subscribe(
      (change) => {
        if (change.kind !== "sync" && !change.agentsChanged) return;
        const request = ++latest;
        void client.bots.directions({ agentId, projectId, leadRevision }).then(
          (items) => {
            if (request === latest) setDirections(items.filter((item) => item.assigned));
          },
          () => {
            if (request === latest) setDirections("error");
          },
        );
      },
      () => setDirections("error"),
    );
    return () => {
      latest += 1;
      unsubscribe();
    };
  }, [environmentId, agentId, projectId, leadRevision, retry]);

  if (directions === "error")
    return (
      <Pressable
        accessibilityRole="button"
        className="px-4 py-3 active:opacity-60"
        onPress={() => {
          setDirections(null);
          setRetry((value) => value + 1);
        }}
      >
        <Text className="text-sm text-foreground-muted">{gt`Couldn't load directions. Tap to retry.`}</Text>
      </Pressable>
    );
  if (!directions?.length) return null;
  return (
    <View className="gap-2">
      <Text className="px-4 text-sm font-t3-medium text-foreground-muted">{gt`Assigned directions`}</Text>
      <View className="overflow-hidden rounded-[20px] bg-grouped-card">
        {directions.map(({ id, brief }) => {
          const open = expanded === id;
          return (
            <View key={id}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: open }}
                onPress={() => setExpanded(open ? null : id)}
                className="min-h-[48px] flex-row items-center gap-3 px-4 py-3 active:bg-row-hover"
              >
                <Text
                  className="min-w-0 flex-1 text-base text-foreground"
                  numberOfLines={open ? undefined : 2}
                >
                  {brief.goal}
                </Text>
                <Text className="text-sm text-foreground-muted">
                  {open ? gt`Hide` : gt`Details`}
                </Text>
              </Pressable>
              {open ? (
                <View className="gap-1 px-4 pb-4">
                  <Text className="text-xs text-foreground-muted">{gt`Expected result`}</Text>
                  <Text className="text-sm text-foreground">{brief.outcome}</Text>
                  <Text className="mt-2 text-xs text-foreground-muted">{gt`When to ask you`}</Text>
                  <Text className="text-sm text-foreground">{brief.askBefore}</Text>
                </View>
              ) : null}
            </View>
          );
        })}
      </View>
    </View>
  );
}
