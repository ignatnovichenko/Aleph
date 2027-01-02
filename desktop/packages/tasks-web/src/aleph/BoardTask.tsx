import { useState, useRef } from "react";
import { useGT } from "gt-react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { Bot } from "@t3tools/tasks-contracts/v1";
import { randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { toastManager } from "../../../../apps/web/src/components/ui/toast.tsx";
import { useSidebarProjectSnapshots } from "../ui/useWorkspaceData.ts";
import { taskProjectsOf } from "../ui/taskProjects.ts";
import { useOpenTask } from "../ui/openTask.ts";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";
import { usePlannerPreferences } from "../planner/data/preferences.ts";
import { plannerStoreFor, automationStoreFor, usePlannerLive } from "../planner/data/hooks.ts";
import { plannerProjectsOf } from "../planner/ui/PlannerView.tsx";
import { PlannerContext } from "../planner/ui/plannerContext.ts";
import { CreateTaskWindow } from "../planner/ui/TaskWindows.tsx";
import type { PlannerWindow, WindowStore } from "../planner/windows/windowStore.ts";
import { Choice } from "../workspaces/Fields.tsx";

// The board shares Up's actual task editor. Only the optional bot destination
// changes the write path. Each open draft belongs to this project and window.
export default function BoardTask({
  environmentId,
  projectId,
  windows,
  window,
  bots,
  refresh,
  zIndex,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  windows: WindowStore;
  window: Extract<PlannerWindow, { kind: "create" }>;
  bots: readonly Bot[];
  refresh: () => void;
  zIndex: number;
}) {
  const gt = useGT();
  const access = useTasksWebAccess(environmentId);
  const projects = plannerProjectsOf(
    taskProjectsOf(useSidebarProjectSnapshots(false)),
    environmentId,
  );
  const store = plannerStoreFor(environmentId);
  const [preferences] = usePlannerPreferences();
  usePlannerLive(store);
  const tasks = useOpenTask();
  const [who, pick] = useState(window.initial.agentId ?? "");
  const available = bots.filter(
    (b) =>
      b.agent.enabled && !b.agent.archivedAt && b.projectId === projectId && access.canMutateAgents,
  );
  const agent = available.find((b) => b.agent.id === who);
  const last = useRef<{ input: string; id: string } | null>(null);
  const [sending, setSending] = useState(false);
  const assign = async (title: string, description: string) => {
    if (!agent || sending || !access.canMutateTasks || !access.canMutateAgents) {
      toastManager.add({ type: "warning", title: gt`Choose an available agent.` });
      return false;
    }
    const input = JSON.stringify([agent.agent.id, title, description]);
    if (last.current?.input !== input) last.current = { input, id: randomUUID() };
    setSending(true);
    try {
      await readTasksWebClient(environmentId).bots.assign({
        agentId: agent.agent.id,
        requestId: last.current.id,
        title,
        description,
      });
      refresh();
      return true;
    } catch {
      toastManager.add({
        type: "error",
        title: gt`Check the board before retrying. The task was not confirmed.`,
      });
      refresh();
      return false;
    } finally {
      setSending(false);
    }
  };
  const open = (id: string) => tasks.open(environmentId, id as Parameters<typeof tasks.open>[1]);
  return (
    <PlannerContext
      value={{
        environmentId,
        store,
        windows,
        projects,
        projectById: new Map(projects.map((p) => [p.id, p])),
        preferences,
        kind: "task",
        agents: bots.map((b) => b.agent),
        triggerTags: new Set(),
        automations: automationStoreFor(environmentId),
        openInPlanner: open,
        openInTable: open,
      }}
    >
      <CreateTaskWindow
        window={window}
        zIndex={zIndex}
        defaultProjectId={projectId}
        assignment={{
          control: (
            <div className={sending ? "pointer-events-none opacity-60" : ""}>
              <Choice
                quiet
                label={gt`Assignee`}
                value={who || "self"}
                options={[
                  { id: "self", name: gt`My task` },
                  ...available.map((b) => ({ id: b.agent.id, name: b.agent.name })),
                ]}
                onChange={(next) => {
                  if (!sending) pick(next === "self" ? "" : next);
                }}
              />
            </div>
          ),
          submit: who ? assign : undefined,
        }}
      />
    </PlannerContext>
  );
}
