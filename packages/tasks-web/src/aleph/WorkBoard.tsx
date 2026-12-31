import { useState, useRef } from "react";
import { useGT } from "gt-react";
import {
  CircleCheckIcon,
  ClipboardListIcon,
  UserIcon,
  LayersIcon,
  UsersRoundIcon,
  GripVerticalIcon,
  CalendarClockIcon,
  PlusIcon,
  MessageSquareIcon,
} from "lucide-react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  type Bot,
  PERSON_DONE_STATUS,
  PERSON_OPEN_STATUS,
  TaskId,
} from "@t3tools/tasks-contracts/v1";
import { randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";
import { BotAvatar } from "../bots/botData.tsx";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";
import { type Row, type Lane } from "./workCenterModel.ts";

type Shared = { environmentId: EnvironmentId; projectId: ProjectId; refresh: () => void };
type Props = Shared & {
  rows: readonly Row[];
  bots: readonly Bot[];
  open: (row: Row) => void;
  search: string;
  assignTo?: string | undefined;
  onAssigned: () => void;
};
export function useLanes() {
  const gt = useGT();
  return {
    waiting: { title: gt`Queue`, dot: "bg-zinc-400" },
    running: { title: gt`In progress`, dot: "bg-sky-500" },
    blocked: { title: gt`Needs you`, dot: "bg-orange-500" },
    review: { title: gt`To verify`, dot: "bg-violet-500" },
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
  return (
    <time
      className="text-[11px] whitespace-nowrap tabular-nums text-muted-foreground"
      dateTime={value}
      title={d.toLocaleString()}
    >
      {d.toDateString() === new Date().toDateString()
        ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
        : d.toLocaleDateString([], { month: "short", day: "numeric" })}
    </time>
  );
}
export default function WorkBoard(props: Props) {
  const { rows, open, environmentId, projectId, refresh } = props;
  const gt = useGT(),
    lanes = useLanes(),
    origin = useOrigin();
  const access = useTasksWebAccess(environmentId);
  const [picker, setPicker] = useState(false);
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
      await client.update({
        id: task.id,
        status: lane === "done" ? PERSON_DONE_STATUS : PERSON_OPEN_STATUS,
      });
    } catch {
      setFailed(true);
    } finally {
      lock.current = false;
      setBusy(false);
      refresh();
    }
  };
  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      {failed && (
        <p
          role="alert"
          className="px-5 py-2 text-sm text-destructive"
        >{gt`This task changed. Check its current status before moving it.`}</p>
      )}
      {access.canMutateTasks && (picker || props.assignTo) ? (
        <CreateTask
          {...props}
          close={() => {
            setPicker(false);
            props.onAssigned();
          }}
        />
      ) : null}
      <div className="flex min-h-0 flex-1 gap-2 overflow-x-auto px-3 pb-4 @4xl:gap-2.5 @4xl:px-4">
        {(Object.keys(lanes) as Lane[]).map((lane) => {
          const col = rows.filter((r) => r.lane === lane),
            setting = lanes[lane];
          const canDrop = drag && drag.lane !== lane && (lane === "waiting" || lane === "done");
          return (
            <section
              key={lane}
              onDragOver={(e) => {
                if (canDrop) e.preventDefault();
              }}
              onDrop={(e) => {
                if (canDrop) {
                  e.preventDefault();
                  void move(drag, lane);
                }
                setDrag(null);
              }}
              className={
                "flex min-w-[143px] @4xl:min-w-[158px] flex-1 flex-col overflow-hidden rounded-xl border border-transparent " +
                (canDrop ? "border-primary/20 bg-primary/5" : "bg-foreground/[0.03]")
              }
            >
              <header className="flex h-11 shrink-0 items-center gap-1.5 px-2.5 text-[13px] font-medium @4xl:gap-2 @4xl:px-3">
                <span className={"size-2 shrink-0 rounded-full " + setting.dot} />
                <span className="truncate" title={setting.title}>
                  {setting.title}
                </span>
                <span className="text-xs tabular-nums text-muted-foreground">{col.length}</span>
                {lane === "waiting" && access.canMutateTasks && !picker && !props.assignTo && (
                  <Button
                    aria-label={gt`New task`}
                    title={gt`New task`}
                    variant="ghost"
                    size="icon-xs"
                    className="ms-auto"
                    onClick={() => setPicker(true)}
                  >
                    <PlusIcon />
                  </Button>
                )}
              </header>
              <div className="min-h-0 space-y-2 overflow-y-auto px-2 pb-3">
                {col.map((row) => {
                  const canMove = manual(row) && access.canMutateTasks && !busy;
                  const deadline = row.team?.brief.deadline;
                  const step = row.process;
                  return (
                    <article
                      key={row.key}
                      draggable={canMove}
                      onDragStart={(e) => {
                        if (!canMove) return;
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", "");
                        setDrag(row);
                      }}
                      onDragEnd={() => setDrag(null)}
                      className="group relative overflow-hidden rounded-[10px] border border-foreground/[0.07] bg-background shadow-xs transition-shadow hover:shadow-sm"
                    >
                      <button
                        className="block w-full space-y-2 px-2 py-2.5 @4xl:space-y-2.5 @4xl:p-3 text-start outline-offset-[-3px]"
                        onClick={() => open(row)}
                      >
                        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <RowFace row={row} />
                          <span className="truncate">{origin(row)}</span>
                          {canMove && <GripVerticalIcon className="ms-auto size-3.5 cursor-grab" />}
                        </div>
                        <div
                          className="line-clamp-4 text-[13px] leading-5 font-medium wrap-anywhere"
                          dir="auto"
                        >
                          {row.title}
                        </div>
                        {step ? (
                          <div className="space-y-1.5">
                            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                              <LayersIcon className="size-3.5" />
                              <span className="truncate">{step.method.name}</span>
                              <span className="ms-auto">
                                {Math.min(step.current + 1, step.count)}/{step.count}
                              </span>
                            </div>
                            <div className="h-1 rounded-full bg-muted">
                              <div
                                className="h-full rounded-full bg-sky-500/75"
                                style={{
                                  width:
                                    step.phase === "done"
                                      ? "100%"
                                      : (100 * step.current) / Math.max(1, step.count) + "%",
                                }}
                              />
                            </div>
                          </div>
                        ) : row.discussion ? (
                          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            <MessageSquareIcon className="size-3.5 shrink-0" />
                            <span className="truncate" title={row.discussion.names.join(", ")}>
                              {row.discussion.names.join(", ")}
                            </span>
                            <span className="ms-auto">
                              {row.discussion.completed}/{row.discussion.participants.length}
                            </span>
                          </div>
                        ) : row.team?.run ? (
                          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            <UsersRoundIcon className="size-3.5" />
                            {row.team.run.budgetHold
                              ? gt`Budget paused`
                              : row.team.run.queuePausedAt
                                ? gt`Queue paused`
                                : row.team.run.phase === "stale"
                                  ? gt`Sources changed`
                                  : row.team.run.phase === "coordinator"
                                    ? gt`Final review`
                                    : gt`Specialists`}
                            <span className="ms-auto">{row.team.run.assignments.length}</span>
                          </div>
                        ) : row.task?.audience !== "person" && row.task ? (
                          <p className="truncate text-xs text-muted-foreground">
                            {row.task.status}
                          </p>
                        ) : null}
                        <div className="flex items-center gap-1.5">
                          {deadline && row.lane !== "done" && (
                            <span
                              className={
                                +new Date(deadline) < Date.now()
                                  ? "text-destructive"
                                  : "text-muted-foreground"
                              }
                            >
                              <CalendarClockIcon className="size-3.5" />
                            </span>
                          )}
                          {row.bot && (row.process || row.team) && (
                            <span className="truncate text-xs text-muted-foreground">
                              {row.bot.agent.name}
                            </span>
                          )}
                          <span className="ms-auto" />
                          <ShortDate value={deadline ?? row.stamp} />
                        </div>
                      </button>
                      {canMove && (
                        <button
                          className="flex w-full items-center gap-1.5 border-t px-3 py-1.5 text-start text-xs text-muted-foreground hover:bg-muted"
                          onClick={() => void move(row, lane === "done" ? "waiting" : "done")}
                        >
                          <CircleCheckIcon className="size-3.5" />
                          {lane === "done" ? gt`Restore` : gt`Mark done`}
                        </button>
                      )}
                    </article>
                  );
                })}
                {!col.length && (
                  <p className="px-2 pt-2 text-xs text-muted-foreground">
                    {props.search
                      ? gt`No matches`
                      : lane === "blocked"
                        ? gt`No decisions pending`
                        : gt`Empty`}
                  </p>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function CreateTask({
  environmentId,
  projectId,
  bots,
  assignTo,
  refresh,
  close,
}: Props & { close: () => void }) {
  const gt = useGT();
  const access = useTasksWebAccess(environmentId);
  const [who, choose] = useState(assignTo ?? "");
  const [title, name] = useState("");
  const [body, describe] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const id = useRef<string | null>(null);
  const options = bots.filter(
    (b) =>
      b.agent.enabled && !b.agent.archivedAt && b.projectId === projectId && access.canMutateAgents,
  );
  const agent = options.find((b) => b.agent.id === who);
  const send = async () => {
    if (!title.trim() || saving || (!agent && who) || !access.canMutateTasks) return;
    setSaving(true);
    setError(false);
    const requestId = (id.current ??= randomUUID());
    try {
      const client = readTasksWebClient(environmentId);
      const item = { title: title.trim(), description: body.trim() };
      if (agent) await client.bots.assign({ agentId: agent.agent.id, requestId, ...item });
      else
        await client.tasks.create({
          ...item,
          id: TaskId.make(requestId),
          projectId,
          status: PERSON_OPEN_STATUS,
          audience: "person",
        });
      refresh();
      close();
    } catch {
      setError(true);
      refresh();
    } finally {
      setSaving(false);
    }
  };
  return (
    <form
      className="mx-4 mb-3 grid shrink-0 gap-2 rounded-xl border bg-background p-3"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <div className="flex items-center gap-3">
        <input
          autoFocus
          maxLength={240}
          className="min-w-0 flex-1 bg-transparent px-1 text-[14px] font-medium outline-none"
          placeholder={gt`Task title`}
          aria-label={gt`Task title`}
          value={title}
          disabled={saving}
          onChange={(e) => {
            name(e.target.value);
            id.current = null;
          }}
        />
        <select
          className="max-w-[40%] rounded-md border bg-background px-2 py-1 text-sm"
          aria-label={gt`Assignee`}
          disabled={saving}
          value={who}
          onChange={(e) => {
            choose(e.target.value);
            id.current = null;
          }}
        >
          <option value="">{gt`My task`}</option>
          {options.map((b) => (
            <option key={b.agent.id} value={b.agent.id}>
              {b.agent.name}
            </option>
          ))}
        </select>
      </div>
      <Textarea
        rows={2}
        maxLength={12000}
        value={body}
        disabled={saving}
        onChange={(e) => {
          describe(e.target.value);
          id.current = null;
        }}
        placeholder={gt`Instructions and expected result`}
      />
      <div className="flex items-center justify-end gap-2">
        {error && (
          <span
            role="alert"
            className="me-auto text-xs text-destructive"
          >{gt`Check the board before retrying. The task was not confirmed.`}</span>
        )}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={close}
          disabled={saving}
        >{gt`Cancel`}</Button>
        <Button type="submit" size="sm" disabled={saving || !title.trim() || (!agent && !!who)}>
          {agent ? gt`Assign to agent` : gt`Add task`}
        </Button>
      </div>
    </form>
  );
}
