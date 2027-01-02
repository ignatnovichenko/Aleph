import {
  Menu,
  MenuTrigger,
  MenuItem,
  MenuPopup,
  MenuSeparator,
} from "../../../../apps/web/src/components/ui/menu.tsx";
import type { DirectionTarget } from "./DirectionForm.tsx";
import { WorkSearch, WorkLoading } from "./WorkSearch.tsx";
import { saveMap } from "./atlasState.ts";
import { orders } from "./atlasModel.ts";
import {
  resetSearch,
  rememberTeam,
  WorkPosition,
  useReportWorkProject,
  useWorkChoice,
  useWorkPosition,
} from "./WorkPosition.tsx";
import { useDeferredValue, useMemo, useState, useEffect, useRef, lazy, Suspense } from "react";
import { useIsScratchProjectGroup } from "../../../../apps/web/src/sidebarProjects/sidebarProjectIcons.tsx";
import { useNowMinute } from "../../../../apps/web/src/hooks/useNowMinute.ts";
import { useNavigate } from "@tanstack/react-router";
import type { ChatCapture } from "../../../../apps/web/src/lib/alephCapture.ts";
import { CaptureFromChat } from "../workspaces/CaptureFromChat.tsx";
import { useGT } from "gt-react";
import {
  CombineIcon,
  ArrowRightLeftIcon,
  Columns2Icon,
  ArrowLeftIcon,
  EllipsisIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  BOTS_RPC_METHODS,
  type Bot,
  type LeadScope,
  type LeadDirection,
} from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { WorkspaceViewLayout } from "../ui/WorkspaceViewLayout.tsx";
import { AlephPrincipalId } from "../bots/botData.tsx";
import { Choice } from "../workspaces/Fields.tsx";
import { useSidebarProjectScope } from "../../../../apps/web/src/sidebarProjects/sidebarProjectScope.ts";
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
import { Tools, type WorkTool } from "./WorkActions.tsx";
import { BoardSwitch, BoardTools, useBoardView } from "./BoardControls.tsx";
import { BrowserButton } from "./BrowserButton.tsx";
import { PulseToggle } from "./Pulse.tsx";
import { PauseButton } from "./GlobalPause.tsx";
import { QuickLook } from "./QuickLook.tsx";
import { MonitorSwitch, useMonitorView } from "./WorkSwitch.tsx";
import ProcessDirectory from "./ProcessDirectory.tsx";
import { useWorkTabs, type WorkTab } from "./WorkTabs.tsx";

const noBots: readonly Bot[] = [];
const DecisionMap = lazy(() => import("./DecisionMap.tsx"));
const Variants = lazy(() => import("./Variants.tsx"));
const DependencyMap = lazy(() => import("./DependencyMap.tsx"));
const ScreensPanel = lazy(() => import("./ScreensPanel.tsx"));
const Store = lazy(() => import("../marketplace/Store.tsx"));
const Direction = lazy(() =>
  import("./LeadDirections.tsx").then((m) => ({ default: m.LeadDirections })),
);
const TransferShelf = lazy(() => import("./TransferShelf.tsx"));
const Workspace = lazy(() =>
  import("../workspaces/WorkspaceHome.tsx").then((m) => ({ default: m.WorkspaceHome })),
);
type Props = {
  environmentId: EnvironmentId;
  bots: readonly Bot[];
  initial: WorkTab;
  focusProject?: string | undefined;
  follow?: { id: string; project: string } | undefined;
  desktop?: { id: string; project: string } | undefined;
  changeTab: (tab: WorkTab, project?: string) => void;
  close: () => void;
  chat: (b: Bot) => void;
  settings: (b: Bot) => void;
  create: () => void;
  capture: ChatCapture | null;
};
type Project = ReturnType<typeof taskProjectsOf>[number];

export default function WorkCenter(props: Props) {
  const { environmentId, bots, close } = props;
  const gt = useGT();
  const session = useEnvironmentSessionId(environmentId);
  const isScratch = useIsScratchProjectGroup();
  const projects = taskProjectsOf(
    useSidebarProjectSnapshots(false).map((snapshot) =>
      isScratch(snapshot) ? { ...snapshot, displayName: gt`No project` } : snapshot,
    ),
  ).filter((p) => p.environmentId === environmentId);
  const projectScope = useSidebarProjectScope();
  const active = projectScope?.find((s) => s.environmentId === environmentId)?.projectId;
  const [origin] = useState(active);
  const requested = props.focusProject ?? (props.desktop ?? props.follow)?.project;
  const [override, setOverride] = useState<{ active: ProjectId | undefined; id: ProjectId }>();
  const select = (id: ProjectId) => setOverride({ active, id });
  const selected =
    props.capture?.projectId ??
    (override && active === override.active
      ? override.id
      : origin === active && requested
        ? requested
        : active) ??
    bots.find((b) => b.lead?.selected)?.projectId ??
    bots[0]?.projectId;
  const tab = props.initial;
  const project =
    projects.find((p) => p.id === selected) ??
    (props.capture || (requested && requested === selected) ? undefined : projects[0]);
  const access = useTasksWebAccess(environmentId);
  useReportWorkProject(
    environmentId,
    access.canReadAgents && access.canReadTasks ? project?.id : undefined,
  );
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
      <WorkspaceViewLayout title={gt`Work center`} onNavigateBack={close}>
        <p className="pt-6 text-sm text-muted-foreground">
          {!project
            ? requested
              ? gt`This project is unavailable. Select another project in the sidebar.`
              : gt`Add a project to see its agents and tasks.`
            : gt`You need access to tasks and agents on this computer.`}
        </p>
      </WorkspaceViewLayout>
    );
  return (
    <AlephPrincipalId
      value={import.meta.env.VITE_ALEPH_DISTRIBUTION === "1" ? (lead?.agent.id ?? null) : null}
    >
      <ScopedProject
        key={JSON.stringify([
          tab,
          session,
          environmentId,
          project.id,
          lead?.agent.id,
          lead?.lead?.revision,
        ])}
        {...props}
        changeTab={(key) => props.changeTab(key, project.id)}
        bots={bots.filter((b) => b.projectId === project.id && !b.agent.archivedAt)}
        project={project}
        projects={projects}
        lead={lead}
        select={select}
        tab={tab}
      />
    </AlephPrincipalId>
  );
}
function workKey(
  env: string,
  session: string,
  project: string,
  tab: WorkTab,
  lead: Bot | undefined,
) {
  return JSON.stringify([env, session, project, tab, lead?.agent.id, lead?.lead?.revision]);
}
function ScopedProject(props: Parameters<typeof ForProject>[0]) {
  const session = useEnvironmentSessionId(props.environmentId);
  const page = useWorkPosition(
    session ? workKey(props.environmentId, session, props.project.id, props.tab, props.lead) : null,
  );
  return (
    <WorkPosition value={page}>
      <ForProject {...props} />
    </WorkPosition>
  );
}
function ForProject({
  project,
  projects,
  select,
  lead,
  tab,
  changeTab,
  environmentId,
  bots,
  close,
  chat,
  settings,
  create,
  capture,
  desktop,
  follow,
}: Props & {
  project: Project;
  projects: readonly Project[];
  select: (id: ProjectId) => void;
  lead: Bot | undefined;
  tab: WorkTab;
}) {
  const gt = useGT(),
    tabs = useWorkTabs(),
    navigate = useNavigate();
  const session = useEnvironmentSessionId(environmentId);
  const [scope] = useState<LeadScope | null>(() =>
    lead?.lead?.selected
      ? { agentId: lead.agent.id, leadRevision: lead.lead.revision, projectId: project.id }
      : null,
  );
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState(false);
  const [searchText, search] = useWorkChoice("search", "");
  const query = useDeferredValue(searchText.trim());
  const [showShelf, toggleShelf] = useWorkChoice("handoff", false);
  const allowShelf = ["agents", "analytics", "board", "workspaces"].includes(tab);
  const [tool, launch] = useState<WorkTool | null>(null);
  const reconcileNow = useRef<() => void>(() => {});
  const [view, setView] = useState<View | null>(
    follow?.project === project.id ? { kind: "case", id: follow.id } : null,
  );
  const [capturing, setCapturing] = useState(!!capture);
  const [team, setTeam] = useState<DirectionTarget | null>(null);
  const [auth, setAuth] = useState<LeadDirection | null>(null);

  const [focusTask, inspectJob] = useState<Overview["tasks"][number]["id"]>();
  const hidden = !!focusTask || capturing || !!view || team !== null || !!auth;
  const tasks = useOpenTask();
  const board = useBoardView(environmentId, project.id);
  const monitor = useMonitorView(environmentId, project.id);
  const { urgent, talking } = useUrgentRequests(
    environmentId,
    project.id,
    !hidden && (tab === "inbox" || tab === "analytics") ? bots : noBots,
  );
  const access = useTasksWebAccess(environmentId);
  const workspaces = useExperimentalFeatureRpcPermission(
    environmentId,
    BOTS_RPC_METHODS.workspaces,
  );
  const permissions = useExperimentalFeatureRpcPermission(
    environmentId,
    BOTS_RPC_METHODS.teamPermits,
  );
  const workforce = useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.staff);
  const canGrant = useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.grantTeam);
  const changeStaff = useExperimentalFeatureRpcPermission(
    environmentId,
    BOTS_RPC_METHODS.changeStaff,
  );
  const impact =
    useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.decisionImpact) &&
    access.canMutateTasks &&
    access.canMutateAgents;
  const compare = workforce && changeStaff && access.canMutateTasks && access.canMutateAgents;
  const refresh = () => reconcileNow.current();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Maintain the task feed subscription and resync on reconnect while the panel is visible.
  useEffect(() => {
    if (hidden || tab === "screens") return;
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
          permissions && tab === "teams",
          () => gone,
          delta,
          workforce && ["board", "analytics", "inbox", "agents", "teams"].includes(tab),
          tab === "store",
          compare && (tab === "teams" || tab === "analytics"),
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
    reconcileNow.current = focus;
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
        if (tab === "store" && !change.agentsChanged) return;
        if (tab !== "store") for (const id of change.taskIds) modified.add(id);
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
      reconcileNow.current = () => {};
      window.removeEventListener("focus", focus);
    };
  }, [project.id, scope, environmentId, workspaces, permissions, hidden, tab, workforce, compare]);
  const rows = useMemo(
    () => (data && tab !== "store" ? buildRows(data, bots) : []),
    [data, bots, tab],
  );
  const minute = useNowMinute();
  const inbox = tab === "inbox" ? requests(urgent, rows, Date.parse(minute + "Z")) : [];
  const open = (row: Row) => {
    if (row.variants) {
      launch({ kind: "variants", row });
      return;
    }
    if (row.duty?.status === "held" && !row.process?.inputNotice)
      return inspectJob(row.duty.taskId);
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
    if (t.kind === "bot")
      void navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId, threadId: t.threadId },
      });
    else tasks.open(environmentId, t.task.id);
  };
  const showTeam = (target?: DirectionTarget) => setTeam(target ?? "");
  if (capture && capturing)
    return (
      <CaptureFromChat
        capture={capture}
        bots={bots}
        back={close}
        open={(draft) => {
          setCapturing(false);
          setView({ kind: "edit", original: null, draft });
        }}
      />
    );
  if (view)
    return (
      <Suspense fallback={<WorkLoading />}>
        <Workspace
          onAssignment={(id) => {
            setView(null);
            inspectJob(id);
          }}
          page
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
      <Suspense fallback={<WorkLoading />}>
        <Direction
          page
          environmentId={environmentId}
          bot={lead}
          initialId={typeof team === "string" ? team || undefined : undefined}
          seed={typeof team === "string" ? undefined : team}
          {...(workspaces ? { openCase: (id: string) => setView({ kind: "case", id }) } : {})}
          onClose={() => setTeam(null)}
          openChat={() => chat(lead)}
        />
      </Suspense>
    );
  if (focusTask)
    return (
      <WorkspaceViewLayout
        inset={false}
        title={gt`Assignment history`}
        onNavigateBack={() => inspectJob(undefined)}
      >
        <Suspense fallback={<WorkLoading />}>
          <ScreensPanel
            key={project.id}
            environmentId={environmentId}
            projectId={project.id}
            focusTask={focusTask}
            bots={bots}
            chat={chat}
            lead={lead}
            openTeam={showTeam}
            workspace={(id) => setView({ kind: "case", id })}
            openDraft={(draft) => setView({ kind: "edit", original: null, draft })}
          />
        </Suspense>
      </WorkspaceViewLayout>
    );
  const chosen = tabs.find((t) => t.key === tab);
  return (
    <WorkspaceViewLayout
      inset={false}
      {...(!auth && tab === "board"
        ? { switches: <BoardSwitch view={board} /> }
        : !auth && tab === "analytics"
          ? { switches: <MonitorSwitch view={monitor} /> }
          : { title: auth ? gt`Team permissions` : (chosen?.title ?? gt`Work center`) })}
      onNavigateBack={auth ? () => setAuth(null) : close}
      {...(!auth
        ? {
            leadingAction: {
              icon: <ArrowLeftIcon />,
              ariaLabel: gt`Back`,
              title: gt`Back`,
              onClick: close,
            },
          }
        : {})}
      navigateOnEscape={false}
      toolbar={
        !auth && (
          <div className="no-drag flex min-w-0 flex-1 items-center justify-end gap-1">
            {projects.length > 1 && (
              <Choice
                label={gt`Project`}
                value={project.id}
                quiet
                onChange={(id) => {
                  const found = projects.find((p) => p.id === id);
                  if (found) select(found.id);
                }}
                options={projects.map((p) => ({ id: p.id, name: p.name }))}
              />
            )}
            {tab !== "screens" && <WorkSearch query={searchText} search={search} />}
            {tab === "board" && <BoardTools view={board} canCreate={access.canMutateTasks} />}
            <BrowserButton
              environmentId={environmentId}
              projectId={project.id}
              name={project.name}
              bots={bots}
            />
            <PauseButton environmentId={environmentId} />
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    size="icon-sm"
                    variant={allowShelf && showShelf ? "secondary" : "ghost"}
                    aria-label={gt`More actions`}
                    title={gt`More actions`}
                  />
                }
              >
                <EllipsisIcon />
              </MenuTrigger>
              <MenuPopup align="end" className="min-w-56">
                {allowShelf && (
                  <MenuItem onClick={() => toggleShelf(!showShelf)}>
                    <ArrowRightLeftIcon /> {showShelf ? gt`Hide handoff tray` : gt`Handoff tray`}
                  </MenuItem>
                )}
                {(tab === "analytics" || tab === "board") && impact && (
                  <MenuItem onClick={() => launch({ kind: "impact" })}>
                    <CombineIcon /> {gt`Decision impact`}
                  </MenuItem>
                )}
                {tab === "board" && compare && (
                  <MenuItem onClick={() => launch({ kind: "variants" })}>
                    <Columns2Icon /> {gt`Get several variants`}
                  </MenuItem>
                )}
                <PulseToggle
                  environmentId={environmentId}
                  projectId={project.id}
                  name={project.name}
                />
                {tab !== "screens" && tab !== "store" && (
                  <MenuItem onClick={refresh}>
                    <RefreshCwIcon />
                    {gt`Refresh`}
                  </MenuItem>
                )}
                {[
                  "board",
                  "agents",
                  "analytics",
                  "screens",
                  "workspaces",
                  "teams",
                  "inbox",
                  "store",
                ].includes(tab) && (
                  <>
                    <MenuSeparator />
                    <div className="flex items-center justify-between gap-6 px-2.5 py-1 text-xs text-muted-foreground">
                      <span>{gt`Preview`}</span>
                      <kbd>{gt`Space`}</kbd>
                    </div>
                    <div className="flex items-center justify-between gap-6 px-2.5 py-1 text-xs text-muted-foreground">
                      <span>{gt`Browse previews`}</span>
                      <kbd>← →</kbd>
                    </div>
                  </>
                )}
                <MenuSeparator />
                <MenuItem onClick={close}>
                  <XIcon />
                  {gt`Close`}
                </MenuItem>
              </MenuPopup>
            </Menu>
          </div>
        )
      }
    >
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
        <div
          data-aleph-work={tab}
          className="aleph-surface flex min-h-0 min-w-0 flex-1 flex-col overflow-auto"
        >
          <Tools value={{ launch, create: compare, impact }}>
            {tool && (
              <Suspense fallback={null}>
                {tool.kind === "impact" ? (
                  impact && (
                    <DecisionMap
                      rows={rows}
                      origin={tool.row}
                      environmentId={environmentId}
                      projectId={project.id}
                      projectName={project.name}
                      refresh={refresh}
                      close={() => launch(null)}
                      task={(id) => {
                        launch(null);
                        tasks.open(environmentId, id);
                      }}
                      workspace={(kind, id) => {
                        launch(null);
                        setView({ kind, id });
                      }}
                    />
                  )
                ) : tool.kind === "variants" ? (
                  <Variants
                    row={tool.row}
                    lead={lead}
                    bots={bots}
                    environmentId={environmentId}
                    projectId={project.id}
                    refresh={refresh}
                    close={() => launch(null)}
                  />
                ) : (
                  data && (
                    <DependencyMap
                      environmentId={environmentId}
                      projectId={project.id}
                      row={rows.find((r) => r.key === tool.row.key) ?? tool.row}
                      data={data}
                      bots={bots}
                      open={(r) => {
                        launch(null);
                        open(r);
                      }}
                      close={() => launch(null)}
                    />
                  )
                )}
              </Suspense>
            )}
            {[
              "board",
              "agents",
              "analytics",
              "inbox",
              "screens",
              "teams",
              "workspaces",
              "store",
            ].includes(tab) && (
              <QuickLook
                environmentId={environmentId}
                projectId={project.id}
                bots={bots}
                rows={rows}
                open={open}
                chat={chat}
                onMap={
                  tab === "analytics" || !session
                    ? undefined
                    : (key) => {
                        const where = workKey(
                          environmentId,
                          session,
                          project.id,
                          "analytics",
                          lead,
                        );
                        resetSearch(where);
                        saveMap(where, {
                          trail: [key],
                          level: orders.find((k) => key.startsWith(k + ":")) ?? "agent",
                        });
                        changeTab("analytics");
                      }
                }
              />
            )}
            {showShelf && allowShelf && (
              <Suspense fallback={null}>
                <TransferShelf
                  key={project.id}
                  projectId={project.id}
                  environmentId={environmentId}
                  bots={bots}
                  staff={compare}
                  methods={data?.workspace?.methods ?? []}
                />
              </Suspense>
            )}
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
                ready={!!data || error}
                environmentId={environmentId}
                projectId={project.id}
                search={query}
                items={inbox.filter((r) => matches(r, query))}
                pending={rows.filter((r) => r.lane === "waiting" || r.lane === "running")}
                open={open}
              />
            ) : tab === "screens" ? (
              <Suspense fallback={<WorkLoading />}>
                <ScreensPanel
                  key={project.id}
                  initialDesktop={desktop?.project === project.id ? desktop.id : undefined}
                  environmentId={environmentId}
                  projectId={project.id}
                  bots={bots}
                  chat={chat}
                  lead={lead}
                  openDraft={(draft) => setView({ kind: "edit", original: null, draft })}
                  openTeam={showTeam}
                  workspace={(id) => setView({ kind: "case", id })}
                />
              </Suspense>
            ) : !data ? (
              !error && <WorkLoading />
            ) : tab === "store" ? (
              <Suspense fallback={<WorkLoading />}>
                <Store
                  search={query}
                  context={{
                    environmentId,
                    projectId: project.id,
                    projectName: project.name,
                    scope,
                    bots,
                    teams: data.teams,
                    index: data.workspace,
                    open: setView,
                    chat,
                    team: showTeam,
                  }}
                />
              </Suspense>
            ) : tab === "board" ? (
              <WorkBoard
                environmentId={environmentId}
                projectId={project.id}
                rows={rows.filter((r) => matches(r, query))}
                bots={bots}
                search={query}
                refresh={refresh}
                open={open}
                board={board}
                clearSearch={() => search("")}
              />
            ) : (
              <ProcessDirectory
                monitor={monitor}
                clearSearch={() => search("")}
                page={tab}
                urgent={urgent}
                talking={talking}
                navigate={changeTab}
                projectId={project.id}
                search={query}
                data={data}
                rows={rows}
                bots={bots}
                scope={scope}
                environmentId={environmentId}
                permissions={canGrant && permissions && access.canMutateTasks}
                workspace={setView}
                team={showTeam}
                roster={(id) => {
                  if (session)
                    rememberTeam(workKey(environmentId, session, project.id, "teams", lead), id);
                  changeTab("teams");
                }}
                grant={setAuth}
                chat={chat}
                open={open}
                settings={settings}
                create={create}
                refresh={refresh}
                assign={(b) => {
                  board.create(b.agent.id);
                  changeTab("board");
                }}
              />
            )}
          </Tools>
        </div>
      )}
    </WorkspaceViewLayout>
  );
}
