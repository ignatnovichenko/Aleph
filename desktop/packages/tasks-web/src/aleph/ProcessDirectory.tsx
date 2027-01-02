import { SharedTooltipTrigger } from "../../../../apps/web/src/components/ui/shared-tooltip.tsx";
import { StepsPreview, CrewPreview } from "./ProcessPreview.tsx";
import { DirectoryFilter, filterEntities } from "./DirectoryFilter.tsx";
import { ProcessPath } from "./ProcessPath.tsx";
import { agentParcel, sourceProps, targetProps } from "./relay.ts";
import { TransferButton } from "./TransferButton.tsx";
import { quickLook } from "./QuickLook.tsx";
import { lazy, Suspense, useMemo } from "react";
import { useWorkScroll, useWorkChoice } from "./WorkPosition.tsx";
import { workspaceRoles } from "@t3tools/client-runtime/workspace-operations";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { useGT, useMessages } from "gt-react";
import {
  PlusIcon,
  MessagesSquareIcon,
  StarIcon,
  SlidersHorizontalIcon,
  ArrowUpRightIcon,
  LayersIcon,
  PanelsTopLeftIcon,
  UsersRoundIcon,
  Settings2Icon,
  CircleDotIcon,
  PlayIcon,
  UserRoundPlusIcon,
  PauseCircleIcon,
} from "lucide-react";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  BOTS_RPC_METHODS,
  type Bot,
  type LeadScope,
  type LeadDirection,
} from "@t3tools/tasks-contracts/v1";
import { DraftList } from "../workspaces/DraftList.tsx";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { BotAvatar, useBotStatus } from "../bots/botData.tsx";
import { useTasksWebAccess } from "../environmentApi.ts";
import type { DirectionTarget } from "./DirectionForm.tsx";
import type { View } from "../workspaces/WorkspaceHome.tsx";
import type { Overview, Row } from "./workCenterModel.ts";
import { metadataOf, taskLane } from "./workCenterModel.ts";
import { AuthorizedTeam } from "./TeamPermits.tsx";
import { useBatchLabel } from "../workspaces/WorkspaceBatchQueue.tsx";
import type { MonitorView } from "./WorkSwitch.tsx";
import { WorkMonitor } from "./WorkMonitor.tsx";
import { WorkLoading } from "./WorkSearch.tsx";
const PermanentTeams = lazy(() => import("./PermanentTeams.tsx"));
import type { WorkTab } from "./WorkTabs.tsx";
import { useLanes, ShortDate } from "./WorkBoard.tsx";

export type DirectoryTab = "analytics" | "agents" | "workspaces" | "teams";
export type DirectoryProps = {
  page: DirectoryTab;
  monitor: MonitorView;
  urgent: readonly Row[];
  talking: ReadonlySet<string>;
  navigate: (tab: WorkTab) => void;
  projectId: import("@t3tools/contracts/baseSchemas").ProjectId;
  environmentId: EnvironmentId;
  data: Overview;
  rows: readonly Row[];
  bots: readonly Bot[];
  chat: (b: Bot) => void;
  assign: (b: Bot) => void;
  settings: (b: Bot) => void;
  create: () => void;
  scope: LeadScope | null;
  workspace: (view: View) => void;
  team: (target?: DirectionTarget) => void;
  roster: (id: string) => void;
  grant: (d: LeadDirection) => void;
  refresh: () => void;
  open: (row: Row) => void;
  search: string;
  clearSearch: () => void;
  permissions: boolean;
};
type Props = DirectoryProps;
const match = (query: string, ...elements: (string | undefined)[]) =>
  elements.join(" ").toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
const alive = (row: Row) => row.lane !== "done";
function Agent({
  bot,
  work,
  methods,
  props,
}: {
  bot: Bot;
  work: Row[];
  methods: readonly { id: string; name: string; stages: string[]; discovery: boolean }[];
  props: Props;
}) {
  const gt = useGT(),
    m = useMessages();
  const status = useBotStatus(props.environmentId, bot);
  const access = useTasksWebAccess(props.environmentId);
  const [all, show] = useWorkChoice("agent:work:" + bot.agent.id, false);
  const [roles, showRoles] = useWorkChoice("agent:roles:" + bot.agent.id, false);
  const label = m(status.detail) ?? (status.label && m(status.label.label));
  const active = bot.agent.enabled && !bot.agent.archivedAt;
  return (
    <section
      className="aleph-row min-w-0 border-b border-border/60 py-4 last:border-b-0"
      {...(active ? targetProps(agentParcel(props.environmentId, bot)) : {})}
    >
      <div className="flex flex-wrap items-center gap-3">
        <button
          className="flex min-w-36 flex-1 items-center gap-3 text-start"
          {...(active ? sourceProps(agentParcel(props.environmentId, bot)) : {})}
          {...quickLook({
            kind: "agent",
            bot,
            work,
            detail: label || undefined,
            open: () => props.chat(bot),
          })}
          onClick={() => props.chat(bot)}
        >
          <BotAvatar id={bot.agent.id} appearance={bot.appearance} size={26} state={status.state} />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-sm font-medium">{bot.agent.name}</span>
              {bot.lead?.selected && (
                <StarIcon
                  aria-label={gt`Lead agent`}
                  className="size-3.5 fill-amber-400 text-amber-400"
                />
              )}
            </div>
            <div className="line-clamp-2 text-xs leading-5 wrap-anywhere text-muted-foreground">
              {!active
                ? gt`Disabled`
                : (label ??
                  (work.some((w) => w.lane === "running")
                    ? gt`In progress`
                    : work.some((w) => w.lane === "review" || w.lane === "blocked")
                      ? gt`Needs you`
                      : work.length
                        ? gt`Queue`
                        : gt`No open tasks`))}
            </div>
          </div>
        </button>
        <div className="flex items-center gap-1">
          {active && <TransferButton parcel={agentParcel(props.environmentId, bot)} />}
          {active && access.canMutateTasks && access.canMutateAgents && (
            <Button size="sm" variant="ghost" onClick={() => props.assign(bot)}>
              <PlusIcon />
              {gt`Assign`}
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => props.chat(bot)}>
            <MessagesSquareIcon />
            {gt`Chat`}
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={gt`Agent settings`}
            onClick={() => props.settings(bot)}
          >
            <Settings2Icon />
          </Button>
        </div>
      </div>
      {!!methods.length && (
        <div className="ms-10 mt-2 flex flex-wrap gap-1">
          {(roles ? methods : methods.slice(0, 4)).map((method) => (
            <SharedTooltipTrigger
              key={method.id}
              label={
                method.stages.length ? method.stages.join(" / ") : gt`Can suggest this workspace`
              }
              render={
                <button
                  className={
                    "aleph-row inline-flex max-w-full items-center gap-1 rounded-lg px-2 py-1 text-xs hover:bg-muted hover:text-foreground " +
                    (method.stages.length
                      ? "bg-foreground/[0.04] text-foreground/80"
                      : "border border-dashed text-muted-foreground")
                  }
                  onClick={() => props.workspace({ kind: "method", id: method.id })}
                >
                  <LayersIcon className="size-3" />
                  <span className="truncate">{method.name}</span>
                </button>
              }
            />
          ))}
          {methods.length > 4 && (
            <Button size="xs" variant="ghost" onClick={() => showRoles(!roles)}>
              {roles ? gt`Show less` : "+" + (methods.length - 4)}
            </Button>
          )}
        </div>
      )}
      {work.length > 0 && (
        <div className="ms-10 mt-2">
          <CompactList rows={all ? work : work.slice(0, 3)} open={props.open} />
          {work.length > 3 && (
            <button
              className="mt-1 text-xs text-muted-foreground hover:underline"
              onClick={() => show(!all)}
            >
              {all ? gt`Show less` : gt`Show all` + " · " + work.length}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
function CompactList({ rows, open }: { rows: readonly Row[]; open: Props["open"] }) {
  const lanes = useLanes();
  return (
    <div>
      {rows.map((row) => (
        <button
          key={row.key}
          {...quickLook({ kind: "task", row, open: () => open(row) })}
          className="aleph-row flex w-full items-center gap-2 rounded-lg px-1.5 py-2 text-start hover:bg-muted"
          onClick={() => open(row)}
        >
          <span className={"size-1.5 shrink-0 rounded-full " + lanes[row.lane].dot} />
          <span className="min-w-0 flex-1 text-[13px]">
            <span className="line-clamp-2 leading-5 wrap-anywhere" dir="auto">
              {row.title}
            </span>
            {(row.process || row.team) && (
              <span className="line-clamp-2 text-xs leading-5 wrap-anywhere text-muted-foreground">
                {[row.process?.method.name ?? row.team?.brief.team?.name, row.step]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            )}
          </span>
          <span className="text-xs text-muted-foreground">{lanes[row.lane].title}</span>
          <ShortDate value={row.stamp} />
        </button>
      ))}
    </div>
  );
}

export default function ProcessDirectory(props: Props) {
  const { page, search, rows, data, bots, scope, workspace, open, team } = props;
  const gt = useGT();
  const access = useTasksWebAccess(props.environmentId);
  const canBatch =
    useExperimentalFeatureRpcPermission(props.environmentId, BOTS_RPC_METHODS.workspaceBatch) &&
    access.canMutateTasks &&
    access.canMutateAgents;
  const batchLabel = useBatchLabel();
  const canCreate =
    useExperimentalFeatureRpcPermission(props.environmentId, BOTS_RPC_METHODS.saveWorkspace) &&
    access.canMutateAgents;
  const map = useMemo(
    () => workspaceRoles(page === "teams" ? null : data.workspace),
    [data.workspace, page],
  );
  const { plans, byPerson } = map;
  const scroll = useWorkScroll("directory:" + page);
  const byMethod = new Map<string, Row[]>();
  if (page === "workspaces")
    for (const row of rows) {
      const id = row.process?.method.id;
      if (!id) continue;
      const items = byMethod.get(id) ?? [];
      items.push(row);
      byMethod.set(id, items);
    }
  const agents = new Map<string, Bot>(bots.map((b) => [b.agent.id, b]));
  const live = rows.filter(alive);
  const teams = data.teams.filter((d) => d.assigned && d.brief.team);
  const [showDormant, setDormant] = useWorkChoice("teams:dormant", false);
  const owned = new Map<string, Row[]>();
  const active = new Set<string>(props.talking);
  const activeTeams = new Set<string>();
  const activeMethods = new Set<string>();
  const taskIndex = new Map(data.tasks.map((t) => [t.id, t]));
  const assign = (id: string, r: Row, working: boolean) => {
    const bucket = owned.get(id) ?? [];
    bucket.push(r);
    owned.set(id, bucket);
    if (working) active.add(id);
  };
  for (const row of live) {
    if (row.members?.length) {
      for (const task of row.members) {
        const lane = taskLane(task);
        const id = task.activeAgentId ?? metadataOf(task).botId;
        if (typeof id === "string" && lane !== "done" && lane !== "review")
          assign(id, { ...row, task, lane, bot: agents.get(id) }, lane === "running");
      }
    } else if (row.discussion) {
      for (const task of row.discussion.participants) {
        const lane = taskLane(task);
        const id = task.activeAgentId ?? metadataOf(task).botId;
        if (lane === "done" || typeof id !== "string") continue;
        assign(id, { ...row, task, lane, bot: agents.get(id) }, lane === "running");
        if (lane === "running" && !row.discussion.methodId.startsWith("@"))
          activeMethods.add(row.discussion.methodId);
      }
    } else if (row.team?.run) {
      let inProgress = false;
      for (const a of row.team.run.assignments) {
        if (!a.taskId || a.reused) continue;
        const task = taskIndex.get(a.taskId);
        if (!task) continue;
        const lane = taskLane(task);
        if (lane === "done" || (lane === "review" && a.agentId !== row.team.brief.team?.leadId))
          continue;
        if (lane === "running") inProgress = true;
        assign(
          a.agentId,
          { ...row, task, lane, title: task.title, bot: agents.get(a.agentId) },
          lane === "running",
        );
      }
      if (inProgress) activeTeams.add(row.team.run.id);
    } else if (row.bot) assign(row.bot.agent.id, row, row.lane === "running");
    if (row.process && row.lane === "running") activeMethods.add(row.process.method.id);
  }
  for (const bot of bots)
    if (bot.latestTaskRun?.status === "running" || bot.swarmActivity?.some((s) => !s.waiting))
      active.add(bot.agent.id);
  const [activityFilter, filterBy] = useWorkChoice<"all" | "live" | "attention">(
    "show-by-activity",
    "all",
  );
  const filteredPlans = plans.filter(({ method, plan }) =>
    match(
      search,
      method.name,
      ...(plan.ok
        ? plan.stages.flatMap((s) => [
            s.name,
            agents.get(s.agentId)?.agent.name,
            ...(s.specialists ?? []).map((b) => b.agentName),
          ])
        : []),
      ...(byMethod.get(method.id) ?? []).flatMap((r) => [r.title, r.step]),
    ),
  );
  const filteredBots = bots.filter((bot) =>
    match(
      search,
      bot.agent.name,
      bot.agent.config.modelSelection.model,
      ...Array.from(byPerson.get(bot.agent.id)?.values() ?? [], (r) => r.method.name),
      ...(owned.get(bot.agent.id) ?? []).map((r) => r.title),
    ),
  );
  const processes = filterEntities(
    filteredPlans,
    (p) => byMethod.get(p.method.id) ?? [],
    (p) => activeMethods.has(p.method.id),
    activityFilter,
  );
  const individuals = filterEntities(
    filteredBots,
    (b) => owned.get(b.agent.id) ?? [],
    (b) => active.has(b.agent.id),
    activityFilter,
  );
  const processViews = processes.show,
    agentViews = individuals.show;
  const activePermits = data.permits.filter(
    (p) => p.status === "active" || p.status === "changed" || showDormant,
  );
  if (page === "analytics")
    return (
      <WorkMonitor
        directory={props}
        owned={owned}
        active={active}
        activeTeams={activeTeams}
        activeMethods={activeMethods}
        teams={teams}
        membership={byPerson}
      />
    );
  const empty = (
    <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
      {gt`No matches`}
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          filterBy("all");
          props.clearSearch();
        }}
      >{gt`Clear filters`}</Button>
    </div>
  );
  return (
    <div
      ref={scroll}
      className="aleph-scroll scrollbar-gutter-both @container min-h-0 flex-1 overflow-y-auto px-4 pb-8 @3xl:px-6"
    >
      <div className="mx-auto max-w-[1080px] space-y-6 pt-5">
        {page === "workspaces" && access.canMutateAgents && data.workspace && (
          <DraftList
            environmentId={props.environmentId}
            projectId={props.projectId}
            filter={search}
            onOpen={(draft) => workspace({ kind: "edit", original: null, draft })}
          />
        )}
        {page === "agents" && (
          <div>
            <div className="flex flex-wrap items-center gap-2 border-b pb-3">
              <DirectoryFilter counts={individuals} value={activityFilter} onChange={filterBy} />
              {access.canMutateAgents && (
                <Button variant="outline" size="sm" onClick={props.create}>
                  <PlusIcon />
                  {gt`New agent`}
                </Button>
              )}
            </div>
            {agentViews.length ? (
              agentViews
                .toSorted(
                  (a, b) =>
                    Number(active.has(b.agent.id)) - Number(active.has(a.agent.id)) ||
                    Number(!!b.lead?.selected) - Number(!!a.lead?.selected),
                )
                .map((bot) => (
                  <Agent
                    key={bot.agent.id}
                    props={props}
                    bot={bot}
                    work={owned.get(bot.agent.id) ?? []}
                    methods={Array.from(
                      byPerson.get(bot.agent.id)?.values() ?? [],
                      ({ method, stages, discovery }) => ({
                        id: method.id,
                        name: method.name,
                        stages,
                        discovery,
                      }),
                    )}
                  />
                ))
            ) : search || activityFilter !== "all" ? (
              empty
            ) : (
              <p className="py-4 text-sm text-muted-foreground">{gt`Create an agent to start a conversation or assign work.`}</p>
            )}
          </div>
        )}
        {page === "workspaces" && (
          <div>
            <div className="flex flex-wrap items-center gap-2 border-b pb-3">
              <DirectoryFilter counts={processes} value={activityFilter} onChange={filterBy} />
              {data.workspace && (
                <Button size="sm" variant="outline" onClick={() => workspace({ kind: "library" })}>
                  <LayersIcon />
                  {gt`Workspace library`}
                </Button>
              )}
              {canCreate && page === "workspaces" && data.workspace && (
                <Button size="sm" onClick={() => workspace({ kind: "starters" })}>
                  <PlusIcon />
                  {gt`New workspace`}
                </Button>
              )}
            </div>
            {processViews.map(({ method, plan }) => {
              const list = byMethod.get(method.id) ?? [];
              const running = list.filter((r) => r.lane === "running");
              const alerts = list.filter((r) => r.lane === "review" || r.lane === "blocked");
              const members = plan.ok
                ? [
                    ...new Set(
                      plan.stages.flatMap((s) => [
                        s.agentId,
                        ...(s.specialists ?? []).map((p) => p.agentId),
                      ]),
                    ),
                  ].flatMap((id) => (id && agents.get(id) ? [agents.get(id)!] : []))
                : [];
              const batches = canBatch
                ? (data.workspace?.batches ?? []).filter(
                    (b) => b.methodId === method.id && (b.waiting || b.active),
                  )
                : [];
              const rules =
                data.workspace?.standing?.filter(
                  (rule) => rule.method.id === method.id && rule.state !== "revoked",
                ) ?? [];
              return (
                <section
                  className="@container/process border-b border-border/70 py-4 last:border-none"
                  key={method.id}
                  {...(plan.ok
                    ? targetProps({
                        kind: "method",
                        method,
                        environmentId: props.environmentId,
                        projectId: props.projectId,
                      })
                    : {})}
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      className="min-w-36 flex-1 space-y-1 text-start"
                      {...(plan.ok
                        ? quickLook({
                            kind: "resource",
                            id: "workspace:" + method.id,
                            version: JSON.stringify([
                              method.version,
                              ...plan.stages.map((s) => s.path.at(-1)?.version),
                            ]),
                            title: method.name,
                            caption:
                              gt({
                                context: "An Aleph business process with stages and agents",
                              })`Workspace` +
                              " · v" +
                              method.version,
                            action: gt`Open workspace`,
                            open: () => workspace({ kind: "method", id: method.id }),
                            preview: <StepsPreview agents={agents} stages={plan.stages} />,
                          })
                        : {})}
                      onClick={() => workspace({ kind: "method", id: method.id })}
                    >
                      <p className="flex items-center gap-2 text-sm font-medium">
                        <LayersIcon className="size-4 shrink-0" />
                        <span className="line-clamp-2 wrap-anywhere" dir="auto">
                          {method.name}
                        </span>
                        <ArrowUpRightIcon className="size-3 text-muted-foreground" />
                      </p>
                      <p className="line-clamp-2 text-xs leading-5 text-muted-foreground">
                        {[
                          plan.ok
                            ? list.some(alive)
                              ? gt`Steps` + " · " + plan.stages.length
                              : plan.stages.map((s) => s.name).join(" → ")
                            : gt`Unavailable`,
                          ...(running.length ? [gt`In progress` + " · " + running.length] : []),
                          ...(alerts.length ? [gt`Needs you` + " · " + alerts.length] : []),
                        ].join("   ·   ")}
                      </p>
                    </button>
                    <div className="flex flex-wrap items-center gap-1">
                      {plan.ok && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => workspace({ kind: "dashboard", id: method.id })}
                        >
                          <PanelsTopLeftIcon />
                          {gt`Dashboard`}
                        </Button>
                      )}
                      {plan.ok && (
                        <TransferButton
                          parcel={{
                            kind: "method",
                            method,
                            environmentId: props.environmentId,
                            projectId: props.projectId,
                          }}
                        />
                      )}
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        title={gt`Team & access`}
                        aria-label={gt`Team & access`}
                        onClick={() => workspace({ kind: "method", id: method.id })}
                      >
                        <UserRoundPlusIcon />
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        title={gt`Team chat`}
                        aria-label={gt`Team chat`}
                        onClick={() => workspace({ kind: "chat", id: method.id })}
                      >
                        <MessagesSquareIcon />
                      </Button>
                      {plan.ok && access.canMutateTasks && access.canMutateAgents && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            workspace({
                              kind: "start",
                              method,
                              stages: plan.stages,
                              linkedInputs: !!data.workspace?.linkedInputs,
                            })
                          }
                        >
                          <PlusIcon />
                          {gt`New case`}
                        </Button>
                      )}
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                    {members.map((bot) => (
                      <button
                        key={bot.agent.id}
                        className="flex items-center gap-1.5 text-xs hover:underline"
                        onClick={() => props.chat(bot)}
                      >
                        <BotAvatar
                          id={bot.agent.id}
                          appearance={bot.appearance}
                          size={14}
                          state="idle"
                        />
                        {bot.agent.name}
                      </button>
                    ))}
                    {batches.slice(0, 3).map((b) => (
                      <button
                        key={b.id}
                        className="flex min-w-0 max-w-full items-center gap-2 rounded-md bg-muted/50 px-2 py-1 text-[11px] text-muted-foreground hover:bg-muted"
                        onClick={() => workspace({ kind: "method", id: method.id, queue: b.id })}
                      >
                        <span className="truncate">
                          {b.name === method.name ? gt`Case batches` : b.name}
                        </span>
                        <span className="h-1 w-12 shrink-0 rounded-full bg-foreground/10">
                          <span
                            className="aleph-progress block h-full rounded-full bg-emerald-500"
                            style={{
                              width: (100 * b.done) / Math.max(1, b.total - b.skipped) + "%",
                            }}
                          />
                        </span>
                        <span className="tabular-nums">
                          {b.done}/{b.total - b.skipped}
                        </span>
                        <span
                          className={
                            b.state === "confirm" || b.review ? "text-primary" : "truncate"
                          }
                        >
                          {batchLabel(b.state)}
                        </span>
                        <ArrowUpRightIcon className="size-3 shrink-0" />
                      </button>
                    ))}
                    {rules.map((r) => (
                      <button
                        key={r.id}
                        className="flex items-center gap-1.5 text-xs hover:underline"
                        onClick={() => workspace({ kind: "process", id: r.id })}
                      >
                        {r.state === "active" ? (
                          <PlayIcon className="size-3 text-emerald-500" />
                        ) : (
                          <PauseCircleIcon className="size-3" />
                        )}
                        {r.label} · {r.started}/{r.limit} · {gt`Queue`} {r.waiting}
                      </button>
                    ))}
                  </div>
                  <ProcessPath
                    search={search}
                    id={method.id}
                    version={method.version}
                    rows={list}
                    open={open}
                  />
                </section>
              );
            })}
            {processViews.length === 0 &&
              (search || activityFilter !== "all" ? (
                empty
              ) : (
                <p className="max-w-[64ch] py-4 text-sm text-muted-foreground">{gt`Choose a repeatable process in the library. Each case has its own instructions, materials and results.`}</p>
              ))}
          </div>
        )}
        {page === "teams" && (
          <Suspense fallback={<WorkLoading />}>
            <PermanentTeams directory={props}>
              {(!data.personnel || teams.length > 0) && (
                <div>
                  <div className="flex items-center gap-2 border-b pb-3">
                    <h3 className="flex-1 text-sm font-medium">
                      {data.personnel ? gt`Team assignments` : gt`Teams`}{" "}
                      <span className="ms-1 font-normal text-muted-foreground">{teams.length}</span>
                    </h3>
                    {scope && (
                      <Button variant="outline" size="sm" onClick={() => team()}>
                        <SlidersHorizontalIcon />
                        {gt`Manage assignments`}
                      </Button>
                    )}
                  </div>
                  {teams
                    .filter((d) =>
                      match(
                        search,
                        d.brief.team?.name,
                        d.brief.goal,
                        ...(d.brief.team?.members ?? []).flatMap((m) => [
                          m.role,
                          agents.get(m.agentId)?.agent.name,
                        ]),
                      ),
                    )
                    .map((d) => (
                      <section
                        className="space-y-3 border-b border-border/60 py-4 last:border-none"
                        key={d.id}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            className="min-w-40 flex-1 text-start"
                            {...quickLook({
                              kind: "resource",
                              id: "team:" + d.id,
                              title: d.brief.team!.name,
                              version: JSON.stringify([
                                d.updatedAt,
                                d.inputHold?.token,
                                d.run?.phase,
                              ]),
                              caption: gt`Team`,
                              action: gt`Open team`,
                              open: () => team(d.id),
                              preview: <CrewPreview agents={agents} direction={d} />,
                            })}
                            onClick={() => team(d.id)}
                          >
                            <p className="flex items-center gap-2 text-sm font-medium">
                              <UsersRoundIcon className="size-4" />
                              {d.brief.team!.name}
                            </p>
                            <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                              {d.brief.goal}
                            </p>
                          </button>
                          {d.run && (
                            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                              <CircleDotIcon className="size-3.5" />
                              {d.run.accepted
                                ? gt`Done`
                                : d.run.budgetHold
                                  ? gt`Budget paused`
                                  : d.run.queuePausedAt
                                    ? gt`Queue paused`
                                    : d.run.phase === "stale"
                                      ? gt`Sources changed`
                                      : d.run.phase === "coordinator"
                                        ? gt`Final review`
                                        : gt`Specialists`}
                            </span>
                          )}
                          {props.permissions &&
                            access.canMutateAgents &&
                            !activePermits.some(
                              (p) => p.origin === d.id && p.status === "active",
                            ) && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => props.grant(d)}
                              >{gt`Allow delegation`}</Button>
                            )}
                          <Button size="sm" variant="ghost" onClick={() => team(d.id)}>
                            {gt`Open team`}
                            <ArrowUpRightIcon />
                          </Button>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {d.brief.team!.members.map((member) => {
                            const b = agents.get(member.agentId);
                            return b ? (
                              <button
                                key={b.agent.id}
                                aria-label={b.agent.name + " · " + member.role}
                                className="aleph-row inline-flex max-w-full items-center gap-1.5 rounded-lg bg-foreground/[0.035] px-2 py-1.5 text-xs hover:bg-muted"
                                onClick={() => props.chat(b)}
                              >
                                <BotAvatar
                                  id={b.agent.id}
                                  appearance={b.appearance}
                                  state="idle"
                                  size={14}
                                />
                                <span className="min-w-0 text-start">
                                  <span className="block truncate">{b.agent.name}</span>
                                  {member.role !== b.agent.name && (
                                    <span className="line-clamp-2 max-w-[210px] leading-4 wrap-anywhere text-muted-foreground">
                                      {member.role}
                                    </span>
                                  )}
                                </span>
                              </button>
                            ) : null;
                          })}
                        </div>
                      </section>
                    ))}
                  {!teams.length && (
                    <p className="py-3 text-sm text-muted-foreground">
                      {scope
                        ? gt`Assign a direction to your lead and choose the specialists who will work together.`
                        : gt`Choose a lead agent for this project first.`}
                    </p>
                  )}
                </div>
              )}
              {scope && props.permissions && data.permits.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-medium">{gt`Delegation permissions`}</h3>
                    <button
                      className="text-xs text-muted-foreground hover:underline"
                      onClick={() => setDormant(!showDormant)}
                    >
                      {showDormant ? gt`Active only` : gt`Show history`}
                    </button>
                  </div>
                  {activePermits
                    .filter((p) => match(search, p.team.name, p.purpose))
                    .map((permit) => (
                      <AuthorizedTeam
                        key={permit.id}
                        permit={permit}
                        scope={scope}
                        environmentId={props.environmentId}
                        reload={props.refresh}
                        onOpen={team}
                        onEdit={() => {
                          const origin = teams.find((d) => d.id === permit.origin);
                          if (origin) props.grant(origin);
                          else team();
                        }}
                      />
                    ))}
                </div>
              )}
            </PermanentTeams>
          </Suspense>
        )}
      </div>
    </div>
  );
}
