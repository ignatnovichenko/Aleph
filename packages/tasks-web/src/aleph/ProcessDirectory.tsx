import { agentParcel, sourceProps, targetProps } from "./relay.ts";
import { TransferButton } from "./TransferButton.tsx";
import { quickLook } from "./QuickLook.tsx";
import { useState } from "react";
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
  resolveWorkspace,
} from "@t3tools/tasks-contracts/v1";
import { DraftList } from "../workspaces/DraftList.tsx";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { BotAvatar, useBotStatus } from "../bots/botData.tsx";
import { useTasksWebAccess } from "../environmentApi.ts";
import type { View } from "../workspaces/WorkspaceHome.tsx";
import type { Overview, Row } from "./workCenterModel.ts";
import { metadataOf, taskLane } from "./workCenterModel.ts";
import { AuthorizedTeam } from "./TeamPermits.tsx";
import { useBatchLabel } from "../workspaces/WorkspaceBatchQueue.tsx";
import { WorkMonitor } from "./WorkMonitor.tsx";
import type { WorkTab } from "./WorkTabs.tsx";
import { useLanes, ShortDate } from "./WorkBoard.tsx";

export type DirectoryTab = "analytics" | "agents" | "workspaces" | "teams";
export type DirectoryProps = {
  page: DirectoryTab;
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
  team: (id?: string) => void;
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
  methods: readonly { id: string; name: string }[];
  props: Props;
}) {
  const gt = useGT(),
    m = useMessages();
  const status = useBotStatus(props.environmentId, bot);
  const access = useTasksWebAccess(props.environmentId);
  const [all, show] = useState(false);
  const label = m(status.detail) ?? (status.label && m(status.label.label));
  const active = bot.agent.enabled && !bot.agent.archivedAt;
  return (
    <section
      className="min-w-0 rounded-lg border-b py-4 last:border-b-0"
      {...(active ? targetProps(agentParcel(props.environmentId, bot)) : {})}
    >
      <div className="flex flex-wrap items-center gap-3">
        <button
          className="flex min-w-0 flex-1 items-center gap-3 text-start"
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
            <div className="truncate text-xs text-muted-foreground">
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
          {methods.map((method) => (
            <button
              key={method.id}
              className="inline-flex max-w-full items-center gap-1 rounded-full bg-muted px-2 py-1 text-[11px] hover:text-primary"
              onClick={() => props.workspace({ kind: "method", id: method.id })}
            >
              <LayersIcon className="size-3" />
              <span className="truncate">{method.name}</span>
            </button>
          ))}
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
          className="flex w-full items-center gap-2 rounded-md py-1.5 pe-2 text-start hover:bg-muted"
          onClick={() => open(row)}
        >
          <span className={"size-1.5 shrink-0 rounded-full " + lanes[row.lane].dot} />
          <span className="min-w-0 flex-1 truncate text-[13px]" dir="auto">
            {row.title}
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
  const methods = data.workspace?.methods ?? [];
  const plans = methods.map((method) => ({ method, plan: resolveWorkspace(methods, method.id) }));
  const agents = new Map<string, Bot>(bots.map((b) => [b.agent.id, b]));
  const live = rows.filter(alive);
  const teams = data.teams.filter((d) => d.assigned && d.brief.team);
  const [showDormant, setDormant] = useState(false);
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
  for (const bot of bots) if (bot.latestTaskRun?.status === "running") active.add(bot.agent.id);
  const processViews = plans.filter(({ method, plan }) =>
    match(search, method.name, ...(plan.ok ? plan.stages.map((s) => s.name) : [])),
  );
  const agentViews = bots.filter((bot) =>
    match(
      search,
      bot.agent.name,
      bot.agent.config.modelSelection.model,
      ...(owned.get(bot.agent.id) ?? []).map((r) => r.title),
    ),
  );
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
      />
    );
  const empty = <p className="py-4 text-sm text-muted-foreground">{gt`No matches`}</p>;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both px-6 pb-8">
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
            <div className="flex items-center gap-2 border-b pb-3">
              <h3 className="flex-1 text-sm font-medium">
                {gt`Agents`}{" "}
                <span className="ms-1 font-normal text-muted-foreground">{agentViews.length}</span>
              </h3>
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
                    methods={plans
                      .filter(
                        ({ method, plan }) =>
                          (plan.ok &&
                            plan.stages.some(
                              (stage) =>
                                stage.agentId === bot.agent.id ||
                                stage.specialists?.some((p) => p.agentId === bot.agent.id),
                            )) ||
                          data.workspace?.access?.some(
                            (a) =>
                              a.methodId === method.id && a.agentId === bot.agent.id && a.current,
                          ),
                      )
                      .map((p) => p.method)}
                  />
                ))
            ) : search ? (
              empty
            ) : (
              <p className="py-4 text-sm text-muted-foreground">{gt`Create an agent to start a conversation or assign work.`}</p>
            )}
          </div>
        )}
        {page === "workspaces" && (
          <div>
            <div className="flex flex-wrap items-center gap-2 border-b pb-3">
              <h3 className="flex-1 text-sm font-medium">
                {gt`Workspaces`}{" "}
                <span className="ms-1 font-normal text-muted-foreground">
                  {processViews.length}
                </span>
              </h3>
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
              const list = rows.filter((r) => r.process?.method.id === method.id);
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
                      onClick={() => workspace({ kind: "method", id: method.id })}
                    >
                      <p className="flex items-center gap-2 text-sm font-medium">
                        <LayersIcon className="size-4 shrink-0" />
                        <span className="truncate">{method.name}</span>
                        <ArrowUpRightIcon className="size-3 text-muted-foreground" />
                      </p>
                      <p className="line-clamp-2 text-xs leading-5 text-muted-foreground">
                        {[
                          plan.ok ? plan.stages.map((s) => s.name).join(" → ") : gt`Unavailable`,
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
                          onClick={() => workspace({ kind: "start", method, stages: plan.stages })}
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
                            className="block h-full rounded-full bg-emerald-500"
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
                  <div className="mt-2">
                    <CompactList rows={list.filter(alive)} open={open} />
                  </div>
                </section>
              );
            })}
            {processViews.length === 0 &&
              (search ? (
                empty
              ) : (
                <p className="max-w-[64ch] py-4 text-sm text-muted-foreground">{gt`Choose a repeatable process in the library. Each case has its own instructions, materials and results.`}</p>
              ))}
          </div>
        )}
        {page === "teams" && (
          <div>
            <div className="flex items-center gap-2 border-b pb-3">
              <h3 className="flex-1 text-sm font-medium">
                {gt`Teams`}{" "}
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
              .filter((d) => match(search, d.brief.team?.name, d.brief.goal))
              .map((d) => (
                <section className="space-y-2 border-b py-4 last:border-none" key={d.id}>
                  <div className="flex flex-wrap items-center gap-2">
                    <button className="min-w-40 flex-1 text-start" onClick={() => team(d.id)}>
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
                      !activePermits.some((p) => p.origin === d.id && p.status === "active") && (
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
                          className="inline-flex items-center gap-1.5 rounded-md bg-muted/60 px-2 py-1 text-xs hover:bg-muted"
                          onClick={() => props.chat(b)}
                        >
                          <BotAvatar
                            id={b.agent.id}
                            appearance={b.appearance}
                            state="idle"
                            size={14}
                          />
                          {b.agent.name}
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
        {page === "teams" && scope && props.permissions && (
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
      </div>
    </div>
  );
}
