import { useGT } from "gt-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ExperimentalWebRightPanelSurfaceProps } from "../../../../apps/web/src/product/WebFeature.ts";
import { useRightPanelStore } from "../../../../apps/web/src/rightPanelStore.ts";
import { useEnvironmentSessionId } from "../../../../apps/web/src/state/session.ts";
import { useSidebarProjectSnapshots } from "../ui/useWorkspaceData.ts";
import { taskProjectsOf } from "../ui/taskProjects.ts";
import { WorkspaceHome } from "./WorkspaceHome.tsx";

export default function WorkspacePanel({
  environmentId,
  threadId,
  projectId,
}: ExperimentalWebRightPanelSurfaceProps) {
  const gt = useGT();
  const session = useEnvironmentSessionId(environmentId);
  const project = taskProjectsOf(useSidebarProjectSnapshots(false)).find(
    (p) => p.environmentId === environmentId && p.id === projectId,
  );
  if (!project)
    return (
      <p className="p-5 text-sm text-muted-foreground">{gt`Add a project to see its agents and tasks.`}</p>
    );
  return (
    <WorkspaceHome
      page="panel"
      key={JSON.stringify([environmentId, session, project.id, threadId])}
      project={project}
      projects={[project]}
      initial={{ kind: "library" }}
      choose={() => {}}
      close={() =>
        useRightPanelStore
          .getState()
          .closeSurface(scopeThreadRef(environmentId, threadId), "feature:aleph.workspaces")
      }
    />
  );
}
