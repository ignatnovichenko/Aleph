import { beginTransfer, targetProps } from "./relay.ts";
import { relatedWork, SliceChoices, SliceHeading, type BoardSlice } from "./BoardSlice.tsx";
import { BoardRail, ColumnItems } from "./BoardRail.tsx";
import { useWorkChoice } from "./WorkPosition.tsx";
import { useNowMinute } from "../../../../apps/web/src/hooks/useNowMinute.ts";
import { WorkActions } from "./WorkActions.tsx";
import { MovingBoard } from "./WorkMotion.tsx";
import { quickLook, previewWork } from "./QuickLook.tsx";
import { lazy, Suspense, useState, useRef } from "react";
import { useGT } from "gt-react";
import {
  CircleCheckIcon,
  FileDiffIcon,
  ClipboardListIcon,
  UserIcon,
  LayersIcon,
  UsersRoundIcon,
  CircleDashedIcon,
  CircleDotIcon,
  CirclePauseIcon,
  CircleIcon,
  Clock3Icon,
  ChevronDownIcon,
  KanbanIcon,
  CalendarClockIcon,
  PlusIcon,
  MessageSquareIcon,
  MonitorIcon,
  ArrowUpIcon,
  ArrowRightLeftIcon,
} from "lucide-react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { type Bot, PERSON_DONE_STATUS, PERSON_OPEN_STATUS } from "@t3tools/tasks-contracts/v1";
import type { BoardView } from "./BoardControls.tsx";
import { usePlannerWindows } from "../planner/windows/windowStore.ts";
import { plannerStoreFor } from "../planner/data/hooks.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
const BoardTask = lazy(() => import("./BoardTask.tsx"));
import { BotAvatar } from "../bots/botData.tsx";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";
import { type Row, type Lane, taskLane } from "./workCenterModel.ts";

type Shared = { environmentId: EnvironmentId; projectId: ProjectId; refresh: () => void };
type Props = Shared & {
  rows: readonly Row[];
  bots: readonly Bot[];
  open: (row: Row) => void;
  search: string;
  board: BoardView;
  clearSearch: () => void;
};
export function useLanes() {
  const gt = useGT();
  return {
    waiting: { title: gt`Queue`, dot: "bg-zinc-400" },
    running: { title: gt`In progress`, dot: "bg-teal-500 dark:bg-teal-300" },
    blocked: { title: gt`Needs you`, dot: "bg-orange-600 dark:bg-orange-300" },
    review: { title: gt`To verify`, dot: "bg-blue-500 dark:bg-blue-300" },
    done: { title: gt`Done`, dot: "bg-emerald-500" },
  } satisfies Record<Lane, { title: string; dot: string }>;
}
const manual = (r: Row) =>
  r.target.kind === "task" && r.task?.audience === "person" && !r.task.assigneeAgentRunId;
export function useOrigin() {
  const gt = useGT();
  return (row: Row) =>
    (row.discussion ? gt`Conversation` : undefined) ??
    row.process?.intake?.label ??
    row.process?.method.name ??
    row.team?.brief.team?.name ??
    row.bot?.agent.name ??
    (row.task?.createdBy.startsWith("automation:")
      ? gt`Automation`
      : row.task?.sourceThreadId
        ? gt`Conversation`
        : row.task?.audience === "person"
          ? gt`My task`
          : gt`Tasks`);
}
export function RowFace({ row }: { row: Row }) {
  const Icon = row.process
    ? LayersIcon
    : row.team
      ? UsersRoundIcon
      : row.task?.audience === "person"
        ? UserIcon
        : row.task?.sourceThreadId
          ? MessageSquareIcon
          : ClipboardListIcon;
  return row.bot ? (
    <BotAvatar
      id={row.bot.agent.id}
      appearance={row.bot.appearance}
      state={row.lane === "running" ? "working" : "idle"}
      size={16}
    />
  ) : (
    <Icon className="size-3.5 shrink-0" />
  );
}
export function ShortDate({ value }: { value: string }) {
  const d = new Date(value);
  const today = useNowMinute();
  return (
    <time
      className="text-[11px] whitespace-nowrap tabular-nums text-muted-foreground"
      dateTime={value}
      aria-label={d.toLocaleString()}
    >
      {d.toDateString() === new Date(today + "Z").toDateString()
        ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
        : d.toLocaleDateString([], { month: "short", day: "numeric" })}
    </time>
  );
}

const marks = {
  waiting: [CircleDashedIcon, "text-muted-foreground"],
  running: [Clock3Icon, "text-teal-600 dark:text-teal-300"],
  blocked: [CirclePauseIcon, "text-orange-600 dark:text-orange-300"],
  review: [CircleDotIcon, "text-blue-600 dark:text-blue-300"],
  done: [CircleCheckIcon, "text-emerald-600 dark:text-emerald-300"],
} as const;
export function StatusMark({ lane }: { lane: Lane }) {
  const [Icon, color] = marks[lane];
  return <Icon aria-hidden className={"size-4 shrink-0 " + color} strokeWidth={2} />;
}

function StepMarks({ detail, lane }: { detail: string; lane: Lane }) {
  const [a = 0, b = 0] = detail.split("/").map(Number);
  if (b < 2) return <span className="shrink-0 tabular-nums">{detail}</span>;
  const size = Math.min(b, 9);
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 tabular-nums">
      <span className="flex max-w-16 items-center gap-0.5" aria-hidden>
        {Array.from({ length: size }, (_, i) => (
          <span
            key={i}
            className={
              "aleph-progress h-[3px] w-2 rounded-full " +
              (lane === "done"
                ? "bg-emerald-500/80"
                : i < Math.ceil((size * a) / b) - 1
                  ? "bg-foreground/50"
                  : i === Math.ceil((size * a) / b) - 1
                    ? lane === "blocked"
                      ? "bg-orange-500"
                      : "bg-primary"
                    : "bg-foreground/12")
            }
          />
        ))}
      </span>
      {detail}
    </span>
  );
}

function Summary({ row, list }: { row: Row; list: boolean }) {
  const gt = useGT(),
    origin = useOrigin();
  const task = row.task;
  const src = origin(row);
  const title = row.title;
  const minute = useNowMinute();
  const deadline = row.lane !== "done" ? row.team?.brief.deadline : null;
  const step = row.process;
  const run = row.team?.run;
  const owner = row.variants
    ? gt`Variants`
    : row.members?.length
      ? gt`Parallel work`
      : row.discussion
        ? row.discussion.names.join(", ")
        : (row.bot?.agent.name ?? (manual(row) ? gt`My task` : src));
  const detail = row.members?.length
    ? row.members.filter((t) => ["done", "review"].includes(taskLane(t))).length +
      "/" +
      row.members.length
    : step
      ? Math.min(step.current + 1, step.count) + "/" + step.count
      : row.discussion
        ? row.discussion.completed + "/" + row.discussion.participants.length
        : null;
  const reason = step?.inputNotice
    ? gt`Sources changed` + " · " + gt`Step` + " " + (step.inputNotice.from + 1)
    : row.team?.inputHold
      ? gt`Sources changed`
      : row.variants?.winner && row.lane === "done"
        ? gt`Selected variant`
        : row.duty?.status === "held"
          ? gt`Review handover`
          : row.duty?.status === "stopping"
            ? gt`Stopping`
            : step?.phase === "changed"
              ? gt`Sources changed`
              : run?.budgetHold
                ? gt`Budget paused`
                : run?.queuePausedAt
                  ? gt`Queue paused`
                  : run?.phase === "stale"
                    ? gt`Sources changed`
                    : run?.phase === "coordinator" && row.lane !== "done"
                      ? gt`Final review`
                      : task?.latestRunStatus === "failed" && row.lane === "blocked"
                        ? gt`Run failed`
                        : "";
  const category = row.variants
    ? gt`Compare results`
    : step
      ? step.method.name
      : row.discussion
        ? gt`Conversation`
        : (row.team?.brief.team?.name ?? (src !== owner ? src : ""));
  const sub =
    row.step ||
    (row.duty?.status === "queued" && row.duty.needsScreen
      ? gt`Waiting for a desktop`
      : category !== title && category !== owner
        ? category
        : "");
  const people = row.people ?? [];
  const label = people.length > 1 ? people.map((b) => b.agent.name).join(", ") : owner;
  const notice = step?.inputNotice ?? row.team?.inputHold;
  const note = reason && (
    <span
      className={
        "inline-flex min-w-0 items-center gap-1.5 text-xs leading-[1.4] font-medium wrap-anywhere " +
        (row.lane === "done"
          ? "text-emerald-700 dark:text-emerald-400"
          : row.lane === "blocked"
            ? "text-orange-700 dark:text-orange-300"
            : "text-muted-foreground")
      }
    >
      {notice && <FileDiffIcon className="size-3.5 shrink-0" />}
      {reason}
    </span>
  );
  return (
    <>
      <span
        className={
          list
            ? "flex min-w-0 flex-1 flex-col items-start gap-1"
            : "flex min-w-0 flex-col items-start gap-1.5"
        }
      >
        {(row.duty?.priority || row.duty?.screen || row.duty?.resumed) && (
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] leading-4 text-muted-foreground">
            {row.duty.priority && (
              <span className="inline-flex items-center gap-0.5 font-medium text-amber-700 dark:text-amber-300">
                <ArrowUpIcon className="size-3" />
                {gt`High priority`}
              </span>
            )}
            {row.duty.resumed && (
              <span className="inline-flex items-center gap-1">
                <ArrowRightLeftIcon className="size-3" />
                {gt`Resumed`}
              </span>
            )}
            {row.duty.screen && (
              <span className="inline-flex items-center gap-1">
                <MonitorIcon className="size-3" />
                {gt`Desktop`}
              </span>
            )}
          </span>
        )}
        <span
          className="w-full text-[14px] leading-[1.4] font-medium tracking-[-0.012em] text-balance wrap-anywhere text-foreground"
          dir="auto"
        >
          {title}
        </span>
        {((sub && sub !== title) || detail) && (
          <span className="flex max-w-full flex-wrap items-center gap-x-2 gap-y-0.5 text-xs leading-[1.5] text-muted-foreground">
            {detail && <StepMarks detail={detail} lane={row.lane} />}
            {sub && sub !== title && (
              <span className="min-w-0 wrap-anywhere" dir="auto">
                {sub}
              </span>
            )}
          </span>
        )}
        {note}
      </span>
      <span
        className={
          (list ? "mt-2 flex w-full @md:mt-0 @md:w-[35%] @3xl:w-[30%]" : "mt-3.5 flex") +
          " min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
        }
      >
        {people.length > 1 ? (
          <span className="flex shrink-0 -space-x-1.5">
            {people.slice(0, 3).map((person) => (
              <span
                className="rounded-full bg-background ring-1 ring-background"
                key={person.agent.id}
              >
                <BotAvatar
                  appearance={person.appearance}
                  id={person.agent.id}
                  size={16}
                  state="idle"
                />
              </span>
            ))}
          </span>
        ) : row.members?.length && !row.bot ? (
          <UsersRoundIcon className="size-3.5 shrink-0" />
        ) : (
          <RowFace row={row} />
        )}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span
          className={
            "ms-auto flex shrink-0 items-center gap-1 tabular-nums " +
            (!deadline
              ? "group-hover:invisible group-focus-within:invisible group-has-[[data-popup-open]]:invisible [@media(hover:none)]:invisible"
              : "pe-6 " +
                (Date.parse(deadline) < Date.parse(minute + "Z")
                  ? "text-destructive [&_time]:text-destructive"
                  : ""))
          }
        >
          {deadline && <CalendarClockIcon className="size-3.5" />}
          <ShortDate value={deadline ?? row.stamp} />
        </span>
      </span>
    </>
  );
}

export default function WorkBoard(props: Props) {
  const { rows, board, open, environmentId, projectId, refresh } = props;
  const gt = useGT(),
    lanes = useLanes(),
    access = useTasksWebAccess(environmentId);
  const windows = usePlannerWindows(board.windows);
  const [folded, toggle] = useWorkChoice<Partial<Record<Lane, boolean>>>("board:folded", {});
  const list = board.list;
  const visibleRows = rows.filter(board.matches);
  const slice = board.slice;
  const matches = slice ? relatedWork(slice, visibleRows) : visibleRows;
  const filtering = !!slice || props.search.trim().length > 0 || board.filter !== "all";
  const place = slice
    ? JSON.stringify([
        slice.origin,
        slice.kind,
        slice.kind === "change" ? slice.versions[0] : slice.id,
      ])
    : "all";
  const focus = (selection: BoardSlice | null) => {
    board.focus(selection);
    const origin = selection?.origin ?? slice?.origin;
    if (!origin) return;
    requestAnimationFrame(() => {
      const now = document.querySelector<HTMLElement>(
        '[data-work-card="' + CSS.escape(origin) + '"] [data-work-preview]',
      );
      if (now && !now.closest("[inert]")) {
        now.focus({ preventScroll: true });
        now.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    });
  };
  const columns = (["waiting", "running", "blocked", "review", "done"] as const).map((lane) => ({
    lane,
    col: matches.filter((row) => row.lane === lane),
  }));

  const [drag, setDrag] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const visible = columns.filter(
    ({ lane, col }) =>
      col.length ||
      (!!drag && drag.lane !== lane && (lane === "waiting" || lane === "done")) ||
      (!list && board.empty),
  );
  const [failed, setFailed] = useState(false);
  const lock = useRef(false);
  const move = async (row: Row, lane: Lane) => {
    const task = row.task;
    if (
      lock.current ||
      !access.canMutateTasks ||
      !task ||
      !manual(row) ||
      lane === row.lane ||
      !(lane === "waiting" || lane === "done")
    )
      return;
    lock.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const client = readTasksWebClient(environmentId).tasks;
      const fresh = (await client.items({ ids: [task.id], omitText: true })).tasks[0];
      if (
        !fresh ||
        fresh.projectId !== projectId ||
        fresh.updatedAt !== task.updatedAt ||
        fresh.archivedAt ||
        fresh.audience !== "person" ||
        fresh.assigneeAgentRunId
      )
        throw new Error("changed");
      const saved = await plannerStoreFor(environmentId).updateTask(task.id, {
        status: lane === "done" ? PERSON_DONE_STATUS : PERSON_OPEN_STATUS,
      });
      if (!saved) setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      lock.current = false;
      setBusy(false);
      refresh();
    }
  };

  const create = () => {
    props.clearSearch();
    board.create();
  };
  return (
    <MovingBoard rows={matches} list={list}>
      {failed && (
        <p
          role="alert"
          className="mx-5 py-2 text-sm text-destructive"
        >{gt`This task changed. Check its current status before moving it.`}</p>
      )}
      {access.canMutateTasks && windows.length > 0 && (
        <Suspense fallback={null}>
          {windows.map((w) =>
            w.kind === "create" ? (
              <BoardTask
                key={w.id}
                projectId={projectId}
                environmentId={environmentId}
                bots={props.bots}
                window={w}
                windows={board.windows}
                zIndex={30 + windows.filter((x) => x.z < w.z).length}
                refresh={refresh}
              />
            ) : null,
          )}
        </Suspense>
      )}
      {slice && (
        <SliceHeading
          slice={slice}
          rows={rows}
          bots={props.bots}
          count={matches.length}
          clear={() => focus(null)}
        />
      )}
      {board.filter !== "all" && (
        <div className="flex items-center gap-2 border-b px-5 py-2 text-xs text-muted-foreground">
          {board.filter === "me"
            ? gt`My tasks`
            : board.filter === "attention"
              ? gt`Needs my attention`
              : board.filter === "changed"
                ? gt`Sources changed`
                : gt`Hide completed`}
          <span className="tabular-nums">{matches.length}</span>
          <button
            className="ms-auto text-foreground hover:underline"
            onClick={() => board.setFilter("all")}
          >{gt`Clear filter`}</button>
        </div>
      )}
      {!matches.length ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 pb-12 text-center">
          <KanbanIcon className="mb-1 size-7 stroke-[1.35] text-muted-foreground" />
          <h2 className="text-sm font-medium">{filtering ? gt`No matches` : gt`No tasks yet`}</h2>
          {!filtering && (
            <p className="mb-2 max-w-[38ch] text-[13px] leading-5 text-muted-foreground">{gt`Add a task for yourself or assign it to an agent. Workspace cases appear here automatically.`}</p>
          )}
          {filtering ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                board.setFilter("all");
                focus(null);
                props.clearSearch();
              }}
            >{gt`Clear filters`}</Button>
          ) : (
            access.canMutateTasks && (
              <Button size="sm" variant="outline" onClick={create}>
                <PlusIcon />
                {gt`New task`}
              </Button>
            )
          )}
        </div>
      ) : (
        <BoardRail
          key={place}
          place={place}
          list={list}
          columns={visible.map(({ lane, col }) => ({
            lane,
            count: col.length,
            dot: lanes[lane].dot,
            label: lanes[lane].title,
          }))}
        >
          {visible.map(({ lane, col }) => {
            const canDrop = !!drag && drag.lane !== lane && (lane === "waiting" || lane === "done");
            const label = lanes[lane].title;
            const collapsed = list && folded[lane];
            return (
              <section
                key={lane}
                data-board-lane={lane}
                data-work-presentation={list ? "list" : "lane"}
                data-work-sole={!list && visible.length === 1 ? "true" : undefined}
                aria-label={label}
                onDragOver={(e) => {
                  if (canDrop) e.preventDefault();
                }}
                onDrop={(e) => {
                  if (canDrop && drag) {
                    e.preventDefault();
                    void move(drag, lane);
                  }
                  setDrag(null);
                }}
                className={
                  (list
                    ? "mb-3"
                    : "flex min-h-0 min-w-[min(84cqw,246px)] flex-1 snap-start flex-col rounded-2xl bg-foreground/[.031] dark:bg-black/[.095] " +
                      (visible.length === 1
                        ? "max-w-[1480px]"
                        : visible.length === 2
                          ? "max-w-[620px]"
                          : "max-w-[454px]")) +
                  (canDrop ? " bg-primary/5 outline outline-dashed outline-primary/30" : "")
                }
              >
                <div
                  className={
                    "flex h-11 shrink-0 items-center gap-2 text-[13px] font-medium " +
                    (list ? "sticky top-0 z-[1] border-b bg-background px-2" : "ps-3.5 pe-2")
                  }
                >
                  <StatusMark lane={lane} />
                  {list ? (
                    <button
                      className="inline-flex items-center gap-1.5"
                      aria-expanded={!collapsed}
                      onClick={() => toggle((old) => ({ ...old, [lane]: !old[lane] }))}
                    >
                      {label}
                      <ChevronDownIcon
                        className={
                          "size-3 text-muted-foreground " + (collapsed ? "-rotate-90" : "")
                        }
                      />
                    </button>
                  ) : (
                    <h2>{label}</h2>
                  )}
                  <span
                    key={col.length}
                    className="inline-flex h-[19px] min-w-[19px] items-center justify-center rounded-md bg-foreground/5 px-1 text-[11px] font-medium tabular-nums text-muted-foreground motion-safe:animate-in motion-safe:zoom-in-75 motion-safe:duration-200"
                  >
                    {col.length}
                  </span>
                  {lane === "waiting" && access.canMutateTasks && (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={gt`Add task`}
                      title={gt`New task`}
                      className="ms-auto text-muted-foreground"
                      onClick={create}
                    >
                      <PlusIcon />
                    </Button>
                  )}
                </div>
                {!collapsed && (
                  <ColumnItems
                    place={place}
                    lane={lane}
                    list={list}
                    spread={!list && visible.length === 1}
                  >
                    {col.map((row) => {
                      const canMove = manual(row) && access.canMutateTasks;
                      const item = { kind: "task" as const, row, open: () => open(row) };
                      const checked = row.lane === "done";
                      return (
                        <article
                          key={row.key}
                          data-work-card={row.key}
                          data-lane={lane}
                          onContextMenu={(e) => {
                            if (window.getSelection()?.isCollapsed === false) return;
                            e.preventDefault();
                            e.currentTarget
                              .querySelector<HTMLButtonElement>("[data-card-tools]")
                              ?.click();
                          }}
                          {...(row.task
                            ? targetProps({
                                kind: "task",
                                task: row.task,
                                environmentId,
                                projectId,
                              })
                            : {})}
                          draggable={!busy && (canMove || !!row.task)}
                          onDragStart={(e) => {
                            if (row.task)
                              beginTransfer(e, {
                                kind: "task",
                                task: row.task,
                                environmentId,
                                projectId,
                              });
                            if (!canMove) return;
                            e.dataTransfer.effectAllowed = "move";
                            e.dataTransfer.setData("text/plain", "");
                            setDrag(row);
                          }}
                          onDragEnd={() => setDrag(null)}
                          className={
                            "aleph-row group relative flex min-w-0 items-start " +
                            (list
                              ? "rounded-md hover:bg-muted/70"
                              : "rounded-xl bg-background shadow-[0_1px_2px_#0000000a,0_3px_8px_#00000003] ring-1 ring-foreground/[0.07] hover:shadow-[0_3px_10px_#0000000d] hover:ring-foreground/15 dark:bg-card dark:shadow-[inset_0_1px_0_#ffffff0d,0_1px_2px_#0002] dark:ring-white/[.058] dark:hover:bg-secondary dark:hover:ring-white/15") +
                            (drag?.key === row.key ? " opacity-50" : "")
                          }
                        >
                          {canMove && (
                            <button
                              type="button"
                              aria-disabled={busy}
                              data-work-check=""
                              className={
                                "absolute start-2 flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-primary " +
                                (list ? "top-[9px]" : "top-[10px]")
                              }
                              aria-label={
                                (checked ? gt`Restore` : gt`Mark done`) + " · " + row.title
                              }
                              onClick={() => void move(row, checked ? "waiting" : "done")}
                            >
                              {checked ? (
                                <CircleCheckIcon className="size-4 text-emerald-600" />
                              ) : (
                                <CircleIcon className="size-4" />
                              )}
                            </button>
                          )}
                          <button
                            className={
                              "min-w-0 flex-1 text-start outline-offset-[-3px] " +
                              (list
                                ? "block min-h-11 px-2 py-2.5 @md:flex @md:items-center @md:gap-4"
                                : "block w-full self-stretch px-3.5 py-3") +
                              (canMove ? " ps-9" : "")
                            }
                            aria-label={[
                              row.title,
                              row.process?.method.name,
                              row.step,
                              (row.process?.inputNotice || row.team?.inputHold) &&
                                gt`Sources changed`,
                              row.bot?.agent.name,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                            {...quickLook(item)}
                            onClick={() => open(row)}
                          >
                            <Summary row={row} list={list} />
                          </button>
                          <div
                            className={
                              "absolute end-2 flex opacity-0 focus-within:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 has-[[data-popup-open]]:opacity-100 [@media(hover:none)]:opacity-100 " +
                              (list
                                ? "bottom-1.5 @md:top-1/2 @md:bottom-auto @md:-translate-y-1/2"
                                : "bottom-2")
                            }
                          >
                            <WorkActions
                              row={row}
                              menu={{
                                parcel: row.task
                                  ? { kind: "task", task: row.task, environmentId, projectId }
                                  : null,
                                preview: () => previewWork(item),
                                related: !slice && (
                                  <SliceChoices row={row} rows={visibleRows} choose={focus} />
                                ),
                              }}
                            />
                          </div>
                        </article>
                      );
                    })}
                    {!col.length &&
                      (lane === "waiting" && access.canMutateTasks ? (
                        <button
                          onClick={create}
                          className="flex w-full items-center gap-1.5 rounded-lg border border-dashed px-3 py-3 text-[13px] text-muted-foreground hover:bg-muted/60"
                        >
                          <PlusIcon className="size-4" />
                          {gt`Add task`}
                        </button>
                      ) : (
                        <div className="h-px bg-border/80" />
                      ))}
                  </ColumnItems>
                )}
              </section>
            );
          })}
        </BoardRail>
      )}
    </MovingBoard>
  );
}
