import { beginTransfer, targetProps } from "./relay.ts";
import { TransferButton } from "./TransferButton.tsx";
import { useNowMinute } from "../../../../apps/web/src/hooks/useNowMinute.ts";
import { WorkActions } from "./WorkActions.tsx";
import { MovingBoard } from "./WorkMotion.tsx";
import { quickLook } from "./QuickLook.tsx";
import { lazy, Suspense, useState, useRef } from "react";
import { useGT } from "gt-react";
import {
  CircleCheckIcon,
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
    running: { title: gt`In progress`, dot: "bg-amber-500" },
    blocked: { title: gt`Needs you`, dot: "bg-orange-600" },
    review: { title: gt`To verify`, dot: "bg-blue-500" },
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
  running: [Clock3Icon, "text-amber-500 dark:text-amber-400"],
  blocked: [CirclePauseIcon, "text-orange-600 dark:text-orange-400"],
  review: [CircleDotIcon, "text-blue-500 dark:text-blue-400"],
  done: [CircleCheckIcon, "text-emerald-600 dark:text-emerald-400"],
} as const;
export function StatusMark({ lane }: { lane: Lane }) {
  const [Icon, color] = marks[lane];
  return <Icon aria-hidden className={"size-4 shrink-0 " + color} strokeWidth={2} />;
}

function StepMarks({ detail, lane }: { detail: string; lane: Lane }) {
  const [a = 0, b = 0] = detail.split("/").map(Number);
  if (!a || b < 2) return <span className="shrink-0 tabular-nums">{detail}</span>;
  const size = Math.min(b, 9);
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 tabular-nums">
      <span className="flex items-center gap-0.5" aria-hidden>
        {Array.from({ length: size }, (_, i) => (
          <span
            key={i}
            className={
              "h-[5px] w-[5px] rounded-full " +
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
  const reason =
    row.variants?.winner && row.lane === "done"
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
    reason ||
    row.step ||
    (row.duty?.status === "queued" && row.duty.needsScreen
      ? gt`Waiting for a desktop`
      : category !== title
        ? category
        : "");
  return (
    <>
      {!list && (row.duty?.priority || row.duty?.screen || row.duty?.resumed) && (
        <span className="mb-2 flex flex-wrap items-center gap-2 text-[11px] leading-4 text-muted-foreground">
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
        className={
          list
            ? "min-w-0 flex-1 truncate text-sm"
            : "block text-[14px] font-medium leading-[1.4] tracking-[-0.012em] text-foreground"
        }
      >
        <span className={list ? "truncate" : "line-clamp-3 wrap-anywhere"} dir="auto">
          {title}
        </span>
      </span>
      {(sub || detail) && (!list || category) && (
        <span
          className={
            list
              ? "hidden min-w-0 w-[24%] items-center gap-1.5 truncate text-xs text-muted-foreground @xl:flex"
              : "mt-1 flex min-w-0 items-center gap-1.5 text-[12px] leading-5 text-muted-foreground"
          }
        >
          {detail &&
            (list ? (
              <span className="shrink-0 tabular-nums">{detail}</span>
            ) : (
              <StepMarks detail={detail} lane={row.lane} />
            ))}
          <span
            className={
              "truncate " +
              (reason
                ? row.lane === "done"
                  ? "text-emerald-700 dark:text-emerald-400"
                  : "font-medium text-orange-700 dark:text-orange-300"
                : "")
            }
          >
            {sub}
          </span>
        </span>
      )}
      <span
        className={
          list
            ? "flex min-w-0 w-[31%] items-center gap-2 text-xs text-muted-foreground"
            : "mt-3.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
        }
      >
        {row.members?.length ? (
          <UsersRoundIcon className="size-3.5 shrink-0" />
        ) : (
          <RowFace row={row} />
        )}
        <span className="min-w-0 flex-1 truncate">{owner}</span>
        <span
          className={
            "ms-auto flex shrink-0 items-center gap-1 " +
            (deadline && Date.parse(deadline) < Date.parse(minute + "Z")
              ? "text-destructive [&_time]:text-destructive"
              : "")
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
  const [folded, toggle] = useState<Partial<Record<Lane, boolean>>>({});
  const list = board.list;
  const matches = rows.filter(board.matches);
  const filtering = props.search.trim().length > 0 || board.filter !== "all";
  const columns = (["waiting", "running", "blocked", "review", "done"] as const).map((lane) => ({
    lane,
    col: matches.filter((row) => row.lane === lane),
  }));
  const populated = columns.filter((column) => column.col.length).length;
  const [drag, setDrag] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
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
      {board.filter !== "all" && (
        <div className="flex items-center gap-2 border-b px-5 py-2 text-xs text-muted-foreground">
          {board.filter === "me"
            ? gt`My tasks`
            : board.filter === "attention"
              ? gt`Needs my attention`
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
        <div
          className={
            list
              ? "flex-1 overflow-y-auto px-4 pb-8 @3xl:px-6"
              : "flex min-h-0 flex-1 snap-x gap-3 overflow-x-auto px-4 pt-2 pb-4 [scrollbar-width:thin] @4xl:px-5"
          }
        >
          {columns.map(({ lane, col }) => {
            const canDrop = !!drag && drag.lane !== lane && (lane === "waiting" || lane === "done");
            if (
              !col.length &&
              !canDrop &&
              (list || (!board.empty && (filtering || lane !== "waiting" || populated > 2)))
            )
              return null;
            const label = lanes[lane].title;
            const collapsed = list && folded[lane];
            return (
              <section
                key={lane}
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
                    : (board.empty || populated === 5
                        ? "min-w-[min(84cqw,clamp(188px,calc(20cqw-20px),244px))]"
                        : "min-w-[min(84cqw,clamp(188px,calc(25cqw-20px),244px))]") +
                      " flex min-h-0 max-w-[410px] flex-1 snap-start scroll-ms-4 flex-col rounded-2xl bg-linear-to-b from-foreground/[0.043] via-foreground/[0.022] to-transparent dark:from-white/[0.06] dark:via-white/[0.025]") +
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
                  <div
                    className={
                      list
                        ? "divide-y divide-border/60"
                        : "min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain px-2 pt-0.5 pb-3 [scrollbar-width:thin]"
                    }
                  >
                    {col.map((row) => {
                      const canMove = manual(row) && access.canMutateTasks && !busy;
                      const checked = row.lane === "done";
                      return (
                        <article
                          key={row.key}
                          data-work-card={row.key}
                          {...(row.task
                            ? targetProps({
                                kind: "task",
                                task: row.task,
                                environmentId,
                                projectId,
                              })
                            : {})}
                          draggable={canMove || !!row.task}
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
                            "group relative flex min-w-0 items-start transition-colors " +
                            (list
                              ? "rounded-md hover:bg-muted/70"
                              : "rounded-[11px] bg-background shadow-[0_1px_2px_#0000000c,0_3px_8px_#00000004] ring-1 ring-foreground/[0.075] transition-shadow hover:shadow-[0_3px_10px_#00000010] hover:ring-foreground/15 dark:bg-white/[0.04] dark:ring-white/[0.08] dark:hover:bg-white/[0.065]") +
                            (drag?.key === row.key ? " opacity-50" : "")
                          }
                        >
                          {canMove && (
                            <button
                              type="button"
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
                                ? "flex min-h-11 items-center gap-3 px-2 py-2"
                                : "block w-full px-3.5 py-3") +
                              (canMove ? " ps-9" : "")
                            }
                            aria-label={[row.title, row.process?.method.name, row.step]
                              .filter(Boolean)
                              .join(" · ")}
                            {...quickLook({ kind: "task", row, open: () => open(row) })}
                            onClick={() => open(row)}
                          >
                            <Summary row={row} list={list} />
                          </button>
                          <div className="absolute end-1.5 top-1.5 z-[1] hidden gap-0.5 rounded-lg border bg-popover p-0.5 shadow-sm group-hover:flex group-focus-within:flex [@media(hover:none)]:flex">
                            {row.task && (
                              <TransferButton
                                parcel={{ kind: "task", task: row.task, environmentId, projectId }}
                              />
                            )}
                            <WorkActions row={row} />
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
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </MovingBoard>
  );
}
