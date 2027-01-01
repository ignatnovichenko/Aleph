import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  BotIcon,
  BriefcaseBusinessIcon,
  CheckSquareIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  FileIcon,
  HomeIcon,
  LayersIcon,
  MinusIcon,
  MonitorIcon,
  PlusIcon,
  ScanIcon,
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
import { buildAtlas, orders, surrounds, type AtlasNode, type Level } from "./atlasModel.ts";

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

const pageSize = 5;
type Neighbors = ReturnType<typeof surrounds>["left"];
type Relation = Neighbors[number]["relation"] | "jump";
function Branch({
  links,
  side,
  render,
  caption,
  empty,
}: {
  links: Neighbors;
  side: "left" | "right";
  render: (n: AtlasNode, relation: Relation) => ReactNode;
  caption: string;
  empty: string;
}) {
  const gt = useGT();
  const [start, skip] = useState(0);
  const [type, focus] = useState<Level>();
  const kinds = new Set(links.map((l) => l.item.kind));
  const available = type && kinds.has(type) ? links.filter((l) => l.item.kind === type) : links;
  const offset = Math.min(
    start,
    Math.max(0, Math.floor((available.length - 1) / pageSize) * pageSize),
  );
  const slice = available.slice(offset, offset + pageSize);
  const [hot, set] = useState<string>();
  if (!links.length)
    return (
      <p className="self-center text-center text-xs text-muted-foreground max-[600px]:hidden">
        {empty}
      </p>
    );
  return (
    <div className="relative flex w-full flex-col gap-1">
      <div className="flex min-h-7 items-center gap-1 text-[11px] text-muted-foreground">
        <span className="me-auto truncate">
          {caption} · {available.length}
        </span>
        {kinds.size > 1 && (
          <select
            aria-label={caption}
            className="max-w-[52%] rounded border-none bg-background text-[11px]"
            value={type && kinds.has(type) ? type : ""}
            onChange={(e) => {
              focus((e.target.value as Level) || undefined);
              skip(0);
            }}
          >
            <option value="">{gt`All`}</option>
            {Array.from(kinds, (k) => (
              <option key={k} value={k}>
                {k === "agent"
                  ? gt`Agents`
                  : k === "team"
                    ? gt`Teams`
                    : k === "method"
                      ? gt`Workspaces`
                      : k === "case"
                        ? gt`Cases`
                        : k === "desktop"
                          ? gt`Desktops`
                          : k === "task"
                            ? gt`Tasks`
                            : gt`Artifacts`}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="relative space-y-2.5">
        <div
          className={`pointer-events-none absolute top-0 bottom-0 hidden w-[39%] @min-[680px]:block ${side === "left" ? "left-full" : "right-full -scale-x-100"}`}
        >
          <svg
            aria-hidden
            className="absolute inset-0 size-full overflow-visible"
            preserveAspectRatio="none"
            viewBox="0 0 100 100"
          >
            {slice.map(({ item, relation }, idx) => {
              const y = ((idx * 70 + 30) * 100) / (slice.length * 70 - 10);
              return (
                <path
                  key={item.id}
                  d={`M-1 ${y} C 50 ${y} 48 50 101 50`}
                  vectorEffect="non-scaling-stroke"
                  fill="none"
                  stroke="currentColor"
                  strokeDasharray={relation === "related" ? "3 4" : undefined}
                  strokeWidth={hot === item.id ? 2 : 1.2}
                  className={hot === item.id ? "text-sky-500" : "text-foreground/20"}
                />
              );
            })}
          </svg>
        </div>
        {slice.map(({ item, relation }) => (
          <div
            key={item.id}
            onPointerEnter={() => set(item.id)}
            onPointerLeave={() => set(undefined)}
          >
            {render(item, relation)}
          </div>
        ))}
      </div>
      <div className="flex min-h-7 items-center justify-center gap-1 text-[11px] text-muted-foreground">
        {available.length > pageSize && (
          <>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={gt`Previous` + " · " + caption}
              disabled={!offset}
              onClick={() => skip(offset - pageSize)}
            >
              <ChevronUpIcon />
            </Button>
            {offset + 1}–{offset + slice.length} / {available.length}
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={gt`Next` + " · " + caption}
              disabled={offset + pageSize >= available.length}
              onClick={() => skip(offset + pageSize)}
            >
              <ChevronDownIcon />
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

function Magnifier({ children }: { children: ReactNode }) {
  const gt = useGT();
  const plane = useRef<HTMLDivElement>(null),
    viewport = useRef<HTMLDivElement>(null);
  const [zoom, set] = useState(100);
  const [pan, place] = useState({ x: 0, y: 0 });
  const origin = useRef<{ id: number; x: number; y: number }>(null);
  const scale = useCallback(
    (delta: number) => set((z) => Math.max(65, Math.min(170, z + delta))),
    [],
  );
  const reset = () => {
    viewport.current?.scrollTo(0, 0);
    set(100);
    place({ x: 0, y: 0 });
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A native non-passive wheel listener keeps pinch gestures inside the graph, never on the window.
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.deltaY) {
        e.preventDefault();
        scale(e.deltaY < 0 ? 5 : -5);
      }
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [scale]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Animate real focus changes, leave live data refreshes and reduced motion alone.
  useEffect(() => {
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const anim = plane.current?.animate(
        [
          { opacity: 0.36, scale: "0.95" },
          { opacity: 1, scale: "1" },
        ],
        { duration: 245, easing: "cubic-bezier(.2,.8,.2,1)" },
      );
      return () => anim?.cancel();
    }
  }, []);
  return (
    <div className="relative isolate flex min-h-0 flex-1 flex-col">
      <div
        ref={viewport}
        role="group"
        aria-label={gt`Work map`}
        tabIndex={0}
        className="@container flex min-h-0 flex-1 cursor-grab flex-col overflow-auto scrollbar-gutter-both rounded-2xl bg-foreground/[0.018] ring-1 ring-border/55 active:cursor-grabbing"
        style={{
          backgroundImage:
            "radial-gradient(circle, color-mix(in srgb, currentColor 11%, transparent) 0.7px, transparent .85px)",
          backgroundSize: "19px 19px",
          backgroundPosition: pan.x + "px " + pan.y + "px",
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "+" || e.key === "=") scale(10);
          else if (e.key === "-") scale(-10);
          else if (e.key === "0") reset();
          else if (e.key.startsWith("Arrow"))
            place(({ x, y }) => ({
              x: x + (e.key === "ArrowLeft" ? 25 : e.key === "ArrowRight" ? -25 : 0),
              y: y + (e.key === "ArrowUp" ? 25 : e.key === "ArrowDown" ? -25 : 0),
            }));
          else return;
          e.preventDefault();
        }}
        onPointerDown={(e) => {
          if (
            e.pointerType !== "mouse" ||
            e.button !== 0 ||
            (e.target as HTMLElement).closest("button,select,input,a,[draggable=true]")
          )
            return;
          origin.current = { id: e.pointerId, x: e.clientX - pan.x, y: e.clientY - pan.y };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const start = origin.current;
          if (start?.id !== e.pointerId) return;
          place({ x: e.clientX - start.x, y: e.clientY - start.y });
        }}
        onLostPointerCapture={() => {
          origin.current = null;
        }}
      >
        <div
          ref={plane}
          className="m-auto w-full max-w-[1210px] px-4 py-10 pb-16 @min-[680px]:px-6"
          style={{ transform: `translate(${pan.x}px,${pan.y}px) scale(${zoom / 100})` }}
        >
          {children}
        </div>
      </div>
      <div className="absolute bottom-3 start-1/2 flex -translate-x-1/2 items-center gap-0.5 rounded-full bg-background/95 p-1 text-[11px] tabular-nums shadow-sm ring-1 ring-border backdrop-blur-md">
        <Button
          variant="ghost"
          size="icon-xs"
          className="rounded-full"
          aria-label={gt`Zoom out`}
          onClick={() => scale(-10)}
          disabled={zoom <= 65}
        >
          <MinusIcon />
        </Button>
        <button className="w-12" aria-label={gt`Reset zoom` + " · " + zoom + "%"} onClick={reset}>
          {zoom}%
        </button>
        <Button
          variant="ghost"
          size="icon-xs"
          className="rounded-full"
          aria-label={gt`Zoom in`}
          onClick={() => scale(10)}
          disabled={zoom >= 170}
        >
          <PlusIcon />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          className="rounded-full"
          title={gt`Recenter`}
          aria-label={gt`Recenter`}
          onClick={reset}
        >
          <ScanIcon />
        </Button>
      </div>
    </div>
  );
}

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
  const [history, remember] = useState<History>(
    () =>
      recallMap(stateKey) ?? {
        trail: [],
        level: buckets.get("team")?.length
          ? "team"
          : buckets.get("method")?.length
            ? "method"
            : "agent",
      },
  );
  const query = d.search.trim().toLocaleLowerCase();
  const [selectedQuery, lock] = useState("");
  const [offset, skip] = useState(0);
  const save = (h: History) => {
    remember(h);
    saveMap(stateKey, h);
    skip(0);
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
  const home = () => save({ ...history, trail: [] });
  const back = () => save({ ...history, trail: trail.slice(0, -1).map((x) => x.id) });
  const labels: Record<Level, string> = {
    agent: gt`Agents`,
    method: gt`Workspaces`,
    task: gt`Tasks`,
    case: gt`Cases`,
    team: gt`Directions`,
    artifact: gt`Artifacts`,
    desktop: gt`Desktops`,
  };
  const singular: Record<Level, string> = {
    agent: gt`Agent`,
    method: gt`Workspace`,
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
    case: [gt`Related work`, gt`People and tasks`],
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
    desktop: gt`Desktop`,
    related: gt`Shared agent`,
    process: gt`Workspace`,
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
        return n.team.brief.goal;
      case "case":
        return [n.record.method.name + " · v" + n.record.method.version, n.record.stepLabel]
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
        d.team(n.team.id);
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
  const tile = (n: AtlasNode, relation: Relation) => {
    const hand = parcel(n);
    const title = n.lane ? lanes[n.lane].title : singular[n.kind];
    const preview =
      n.kind === "task"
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
        <button
          className="group relative flex h-[60px] w-full min-w-0 cursor-pointer select-none items-center gap-2 rounded-xl bg-background px-3 text-start shadow-xs ring-1 ring-border/90 transition-[box-shadow,translate] hover:shadow-md hover:ring-foreground/30 motion-safe:hover:-translate-y-0.5"
          aria-label={[singular[n.kind], n.name, captions[relation], n.lane && title]
            .filter(Boolean)
            .join(" · ")}
          {...preview}
          {...(hand && hand.kind !== "method" ? sourceProps(hand) : {})}
          onClick={() => focus(n.id)}
        >
          <Avatar node={n} />
          <span className="min-w-0 flex-1">
            <span dir="auto" className="block truncate text-[13px] font-medium">
              {n.name}
            </span>
            <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
              {n.lane && <span className={"size-1.5 shrink-0 rounded-full " + lanes[n.lane].dot} />}
              <span className="truncate">
                {relation === "related" || relation === "nested" ? captions[relation] : title}
              </span>
            </span>
          </span>
          <ChevronRightIcon className="absolute end-0 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground opacity-0 transition-all group-hover:opacity-100" />
        </button>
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
    save({ trail: [], level });
  };
  const tags = orders.map((l) => {
    const Icon = glyphs[l];
    return (
      <Button
        key={l}
        size="xs"
        variant={!query && !current && history.level === l ? "secondary" : "ghost"}
        onClick={() => choose(l)}
        aria-pressed={!query && !current && history.level === l}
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
      <nav className="flex shrink-0 flex-wrap items-center gap-1">{tags}</nav>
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
      <Magnifier key={current?.id ?? (query ? "query" : history.level)}>
        {!current || !nearby ? (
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
          <div
            key={current.id}
            className="grid grid-cols-1 items-center gap-y-3 @min-[680px]:grid-cols-[29%_27%_29%] @min-[680px]:justify-between"
          >
            <Branch
              links={nearby.left}
              render={tile}
              side="left"
              caption={branchLabels[current.kind][0]}
              empty={gt`No incoming links`}
            />
            <article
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
              <h3 className="mt-1 line-clamp-3 max-w-full text-base font-semibold leading-snug tracking-tight wrap-anywhere">
                {current.name}
              </h3>
              <p className="mt-1 line-clamp-3 max-w-full text-xs leading-5 text-muted-foreground wrap-anywhere">
                {sub(current)}
              </p>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-1">
                <Button size="sm" onClick={() => open(current)}>
                  {action[current.kind]}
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
            <Branch
              links={nearby.right}
              render={tile}
              side="right"
              caption={branchLabels[current.kind][1]}
              empty={gt`No outgoing links`}
            />
          </div>
        )}
      </Magnifier>
    </div>
  );
}
