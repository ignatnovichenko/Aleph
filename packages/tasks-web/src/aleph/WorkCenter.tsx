import { useMemo, useState, useEffect, useRef, lazy, Suspense } from "react";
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
  SearchIcon,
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
  changeTab: (tab: WorkTab) => void;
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
  const projects = taskProjectsOf(useSidebarProjectSnapshots(false)).filter(
    (p) => p.environmentId === environmentId,
  );
  const projectScope = useSidebarProjectScope();
  const active = projectScope?.find((s) => s.environmentId === environmentId)?.projectId;
  const [override, setOverride] = useState<{ active: ProjectId | undefined; id: ProjectId }>();
  const select = (id: ProjectId) => setOverride({ active, id });
  const selected =
    props.capture?.projectId ??
    (override && active === override.active
      ? override.id
      : (projects.find(
          (p) => p.id === (props.focusProject ?? (props.desktop ?? props.follow)?.project),
        )?.id ?? active)) ??
    bots.find((b) => b.lead?.selected)?.projectId ??
    bots[0]?.projectId;
  const tab = props.initial;
  const project =
    projects.find((p) => p.id === selected) ?? (props.capture ? undefined : projects[0]);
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
      <WorkspaceViewLayout title={gt`Work center`} onNavigateBack={close}>
        <p className="pt-6 text-sm text-muted-foreground">
          {!project
            ? gt`Add a project to see its agents and tasks.`
            : gt`You need access to tasks and agents on this computer.`}
        </p>
      </WorkspaceViewLayout>
    );
  return (
    <ForProject
      key={JSON.stringify([
        tab,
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
    />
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
  const [scope] = useState<LeadScope | null>(() =>
    lead?.lead?.selected
      ? { agentId: lead.agent.id, leadRevision: lead.lead.revision, projectId: project.id }
      : null,
  );
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState(false);
  const [query, search] = useState("");
  const [showShelf, toggleShelf] = useState(false);
  const allowShelf = ["agents", "analytics", "board", "workspaces"].includes(tab);
  const [tool, launch] = useState<WorkTool | null>(null);
  const reconcileNow = useRef<() => void>(() => {});
  const [view, setView] = useState<View | null>(
    follow?.project === project.id ? { kind: "case", id: follow.id } : null,
  );
  const [capturing, setCapturing] = useState(!!capture);
  const [team, setTeam] = useState<string | null>(null);
  const [auth, setAuth] = useState<LeadDirection | null>(null);

  const [focusTask, inspectJob] = useState<Overview["tasks"][number]["id"]>();
  const hidden = !!focusTask || capturing || !!view || team !== null || !!auth;
  const tasks = useOpenTask();
  const board = useBoardView(environmentId, project.id);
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
          permissions,
          () => gone,
          delta,
          workforce && ["board", "analytics", "inbox", "agents", "teams"].includes(tab),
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
      reconcileNow.current = () => {};
      window.removeEventListener("focus", focus);
    };
  }, [project.id, scope, environmentId, workspaces, permissions, hidden, tab, workforce]);
  const rows = useMemo(() => (data ? buildRows(data, bots) : []), [data, bots]);
  const minute = useNowMinute();
  const inbox = tab === "inbox" ? requests(urgent, rows, Date.parse(minute + "Z")) : [];
  const open = (row: Row) => {
    if (row.variants) {
      launch({ kind: "variants", row });
      return;
    }
    if (row.duty?.status === "held") return inspectJob(row.duty.taskId);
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
  const showTeam = (id?: string) => setTeam(id ?? "");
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
      <Suspense fallback={null}>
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
      <Suspense fallback={null}>
        <Direction
          page
          environmentId={environmentId}
          bot={lead}
          initialId={team || undefined}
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
        <Suspense fallback={null}>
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
        : { title: auth ? gt`Team permissions` : (chosen?.title ?? gt`Work center`) })}
      onNavigateBack={auth ? () => setAuth(null) : close}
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
            {tab !== "screens" && (
              <label className="flex min-w-0 w-36 items-center gap-1.5 rounded-lg bg-muted/60 px-2.5 py-1.5 focus-within:ring-1 focus-within:ring-ring/40">
                <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
                <input
                  type="search"
                  aria-label={gt`Search`}
                  value={query}
                  onChange={(e) => search(e.target.value)}
                  placeholder={gt`Search`}
                  className="min-w-0 flex-1 bg-transparent text-[13px] outline-none"
                />
              </label>
            )}
            {["board", "agents", "analytics", "screens"].includes(tab) && (
              <span className="pointer-events-none mx-2 hidden items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground min-[1340px]:flex">
                <kbd className="rounded border bg-muted/40 px-1.5 py-0.5 text-[11px]">{gt`Space`}</kbd>
                {gt`Preview`}
              </span>
            )}
            {(tab === "analytics" || tab === "board") && impact && (
              <Button
                size="icon-sm"
                variant="ghost"
                title={gt`Decision impact`}
                aria-label={gt`Decision impact`}
                onClick={() => launch({ kind: "impact" })}
              >
                <CombineIcon />
              </Button>
            )}
            {allowShelf && (
              <Button
                size="icon-sm"
                variant={showShelf ? "secondary" : "ghost"}
                aria-pressed={showShelf}
                title={gt`Handoff tray`}
                aria-label={gt`Handoff tray`}
                onClick={() => toggleShelf(!showShelf)}
              >
                <ArrowRightLeftIcon />
              </Button>
            )}
            <BrowserButton
              environmentId={environmentId}
              projectId={project.id}
              name={project.name}
              bots={bots}
            />
            <PulseToggle environmentId={environmentId} projectId={project.id} name={project.name} />
            <PauseButton environmentId={environmentId} />
            {tab === "board" && compare && (
              <Button
                size="icon-sm"
                variant="ghost"
                title={gt`Get several variants`}
                aria-label={gt`Get several variants`}
                onClick={() => launch({ kind: "variants" })}
              >
                <Columns2Icon />
              </Button>
            )}
            {tab === "board" && <BoardTools view={board} canCreate={access.canMutateTasks} />}
            {tab !== "screens" && tab !== "store" && (
              <Button
                size="icon-sm"
                variant="ghost"
                title={gt`Refresh`}
                aria-label={gt`Refresh`}
                onClick={refresh}
              >
                <RefreshCwIcon />
              </Button>
            )}
            <Button size="icon-sm" variant="ghost" aria-label={gt`Close`} onClick={close}>
              <XIcon />
            </Button>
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
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 motion-safe:duration-150">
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
            {["board", "agents", "analytics", "inbox", "screens"].includes(tab) && (
              <QuickLook environmentId={environmentId} projectId={project.id} />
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
              <Suspense fallback={null}>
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
              <div className="p-6 text-sm text-muted-foreground">{!error && gt`Loading…`}</div>
            ) : tab === "store" ? (
              <Suspense fallback={null}>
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
