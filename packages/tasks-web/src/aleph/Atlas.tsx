import { SharedTooltipTrigger } from "../../../../apps/web/src/components/ui/shared-tooltip.tsx";
import { AtlasRoutes } from "./AtlasRoutes.tsx";
import { routeRoots } from "./atlasRoutes.ts";
import { useRef, useState } from "react";
import { AtlasCanvas, type EntryPoint } from "./AtlasCanvas.tsx";
import { AtlasConnections } from "./AtlasConnections.tsx";
import { useWorkChoice } from "./WorkPosition.tsx";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  BotIcon,
  BriefcaseBusinessIcon,
  CheckSquareIcon,
  ChevronRightIcon,
  FileIcon,
  HomeIcon,
  LayersIcon,
  MonitorIcon,
  UsersRoundIcon,
  WaypointsIcon,
  ArrowRightLeftIcon,
} from "lucide-react";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { useArtifacts } from "../artifacts/artifactData.ts";
import { useOpenArtifact } from "../artifacts/ui/openArtifact.ts";
import { BotAvatar } from "../bots/botData.tsx";
import { DesktopFeed, PinButton } from "./DesktopWatch.tsx";
import { useDeskIndex } from "./deskIndex.ts";
import { useLanes } from "./WorkBoard.tsx";
import { quickLook } from "./QuickLook.tsx";
import {
  agentParcel,
  deliver,
  documentParcel,
  sourceProps,
  targetProps,
  type Parcel,
} from "./relay.ts";
import type { MonitorModel } from "./WorkMonitor.tsx";
import {
  buildAtlas,
  orders,
  surrounds,
  type AtlasNode,
  type Level,
  type Edge,
} from "./atlasModel.ts";

import { type History, saveMap, recallMap } from "./atlasState.ts";
const glyphs = {
  team: UsersRoundIcon,
  method: LayersIcon,
  case: BriefcaseBusinessIcon,
  agent: BotIcon,
  task: CheckSquareIcon,
  artifact: FileIcon,
  desktop: MonitorIcon,
};
const palette = {
  team: "text-violet-600 dark:text-violet-300",
  method: "text-sky-600 dark:text-sky-300",
  case: "text-teal-600 dark:text-teal-300",
  agent: "text-orange-600 dark:text-orange-300",
  task: "text-indigo-600 dark:text-indigo-300",
  artifact: "text-amber-700 dark:text-amber-300",
  desktop: "text-emerald-600 dark:text-emerald-300",
};
function Avatar({ node, big = false }: { node: AtlasNode; big?: boolean }) {
  if (node.kind === "agent")
    return (
      <BotAvatar
        id={node.bot.agent.id}
        appearance={node.bot.appearance}
        state={node.lane === "running" ? "working" : "idle"}
        size={big ? 46 : 22}
      />
    );
  const Icon = glyphs[node.kind];
  return (
    <span
      className={`grid shrink-0 place-items-center rounded-xl bg-current/[0.075] ${palette[node.kind]} ${big ? "size-12" : "size-7 rounded-lg"}`}
    >
      <Icon strokeWidth={1.6} className={big ? "size-6" : "size-4"} />
    </span>
  );
}

type Relation = Edge | "jump";

export default function Atlas({ stateKey, model }: { stateKey: string; model: MonitorModel }) {
  const gt = useGT(),
    lanes = useLanes(),
    navigate = useNavigate();
  const { directory: d, owned, active, activeTeams, activeMethods } = model;
  const { environmentId, projectId, data, bots } = d;
  const place = { environmentId, projectId };
  const screens = useDeskIndex(environmentId, true);
  const { artifacts } = useArtifacts([environmentId]);
  const docs = artifacts.filter(
    (a) => a.environmentId === environmentId && a.projectId === projectId && !a.archivedAt,
  );
  const files = useOpenArtifact();
  const graph = buildAtlas({
    data,
    bots,
    active,
    activeTeams,
    activeMethods,
    owned,
    docs,
    screens: screens ?? [],
  });
  const { buckets, nodes } = graph;
  const roots = routeRoots(d.rows, nodes);
  const [history, remember] = useState<History>(
    () =>
      recallMap(stateKey) ?? {
        trail: [],
        routes: true,
        level: buckets.get("team")?.length
          ? "team"
          : buckets.get("method")?.length
            ? "method"
            : "agent",
      },
  );
  const query = d.search.trim().toLocaleLowerCase();
  const [selectedQuery, lock] = useWorkChoice("atlas:query", "");
  const [pages, changePage] = useWorkChoice<{ key: string; offset: number }>("atlas:pages", {
    key: "",
    offset: 0,
  });
  const pageKey = query || "part:" + history.level;
  const offset = pages.key === pageKey ? pages.offset : 0;
  const skip = (n: number) => changePage({ key: pageKey, offset: n });
  const entry = useRef<EntryPoint | null>(null);
  const takeEntry = () => {
    const from = entry.current;
    entry.current = null;
    return from;
  };
  const save = (h: History) => {
    remember(h);
    saveMap(stateKey, h);
  };
  const trail = history.trail.flatMap((k) => nodes.get(k) ?? []);
  const current = query && query !== selectedQuery ? undefined : trail.at(-1);
  const nearby = current ? surrounds(graph, current) : undefined;
  const focus = (id: string) => {
    lock(query);
    const chain = current ? trail.map((x) => x.id) : [];
    const i = chain.indexOf(id);
    save({ ...history, trail: i >= 0 ? chain.slice(0, i + 1) : [...chain.slice(-19), id] });
  };
  const home = () => {
    if (!current) d.clearSearch();
    save({ ...history, trail: [] });
  };
  const back = () => {
    const rect = document
      .querySelector<HTMLElement>("[data-atlas-centre]")
      ?.getBoundingClientRect();
    if (current && rect)
      entry.current = {
        key: current.id,
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
        keyboard: true,
      };
    save({ ...history, trail: trail.slice(0, -1).map((x) => x.id) });
  };
  const labels: Record<Level, string> = {
    agent: gt`Agents`,
    method: gt`Workspaces`,
    task: gt`Tasks`,
    case: gt`Cases`,
    team: gt`Teams`,
    artifact: gt`Artifacts`,
    desktop: gt`Desktops`,
  };
  const singular: Record<Level, string> = {
    agent: gt`Agent`,
    method: gt({ context: "An Aleph business process with stages and agents" })`Workspace`,
    task: gt`Task`,
    case: gt`Case`,
    team: gt`Team`,
    artifact: gt`Artifact`,
    desktop: gt`Desktop`,
  };
  const branchLabels: Record<Level, readonly [string, string]> = {
    agent: [gt`Participates in`, gt`Work and tools`],
    team: [gt`Connected from`, gt`Members and work`],
    method: [gt`Related work`, gt`Inside this workspace`],
    case: [gt`Sources and workspace`, gt`Used by`],
    task: [gt`Who and where`, gt`Outputs and tools`],
    artifact: [gt`Sources`, gt`Leads to`],
    desktop: [gt`On this desktop`, gt`Leads to`],
  };
  const captions: Record<Relation, string> = {
    member: gt`Team member`,
    assigned: gt`Assignment`,
    nested: gt`Nested workspace`,
    case: gt`Case`,
    task: gt`Task`,
    output: gt`Source link`,
    input: gt`Source material`,
    desktop: gt`Desktop`,
    related: gt`Shared agent`,
    process: gt({ context: "An Aleph business process with stages and agents" })`Workspace`,
    jump: "",
  };
  const action: Record<Level, string> = {
    agent: gt`Chat`,
    method: gt`Dashboard`,
    task: gt`Open task`,
    case: gt`Open case`,
    team: gt`Open team`,
    artifact: gt`Open artifact`,
    desktop: gt`Open desktop`,
  };
  const sub = (n: AtlasNode) => {
    switch (n.kind) {
      case "team":
        if (n.crew) return n.crew.roster.purpose;
        return n.team.inputHold
          ? gt`Sources changed` + " · " + n.team.brief.goal
          : n.team.brief.goal;
      case "case":
        return [
          n.record.inputNotice && gt`Sources changed`,
          n.record.method.name + " · v" + n.record.method.version,
          n.record.stepLabel,
        ]
          .filter(Boolean)
          .join(" / ");
      case "agent":
        return (
          owned.get(n.bot.agent.id)?.[0]?.title ||
          n.bot.agent.config.role ||
          n.bot.agent.config.modelSelection.model
        );
      case "method":
        return n.method.steps
          .map((s) => (s.kind === "stage" ? s.name : nodes.get("method:" + s.id)?.name))
          .filter(Boolean)
          .join(" → ");
      case "task":
        return n.lane ? lanes[n.lane].title : gt`Task`;
      case "artifact":
        return n.doc.lastChange.summary || "v" + n.doc.currentVersion;
      case "desktop":
        return n.desktop.worker ? nodes.get("task:" + n.desktop.worker.taskId)?.name : undefined;
    }
  };
  const asRow = (n: Extract<AtlasNode, { kind: "task" }>) => ({
    key: n.id,
    title: n.name,
    task: n.task,
    lane: n.lane ?? "waiting",
    stamp: n.task.updatedAt,
    target: { kind: "task" as const, task: n.task },
  });
  const open = (n: AtlasNode) => {
    switch (n.kind) {
      case "agent":
        d.chat(n.bot);
        break;
      case "case":
        d.workspace({ kind: "case", id: n.record.id });
        break;
      case "team":
        if (n.crew) d.roster(n.crew.roster.id);
        else d.team(n.team.id);
        break;
      case "method":
        d.workspace({ kind: "dashboard", id: n.method.id });
        break;
      case "desktop":
        void navigate({
          to: "/work",
          search: {
            environment: environmentId,
            deskProject: projectId,
            view: "screens",
            desktop: n.desktop.id,
          },
        } as never);
        break;
      case "task":
        d.open(asRow(n));
        break;
      case "artifact":
        files.open({ id: n.doc.id, environmentId, version: null });
        break;
    }
  };
  const parcel = (n: AtlasNode): Parcel | undefined => {
    if (n.kind === "agent" && n.bot.agent.enabled && !n.bot.agent.archivedAt)
      return agentParcel(environmentId, n.bot);
    if (n.kind === "artifact") return documentParcel(n.doc);
    if (n.kind === "task") return { ...place, kind: "task", task: n.task };
    if (n.kind === "method") return { ...place, kind: "method", method: n.method };
  };
  const tile = (n: AtlasNode, relation: Relation, description?: string) => {
    const hand = parcel(n);
    const title =
      (n.kind === "case" && n.record.inputNotice) || (n.kind === "team" && n.team?.inputHold)
        ? gt`Sources changed`
        : n.lane
          ? lanes[n.lane].title
          : singular[n.kind];
    const preview =
      n.kind === "case"
        ? quickLook({
            kind: "task",
            row: d.rows.find((r) => r.key === n.id) ?? {
              key: n.id,
              title: n.name,
              process: n.record,
              step: n.record.stepLabel,
              stamp: n.record.updatedAt,
              lane: n.lane ?? "waiting",
              target: { kind: "case", id: n.record.id },
            },
            open: () => open(n),
          })
        : n.kind === "task"
          ? quickLook({ kind: "task", row: asRow(n), open: () => open(n) })
          : n.kind === "agent"
            ? quickLook({
                kind: "agent",
                bot: n.bot,
                work: owned.get(n.bot.agent.id) ?? [],
                open: () => open(n),
              })
            : undefined;
    return (
      <div key={n.id} className="relative min-w-0 rounded-xl" {...(hand ? targetProps(hand) : {})}>
        <SharedTooltipTrigger
          label={[n.name, description, title].filter(Boolean).join(" · ")}
          render={
            <button
              data-atlas-key={n.id}

              className="group relative flex h-[68px] w-full min-w-0 cursor-pointer select-none items-center gap-2 rounded-xl bg-background px-3 text-start shadow-xs ring-1 ring-border/90 transition-[box-shadow,translate] hover:shadow-md hover:ring-foreground/30 motion-safe:hover:-translate-y-0.5"
              aria-label={[
                singular[n.kind],
                n.name,
                description ?? captions[relation],
                n.lane && title,
              ]
                .filter(Boolean)
                .join(" · ")}
              {...preview}
              {...(hand && hand.kind !== "method" ? sourceProps(hand) : {})}
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                entry.current = {
                  key: n.id,
                  x: rect.left + rect.width / 2,
                  y: rect.top + rect.height / 2,
                  keyboard: event.detail === 0,
                };
                focus(n.id);
              }}
            >
              <Avatar node={n} />
              <span className="min-w-0 flex-1">
                <span
                  dir="auto"
                  className="line-clamp-2 text-[13px] leading-4 font-medium wrap-anywhere"
                >
                  {n.name}
                </span>
                <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  {n.lane && (
                    <span className={"size-1.5 shrink-0 rounded-full " + lanes[n.lane].dot} />
                  )}
                  <span className="truncate">
                    {description ??
                      (relation === "related" || relation === "nested"
                        ? captions[relation]
                        : title)}
                  </span>
                </span>
              </span>
              <ChevronRightIcon className="absolute end-0 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground opacity-0 transition-all group-hover:opacity-100" />
            </button>
          }
        />
      </div>
    );
  };
  const selected = current && parcel(current);
  const results = query
    ? orders.flatMap((k) =>
        buckets.get(k)!.filter((n) => n.name.toLocaleLowerCase().includes(query)),
      )
    : buckets.get(history.level)!;
  const start = offset < results.length ? offset : 0;
  const choose = (level: Level) => {
    d.clearSearch();
    skip(0);
    save({ trail: [], level });
  };
  const routes = !!history.routes && !query && !current && roots.length > 0;
  const scene = current?.id ?? (query ? "query" : routes ? "routes" : "items:" + history.level);
  const tags = orders.map((l) => {
    const Icon = glyphs[l];
    return (
      <Button
        key={l}
        size="xs"
        variant={!routes && !query && !current && history.level === l ? "secondary" : "ghost"}
        onClick={() => choose(l)}
        aria-pressed={!routes && !query && !current && history.level === l}
      >
        <Icon />
        {labels[l]}{" "}
        <span className="text-[11px] text-muted-foreground tabular-nums">
          {l === "desktop" && !screens ? "…" : buckets.get(l)!.length}
        </span>
      </Button>
    );
  });
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 px-4 pb-4">
      <nav className="aleph-scroll flex shrink-0 items-center gap-1 overflow-x-auto pb-0.5">
        {roots.length > 0 && (
          <Button
            size="xs"
            variant={routes ? "secondary" : "ghost"}
            aria-pressed={routes}
            onClick={() => {
              d.clearSearch();
              save({ trail: [], routes: true, level: history.level });
            }}
          >
            <WaypointsIcon />
            {gt`Overview`}
          </Button>
        )}
        {tags}
      </nav>
      {(current || query) && (
        <div className="flex min-h-8 shrink-0 items-center gap-1 overflow-x-auto text-xs">
          {current && (
            <Button size="icon-xs" variant="ghost" aria-label={gt`Back`} onClick={back}>
              <ArrowLeftIcon />
            </Button>
          )}
          <Button size="icon-xs" variant="ghost" aria-label={gt`Overview`} onClick={home}>
            <HomeIcon />
          </Button>
          {(current ? trail.slice(-4) : []).map((n) => (
            <div key={n.id} className="flex min-w-0 shrink-0 items-center gap-1">
              <ChevronRightIcon className="size-3 text-muted-foreground" />
              <button
                className="max-w-40 truncate rounded px-1.5 py-1 hover:bg-muted"
                aria-current={current === n ? "page" : undefined}
                onClick={() => focus(n.id)}
              >
                {n.name}
              </button>
            </div>
          ))}
          {current && query && (
            <button
              className="ms-auto shrink-0 text-muted-foreground hover:text-foreground"
              onClick={home}
            >
              {gt`Search results`} · {results.length}
            </button>
          )}
        </div>
      )}
      <AtlasCanvas key={scene} scene={scene} takeEntry={takeEntry} {...(current ? { back } : {})}>
        {routes ? (
          <AtlasRoutes roots={roots} nodes={nodes} render={tile} />
        ) : !current || !nearby ? (
          <div className="mx-auto max-w-[920px]">
            <div className="mb-5 text-center">
              <WaypointsIcon strokeWidth={1.5} className="mx-auto size-6 text-muted-foreground" />
              <h3 className="mt-2 text-lg font-semibold tracking-tight">
                {query ? gt`Search results` : labels[history.level]}
              </h3>
              <p className="mt-1 text-xs text-muted-foreground">{gt`Select an item to see what it connects to. Drag the background to pan.`}</p>
            </div>
            <div className="grid grid-cols-1 gap-3 @min-[450px]:grid-cols-2 @min-[760px]:grid-cols-3">
              {results.slice(start, start + 12).map((n) => tile(n, "jump"))}
            </div>
            {!results.length && (
              <p className="mt-6 text-center text-sm text-muted-foreground">
                {history.level === "desktop" && screens === null
                  ? gt`Desktop list is unavailable.`
                  : gt`Nothing found`}
              </p>
            )}
            {results.length > 12 && (
              <div className="mt-4 flex items-center justify-center gap-2 text-xs">
                <Button
                  size="xs"
                  variant="outline"
                  disabled={!start}
                  onClick={() => skip(start - 12)}
                >{gt`Previous`}</Button>
                {start + 1}–{Math.min(results.length, start + 12)} / {results.length}
                <Button
                  size="xs"
                  variant="outline"
                  disabled={start + 12 >= results.length}
                  onClick={() => skip(start + 12)}
                >{gt`Next`}</Button>
              </div>
            )}
          </div>
        ) : (
          <AtlasConnections
            centre={current}
            nearby={nearby}
            nodes={nodes}
            render={tile}
            labels={branchLabels[current.kind]}
            levels={labels}
            captions={captions}
          >
            <article
              data-atlas-centre=""
              data-atlas-key={current.id}
              tabIndex={-1}
              aria-live="polite"
              {...(selected ? targetProps(selected) : {})}
              className="relative z-10 order-first mx-auto flex w-full max-w-[430px] flex-col items-center rounded-2xl bg-background p-4 text-center shadow-[0_8px_40px_-12px_rgba(0,0,0,.14)] ring-1 ring-foreground/15 @min-[680px]:order-none"
            >
              {current.kind === "desktop" ? (
                <div className="mb-1 aspect-video w-full overflow-hidden rounded-lg">
                  <DesktopFeed
                    key={current.desktop.id}
                    display={current.desktop}
                    environmentId={environmentId}
                  />
                </div>
              ) : (
                <Avatar node={current} big />
              )}
              <div className="mt-3 flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                {singular[current.kind]}
                {current.lane && (
                  <>
                    <span className={"size-1.5 rounded-full " + lanes[current.lane].dot} />
                    {lanes[current.lane].title}
                  </>
                )}
              </div>
              <h3 className="aleph-scroll mt-1 max-h-32 max-w-full overflow-auto text-base font-semibold leading-snug tracking-tight wrap-anywhere">
                {current.name}
              </h3>
              <p className="mt-1 line-clamp-3 max-w-full text-xs leading-5 text-muted-foreground wrap-anywhere">
                {sub(current)}
              </p>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-1">
                <Button size="sm" onClick={() => open(current)}>
                  {current.kind === "case" && current.record.inputNotice
                    ? gt`Review sources`
                    : action[current.kind]}
                  <ArrowUpRightIcon />
                </Button>
                {current.kind === "desktop" && <PinButton {...place} display={current.desktop} />}
                {selected && (
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={gt`Hand off`}
                    onClick={() => deliver(selected)}
                  >
                    <ArrowRightLeftIcon />
                  </Button>
                )}
              </div>
            </article>
          </AtlasConnections>
        )}
      </AtlasCanvas>
    </div>
  );
}
