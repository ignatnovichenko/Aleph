import { useMemo, useState, useEffect, lazy, Suspense } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowLeftIcon, SearchIcon, RefreshCwIcon, XIcon } from "lucide-react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  BOTS_RPC_METHODS,
  type Bot,
  type LeadScope,
  type LeadDirection,
} from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  Dialog,
  DialogTitle,
  DialogPopup,
} from "../../../../apps/web/src/components/ui/dialog.tsx";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { useEnvironmentSessionId } from "../../../../apps/web/src/state/session.ts";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";
import { taskProjectsOf } from "../ui/taskProjects.ts";
import { useSidebarProjectSnapshots } from "../ui/useWorkspaceData.ts";
import { useOpenTask } from "../ui/openTask.ts";
import type { View } from "../workspaces/WorkspaceHome.tsx";
import { PermitEditor } from "./TeamPermits.tsx";
import { buildRows, overview, matches, type Overview, type Row } from "./workCenterModel.ts";
import RequestInbox, { requests, useUrgentRequests } from "./RequestInbox.tsx";
import WorkBoard from "./WorkBoard.tsx";
import ProcessDirectory from "./ProcessDirectory.tsx";
import { useWorkTabs, type WorkTab } from "./WorkTabs.tsx";

const Direction = lazy(() =>
  import("./LeadDirections.tsx").then((m) => ({ default: m.LeadDirections })),
);
const Workspace = lazy(() =>
  import("../workspaces/WorkspaceHome.tsx").then((m) => ({ default: m.WorkspaceHome })),
);
type Props = {
  environmentId: EnvironmentId;
  bots: readonly Bot[];
  initial: WorkTab;
  close: () => void;
  chat: (b: Bot) => void;
  settings: (b: Bot) => void;
  create: () => void;
  setup: () => void;
};
type Project = ReturnType<typeof taskProjectsOf>[number];

export default function WorkCenter(props: Props) {
  const { environmentId, bots, close } = props;
  const gt = useGT();
  const session = useEnvironmentSessionId(environmentId);
  const projects = taskProjectsOf(useSidebarProjectSnapshots(false)).filter(
    (p) => p.environmentId === environmentId,
  );
  const [selected, select] = useState<ProjectId | undefined>(
    () => bots.find((b) => b.lead?.selected)?.projectId ?? bots[0]?.projectId,
  );
  const [tab, setTab] = useState<WorkTab>(props.initial);
  const project = projects.find((p) => p.id === selected) ?? projects[0];
  const access = useTasksWebAccess(environmentId);
  const lead =
    project &&
    bots.find(
      (bot) =>
        bot.lead?.selected &&
        bot.projectId === project.id &&
        bot.agent.enabled &&
        !bot.agent.archivedAt,
    );
  if (!project || !access.canReadAgents || !access.canReadTasks)
    return (
      <Dialog
        open
        onOpenChange={(v) => {
          if (!v) close();
        }}
      >
        <DialogPopup className="p-6">
          <DialogTitle>{gt`Work center`}</DialogTitle>
          <p className="mt-2 text-sm text-muted-foreground">
            {!project
              ? gt`Add a project to see its agents and tasks.`
              : gt`You need access to tasks and agents on this computer.`}
          </p>
        </DialogPopup>
      </Dialog>
    );
  return (
    <ForProject
      key={JSON.stringify([
        session,
        environmentId,
        project.id,
        lead?.agent.id,
        lead?.lead?.revision,
      ])}
      {...props}
      bots={bots.filter((b) => b.projectId === project.id && !b.agent.archivedAt)}
      project={project}
      projects={projects}
      lead={lead}
      select={select}
      tab={tab}
      setTab={setTab}
    />
  );
}
function ForProject({
  project,
  projects,
  select,
  lead,
  tab,
  setTab,
  environmentId,
  bots,
  close,
  chat,
  settings,
  create,
  setup,
}: Props & {
  project: Project;
  projects: readonly Project[];
  select: (id: ProjectId) => void;
  lead: Bot | undefined;
  tab: WorkTab;
  setTab: (t: WorkTab) => void;
}) {
  const gt = useGT(),
    tabs = useWorkTabs(),
    navigate = useNavigate();
  const [scope] = useState<LeadScope | null>(() =>
    lead?.lead?.selected
      ? { agentId: lead.agent.id, leadRevision: lead.lead.revision, projectId: project.id }
      : null,
  );
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState(false);
  const [query, search] = useState("");
  const [cycle, reload] = useState(0);
  const [view, setView] = useState<View | null>(null);
  const [team, setTeam] = useState<string | null>(null);
  const [auth, setAuth] = useState<LeadDirection | null>(null);
  const [assignment, setAssignment] = useState<string>();
  const tasks = useOpenTask();
  const urgent = useUrgentRequests(environmentId, project.id, bots);
  const access = useTasksWebAccess(environmentId);
  const workspaces = useExperimentalFeatureRpcPermission(
    environmentId,
    BOTS_RPC_METHODS.workspaces,
  );
  const permissions = useExperimentalFeatureRpcPermission(
    environmentId,
    BOTS_RPC_METHODS.teamPermits,
  );
  const canGrant = useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.grantTeam);
  const hidden = !!view || team !== null || !!auth;
  const refresh = () => reload((i) => i + 1);
  useEffect(() => {
    if (hidden) return;
    let gone = false,
      loading = false,
      pending = false;
    let snapshot: Overview | undefined;
    let reconcile = true;
    const modified = new Set<Overview["tasks"][number]["id"]>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fetchOverview = async () => {
      if (gone) return;
      if (loading) {
        pending = true;
        return;
      }
      loading = true;
      // Coalesce bursts from parallel workers. A sync, focus or gap always reconciles fully.
      const delta =
        !reconcile && snapshot ? { before: snapshot.tasks, ids: [...modified] } : undefined;
      reconcile = false;
      modified.clear();
      try {
        const fresh = await overview(
          environmentId,
          project.id,
          scope,
          workspaces,
          permissions,
          () => gone,
          delta,
        );
        if (!gone) {
          snapshot = fresh;
          setData(fresh);
          setError(false);
        }
      } catch {
        reconcile = true;
        if (!gone) setError(true);
      } finally {
        loading = false;
        if (!gone && pending) {
          pending = false;
          schedule();
        }
      }
    };
    const schedule = () => {
      if (!gone && timer === undefined)
        timer = setTimeout(() => {
          timer = undefined;
          void fetchOverview();
        }, 320);
    };
    const focus = () => {
      reconcile = true;
      schedule();
    };
    let sequence: number | undefined;
    const stop = readTasksWebClient(environmentId).tasks.subscribe(
      (change) => {
        const gap = sequence !== undefined && change.sequence !== sequence + 1;
        sequence = change.sequence;
        if (
          change.kind === "sync" ||
          gap ||
          change.listSettingsChanged ||
          (!change.taskIds.length && (change.listChanged || change.runsChanged))
        ) {
          focus();
          return;
        }
        if (!change.agentsChanged && change.taskIds.length === 0) return;
        for (const id of change.taskIds) modified.add(id);
        schedule();
      },
      () => {
        reconcile = true;
        if (!gone) setError(true);
      },
    );
    void fetchOverview();
    window.addEventListener("focus", focus);
    return () => {
      gone = true;
      clearTimeout(timer);
      stop();
      window.removeEventListener("focus", focus);
    };
  }, [project.id, scope, environmentId, workspaces, permissions, cycle, hidden]);
  const rows = useMemo(() => (data ? buildRows(data, bots) : []), [data, bots]);
  const inbox = requests(urgent, rows);
  const open = (row: Row) => {
    const t = row.target;
    if (t.kind === "chat") {
      setView(t);
      return;
    }
    if (t.kind === "case") {
      setView({ kind: "case", id: t.id });
      return;
    }
    if (t.kind === "team") {
      setTeam(t.id);
      return;
    }
    close();
    if (t.kind === "bot")
      void navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId, threadId: t.threadId },
      });
    else tasks.open(environmentId, t.task.id);
  };
  const selectTab = (key: WorkTab) => {
    search("");
    setAuth(null);
    setAssignment(undefined);
    setTab(key);
  };
  const showTeam = (id?: string) => setTeam(id ?? "");
  if (view)
    return (
      <Suspense fallback={null}>
        <Workspace
          project={project}
          projects={[project]}
          choose={() => {}}
          initial={view}
          close={() => setView(null)}
        />
      </Suspense>
    );
  if (team !== null && lead)
    return (
      <Suspense fallback={null}>
        <Direction
          environmentId={environmentId}
          bot={lead}
          initialId={team || undefined}
          onClose={() => setTeam(null)}
          openChat={() => chat(lead)}
        />
      </Suspense>
    );
  const chosen = tabs.find((t) => t.key === tab);
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <DialogPopup
        bottomStickOnMobile={false}
        showCloseButton={false}
        className="flex h-[min(90dvh,950px)] w-[min(96vw,1450px)] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl bg-background"
      >
        <div className="flex h-[56px] shrink-0 items-center gap-2 border-b px-4">
          <DialogTitle className="min-w-0 flex-1 truncate text-base font-semibold">
            {auth ? gt`Team permissions` : chosen?.title}
          </DialogTitle>
          {!auth && (
            <select
              aria-label={gt`Project`}
              className="max-w-[35%] truncate rounded-md bg-muted/50 px-2 py-1.5 text-xs"
              value={project.id}
              onChange={(e) => {
                const p = projects.find((p) => p.id === e.target.value);
                if (p) select(p.id);
              }}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          {!auth && (
            <div className="flex w-[min(26vw,245px)] items-center gap-1.5 rounded-md bg-muted/60 px-2 py-1.5">
              <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <input
                type="search"
                aria-label={gt`Search`}
                value={query}
                onChange={(e) => search(e.target.value)}
                placeholder={gt`Search`}
                className="min-w-0 flex-1 bg-transparent text-[13px] outline-none"
              />
            </div>
          )}
          {!auth && (
            <Button size="icon-sm" variant="ghost" aria-label={gt`Refresh`} onClick={refresh}>
              <RefreshCwIcon />
            </Button>
          )}
          <Button size="icon-sm" variant="ghost" aria-label={gt`Close`} onClick={close}>
            <XIcon />
          </Button>
        </div>
        {auth && scope ? (
          <div className="overflow-y-auto p-5">
            <Button size="sm" variant="ghost" onClick={() => setAuth(null)}>
              <ArrowLeftIcon />
              {gt`Teams`}
            </Button>
            <PermitEditor
              scope={scope}
              environmentId={environmentId}
              bots={bots}
              direction={auth}
              reload={refresh}
              onClose={() => setAuth(null)}
              onOpen={showTeam}
            />
          </div>
        ) : (
          <>
            <nav
              className="flex shrink-0 gap-1 overflow-x-auto px-4 py-3"
              aria-label={gt`Work center`}
            >
              <Button variant="ghost" size="sm" onClick={() => (lead ? chat(lead) : setup())}>
                {lead ? gt`Lead agent` : gt`Set up a lead agent`}
              </Button>
              {tabs.map(({ key, Icon, title }) => (
                <button
                  key={key}
                  aria-pressed={tab === key}
                  className={
                    "inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium " +
                    (tab === key
                      ? "bg-muted text-foreground"
                      : "text-muted-foreground hover:bg-muted/60")
                  }
                  onClick={() => selectTab(key)}
                >
                  <Icon className="size-4 stroke-[1.65]" />
                  {title}
                  {key === "inbox" && inbox.length > 0 && (
                    <span className="rounded-full bg-primary px-1.5 text-xs text-primary-foreground">
                      {inbox.length}
                    </span>
                  )}
                </button>
              ))}
            </nav>
            {(error || !!data?.issues.length) && (
              <div
                className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-lg bg-muted px-3 py-1 text-[13px]"
                role="alert"
              >
                <p>{gt`Some project data is unavailable. Refresh before making a decision.`}</p>
                <Button variant="ghost" size="sm" onClick={refresh}>{gt`Retry`}</Button>
              </div>
            )}
            {tab === "inbox" ? (
              <RequestInbox
                environmentId={environmentId}
                projectId={project.id}
                search={query}
                items={inbox.filter((r) => matches(r, query))}
                open={open}
                close={close}
              />
            ) : !data ? (
              <div className="p-6 text-sm text-muted-foreground">{!error && gt`Loading…`}</div>
            ) : tab === "board" ? (
              <WorkBoard
                environmentId={environmentId}
                projectId={project.id}
                rows={rows.filter((r) => matches(r, query))}
                bots={bots}
                search={query}
                refresh={refresh}
                open={open}
                assignTo={assignment}
                onAssigned={() => setAssignment(undefined)}
              />
            ) : (
              <ProcessDirectory
                page={tab}
                search={query}
                data={data}
                rows={rows}
                bots={bots}
                scope={scope}
                environmentId={environmentId}
                permissions={canGrant && permissions && access.canMutateTasks}
                workspace={setView}
                team={showTeam}
                grant={setAuth}
                chat={chat}
                open={open}
                settings={settings}
                create={create}
                refresh={refresh}
                assign={(b) => {
                  selectTab("board");
                  setAssignment(b.agent.id);
                }}
              />
            )}
          </>
        )}
      </DialogPopup>
    </Dialog>
  );
}
