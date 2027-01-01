import { alephLens } from "../../../../apps/web/src/alephOptics.ts";
import { useMemo, useState, type KeyboardEvent } from "react";
import { useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  BotIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FileDiffIcon,
  LayersIcon,
  MessageSquareIcon,
  UsersRoundIcon,
  XIcon,
  ListFilterIcon,
} from "lucide-react";
import type { Bot } from "@t3tools/tasks-contracts/v1";
import { SharedTooltipTrigger } from "../../../../apps/web/src/components/ui/shared-tooltip.tsx";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { BotAvatar } from "../bots/botData.tsx";
import { quickLook } from "./QuickLook.tsx";
import { type Row, type Lane, matches, rosterOrigin, sourceNotice } from "./workCenterModel.ts";
import { useWorkChoice, useWorkScroll } from "./WorkPosition.tsx";
import { ShortDate, StatusMark, useLanes } from "./WorkBoard.tsx";
import type { MonitorModel } from "./WorkMonitor.tsx";

type Bucket = { id: string; name: string; kind: "workspace" | "team" | "other" };
type Cell = {
  bucket: Bucket;
  bot: Bot;
  tasks: Map<string, Row>;
  stages: string[];
  assigned: boolean;
  discovery: boolean;
};
type Band = { bot: Bot; cells: Map<string, Cell> };
type Point = { agent: string; bucket: string };
const laneOrder = ["running", "blocked", "review", "waiting"] as const;
const tints = {
  running: "bg-teal-500 dark:bg-teal-300",
  waiting: "bg-muted-foreground/50",
  blocked: "bg-orange-600 dark:bg-orange-300",
  review: "bg-blue-500 dark:bg-blue-300",
};
const tint = (lane: Lane) => (lane === "done" ? "bg-transparent" : tints[lane]);
const byLane = (a: Row, b: Row) =>
  Number(!!sourceNotice(b)) - Number(!!sourceNotice(a)) ||
  Number(b.lane === "blocked") - Number(a.lane === "blocked") ||
  b.stamp.localeCompare(a.stamp);
const pointOf = (cell: Cell) => ({ agent: cell.bot.agent.id, bucket: cell.bucket.id });
const isPoint = (p: Point | undefined, cell: Cell) =>
  cell.bot.agent.id === p?.agent && cell.bucket.id === p.bucket;

// Build a sparse set of actual intersections. Never allocate agents ×
// workspaces. Joint work is indexed once per participant and business case.
function crossings({ directory, owned, teams, membership }: MonitorModel, other: string) {
  const people = new Map<string, Band>();
  const buckets = new Map<string, Bucket>();
  const add = (bot: Bot, bucket: Bucket) => {
    const line = people.get(bot.agent.id) ?? { bot, cells: new Map<string, Cell>() };
    const cell: Cell = line.cells.get(bucket.id) ?? {
      bot,
      bucket,
      tasks: new Map(),
      stages: [],
      assigned: false,
      discovery: false,
    };
    buckets.set(bucket.id, bucket);
    line.cells.set(bucket.id, cell);
    people.set(bot.agent.id, line);
    return cell;
  };
  const labels = new Map<string, Bucket>();
  for (const method of directory.data.workspace?.methods ?? [])
    labels.set("w:" + method.id, { id: "w:" + method.id, name: method.name, kind: "workspace" });
  for (const team of teams) {
    if (!team.brief.team) continue;
    labels.set("t:" + team.id, { id: "t:" + team.id, name: team.brief.team.name, kind: "team" });
  }
  const rosters = directory.data.personnel?.crews ?? [];
  for (const { roster } of rosters) {
    labels.set("r:" + roster.id, { id: "r:" + roster.id, name: roster.name, kind: "team" });
  }
  const bucketFor = (row: Row): Bucket => {
    const saved = rosterOrigin(row.task, row.duty);
    if (saved && labels.has("r:" + saved.id)) return labels.get("r:" + saved.id)!;
    const method = row.process?.method.id ?? row.discussion?.methodId;
    if (method && labels.has("w:" + method)) return labels.get("w:" + method)!;
    if (row.team && labels.has("t:" + row.team.id)) return labels.get("t:" + row.team.id)!;
    return { id: "direct", name: other, kind: "other" };
  };
  const bots = new Map<string, Bot>(directory.bots.map((bot) => [bot.agent.id, bot]));
  for (const bot of directory.bots) {
    people.set(bot.agent.id, { bot, cells: new Map() });
    for (const [id, role] of membership.get(bot.agent.id) ?? []) {
      const bucket = labels.get("w:" + id);
      if (!bucket) continue;
      const cell = add(bot, bucket);
      cell.stages = role.stages;
      cell.assigned = role.stages.length > 0;
      cell.discovery = role.discovery;
    }
  }
  for (const team of teams) {
    const members = team.brief.team;
    const bucket = labels.get("t:" + team.id);
    if (!members || !bucket) continue;
    for (const id of [members.leadId, ...members.members.map((m) => m.agentId)]) {
      const bot = bots.get(id);
      if (bot) add(bot, bucket).assigned = true;
    }
  }
  for (const { roster, archived } of rosters) {
    if (archived) continue;
    const bucket = labels.get("r:" + roster.id)!;
    for (const seat of roster.members) {
      const bot = bots.get(seat.worker.id);
      if (!bot) continue;
      const cell = add(bot, bucket);
      cell.assigned = true;
      cell.stages = [seat.responsibility];
    }
  }
  for (const row of [...directory.urgent, ...directory.rows]) {
    if (row.lane === "done" || !row.bot) continue;
    add(row.bot, bucketFor(row)).tasks.set(row.key, row);
  }
  for (const [id, rows] of owned) {
    const bot = bots.get(id);
    if (!bot) continue;
    for (const row of rows) {
      const cell = add(bot, bucketFor(row));
      // A late worker can still be active while publication is blocked.
      // Keep the hold in the detail even if the worker has another status.
      cell.tasks.set(row.key, row);
    }
  }
  return { people, buckets };
}
function include(cell: Cell, query: string, only: boolean) {
  if (only && !cell.tasks.size) return false;
  return (
    !query ||
    [cell.bot.agent.name, cell.bucket.name, ...cell.stages].some((s) =>
      s.toLocaleLowerCase().includes(query),
    ) ||
    [...cell.tasks.values()].some((t) => matches(t, query))
  );
}
function slice<T>(items: readonly T[], offset: number, amount: number) {
  const first = Math.max(0, Math.min(offset, (Math.ceil(items.length / amount) - 1) * amount));
  return { first, items: items.slice(first, first + amount) };
}
function Pager({
  offset,
  total,
  amount,
  set,
  label,
}: {
  offset: number;
  total: number;
  amount: number;
  set: (v: number) => void;
  label: string;
}) {
  const gt = useGT();
  if (total <= amount) return null;
  return (
    <div className="flex items-center gap-1.5 whitespace-nowrap text-xs tabular-nums text-muted-foreground">
      <span>{label}</span>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={gt`Previous` + " · " + label}
        disabled={!offset}
        onClick={() => set(offset - amount)}
      >
        <ChevronLeftIcon />
      </Button>
      {offset + 1}–{Math.min(offset + amount, total)} / {total}
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={gt`Next` + " · " + label}
        disabled={offset + amount >= total}
        onClick={() => set(offset + amount)}
      >
        <ChevronRightIcon />
      </Button>
    </div>
  );
}
function navigate(e: KeyboardEvent<HTMLTableElement>) {
  if (
    e.metaKey ||
    e.ctrlKey ||
    e.shiftKey ||
    e.altKey ||
    e.defaultPrevented ||
    !e.key.startsWith("Arrow")
  )
    return;
  const from = e.target;
  if (!(from instanceof HTMLElement) || !from.dataset.cell) return;
  const col = from.closest("td")?.cellIndex;
  const tr = from.closest("tr");
  if (!tr || col == null) return;
  const across = e.key === "ArrowLeft" || e.key === "ArrowRight";
  e.preventDefault();
  const inc = e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 1;
  for (let i = 1; i <= Math.max(e.currentTarget.rows.length, tr.cells.length); i++) {
    const row = across ? tr : e.currentTarget.rows[tr.rowIndex + inc * i];
    const next =
      row?.cells[across ? col + inc * i : col]?.querySelector<HTMLElement>("[data-cell]");
    if (next) {
      next.focus();
      return;
    }
  }
}
function Signals({ cell }: { cell: Cell }) {
  const gt = useGT();
  const lanes = useLanes();
  if (!cell.tasks.size)
    return (
      <span
        aria-hidden
        className="inline-flex max-w-full items-center gap-2 text-xs text-muted-foreground"
      >
        <span
          className={
            cell.assigned
              ? "size-2.5 shrink-0 rounded-full ring-1 ring-muted-foreground/50"
              : "size-2.5 shrink-0 rounded-full border border-dashed border-muted-foreground/60"
          }
        />
        <span className="hidden truncate @min-[200px]/cell:block">
          {cell.stages[0] ?? (cell.assigned ? gt`Assigned role` : gt`Can suggest this workspace`)}
        </span>
      </span>
    );
  const units = Array.from(cell.tasks.values());
  const first = units.reduce((a, b) => (byLane(a, b) < 0 ? a : b));
  const counts = laneOrder
    .map((lane) => ({ lane, count: units.filter((u) => u.lane === lane).length }))
    .filter((s) => s.count);
  return (
    <span
      aria-hidden
      className="flex w-full min-w-0 flex-col items-center justify-center gap-1.5 @min-[200px]/cell:items-start"
    >
      <span
        className="hidden max-w-full truncate text-left text-[13px] leading-5 font-medium @min-[200px]/cell:block"
        dir="auto"
      >
        {first.title}
      </span>
      <span className="flex max-w-full items-center gap-x-1.5 overflow-hidden text-xs text-muted-foreground">
        <span className="flex h-3 w-5 shrink-0 items-center justify-center gap-0.5 @min-[200px]/cell:w-3">
          {counts.map(({ lane, count }) => (
            <span
              key={lane}
              style={{ flex: count }}
              className={"h-2 max-w-2 rounded-full " + tint(lane)}
            />
          ))}
        </span>
        <span className="tabular-nums text-foreground @min-[200px]/cell:hidden">
          {cell.tasks.size}
        </span>
        <span className="hidden truncate @min-[200px]/cell:block">
          {sourceNotice(first) ? gt`Sources changed` : lanes[first.lane].title}
        </span>
        {units.length > 1 && (
          <span className="hidden shrink-0 tabular-nums @min-[200px]/cell:block">
            +{units.length - 1}
          </span>
        )}
        {sourceNotice(first) && (
          <FileDiffIcon className="size-3 shrink-0 text-amber-600 @min-[200px]/cell:hidden dark:text-orange-300" />
        )}
      </span>
    </span>
  );
}
const width = 8;
const height = 30;
export default function WorkLoad(model: MonitorModel) {
  const gt = useGT();
  const { directory: d } = model;
  const lanes = useLanes();
  const [picked, select] = useWorkChoice<Point | undefined>("load:selected", undefined);
  const [only, filter] = useWorkChoice("load:only", false);
  const [start, columns] = useWorkChoice("load:columns", 0);
  const [top, rows] = useWorkChoice("load:rows", 0);
  const [aim, point] = useState<Point>();
  const keep = useWorkScroll("monitor:load");
  const caption = gt`Direct work`;
  const { people, buckets } = useMemo(() => crossings(model, caption), [model, caption]);
  const query = d.search.toLocaleLowerCase().trim();
  const roster: Band[] = [];
  const busy = new Map<string, number>();
  const used = new Set<string>();
  const present = new Set<Lane>();
  let roles = false,
    suggestions = false;
  for (const band of people.values()) {
    const show = new Map<string, Cell>();
    for (const [id, cell] of band.cells) {
      if (!include(cell, query, only)) continue;
      show.set(id, cell);
      for (const row of cell.tasks.values()) present.add(row.lane);
      if (!cell.tasks.size) {
        if (cell.assigned) roles = true;
        else suggestions = true;
      }
      used.add(id);
      busy.set(id, (busy.get(id) ?? 0) + cell.tasks.size);
    }
    if (
      show.size ||
      (!only && !band.cells.size && band.bot.agent.name.toLocaleLowerCase().includes(query))
    )
      roster.push({ bot: band.bot, cells: show });
  }
  const selected = picked && people.get(picked.agent)?.cells.get(picked.bucket);
  const chosen = selected && include(selected, query, only) ? selected : undefined;
  const list = Array.from(buckets.values())
    .filter((b) => used.has(b.id))
    .sort(
      (a, b) => Number(!!busy.get(b.id)) - Number(!!busy.get(a.id)) || a.name.localeCompare(b.name),
    );
  roster.sort(
    (a, b) =>
      Number(model.active.has(b.bot.agent.id)) - Number(model.active.has(a.bot.agent.id)) ||
      Number(!a.cells.size) - Number(!b.cells.size) ||
      a.bot.agent.name.localeCompare(b.bot.agent.name),
  );
  const vertical = slice(roster, top, height);
  const horizontal = slice(list, start, width);
  const active = aim && people.get(aim.agent)?.cells.get(aim.bucket);
  const current = active && include(active, query, only) ? active : chosen;
  const heading = (b: Bucket) => {
    if (b.kind === "workspace") d.workspace({ kind: "method", id: b.id.slice(2) });
    if (b.kind === "team") {
      if (b.id.startsWith("r:")) d.roster(b.id.slice(2));
      else d.team(b.id.slice(2));
    }
  };
  const describe = (c: Cell) => {
    const labels = [c.bot.agent.name, c.bucket.name];
    if (!c.tasks.size) labels.push(c.assigned ? gt`Assigned role` : gt`Can suggest this workspace`);
    else
      for (const lane of laneOrder) {
        const count = Array.from(c.tasks.values()).filter((t) => t.lane === lane).length;
        if (count) labels.push(lanes[lane].title + " · " + count);
      }
    if (Array.from(c.tasks.values()).some((r) => sourceNotice(r))) labels.push(gt`Sources changed`);
    return labels.join(" / ");
  };

  const face = (b: Bot) => (
    <BotAvatar
      id={b.agent.id}
      appearance={b.appearance}
      state={model.active.has(b.agent.id) ? "working" : "idle"}
      size={21}
    />
  );
  const clear = () => {
    select(undefined);
    point(undefined);
  };
  return (
    <section
      className="aleph-reveal flex min-h-0 flex-1 flex-col gap-2 overflow-hidden px-4 pb-2 pt-1"
      aria-label={gt`Workload`}
    >
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 px-1 py-1 text-xs text-muted-foreground">
        <Button
          size="xs"
          variant={only ? "secondary" : "ghost"}
          onClick={() => {
            filter(!only);
            columns(0);
            rows(0);
          }}
          aria-pressed={only}
        >
          <ListFilterIcon />
          {gt`With open tasks`}
        </Button>
        <span className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {laneOrder
            .filter((l) => present.has(l))
            .map((l) => (
              <span className="flex items-center gap-1.5" key={l}>
                <span aria-hidden className={"inline-block size-2 rounded-full " + tint(l)} />
                {lanes[l].title}
              </span>
            ))}
          {roles && (
            <span className="flex items-center gap-1.5">
              <span aria-hidden className="size-2.5 rounded-full ring-1 ring-muted-foreground/50" />
              {gt`Assigned role`}
            </span>
          )}
          {suggestions && (
            <span className="flex items-center gap-1.5">
              <span
                aria-hidden
                className="size-2.5 rounded-full border border-dashed border-muted-foreground/60"
              />
              {gt`Can suggest this workspace`}
            </span>
          )}
        </span>
        <span className="ms-auto flex flex-wrap gap-2">
          <Pager
            offset={horizontal.first}
            amount={width}
            total={list.length}
            set={columns}
            label={gt`Columns`}
          />
          <Pager
            offset={vertical.first}
            amount={height}
            total={roster.length}
            set={rows}
            label={gt`Agents`}
          />
        </span>
      </header>
      {!roster.length || !list.length ? (
        <div className="m-auto flex max-w-sm flex-col items-center gap-3 p-5 text-center text-sm text-muted-foreground">
          <UsersRoundIcon className="size-6 opacity-60" />
          {query
            ? gt`No matching agents or workspaces`
            : only
              ? gt`No open work in this view`
              : gt`Assignments will appear here as soon as agents join a team or start work.`}
          {query ? (
            <Button variant="outline" size="sm" onClick={d.clearSearch}>{gt`Clear search`}</Button>
          ) : only ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => filter(false)}
            >{gt`Show roles`}</Button>
          ) : (
            <Button size="sm" variant="outline" onClick={() => d.navigate("agents")}>
              {gt`Agents`}
              <ArrowUpRightIcon />
            </Button>
          )}
        </div>
      ) : (
        <>
          <div
            className="aleph-scroll min-h-24 flex-1 overflow-auto scroll-pt-20 scroll-ps-44 rounded-2xl"
            ref={keep}
          >
            <table
              className="w-full table-fixed border-separate border-spacing-0 text-[13px]"
              style={{ minWidth: 160 + horizontal.items.length * 108 }}
              aria-label={gt`Agents and active work`}
              onKeyDown={navigate}
            >
              <thead>
                <tr className="text-start text-muted-foreground">
                  <th
                    scope="col"
                    className="sticky start-0 top-0 z-30 w-40 border-b bg-background px-2 py-2 text-start font-normal"
                  >
                    {gt`Agents`}
                    <span className="ms-2 text-xs tabular-nums">{roster.length}</span>
                  </th>
                  {horizontal.items.map((b) => {
                    const label = (
                      <span className="flex w-full flex-wrap items-center justify-center gap-1.5">
                        {b.kind === "other" ? (
                          <BotIcon className="size-3.5" />
                        ) : b.kind === "workspace" ? (
                          <LayersIcon className="size-3.5" />
                        ) : (
                          <UsersRoundIcon className="size-3.5" />
                        )}
                        <span
                          className="line-clamp-2 min-w-0 max-w-full text-center font-medium leading-4 wrap-anywhere"
                          dir="auto"
                        >
                          {b.name}
                        </span>
                      </span>
                    );
                    return (
                      <th
                        scope="col"
                        key={b.id}
                        className="sticky top-0 z-10 border-b bg-background align-bottom font-normal"
                      >
                        {b.kind === "other" ? (
                          <div className="px-1.5 py-2">{label}</div>
                        ) : (
                          <button
                            type="button"
                            aria-label={b.name}
                            className={
                              "aleph-row w-full rounded-t-lg p-2 hover:bg-muted hover:text-foreground " +
                              (current?.bucket.id === b.id ? "bg-foreground/5 text-foreground" : "")
                            }
                            onClick={() => heading(b)}
                          >
                            {label}
                          </button>
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody onPointerLeave={() => point(undefined)}>
                {vertical.items.map(({ bot, cells }) => {
                  const agent = bot.agent;
                  const highlight = current?.bot.agent.id === agent.id;
                  return (
                    <tr key={agent.id}>
                      <th
                        scope="row"
                        className="sticky start-0 z-[1] border-b border-border/45 bg-background text-start font-normal"
                      >
                        <button
                          type="button"
                          className={
                            "aleph-row flex w-full items-center gap-2 rounded-s-lg px-2 py-3 hover:bg-muted " +
                            (highlight ? "bg-foreground/5" : "")
                          }
                          onClick={() => d.chat(bot)}
                          aria-label={agent.name}
                        >
                          {face(bot)}
                          <span
                            className="line-clamp-2 text-start leading-4 wrap-anywhere"
                            dir="auto"
                          >
                            {agent.name}
                          </span>
                        </button>
                      </th>
                      {horizontal.items.map((b) => {
                        const cell = cells.get(b.id);
                        const own = cell && isPoint(picked, cell);
                        const over = highlight || current?.bucket.id === b.id;
                        return (
                          <td
                            key={b.id}
                            className={
                              "aleph-row @container/cell border-b border-border/45 p-1 text-center " +
                              (over ? "bg-foreground/[0.03]" : "")
                            }
                          >
                            {cell ? (
                              <SharedTooltipTrigger
                                label={
                                  <span className="block max-w-[36ch] text-start">
                                    <bdi className="block">{describe(cell)}</bdi>
                                    {[...cell.tasks.values()]
                                      .sort(byLane)
                                      .slice(0, 3)
                                      .map((r) => (
                                        <bdi key={r.key} className="mt-1 block font-medium">
                                          {r.title}
                                        </bdi>
                                      ))}
                                  </span>
                                }
                                render={
                                  <button
                                    type="button"
                                    aria-pressed={!!own}
                                    data-cell="1"
                                    className={
                                      "aleph-row flex h-10 w-full min-w-0 items-center justify-center rounded-xl px-2 text-foreground @min-[200px]/cell:h-16 @min-[200px]/cell:px-3.5 " +
                                      (own
                                        ? "bg-card shadow-sm ring-1 ring-primary/60"
                                        : cell.tasks.size
                                          ? "bg-foreground/[.036] ring-1 ring-inset ring-foreground/[.04] hover:bg-foreground/[.08]"
                                          : "hover:bg-foreground/5")
                                    }
                                    onMouseEnter={() => point(pointOf(cell))}
                                    onMouseLeave={() => point(undefined)}
                                    onFocus={() => point(pointOf(cell))}
                                    onBlur={() => point(undefined)}
                                    onClick={() => select(own ? undefined : pointOf(cell))}
                                    aria-label={describe(cell)}
                                  >
                                    <Signals cell={cell} />
                                  </button>
                                }
                              />
                            ) : (
                              <span aria-hidden className="text-muted-foreground/30">
                                ·
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {chosen ? (
            <section
              key={chosen.bot.agent.id + chosen.bucket.id}
              ref={alephLens}
              data-aleph-lens=""
              className="aleph-reveal aleph-scroll mx-auto mb-2 max-h-[45%] w-full max-w-[920px] shrink-0 overflow-auto rounded-2xl border border-border/60 bg-popover/90 p-3"
            >
              <header className="flex flex-wrap items-center gap-2 px-2 text-sm">
                {face(chosen.bot)}
                <strong className="font-medium wrap-anywhere">{chosen.bot.agent.name}</strong>
                <ChevronRightIcon className="size-3.5 text-muted-foreground" />
                {chosen.bucket.kind !== "other" ? (
                  <button
                    type="button"
                    onClick={() => heading(chosen.bucket)}
                    className="flex min-w-0 items-center gap-1 rounded px-1 wrap-anywhere hover:bg-muted"
                  >
                    {chosen.bucket.name}
                    <ArrowUpRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  </button>
                ) : (
                  chosen.bucket.name
                )}
                <div className="ms-auto flex items-center gap-1">
                  <Button size="xs" variant="ghost" onClick={() => d.chat(chosen.bot)}>
                    <MessageSquareIcon />
                    {gt`Message agent`}
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt`Close details`}
                    onClick={clear}
                  >
                    <XIcon />
                  </Button>
                </div>
              </header>
              {chosen.stages.length > 0 && (
                <p className="mt-1 px-2 text-xs leading-5 wrap-anywhere text-muted-foreground">
                  {chosen.bucket.id.startsWith("r:") ? gt`Role` : gt`Assigned steps`} ·{" "}
                  {chosen.stages.join(" / ")}
                </p>
              )}
              {!chosen.tasks.size ? (
                <p className="px-2 py-3 text-sm text-muted-foreground">
                  {chosen.assigned
                    ? gt`No open assignments here.`
                    : gt`This agent can suggest the workspace, but has no assigned steps.`}
                </p>
              ) : (
                [...chosen.tasks.values()].sort(byLane).map((r) => (
                  <button
                    key={r.key}
                    type="button"
                    className="aleph-row flex w-full items-start gap-3 rounded-lg px-2 py-2.5 text-start text-sm hover:bg-muted"
                    {...quickLook({ kind: "task", row: r, open: () => d.open(r) })}
                    onClick={() => d.open(r)}
                  >
                    <span className="pt-0.5">
                      <StatusMark lane={r.lane} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block wrap-anywhere" dir="auto">
                        {r.title}
                      </span>
                      <span className="mt-0.5 block text-xs leading-5 wrap-anywhere text-muted-foreground">
                        {[
                          lanes[r.lane].title,
                          r.step,
                          sourceNotice(r) ? gt`Sources changed` : undefined,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      <ShortDate value={r.stamp} />
                    </span>
                  </button>
                ))
              )}
            </section>
          ) : (
            <p className="px-1 py-1 text-xs text-muted-foreground">
              {current
                ? describe(current)
                : gt`Pick a cell to see the work. Arrows move between assignments.`}
            </p>
          )}
        </>
      )}
    </section>
  );
}
