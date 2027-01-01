import { useNowMinute } from "../../../../apps/web/src/hooks/useNowMinute.ts";
import { WorkActions } from "./WorkActions.tsx";
import { quickLook } from "./QuickLook.tsx";
import { useState, type ReactNode, lazy, Suspense } from "react";
import { useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  ListIcon,
  WaypointsIcon,
  ChevronRightIcon,
  InboxIcon,
  LayersIcon,
  MessagesSquareIcon,
  UsersRoundIcon,
  BotIcon,
  PlusIcon,
  XIcon,
  MonitorIcon,
  CheckIcon,
  ChevronDownIcon,
} from "lucide-react";
import type { Bot, LeadDirection } from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { BotAvatar } from "../bots/botData.tsx";
import { useTasksWebAccess } from "../environmentApi.ts";
import type { DirectoryProps } from "./ProcessDirectory.tsx";
import { matches, metadataOf, type Row, type Lane } from "./workCenterModel.ts";
import { ShortDate, StatusMark, useLanes } from "./WorkBoard.tsx";

import { useEnvironmentSessionId } from "../../../../apps/web/src/state/session.ts";
import { recallMap, leaveMap, showMap } from "./atlasState.ts";
const Atlas = lazy(() => import("./Atlas.tsx"));
type Source = {
  key: string;
  name: string;
  node: ReactNode;
  live: boolean;
  rows: readonly Row[];
  open: () => void;
  action: string;
  agent?: Bot;
};
export type MonitorModel = {
  directory: DirectoryProps;
  teams: readonly LeadDirection[];
  owned: ReadonlyMap<string, readonly Row[]>;
  active: ReadonlySet<string>;
  activeTeams: ReadonlySet<string>;
  activeMethods: ReadonlySet<string>;
};
type Section = "agents" | "workspaces" | "teams";

function Activity({ row, onOpen }: { row: Row; onOpen: () => void }) {
  const gt = useGT(),
    lanes = useLanes();
  const who = row.bot;
  const task = row.task;
  const hint = row.variants
    ? gt`Compare results`
    : row.duty?.status === "held"
      ? gt`Review handover`
      : row.duty?.status === "queued" && row.duty.needsScreen
        ? gt`Waiting for a desktop`
        : row.request
          ? gt`Open conversation`
          : row.team?.run?.queuePausedAt
            ? gt`Queue paused`
            : row.team?.run?.budgetHold
              ? gt`Budget paused`
              : row.lane === "blocked" && task?.latestRunStatus === "failed"
                ? gt`Run failed`
                : row.process?.phase === "changed"
                  ? gt`Sources changed`
                  : row.members?.length
                    ? gt`Parallel work` + " · " + row.members.length
                    : row.discussion
                      ? row.discussion.names.join(", ")
                      : (row.team?.brief.team?.name ??
                        (row.task?.audience === "person" ? gt`My task` : ""));
  const stage = row.process;
  const minute = useNowMinute();
  const deadline = row.lane !== "done" ? row.team?.brief.deadline : null;
  const caption = [stage?.method.name, row.step, hint]
    .filter((s, i, a) => s && s !== row.title && a.indexOf(s) === i)
    .join(" · ");
  return (
    <div className="group/actions relative">
      <button
        type="button"
        className="group flex w-full items-start gap-3 rounded-lg px-2 py-3 text-start hover:bg-foreground/[0.035] focus-visible:bg-muted"
        {...quickLook({ kind: "task", row, open: onOpen })}
        onClick={onOpen}
      >
        <span
          key={row.lane}
          className="pt-0.5 motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-90 motion-safe:duration-200"
          aria-label={lanes[row.lane].title}
          role="img"
        >
          <StatusMark lane={row.lane} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-sm leading-5 font-medium wrap-anywhere" dir="auto">
            {row.title}
          </span>
          {caption && (
            <span className="mt-1 block truncate text-xs leading-4 text-muted-foreground">
              {caption}
            </span>
          )}
          <span className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
            {who && (
              <>
                <BotAvatar
                  id={who.agent.id}
                  appearance={who.appearance}
                  state={row.lane === "running" ? "working" : "idle"}
                  size={14}
                />
                <span className="truncate">{who.agent.name}</span>
              </>
            )}
            {stage && (
              <span className="ms-auto flex items-center gap-1.5 tabular-nums">
                <span className="flex items-center gap-0.5" aria-hidden>
                  {Array.from({ length: Math.min(stage.count, 8) }, (_, i) => {
                    const progress = row.lane === "done" ? 1 : stage.current / stage.count;
                    const filled = Math.floor(progress * Math.min(stage.count, 8));
                    return (
                      <span
                        key={i}
                        className={
                          "h-[5px] w-2 rounded-[1.5px] " +
                          (i < filled
                            ? "bg-foreground/50"
                            : i === filled
                              ? lanes[row.lane].dot
                              : "bg-foreground/10")
                        }
                      />
                    );
                  })}
                </span>
                {Math.min(stage.current + 1, stage.count)}/{stage.count}
              </span>
            )}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1 pt-0.5">
          <span
            className={
              deadline && Date.parse(deadline) < Date.parse(minute + "Z")
                ? "[&_time]:text-destructive"
                : ""
            }
          >
            <ShortDate value={deadline ?? row.stamp} />
          </span>
          <ChevronRightIcon className="size-3 text-muted-foreground opacity-0 group-hover:opacity-100" />
        </span>
      </button>
      <div className="absolute end-1 top-2 hidden items-center rounded-md bg-popover shadow-sm ring-1 ring-border group-hover/actions:flex group-focus-within/actions:flex">
        <WorkActions row={row} />
      </div>
    </div>
  );
}

function Stream({
  label,
  rows,
  open,
  closed = false,
}: {
  label: string;
  rows: readonly Row[];
  open: (row: Row) => void;
  closed?: boolean;
}) {
  const gt = useGT();
  const [shown, show] = useState(!closed);
  const [limit, more] = useState(12);
  if (!rows.length) return null;
  return (
    <section className="mb-4">
      <button
        className="flex w-full items-center gap-2 border-b px-2 py-2 text-[13px] font-medium"
        aria-expanded={shown}
        onClick={() => show(!shown)}
      >
        {label}
        <span className="text-xs font-normal tabular-nums text-muted-foreground">
          {rows.length}
        </span>
        <ChevronDownIcon
          className={"ms-auto size-3.5 text-muted-foreground " + (shown ? "" : "-rotate-90")}
        />
      </button>
      {shown && (
        <>
          <div className="divide-y divide-border/60">
            {rows.slice(0, limit).map((r) => (
              <Activity key={r.key} row={r} onOpen={() => open(r)} />
            ))}
          </div>
          {rows.length > limit && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => more(limit + 24)}
            >{gt`Show more`}</Button>
          )}
        </>
      )}
    </section>
  );
}

export function WorkMonitor(model: MonitorModel) {
  const gt = useGT(),
    d = model.directory;
  const session = useEnvironmentSessionId(d.environmentId);
  const stateKey = JSON.stringify([d.environmentId, d.projectId, session]);
  const [spatial, set] = useState(() => !!recallMap(stateKey));
  return (
    <>
      <div className="mx-4 mb-2 flex shrink-0 items-center gap-1">
        <Button
          variant={spatial ? "ghost" : "secondary"}
          size="xs"
          aria-pressed={!spatial}
          onClick={() => {
            leaveMap(stateKey);
            set(false);
          }}
        >
          <ListIcon />
          {gt`Activity`}
        </Button>
        <Button
          variant={spatial ? "secondary" : "ghost"}
          size="xs"
          aria-pressed={spatial}
          onClick={() => {
            showMap(stateKey);
            set(true);
          }}
        >
          <WaypointsIcon />
          {gt`Work map`}
        </Button>
      </div>
      {spatial ? (
        <Suspense fallback={null}>
          <Atlas key={stateKey} stateKey={stateKey} model={model} />
        </Suspense>
      ) : (
        <Timeline {...model} />
      )}
    </>
  );
}
function Timeline({
  directory: d,
  owned,
  teams,
  active,
  activeMethods,
  activeTeams,
}: MonitorModel) {
  const gt = useGT(),
    lanes = useLanes();
  const access = useTasksWebAccess(d.environmentId);
  const [section, switchTo] = useState<Section>("agents");
  const [key, select] = useState("");
  const [all, expand] = useState(false);
  const [mode, setMode] = useState<"current" | "action" | "done">("current");
  const query = d.search.trim().toLocaleLowerCase();
  const projected = [...d.urgent, ...d.rows];
  const open = projected.filter((r) => r.lane !== "done");
  const pending = open.filter((r) => r.lane === "blocked" || r.lane === "review");
  const sources: Record<Section, Source[]> = { agents: [], teams: [], workspaces: [] };
  const byMethod = new Map<string, Row[]>();
  const byTeam = new Map<string, Row[]>();
  const byAgent = new Map<string, Map<string, Row>>();
  const link = (agent: string, r: Row) => {
    const entries = byAgent.get(agent) ?? new Map<string, Row>();
    entries.set(r.key, r);
    byAgent.set(agent, entries);
  };
  const append = (map: Map<string, Row[]>, id: string, row: Row) => {
    const group = map.get(id) ?? [];
    group.push(row);
    map.set(id, group);
  };
  for (const r of projected) {
    const method = r.process?.method.id ?? r.discussion?.methodId;
    if (method) append(byMethod, method, r);
    if (r.team) append(byTeam, r.team.id, r);
    if (r.bot) link(r.bot.agent.id, r);
    // A completed joint discussion also belongs to each participant's history.
    if (r.lane === "done") {
      for (const a of r.team?.run?.assignments ?? []) link(a.agentId, r);
      for (const task of r.discussion?.participants ?? r.members ?? []) {
        const id = task.activeAgentId ?? metadataOf(task).botId;
        if (typeof id === "string") link(id, r);
      }
    }
  }
  for (const [id, rows] of owned) for (const r of rows) link(id, r);
  for (const b of d.bots) {
    const busy = active.has(b.agent.id);
    sources.agents.push({
      key: "a:" + b.agent.id,
      name: b.agent.name,
      live: busy,
      node: (
        <BotAvatar
          id={b.agent.id}
          appearance={b.appearance}
          state={busy ? "working" : "idle"}
          size={19}
        />
      ),
      rows: [...(byAgent.get(b.agent.id)?.values() ?? [])],
      agent: b,
      open: () => d.chat(b),
      action: gt`Chat`,
    });
  }
  for (const m of d.data.workspace?.methods ?? [])
    sources.workspaces.push({
      key: "w:" + m.id,
      name: m.name,
      live: activeMethods.has(m.id),
      node: <LayersIcon className="size-4 text-muted-foreground" />,
      rows: byMethod.get(m.id) ?? [],
      open: () => d.workspace({ kind: "method", id: m.id }),
      action: gt`Open workspace`,
    });
  for (const t of teams)
    if (t.brief.team)
      sources.teams.push({
        key: "t:" + t.id,
        name: t.brief.team.name,
        live: !!t.run && activeTeams.has(t.run.id),
        node: <UsersRoundIcon className="size-4 text-muted-foreground" />,
        rows: byTeam.get(t.id) ?? [],
        open: () => d.team(t.id),
        action: gt`Open team`,
      });
  const kinds = [
    { id: "agents", name: gt`Agents`, icon: BotIcon },
    { id: "workspaces", name: gt`Workspaces`, icon: LayersIcon },
    { id: "teams", name: gt`Teams`, icon: UsersRoundIcon },
  ] as const;
  const selected = sources[section].find((s) => s.key === key);
  // Group by source first, then project back into the chronological feed.
  // Never count a joint task once per participant or mix personal items into a process.
  const sourceKeys = new Set<string>();
  for (const source of sources[section]) {
    const nameMatches = source.name.toLocaleLowerCase().includes(query);
    for (const r of source.rows) {
      if (nameMatches || matches(r, query)) sourceKeys.add(r.key);
    }
  }
  const scope = selected
    ? selected.rows.filter(
        (r) => selected.name.toLocaleLowerCase().includes(query) || matches(r, query),
      )
    : projected.filter((r) => sourceKeys.has(r.key));
  const work = scope.filter((r) => r.lane !== "done");
  const decisions = work.filter((r) => r.lane === "blocked" || r.lane === "review");
  const ended = scope.filter((r) => r.lane === "done");
  const current = sources[section]
    .map((s) => ({
      ...s,
      ongoing: s.rows.filter((r) => r.lane !== "done"),
      needs: s.rows.some((r) => r.lane === "blocked" || r.lane === "review"),
    }))
    .filter(
      (s) =>
        !query ||
        s.name.toLocaleLowerCase().includes(query) ||
        s.rows.some((r) => matches(r, query)),
    )
    .sort(
      (a, b) =>
        Number(b.live) - Number(a.live) ||
        Number(b.needs) - Number(a.needs) ||
        b.ongoing.length - a.ongoing.length ||
        a.name.localeCompare(b.name),
    );
  const highlight = current.filter((s) => s.live || s.ongoing.length);
  const collapsible =
    current.length > 8 && highlight.length > 0 && highlight.length < current.length;
  const items =
    all || query || !collapsible
      ? current
      : current.filter((s) => s.live || s.ongoing.length || s.key === key);
  const openSection = (id: Section) => {
    switchTo(id);
    select("");
    expand(false);
    setMode("current");
  };
  const tab = (v: typeof mode, caption: string, n: number) => (
    <button
      type="button"
      aria-pressed={mode === v}
      className={
        "flex items-center gap-1.5 whitespace-nowrap border-b-2 py-2.5 text-[13px] " +
        (mode === v
          ? "border-foreground font-medium"
          : "border-transparent text-muted-foreground hover:text-foreground")
      }
      onClick={() => setMode(v)}
    >
      {caption}
      <span className="text-xs font-normal tabular-nums text-muted-foreground">{n}</span>
    </button>
  );
  const duty = d.data.activity ?? [];
  const running = duty.filter((a) => a.status === "active");
  const waitingForDesk = duty.filter((a) => a.status === "queued" && a.needsScreen && !a.screen);
  const desktops = duty.filter((a) => a.screen);
  const held = duty.filter((a) => a.status === "held");
  const group = (lane: Lane) => work.filter((row) => row.lane === lane);
  // One short mark per agent or process. Large directories use the same
  // proportions in three spans so the header stays cheap when the team grows.
  const strip = (parts: Array<[number, string, string]>) => {
    const total = parts.reduce((sum, [n]) => sum + n, 0);
    return (
      <span
        className="mt-2.5 flex h-[4px] gap-0.5 overflow-hidden rounded-sm bg-transparent"
        role="img"
        aria-label={parts
          .filter(([n]) => n)
          .map(([n, , label]) => label + " · " + n)
          .join("   ")}
      >
        {parts.map(
          ([n, color, label]) =>
            n > 0 && (
              <span key={label} style={{ flex: n }} className="flex min-w-[2px] gap-0.5">
                {Array.from({ length: total <= 20 ? n : 1 }, (_, j) => (
                  <span className={"flex-1 rounded-full " + color} key={j} />
                ))}
              </span>
            ),
        )}
      </span>
    );
  };
  return (
    <div className="@container flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-gutter-both">
      <div className="mx-auto w-full max-w-[1320px] px-4 pb-7 @3xl:px-6">
        <div className="mb-3 mt-2 grid grid-cols-2 gap-1 rounded-2xl bg-foreground/[0.036] p-1.5 @2xl:grid-cols-4">
          {kinds.map(({ name, id, icon: Icon }) => {
            const total = sources[id].length,
              busy = sources[id].filter((r) => r.live).length,
              waiting = sources[id].filter(
                (s) => !s.live && s.rows.some((r) => r.lane === "blocked" || r.lane === "review"),
              ).length;
            return (
              <button
                type="button"
                key={id}
                aria-pressed={id === section}
                onClick={() => openSection(id)}
                className={
                  "min-w-0 rounded-[11px] px-3.5 py-3 text-start transition-colors " +
                  (id === section
                    ? "bg-background shadow-xs ring-1 ring-black/[0.05] dark:bg-white/10"
                    : "hover:bg-foreground/5")
                }
              >
                <span className="flex items-center gap-2 text-[13px]">
                  <Icon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="truncate">{name}</span>
                </span>
                <span className="mt-2 flex items-baseline gap-1 text-[22px] leading-7 font-semibold tracking-tight tabular-nums">
                  {busy}
                  <span className="text-[13px] font-normal text-muted-foreground">/ {total}</span>
                  <span className="ms-1 truncate text-xs font-normal tracking-normal text-muted-foreground">{gt`In progress`}</span>
                </span>
                {strip([
                  [busy, "bg-emerald-500", gt`In progress`],
                  [waiting, "bg-orange-500", gt`Needs you`],
                  [total - busy - waiting, "bg-foreground/10", gt`Other`],
                ])}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => d.navigate("inbox")}
            className="group min-w-0 rounded-[11px] px-3.5 py-3 text-start hover:bg-foreground/5"
          >
            <span className="flex items-center gap-2 text-[13px]">
              <InboxIcon className="size-4 shrink-0 text-muted-foreground" />
              <span className="truncate">{gt`Inbox`}</span>
              <ArrowUpRightIcon className="ms-auto size-3.5 text-muted-foreground" />
            </span>
            <span className="mt-2 flex items-baseline gap-2 text-[22px] leading-7 font-semibold tracking-tight tabular-nums">
              {pending.length}
              <span className="truncate text-xs font-normal tracking-normal text-muted-foreground">{gt`Needs you`}</span>
            </span>
            {strip([
              [
                pending.filter((r) => r.lane === "blocked").length,
                lanes.blocked.dot,
                lanes.blocked.title,
              ],
              [
                pending.filter((r) => r.lane === "review").length,
                lanes.review.dot,
                lanes.review.title,
              ],
            ])}
          </button>
        </div>
        {duty.length > 0 && (
          <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-1.5 pb-3 text-xs text-muted-foreground">
            <button
              type="button"
              className="group inline-flex items-center gap-1.5 font-medium text-foreground hover:text-primary"
              onClick={() => d.navigate("screens")}
            >
              <MonitorIcon className="size-4" />
              {gt`Desktops`}
              <span className="tabular-nums">{desktops.length}</span>
              <ArrowUpRightIcon className="size-3.5 text-muted-foreground group-hover:text-primary" />
            </button>
            {running.length > 0 && (
              <span>
                {gt`Active assignments`} · {running.length}
              </span>
            )}
            {waitingForDesk.length > 0 && (
              <span>
                {gt`Waiting for a desktop`} · {waitingForDesk.length}
              </span>
            )}
            {held.length > 0 && (
              <button
                type="button"
                className="ms-auto flex items-center gap-1.5 rounded-md bg-orange-500/[0.08] px-2 py-1 font-medium text-orange-700 hover:bg-orange-500/15 dark:text-orange-300"
                onClick={() => {
                  select("");
                  setMode("action");
                }}
              >
                {gt`Review handover`} · {held.length}
                <ChevronRightIcon className="size-3" />
              </button>
            )}
          </div>
        )}
        <div className="grid min-w-0 gap-5 @3xl:grid-cols-[minmax(0,1.9fr)_minmax(235px,1fr)] @3xl:gap-6">
          <aside className="min-w-0 @3xl:col-start-2 @3xl:row-start-1 @3xl:border-s @3xl:ps-5">
            <div className="mb-1 flex min-h-10 items-center justify-between gap-2 border-b">
              <h2 className="truncate text-[13px] font-medium">
                {kinds.find((k) => k.id === section)?.name}
              </h2>
              <Button size="xs" variant="ghost" onClick={() => d.navigate(section)}>
                {gt`Show all`}
                <ArrowUpRightIcon />
              </Button>
            </div>
            <div className="max-h-60 overflow-y-auto @3xl:max-h-[68vh]">
              {items.map((s) => (
                <div
                  key={s.key}
                  className={
                    "group flex min-w-0 items-center gap-1 rounded-lg px-2 hover:bg-muted/70 " +
                    (key === s.key ? "bg-muted" : "")
                  }
                >
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-2.5 py-2.5 text-start"
                    {...(s.agent
                      ? quickLook({ kind: "agent", bot: s.agent, work: s.rows, open: s.open })
                      : {})}
                    aria-pressed={key === s.key}
                    onClick={() => {
                      select(key === s.key ? "" : s.key);
                      setMode("current");
                    }}
                  >
                    <span className="grid size-5 shrink-0 place-items-center">{s.node}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium">{s.name}</span>
                      <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                        <span
                          className={
                            "size-1.5 shrink-0 rounded-full motion-safe:transition-colors motion-safe:duration-300 " +
                            (s.live
                              ? "bg-emerald-500"
                              : s.needs
                                ? "bg-orange-500"
                                : "bg-muted-foreground/35")
                          }
                        />
                        <span className="truncate">
                          {s.live
                            ? gt`In progress`
                            : s.needs
                              ? gt`Needs you`
                              : s.ongoing.length
                                ? gt`Queue`
                                : s.agent && !s.agent.agent.enabled
                                  ? gt`Disabled`
                                  : gt`No open tasks`}
                        </span>
                        {!!s.ongoing.length && (
                          <span className="tabular-nums">· {s.ongoing.length}</span>
                        )}
                      </span>
                    </span>
                  </button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    title={s.action}
                    aria-label={s.action + " · " + s.name}
                    onClick={s.open}
                    className="text-muted-foreground"
                  >
                    {s.agent ? <MessagesSquareIcon /> : <ArrowUpRightIcon />}
                  </Button>
                </div>
              ))}
              {!items.length && (
                <p className="px-2 py-4 text-[13px] text-muted-foreground">
                  {query ? gt`No matches` : gt`Nothing here yet`}
                </p>
              )}
            </div>
            {collapsible && !query && (
              <button
                type="button"
                onClick={() => expand(!all)}
                className="mt-1 flex w-full items-center gap-1.5 px-2 py-2 text-xs text-muted-foreground hover:text-foreground"
              >
                <ChevronDownIcon className={"size-3.5 " + (all ? "rotate-180" : "")} />
                {all
                  ? gt`Show less`
                  : gt`Show available` + " · " + (current.length - highlight.length)}
              </button>
            )}
            {!duty.length && (
              <button
                type="button"
                className="mt-3 flex w-full items-center gap-2 border-t px-2 pt-3 text-start text-[13px] text-muted-foreground hover:text-foreground"
                onClick={() => d.navigate("screens")}
              >
                <MonitorIcon className="size-4" />
                {gt`Desktops`}
                <ArrowUpRightIcon className="ms-auto size-3.5" />
              </button>
            )}
          </aside>
          <main
            key={selected?.key ?? section}
            className="min-w-0 @3xl:col-start-1 @3xl:row-start-1"
          >
            {selected && (
              <div className="mb-2 flex items-center gap-2.5 rounded-lg bg-muted/50 px-3 py-2">
                {selected.node}
                <strong className="min-w-0 flex-1 truncate text-sm font-medium">
                  {selected.name}
                </strong>
                {selected.agent &&
                  access.canMutateTasks &&
                  access.canMutateAgents &&
                  selected.agent.agent.enabled && (
                    <Button variant="ghost" size="sm" onClick={() => d.assign(selected.agent!)}>
                      <PlusIcon />
                      {gt`Assign`}
                    </Button>
                  )}
                <Button size="sm" variant="outline" onClick={selected.open}>
                  {selected.action}
                </Button>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={gt`Clear filter`}
                  onClick={() => {
                    select("");
                    setMode("current");
                  }}
                >
                  <XIcon />
                </Button>
              </div>
            )}
            <div className="mb-2 flex items-center gap-5 overflow-x-auto border-b px-2">
              {tab("current", gt`Open work`, work.length)}
              {tab("action", gt`Decisions`, decisions.length)}
              {tab("done", gt`Done`, ended.length)}
            </div>
            {mode === "current" && (
              <Stream label={lanes.running.title} rows={group("running")} open={d.open} />
            )}
            {mode !== "done" && (
              <>
                <Stream label={lanes.blocked.title} rows={group("blocked")} open={d.open} />
                <Stream label={lanes.review.title} rows={group("review")} open={d.open} />
              </>
            )}
            {mode === "current" && (
              <Stream label={lanes.waiting.title} rows={group("waiting")} open={d.open} />
            )}
            {mode === "done" && <Stream label={gt`Completed`} rows={ended} open={d.open} />}
            {!(mode === "current"
              ? work.length
              : mode === "action"
                ? decisions.length
                : ended.length) && (
              <div className="flex flex-col items-center gap-2 px-4 py-10 text-center text-[13px] text-muted-foreground">
                <CheckIcon className="size-5" />
                {query
                  ? gt`No matches`
                  : mode === "action"
                    ? gt`No decisions pending`
                    : selected?.live && mode === "current"
                      ? gt`Working in chat`
                      : mode === "done"
                        ? gt`Nothing here yet`
                        : gt`No open tasks`}
                {mode === "current" && ended.length > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setMode("done")}
                  >{gt`Show completed`}</Button>
                )}
              </div>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}
