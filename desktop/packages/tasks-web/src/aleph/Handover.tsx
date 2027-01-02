import { useState, useRef } from "react";
import { useGT } from "gt-react";
import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  UserRoundCheckIcon,
  MonitorIcon,
  PauseIcon,
  ChevronRightIcon,
  CircleDashedIcon,
  CheckCircle2Icon,
  CircleDotIcon,
  CirclePauseIcon,
  ArrowLeftRightIcon,
  OctagonAlertIcon,
} from "lucide-react";
import type { Bot, StaffItem, StaffAction } from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { BotAvatar } from "../bots/botData.tsx";
import { Choice, Field, Check } from "../workspaces/Fields.tsx";
import { readTasksWebClient } from "../environmentApi.ts";
import { useOpenTask } from "../ui/openTask.ts";
import { ShortDate } from "./WorkBoard.tsx";
import { workerRef, useStationNames, type Place } from "./Station.tsx";
import type { Change } from "./RosterEditor.tsx";

export type WorkListProps = Place & {
  bots: readonly Bot[];
  items: readonly StaffItem[];
  screen: (item: StaffItem) => void;
  send: Change;
  workspace: (id: string) => void;
};
function useLabels() {
  const gt = useGT();
  return {
    active: {
      Icon: CircleDotIcon,
      name: gt`In progress`,
      color: "text-emerald-600 dark:text-emerald-400",
    },
    queued: { Icon: CircleDashedIcon, name: gt`Queued`, color: "text-muted-foreground" },
    stopping: { Icon: CirclePauseIcon, name: gt`Stopping`, color: "text-muted-foreground" },
    held: {
      Icon: CirclePauseIcon,
      name: gt`Needs review`,
      color: "text-amber-600 dark:text-amber-400",
    },
    complete: {
      Icon: CheckCircle2Icon,
      name: gt`Completed`,
      color: "text-blue-600 dark:text-blue-400",
    },
    closed: { Icon: CheckCircle2Icon, name: gt`Closed`, color: "text-muted-foreground" },
    replaced: { Icon: ArrowLeftRightIcon, name: gt`Handed over`, color: "text-muted-foreground" },
  };
}
function ProgressDetail({ entry, ctx }: { entry: StaffItem; ctx: WorkListProps }) {
  const gt = useGT(),
    tasks = useOpenTask();
  const states = useLabels();
  const change = ctx.send;
  const [grant, release] = useState<{
    revision: number;
    names: string[];
    previous: boolean;
  } | null>(null);
  const [approved, allow] = useState(false);
  const begin = async () => {
    freeze(entry.revision);
    warn("");
    allow(false);
    release(null);
    if (entry.workspace) {
      wait(true);
      try {
        const data = await readTasksWebClient(ctx.environmentId).bots.workspaceCase({
          projectId: ctx.projectId,
          id: entry.group,
        });
        const stage = data.stages[data.current];
        if (
          !stage ||
          data.phase !== "running" ||
          !(data.taskId === entry.taskId || data.parallel?.some((p) => p.taskId === entry.taskId))
        )
          throw Error();
        release({
          revision: data.revision,
          names: [...stage.templates, ...stage.files.map((n) => data.files[n]!)].map((f) => f.name),
          previous:
            !!data.reports?.length ||
            stage.receivePrevious ||
            data.history.at(-1)?.stage === data.current,
        });
      } catch {
        warn(gt`The step changed. Review the current case in Workspaces.`);
        return;
      } finally {
        wait(false);
      }
    }
    prepare("transfer");
  };
  const [backup, select] = useState(entry.backup?.id as string | undefined);
  const [next, setNext] = useState(entry.note?.next ?? "");
  const [resolution, verify] = useState("");
  const [reset, confirmReset] = useState(false);
  const [action, prepare] = useState<"stop" | "finish" | "transfer" | null>(null);
  const lock = useRef(false);
  const [busy, wait] = useState(false);
  const [error, warn] = useState("");
  const [at, freeze] = useState(entry.revision);
  const available = ctx.bots.filter(
    (b) => b.agent.runOn == null && b.agent.enabled && !b.agent.archivedAt,
  );
  const to = available.find((b) => b.agent.id === backup);
  const rejected = entry.reason;
  const notes = entry.note;
  const lost = !entry.screen && entry.app !== "none";
  const actions = {
    pending: gt`Not verified`,
    unknown: gt`Unknown`,
    none: gt`No action reported`,
    confirmed: gt`Confirmed by the agent`,
  };
  const reasons: Record<string, string> = {
    failed: gt`The agent stopped with an error.`,
    interrupted: gt`The run was interrupted.`,
    stopped: gt`Work stopped by request.`,
    unavailable: gt`A separate desktop could not be allocated. Check Linux dependencies and memory.`,
    changed: gt`The role or task changed after approval. Review before resuming.`,
    lost: gt`The desktop is no longer available. Review saved files before continuing.`,
    blocked: gt`The run needs additional permission or a decision.`,
    uncertain: gt`The last operation has no verified result.`,
    review: gt`The agent returned a question or an incomplete result.`,
  };
  const submit = async (c: StaffAction["change"]) => {
    if (lock.current) return;
    lock.current = true;
    wait(true);
    warn("");
    try {
      await change(c);
      prepare(null);
    } catch {
      warn(gt`The assignment changed or the replacement needs more access. Review and retry.`);
    } finally {
      wait(false);
      lock.current = false;
    }
  };
  const before = ctx.items.find((i) => i.taskId === entry.previous);
  const prior = ctx.bots.find((b) => b.agent.id === before?.worker.id);
  const title = states[entry.status].name;
  const sections = [
    ...(entry.goal.length > 72 ? [[gt`Original request`, entry.goal]] : []),
    [gt`Individual assignment`, entry.instructions !== entry.goal ? entry.instructions : ""],
    [
      gt`Plan`,
      entry.plan
        .replace(/^completed: /gm, "✓ ")
        .replace(/^(?:in_progress|inProgress|running): /gm, "→ ")
        .replace(/^pending: /gm, "○ "),
    ],
    [gt`Completed steps`, notes?.done],
    [gt`Intermediate result`, notes?.result],
    [gt`Sources`, notes?.sources],
    [gt`Decisions made`, notes?.decisions],
    [gt`Last report`, entry.output],
    [gt`Next step`, entry.status === "complete" ? "" : notes?.next],
  ];
  return (
    <div className="space-y-3 pb-4 pt-2 @md:px-9">
      <div className="flex flex-wrap gap-1">
        {entry.screen && (
          <Button size="sm" variant="outline" onClick={() => ctx.screen(entry)}>
            <MonitorIcon />
            {gt`Open desktop`}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          onClick={() => tasks.open(ctx.environmentId, entry.taskId)}
        >
          {gt`Open task`}
          <ArrowUpRightIcon />
        </Button>
        {entry.workspace && (
          <Button size="sm" variant="ghost" onClick={() => ctx.workspace(entry.group)}>
            {gt`Open case`}
            <ArrowUpRightIcon />
          </Button>
        )}
        {entry.previous && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => entry.previous && tasks.open(ctx.environmentId, entry.previous)}
          >
            {gt`Previous attempt`}
            {prior ? " · " + prior.agent.name : ""}
          </Button>
        )}
        {["active", "queued"].includes(entry.status) && (
          <Button
            size="sm"
            variant="outline"
            className="ms-auto"
            onClick={() => prepare(action === "stop" ? null : "stop")}
          >
            <PauseIcon />
            {gt`Stop work`}
          </Button>
        )}
      </div>
      {entry.status === "held" && (
        <p className="text-[13px] leading-relaxed text-muted-foreground">
          {reasons[rejected] ?? title}
        </p>
      )}
      <dl className="space-y-2.5 text-[13px]">
        {sections.map(([key, text]) =>
          text ? (
            <div key={key} className="grid gap-1 @lg:grid-cols-[145px_minmax(0,1fr)]">
              <dt className="text-muted-foreground">{key}</dt>
              <dd className="max-h-44 overflow-y-auto whitespace-pre-wrap break-words leading-5 select-text">
                {text}
              </dd>
            </div>
          ) : null,
        )}
      </dl>
      {(entry.risk || notes?.operation) && (
        <div className="flex gap-2 rounded-xl bg-amber-500/8 p-3 text-[13px] leading-5">
          <OctagonAlertIcon className="mt-0.5 size-4 shrink-0 text-amber-600" />
          <div>
            {notes?.operation && (
              <p className="font-medium">
                {notes.operation} · {actions[notes.effect]}
              </p>
            )}
            {entry.risk && (
              <p>{gt`Verify what actually happened before continuing. The previous run may have sent data or changed a file.`}</p>
            )}
          </div>
        </div>
      )}
      {entry.status === "held" && !action && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy} onClick={() => void begin()}>
            <UserRoundCheckIcon />
            {gt`Choose who continues`}
          </Button>
          {!entry.workspace && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => prepare("finish")}
            >{gt`End assignment`}</Button>
          )}
        </div>
      )}
      {action === "transfer" && entry.status === "held" && (
        <div className="space-y-3 rounded-xl border p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[13px] font-medium">{gt`Continue with`}</span>
            <Choice
              label={gt`Continue with`}
              value={backup ?? null}
              options={available.map((b) => ({
                id: b.agent.id,
                name: b.agent.name + " · " + b.agent.config.modelSelection.model,
              }))}
              onChange={(id) => {
                select(id);
                allow(false);
              }}
            />
          </div>
          {grant && (
            <div className="space-y-2 border-y py-3">
              <p className="text-[13px] leading-relaxed">{gt`Only this step changes. The selected agent will receive the case brief and these materials.`}</p>
              <p className="text-xs text-muted-foreground">
                {[...grant.names, ...(grant.previous ? [gt`Previous results`] : [])].join(" · ") ||
                  gt`No attached files`}
              </p>
              <Check
                label={gt`Allow this agent to receive this step’s materials`}
                value={approved}
                onChange={allow}
              />
            </div>
          )}
          {entry.risk && (
            <Field
              value={resolution}
              onChange={verify}
              label={gt`What have you verified? Which actions must not be repeated?`}
            />
          )}
          <Field
            label={gt`Where to continue`}
            value={next}
            onChange={setNext}
            placeholder={gt`Explain the next safe step.`}
          />
          {lost ? (
            <Check
              value={reset}
              onChange={confirmReset}
              label={gt`Start a fresh desktop. Unsaved windows cannot be restored.`}
            />
          ) : (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {entry.screen
                ? gt`The replacement takes over the same desktop, including its open windows. Private chats are excluded.`
                : gt`Only this assignment, its plan and its saved progress move to the new chat.`}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => prepare(null)}>{gt`Cancel`}</Button>
            <Button
              size="sm"
              disabled={
                busy ||
                !to ||
                (entry.workspace && !approved) ||
                !next.trim() ||
                (entry.risk && !resolution.trim()) ||
                (lost && !reset)
              }
              onClick={() =>
                to &&
                void submit({
                  kind: "handover",
                  taskId: entry.taskId,
                  revision: at,
                  ...(grant ? { caseRevision: grant.revision } : {}),
                  to: workerRef(to),
                  resolution: resolution.trim(),
                  resume: next.trim(),
                  fresh: lost,
                })
              }
            >
              {gt`Continue work`}
              <ArrowRightIcon />
            </Button>
          </div>
        </div>
      )}
      {(action === "stop" || action === "finish") && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border p-3">
          <p className="me-auto max-w-md text-xs leading-relaxed">
            {action === "stop"
              ? gt`Stop the run and keep the latest checkpoint and live desktop for review?`
              : gt`Close the temporary desktop and finish this assignment? Save any open documents first.`}
          </p>
          <Button variant="ghost" size="sm" onClick={() => prepare(null)}>{gt`Cancel`}</Button>
          <Button
            size="sm"
            disabled={busy}
            onClick={() =>
              void submit({ kind: action, taskId: entry.taskId, revision: entry.revision })
            }
          >{gt`Confirm`}</Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
export function WorkList({
  ctx,
  initial,
  compact = false,
}: {
  ctx: WorkListProps;
  initial?: string | undefined;
  compact?: boolean;
}) {
  const gt = useGT(),
    labels = useLabels(),
    names = useStationNames();
  const [opened, open] = useState(initial ?? "");
  const [filter, show] = useState("all");
  const items = ctx.items.filter(
    (item) =>
      filter === "all" ||
      (filter === "live" && ["active", "queued", "stopping"].includes(item.status)) ||
      item.status === filter,
  );
  return (
    <div className="space-y-2">
      {!compact && (
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[15px] font-medium">{gt`Assignment history`}</h3>
          <div className="w-40 max-w-[50%]">
            <Choice
              label={gt`Status`}
              value={filter}
              options={[
                { id: "all", name: gt`All tasks` },
                { id: "live", name: gt`In progress` },
                { id: "held", name: gt`Needs review` },
                { id: "complete", name: gt`Completed` },
              ]}
              onChange={show}
            />
          </div>
        </div>
      )}
      {!items.length && (
        <p className="py-6 text-center text-[13px] text-muted-foreground">{gt`No assignments here yet.`}</p>
      )}
      <div className="divide-y border-y empty:hidden">
        {items.map((item) => {
          const bot = ctx.bots.find((b) => b.agent.id === item.worker.id);
          const { Icon, name, color } = labels[item.status];
          const isOpen = opened === item.taskId;
          return (
            <div key={item.taskId}>
              <button
                type="button"
                className="flex w-full items-center gap-2.5 rounded-lg py-3 text-start hover:bg-muted/40"
                onClick={() => open(isOpen ? "" : item.taskId)}
                aria-expanded={isOpen}
              >
                {bot && (
                  <BotAvatar
                    state={item.status === "active" ? "working" : "idle"}
                    id={bot.agent.id}
                    appearance={bot.appearance}
                    size={26}
                  />
                )}
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 text-[13px] font-medium wrap-anywhere" dir="auto">
                    {item.goal}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {[
                      bot?.agent.name,
                      item.app !== "none" && names[item.app],
                      item.supervised && gt`Practice`,
                      item.priority && gt`High priority`,
                      item.previous && gt`Resumed`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <span className="flex items-center gap-1.5 text-xs">
                  <Icon className={`size-3.5 ${color}`} />
                  {name}
                </span>
                <span className="hidden text-xs text-muted-foreground @lg:block">
                  <ShortDate value={item.updated} />
                </span>
                <ChevronRightIcon
                  className={`size-3.5 text-muted-foreground ${isOpen ? "rotate-90" : ""}`}
                />
              </button>
              {isOpen && <ProgressDetail entry={item} ctx={ctx} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}
