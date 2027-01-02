import { SharedTooltipTrigger } from "../../../../apps/web/src/components/ui/shared-tooltip.tsx";
import { useWorkChoice } from "./WorkPosition.tsx";
import { DesktopGrid } from "./DesktopGrid.tsx";
import { quickLook } from "./QuickLook.tsx";
import { useState, useRef, useEffect } from "react";
import { DesktopFeed, PinButton } from "./DesktopWatch.tsx";
import { useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  ArrowUpIcon,
  ArrowRightIcon,
  HandIcon,
  CircleDotIcon,
  MonitorIcon,
  PlusIcon,
  Maximize2Icon,
  Grid2x2Icon,
  UsersRoundIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
} from "lucide-react";
import type { Bot, StaffSnapshot, StaffItem } from "@t3tools/tasks-contracts/v1";
import type { Screens } from "../../../computer-use-contracts/src/screens.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { BotAvatar } from "../bots/botData.tsx";
import { readTasksWebClient } from "../environmentApi.ts";
import type { WorkDraft } from "../workspaces/drafts.ts";
import type { Place } from "./Station.tsx";
import { RosterEditor, type RosterOrigin, type Change } from "./RosterEditor.tsx";
import { Dispatch, type DispatchOrigin } from "./Dispatch.tsx";
import type { DirectionTarget } from "./DirectionForm.tsx";
import { StaffDirectory } from "./StaffDirectory.tsx";
import { WorkList } from "./Handover.tsx";
type Display = Screens["items"][number];
const blank: StaffSnapshot = { crews: [], items: [], proposals: [], more: false };
export function useWorkforce(
  { environmentId, projectId }: Place,
  visible: boolean,
  focus?: StaffItem["taskId"],
) {
  const [data, set] = useState<StaffSnapshot>(blank);
  const [failure, failed] = useState(false);
  const reload = useRef<() => void>(() => {});
  const [pages, page] = useState(1);
  const refresh = () => reload.current();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the visible project synced with external worker progress and release timers on navigation.
  useEffect(() => {
    if (!visible) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let pending = false,
      again = false;
    const fetch = async () => {
      if (!active) return;
      if (pending) {
        again = true;
        return;
      }
      clearTimeout(timer);
      pending = true;
      try {
        if (!document.hidden) {
          const api = readTasksWebClient(environmentId).bots;
          const snapshot = await api.staff({ projectId, ...(focus ? { focus } : {}) });
          const items = [...snapshot.items];
          let more = snapshot.more;
          for (let index = 1; active && more && index < pages; index++) {
            const earlier = await api.staff({ projectId, before: items[items.length - 1]!.seq });
            items.push(...earlier.items.filter((e) => e.taskId !== focus));
            more = earlier.more;
          }
          if (active) {
            set({ ...snapshot, items, more });
            failed(false);
          }
        }
      } catch {
        if (active) failed(true);
      } finally {
        pending = false;
        if (active)
          timer = setTimeout(() => void fetch(), again ? 0 : document.hidden ? 12000 : 3400);
        again = false;
      }
    };
    reload.current = () => void fetch();
    void fetch();
    const onVisible = () => {
      if (!document.hidden) void fetch();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [environmentId, projectId, pages, visible, focus]);
  const send: Change = async (change) => {
    try {
      await readTasksWebClient(environmentId).bots.changeStaff({ projectId, change });
    } finally {
      refresh();
    }
  };
  return { data, failure, send, refresh, more: () => page((v) => v + 1) };
}
type Staff = ReturnType<typeof useWorkforce>;
type Panel = "home" | "staff" | "jobs";
type Page =
  | { tab: Panel }
  | { tab: "edit"; origin: RosterOrigin }
  | { tab: "send"; origin: DispatchOrigin };
export type HubProps = Place & {
  staff: Staff;
  live: readonly Display[];
  capacity: Screens["capacity"];
  supported: boolean;
  bots: readonly Bot[];
  lead: Bot | undefined;
  chat: (bot: Bot) => void;
  select: (id: string) => void;
  create: (lesson: boolean) => void;
  take: (id: string) => Promise<void>;
  openDraft: (draft: WorkDraft) => void;
  openTeam: (target: DirectionTarget) => void;
  workspace: (id: string) => void;
  initial: Panel;
  focusTask?: StaffItem["taskId"] | undefined;
  report: (tab: Panel) => void;
  restore: boolean;
};
function Tile({ row, ctx }: { row: Display; ctx: HubProps }) {
  const gt = useGT();
  const bot = ctx.bots.find((b) =>
    row.worker ? b.agent.id === row.worker.agentId : b.threadId === row.thread,
  );
  const job = ctx.staff.data.items.find((j) => j.taskId === row.worker?.taskId);
  const state = row.manual ? gt`You have control` : gt`Agent has control`;
  return (
    <div className="aleph-reveal group min-w-0">
      <button
        className="relative block aspect-[8/5] w-full overflow-hidden rounded-xl border bg-muted shadow-xs transition-shadow hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring"
        type="button"
        {...quickLook({
          kind: "display",
          display: row,
          goal: job?.goal,
          open: () => ctx.select(row.id),
        })}
        onClick={() => ctx.select(row.id)}
        data-desktop-tile={row.id}
        aria-label={gt`Open desktop` + " · " + row.name}
      >
        <DesktopFeed display={row} environmentId={ctx.environmentId} actor={bot?.agent.name} />
        {row.manual && (
          <span className="pointer-events-none absolute start-2.5 top-2.5 flex items-center gap-1 rounded-full bg-background/90 px-2 py-1 text-[11px] font-medium shadow-xs">
            <HandIcon className="size-3" />
            {gt`You have control`}
          </span>
        )}
        {!!row.privacy?.regions.length && (
          <span className="pointer-events-none absolute start-2.5 bottom-2.5 flex items-center gap-1 rounded-full bg-background/90 px-2 py-1 text-[11px] shadow-xs">
            <ShieldCheckIcon className="size-3" />
            {gt`Private areas`}
          </span>
        )}
        <span className="absolute end-2.5 top-2.5 flex size-7 items-center justify-center rounded-full bg-background/90 opacity-0 shadow-xs transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
          <Maximize2Icon className="size-3.5" />
        </span>
      </button>
      <div className="flex items-center gap-2 pb-2 pt-2.5">
        {bot && (
          <BotAvatar
            state={row.manual ? "idle" : "working"}
            id={bot.agent.id}
            appearance={bot.appearance}
            size={26}
          />
        )}
        <button
          type="button"
          className="min-w-0 flex-1 text-start"
          {...quickLook({
            kind: "display",
            display: row,
            goal: job?.goal,
            open: () => ctx.select(row.id),
          })}
          onClick={() => ctx.select(row.id)}
        >
          <SharedTooltipTrigger
            label={job?.goal || row.name}
            render={
              <span
                className="line-clamp-2 text-[13px] leading-5 font-medium wrap-anywhere"

                dir="auto"
              >
                {job?.goal || row.name}
              </span>
            }
          />
          <span
            key={state}
            className="block truncate text-xs text-muted-foreground motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200"
          >
            {bot && bot.agent.name !== (job?.goal || row.name) ? bot.agent.name + " · " : ""}
            {state}
          </span>
        </button>
        <PinButton display={row} environmentId={ctx.environmentId} projectId={ctx.projectId} />
        {row.manual ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={gt`Open desktop`}
            {...quickLook({
              kind: "display",
              display: row,
              goal: job?.goal,
              open: () => ctx.select(row.id),
            })}
            onClick={() => ctx.select(row.id)}
          >
            <ArrowUpRightIcon />
          </Button>
        ) : (
          <Button
            size="sm"
            variant="outline"
            aria-label={gt`Take control`}
            onClick={() => void ctx.take(row.id)}
          >
            <HandIcon />
            {gt`Take over`}
          </Button>
        )}
      </div>
    </div>
  );
}
function Welcome({ p, staff }: { p: HubProps; staff: () => void }) {
  const gt = useGT();
  const icons = p.bots.slice(0, 3);
  return (
    <div className="relative isolate flex min-h-56 flex-wrap items-center justify-between gap-5 overflow-hidden rounded-2xl border bg-linear-to-br from-background via-muted/25 to-muted/70 px-6 py-7 @2xl:px-8">
      <div className="max-w-[360px] space-y-3">
        <h2 className="text-[22px] font-semibold tracking-[-.035em] text-balance">{gt`Give your agents room to work`}</h2>
        <p className="text-[13px] leading-5 text-pretty text-muted-foreground">{gt`Choose an app for each assignment. Aleph opens it on a separate desktop so your own screen stays free.`}</p>
        <div className="flex flex-wrap gap-2 pt-1.5">
          <Button size="sm" disabled={!p.supported} onClick={() => p.create(false)}>
            <PlusIcon />
            {gt`New desktop`}
          </Button>
          <Button size="sm" variant="outline" onClick={staff}>
            <UsersRoundIcon />
            {gt`Set up a team`}
          </Button>
        </div>
      </div>
      <div
        aria-hidden
        className="relative hidden h-[156px] w-[248px] items-center justify-center @2xl:flex"
      >
        <div className="absolute inset-[-70px] opacity-40 [background-image:radial-gradient(var(--muted-foreground)_0.7px,transparent_0.7px)] [background-size:13px_13px] [mask-image:radial-gradient(ellipse,black,transparent_74%)]" />
        {[0, 1, 2].map((n) => {
          const b = icons[n];
          return (
            <div
              key={n}
              className="absolute grid h-[104px] w-[156px] place-items-center overflow-hidden rounded-[12px] border bg-background shadow-[0_8px_24px_#00000012]"
              style={{
                transform: `translate(${(n - 1) * 38}px,${(1 - n) * 20}px) rotate(${(n - 1) * 8}deg)`,
              }}
            >
              <div className="absolute inset-x-0 top-0 flex h-4 items-center gap-[3px] border-b bg-muted/50 ps-2">
                {[1, 2, 3].map((x) => (
                  <i key={x} className="size-[3px] rounded-full bg-muted-foreground/30" />
                ))}
              </div>
              <div className="pt-3">
                {b ? (
                  <BotAvatar state="idle" id={b.agent.id} appearance={b.appearance} size={34} />
                ) : (
                  <MonitorIcon className="size-7 stroke-1 text-muted-foreground" />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
export function DesktopHub(p: HubProps) {
  const gt = useGT();
  const { lead, bots, capacity, staff, live, environmentId, projectId } = p;
  const place = { environmentId, projectId };
  const [page, go] = useState<Page>({ tab: p.initial });
  const [multiview, grid] = useState(false);
  const [attention, setAttention] = useWorkChoice("gallery:attention", false);
  const controlled = live.filter((item) => item.manual);
  const onlyMine = attention && controlled.length > 0;
  const desks = onlyMine ? controlled : live;
  const [last, select] = useState("");
  const [group, reveal] = useState("");
  const { data, send } = staff;
  const set = (tab: Panel) => {
    p.report(tab);
    go({ tab });
  };
  const jobs = data.items.filter(
    (i) =>
      i.status === "active" ||
      i.status === "held" ||
      i.status === "queued" ||
      i.status === "stopping",
  );
  const ctx = {
    ...place,
    items: data.items,
    send,
    bots,
    workspace: p.workspace,
    screen: (item: StaffItem) => {
      const display = live.find((s) => s.worker?.taskId === item.taskId);
      if (display) p.select(display.id);
    },
  };
  const assign = (origin: DispatchOrigin = {}) => go({ tab: "send", origin });
  const sub = [
    { key: "home", name: gt`Overview`, count: live.length },
    { key: "staff", name: gt`Staff`, count: data.proposals.length },
    { key: "jobs", name: gt`Assignments`, count: jobs.length },
  ] as const;
  if (page.tab === "edit")
    return (
      <RosterEditor
        {...place}
        origin={page.origin}
        bots={bots}
        send={send}
        openDraft={p.openDraft}
        close={(id) => {
          select(id ?? "");
          set("staff");
        }}
      />
    );
  if (page.tab === "send")
    return (
      <Dispatch
        {...place}
        origin={page.origin}
        bots={bots}
        send={send}
        data={data}
        close={() => set(p.initial)}
        launched={(id) => {
          reveal(id);
          set("jobs");
        }}
      />
    );
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2 border-b pb-2">
        <nav className="me-auto flex flex-wrap items-center gap-0.5">
          {sub.map((t) => (
            <Button
              key={t.key}
              size="sm"
              variant={t.key === page.tab ? "secondary" : "ghost"}
              aria-pressed={t.key === page.tab}
              onClick={() => set(t.key)}
            >
              {t.name}
              {t.count > 0 && (
                <span className="text-xs tabular-nums text-muted-foreground">{t.count}</span>
              )}
            </Button>
          ))}
        </nav>
        {page.tab === "home" && live.length > 0 && (
          <Button size="sm" variant="ghost" onClick={() => grid(true)}>
            <Grid2x2Icon />
            {gt`Multiview`}
          </Button>
        )}
        {page.tab === "home" && live.length > 0 && (
          <Button size="sm" variant="outline" onClick={() => p.create(false)}>
            <PlusIcon />
            {gt`New desktop`}
          </Button>
        )}
        <Button size="sm" disabled={!bots.length || staff.failure} onClick={() => assign()}>
          <ArrowUpIcon />
          {gt`Assign work`}
        </Button>
      </div>
      {staff.failure && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-destructive"
          role="alert"
        >
          {gt`Could not load team assignments. Check your permissions and connection.`}
          <Button size="sm" variant="ghost" onClick={staff.refresh}>
            <RefreshCwIcon />
            {gt`Retry`}
          </Button>
        </div>
      )}
      {page.tab === "staff" ? (
        <StaffDirectory
          {...place}
          lead={lead}
          bots={bots}
          initial={last}
          send={send}
          data={data}
          edit={(origin) => go({ tab: "edit", origin })}
          dispatch={assign}
          chat={p.chat}
          openDraft={p.openDraft}
          openTeam={p.openTeam}
        />
      ) : page.tab === "jobs" ? (
        <div className="space-y-3">
          {group && !data.items.some((item) => item.group === group) && (
            <p className="text-[13px] text-muted-foreground">{gt`Updating assignments…`}</p>
          )}
          <WorkList
            ctx={ctx}
            key={data.items.find((i) => i.group === group)?.taskId ?? "all"}
            initial={group ? data.items.find((i) => i.group === group)?.taskId : p.focusTask}
          />
          {data.more && (
            <Button
              size="sm"
              variant="ghost"
              onClick={staff.more}
            >{gt`Show earlier assignments`}</Button>
          )}
        </div>
      ) : (
        <>
          {data.proposals.length > 0 && (
            <button
              type="button"
              className="flex w-full items-center gap-3 rounded-xl bg-muted/60 px-4 py-3 text-start"
              onClick={() => set("staff")}
            >
              <UsersRoundIcon className="size-4" />
              <span className="flex-1 text-[13px]">
                {gt`New team proposal`} · {data.proposals[0]!.design.name}
              </span>
              <ArrowRightIcon className="size-4" />
            </button>
          )}
          {live.length > 1 && !multiview && controlled.length > 0 && (
            <div className="flex items-center gap-1">
              <Button
                size="xs"
                variant={onlyMine ? "ghost" : "secondary"}
                aria-pressed={!onlyMine}
                onClick={() => setAttention(false)}
              >
                {gt`All desktops`} · {live.length}
              </Button>
              <Button
                size="xs"
                variant={onlyMine ? "secondary" : "ghost"}
                aria-pressed={onlyMine}
                onClick={() => setAttention(true)}
              >
                <HandIcon />
                {gt`You have control`} · {controlled.length}
              </Button>
            </div>
          )}
          {multiview ? (
            <DesktopGrid ctx={p} close={() => grid(false)} />
          ) : live.length > 0 ? (
            <div className="grid gap-x-4 gap-y-3 @xl:grid-cols-2 @4xl:grid-cols-3 @6xl:grid-cols-4">
              {desks.map((item) => (
                <Tile
                  key={JSON.stringify([item.id, item.thread, item.worker?.taskId])}
                  row={item}
                  ctx={p}
                />
              ))}
            </div>
          ) : (
            <Welcome p={p} staff={() => set("staff")} />
          )}
          <div className="flex flex-wrap items-center gap-3">
            <div className="me-auto flex min-w-0 items-center gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-muted">
                <CircleDotIcon className="size-4 text-foreground/75" />
              </span>
              <div className="space-y-0.5">
                <p className="text-sm font-medium">{gt`Teach by demonstration`}</p>
                <p className="text-xs leading-relaxed text-muted-foreground">{gt`Show a process once. Edit the steps and save them in Workspaces.`}</p>
              </div>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={!p.supported}
              onClick={() => p.create(true)}
            >
              {gt`Show how it works`}
              <ArrowRightIcon />
            </Button>
          </div>
          {jobs.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-[14px] font-medium">{gt`Current assignments`}</h3>
                <Button size="sm" variant="ghost" onClick={() => set("jobs")}>
                  {gt`See all`}
                  <ArrowRightIcon />
                </Button>
              </div>
              <WorkList compact ctx={{ ...ctx, items: jobs.slice(0, 5) }} />
            </div>
          )}
          {capacity && p.supported && (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t pt-3 text-xs text-muted-foreground">
              <div className="flex items-center gap-2">
                <span className="h-1.5 w-16 overflow-hidden rounded-full bg-muted">
                  <span
                    className="block h-full rounded-full bg-foreground/55"
                    style={{
                      width:
                        Math.min(
                          100,
                          ((capacity.busy + capacity.pending) * 100) / Math.max(1, capacity.max),
                        ) + "%",
                    }}
                  />
                </span>
                {gt`Desktop slots`} · {capacity.busy + capacity.pending}/{capacity.max}
              </div>
              <span>
                {gt`Available now`} · {capacity.remaining}
              </span>
              <span>
                {gt`Free memory`} · {(capacity.freeMiB / 1024).toFixed(1)} GB
              </span>
              <span>CPU · {capacity.cores}</span>
              {p.restore && (
                <Button
                  className="ms-auto"
                  size="xs"
                  variant="ghost"
                  onClick={() => p.create(false)}
                >{gt`Disconnected desktops`}</Button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
