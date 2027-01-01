import { useState, useEffect, useRef, useMemo } from "react";
import { useGT } from "gt-react";
import {
  MoveRightIcon,
  WorkflowIcon,
  ArrowUpRightIcon,
  MinusIcon,
  PlusIcon,
  MaximizeIcon,
  CircleDotIcon,
} from "lucide-react";
import {
  teamPhases,
  type Bot,
  type WorkspaceCase,
  type WorkspaceExchange,
  type TaskId,
  type DirectionTask,
} from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  Dialog,
  DialogHeader,
  DialogDescription,
  DialogTitle,
  DialogPopup,
} from "../../../../apps/web/src/components/ui/dialog.tsx";
import { readTasksWebClient } from "../environmentApi.ts";
import { useOpenTask } from "../ui/openTask.ts";
import { BotAvatar } from "../bots/botData.tsx";
import { metadataOf, taskLane, type Row, type Lane, type Overview } from "./workCenterModel.ts";
import { useLanes, StatusMark } from "./WorkBoard.tsx";
import { FollowCase } from "./DesktopWatch.tsx";
import type { Place } from "./Station.tsx";

type Node = {
  id: string;
  after: readonly string[];
  title: string;
  actor?: Bot | undefined;
  taskId?: TaskId | undefined;
  lane: Lane;
  label: string;
  preview?: string | undefined;
};
type Details = { record?: WorkspaceCase; exchange?: WorkspaceExchange };
type Args = Place & {
  row: Row;
  data: Overview;
  bots: readonly Bot[];
  open: (row: Row) => void;
  close: () => void;
};
const width = 208,
  height = 86,
  gapX = 58,
  gapY = 24,
  pad = 30;
function projectGraph(row: Row, data: Overview, bots: readonly Bot[], details: Details) {
  const nodes: Node[][] = [];
  const byId = new Map<string, Bot>(bots.map((b) => [b.agent.id, b]));
  const tasks = new Map(data.tasks.map((t) => [t.id, t]));
  const owner = (t: DirectionTask) => {
    const id = t.activeAgentId ?? metadataOf(t).botId;
    return typeof id === "string" ? byId.get(id) : undefined;
  };
  const live = (taskId: TaskId | undefined, lane: Lane) => {
    const task = taskId && tasks.get(taskId);
    return task ? taskLane(task) : lane;
  };
  const record = details.record;
  const team = row.team?.brief.team;
  const parts = row.team?.run?.assignments;
  if (record) {
    let previous: string[] = [];
    for (const [index, stage] of record.stages.entries()) {
      const done = record.phase === "done" || index < record.current;
      const current = index === record.current && !done;
      const lane: Lane = done ? "done" : current ? row.lane : "waiting";
      const last = record.history.findLast(
        (h) => h.stage === index && (h.decision === "approved" || h.decision === "passed"),
      );
      const reports = last?.reports ?? (current ? record.reports : undefined);
      const prefix = "stage" + index;
      if (stage.specialists?.length) {
        const parallel = stage.specialists.map((s, n): Node => {
          const result = reports?.[n];
          const id = current
            ? record.parallel?.find((t) => t.agentId === s.agentId)?.taskId
            : undefined;
          return {
            id: prefix + "/" + n,
            after: previous,
            title: s.agentName,
            actor: byId.get(s.agentId),
            taskId: result?.taskId ?? id,
            label: s.instruction,
            lane: done || result ? "done" : live(id, "waiting"),
            preview: result?.text ?? s.instruction,
          };
        });
        nodes.push(parallel);
        previous = parallel.map((p) => p.id);
      }
      const taskId =
        last?.taskId ?? (current && !record.parallel?.length ? record.taskId : undefined);
      nodes.push([
        {
          id: prefix,
          after: previous,
          title: stage.agentName,
          actor: byId.get(stage.agentId),
          taskId,
          lane: current && record.parallel?.length ? "waiting" : lane,
          label: index + 1 + ". " + stage.name,
          preview:
            last?.result ?? (current ? record.pending?.result : undefined) ?? stage.instruction,
        },
      ]);
      previous = [prefix];
    }
  } else if (team && parts) {
    const phases = teamPhases(team.leadId, parts);
    const names = new Map(team.members.map((m) => [m.agentId, m.role]));
    for (const ids of phases ?? []) {
      if (!ids.length) continue;
      nodes.push(
        ids.map((id) => {
          const a = parts.find((p) => p.agentId === id)!;
          const actor = byId.get(id);
          const after =
            id === team.leadId
              ? parts.filter((p) => p.agentId !== id).map((p) => p.agentId)
              : (a.after ?? []);
          return {
            id,
            after,
            actor,
            title: actor?.agent.name ?? names.get(id) ?? a.instruction,
            taskId: a.taskId ?? undefined,
            label: names.get(id) ?? a.instruction,
            preview: a.instruction,
            lane:
              a.reused || row.team?.run?.accepted
                ? "done"
                : live(
                    a.taskId ?? undefined,
                    row.lane === "blocked" && !a.taskId ? "blocked" : "waiting",
                  ),
          };
        }),
      );
    }
  } else if (row.variants || row.discussion) {
    const batch = row.members ?? row.discussion?.participants ?? [];
    const final = details.exchange?.answers.find((a) => a.final)?.taskId ?? row.variants?.merged;
    const before = batch.filter((t) => t.id !== final);
    const each = (t: DirectionTask): Node => {
      const answer = details.exchange?.answers.find((a) => a.taskId === t.id);
      const actor = owner(t);
      return {
        id: t.id,
        title: actor?.agent.name ?? answer?.name ?? t.title,
        actor,
        taskId: t.id,
        after: t.id === final ? (row.variants?.inputs ?? before.map((a) => a.id)) : [],
        label: t.title,
        preview: answer?.text ?? undefined,
        lane: row.variants?.winner === t.id ? "done" : taskLane(t),
      };
    };
    if (before.length) nodes.push(before.map(each));
    const last = batch.find((t) => t.id === final);
    if (last) nodes.push([each(last)]);
  } else if (row.task) {
    const task = row.task;
    const node = (t: DirectionTask, after: string[]): Node => ({
      id: t.id,
      taskId: t.id,
      after,
      title: owner(t)?.agent.name ?? t.title,
      actor: owner(t),
      label: t.title,
      lane: taskLane(t),
    });
    const parent = task.parentTaskId && tasks.get(task.parentTaskId);
    if (parent) nodes.push([node(parent, [])]);
    nodes.push([node(task, parent ? [parent.id] : [])]);
    const children = data.tasks.filter((t) => t.parentTaskId === task.id);
    if (children.length) nodes.push(children.map((t) => node(t, [task.id])));
  }
  if (!nodes.length)
    nodes.push([
      {
        id: row.key,
        title: row.bot?.agent.name ?? row.title,
        actor: row.bot,
        after: [],
        label: row.step ?? row.title,
        taskId: row.task?.id,
        lane: row.lane,
      },
    ]);
  const count = Math.max(...nodes.map((group) => group.length), 1);
  const positions = nodes.flatMap((group, j) =>
    group.map((n, i) => ({
      ...n,
      x: pad + j * (width + gapX),
      y: pad + ((count - group.length) / 2 + i) * (height + gapY),
    })),
  );
  const map = new Map(positions.map((n) => [n.id, n]));
  const links = positions.flatMap((to) =>
    to.after.flatMap((id) => {
      const from = map.get(id);
      return from ? [{ from, to }] : [];
    }),
  );
  return {
    positions,
    links,
    w: pad * 2 + nodes.length * (width + gapX) - gapX,
    h: pad * 2 + count * (height + gapY) - gapY,
  };
}

export default function DependencyMap({
  row,
  data,
  bots,
  open,
  close,
  environmentId,
  projectId,
}: Args) {
  const gt = useGT(),
    lanes = useLanes(),
    task = useOpenTask();
  const [details, show] = useState<Details & { versionKey?: string }>({});
  const [error, warn] = useState(false);
  const [selected, select] = useState("");
  const [hover, point] = useState("");
  const [scale, zoom] = useState(1);
  const viewport = useRef<HTMLDivElement>(null);
  const [size, measure] = useState({ w: 800, h: 360 });
  const api = useMemo(() => readTasksWebClient(environmentId), [environmentId]);
  const caseId = row.process?.id,
    question = row.target.kind === "chat" ? row.target : null;
  const method = question?.id,
    discussionCase = question?.caseId,
    inquiry = question?.questionId;
  const stamp = row.stamp;
  const versionKey = JSON.stringify([
    caseId,
    row.process?.revision,
    method,
    discussionCase,
    inquiry,
    stamp,
  ]);
  const [result, setResult] = useState<{ id: string; value: string }>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- read only the opened run when its version changes, never the editable template.
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const latest: Details = {};
        if (caseId) latest.record = await api.bots.workspaceCase({ projectId, id: caseId });
        if (method && inquiry) {
          const chat = await api.bots.workspaceChat({
            projectId,
            methodId: method,
            caseId: discussionCase ?? null,
            action: { kind: "read", only: inquiry },
          });
          const match = chat.history.find((q) => q.id === inquiry);
          if (match) latest.exchange = match;
        }
        if (active) {
          show({ ...latest, versionKey });
          warn(false);
        }
      } catch {
        if (active) {
          warn(true);
          show({});
        }
      }
    };
    if (caseId || inquiry) void refresh();
    return () => {
      active = false;
    };
  }, [projectId, caseId, method, discussionCase, inquiry, versionKey, api]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fit the scrollable graph to the actual dialog viewport.
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry) measure({ w: entry.contentRect.width, h: entry.contentRect.height });
    });
    if (viewport.current) observer.observe(viewport.current);
    return () => observer.disconnect();
  }, []);
  const graph = useMemo(() => projectGraph(row, data, bots, details), [row, data, bots, details]);
  const focus =
    graph.positions.find((n) => n.id === hover) ||
    graph.positions.find((n) => n.id === selected) ||
    graph.positions.find((n) => n.lane === "blocked") ||
    graph.positions.find((n) => n.lane === "running" || n.lane === "review") ||
    graph.positions.at(-1)!;
  const id = focus.taskId;
  const version = data.tasks.find((t) => t.id === id)?.updatedAt;
  const source = id ? JSON.stringify([id, version, stamp]) : "";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounce hover before loading omitted task content; discard responses for old selections.
  useEffect(() => {
    if (!id) return;
    let active = true;
    const timer = setTimeout(
      () =>
        void api.tasks
          .items({ ids: [id] })
          .then(({ tasks }) => {
            const t = tasks.find(
              (t) =>
                t.id === id &&
                !t.archivedAt &&
                t.projectId === projectId &&
                (!version || t.updatedAt === version),
            );
            if (active && t) setResult({ id: source, value: t.output || t.description || "" });
          })
          .catch(() => {}),
      160,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [id, projectId, source, version, api]);
  const ratio = Math.max(
    0.55,
    Math.min(
      1.35,
      Math.min(1, Math.max(0.76, Math.min(size.w / graph.w, size.h / graph.h))) * scale,
    ),
  );
  const preview =
    (source && result?.id === source ? result.value : "") || focus.preview || focus.label;
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <DialogPopup className="w-[min(94vw,1160px)] max-w-[1160px]">
        <DialogHeader className="pe-12">
          <DialogTitle className="flex items-center gap-2 text-base">
            <WorkflowIcon className="size-4" />
            {gt`Dependency map`}
          </DialogTitle>
          <DialogDescription className="truncate">{row.title}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 overflow-auto">
          <div className="flex items-center gap-1 border-y px-5 py-2 text-xs">
            <span className="me-auto truncate text-muted-foreground">
              {error
                ? gt`Some details are unavailable.`
                : (caseId || inquiry) && details.versionKey !== versionKey
                  ? gt`Loading…`
                  : graph.links.length
                    ? gt`Dependencies` + " · " + graph.links.length
                    : gt`No recorded dependencies`}
            </span>
            {row.process && (
              <FollowCase
                compact
                record={row.process}
                environmentId={environmentId}
                projectId={projectId}
              />
            )}
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Zoom out`}
              onClick={() => zoom(Math.max(0.55, scale - 0.15))}
            >
              <MinusIcon />
            </Button>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Reset zoom`}
              onClick={() => zoom(1)}
            >
              <MaximizeIcon />
            </Button>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Zoom in`}
              onClick={() => zoom(Math.min(1.8, scale + 0.15))}
            >
              <PlusIcon />
            </Button>
          </div>
          <div
            ref={viewport}
            className="flex h-[min(42dvh,460px)] min-h-44 overflow-auto scrollbar-gutter-both bg-muted/30"
            style={{
              backgroundImage:
                "radial-gradient(circle,color-mix(in srgb, currentColor 12%,transparent) 0.8px,transparent 1px)",
              backgroundSize: "15px 15px",
            }}
          >
            <div
              className="relative m-auto shrink-0"
              style={{ width: graph.w * ratio, height: graph.h * ratio }}
            >
              <div
                className="absolute left-0 top-0 origin-top-left"
                style={{ width: graph.w, height: graph.h, transform: "scale(" + ratio + ")" }}
              >
                <svg className="absolute inset-0 size-full text-muted-foreground" aria-hidden>
                  {graph.links.map(({ from, to }) => {
                    const linked = from.id === focus.id || to.id === focus.id;
                    const x = from.x + width,
                      y = from.y + height / 2,
                      end = to.y + height / 2,
                      mid = (x + to.x) / 2;
                    return (
                      <g
                        key={from.id + ":" + to.id}
                        className={linked ? "text-primary" : "text-muted-foreground"}
                        opacity={linked ? 0.86 : 0.36}
                      >
                        <path
                          d={`M${x},${y} C${mid},${y} ${mid},${end} ${to.x - 4},${end}`}
                          fill="none"
                          stroke="currentColor"
                          strokeDasharray={from.lane === "waiting" ? "4 3" : undefined}
                          strokeWidth={linked ? 2 : 1.5}
                        />
                        <path
                          d={`M${to.x - 9},${end - 4} l6,4 -6,4`}
                          stroke="currentColor"
                          strokeWidth="1.5"
                          fill="none"
                        />
                      </g>
                    );
                  })}
                </svg>
                {graph.positions.map((n) => (
                  <button
                    key={n.id}
                    aria-pressed={focus.id === n.id}
                    onMouseEnter={() => point(n.id)}
                    onMouseLeave={() => point("")}
                    onFocus={() => select(n.id)}
                    onClick={() => select(n.id)}
                    style={{ left: n.x, top: n.y, width, height }}
                    className={
                      "absolute flex flex-col gap-1 rounded-xl border bg-background px-3 py-2.5 text-start shadow-sm motion-safe:transition-colors " +
                      (n.id === focus.id
                        ? "border-primary ring-2 ring-primary/15"
                        : n.lane === "blocked"
                          ? "border-amber-500/60"
                          : "")
                    }
                  >
                    <span className="flex w-full items-center gap-2">
                      {n.actor ? (
                        <BotAvatar
                          id={n.actor.agent.id}
                          appearance={n.actor.appearance}
                          state={n.lane === "running" ? "working" : "idle"}
                          size={20}
                        />
                      ) : (
                        <CircleDotIcon className="size-4 text-muted-foreground" />
                      )}
                      <span className="truncate text-sm font-medium">{n.title}</span>
                    </span>
                    <span className="w-full truncate text-xs text-muted-foreground">{n.label}</span>
                    <span className="flex items-center gap-1.5 text-[11px]">
                      <StatusMark lane={n.lane} />
                      {lanes[n.lane].title}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="space-y-2 border-t px-6 pb-5 pt-4">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{focus.title}</span>
              {id && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    close();
                    task.open(environmentId, id);
                  }}
                >
                  {gt`Open task`}
                  <ArrowUpRightIcon />
                </Button>
              )}
              {(row.process || row.team || row.discussion || row.variants) && (
                <Button size="sm" variant="outline" onClick={() => open(row)}>
                  {row.variants
                    ? gt`Compare results`
                    : row.process
                      ? gt`Open case`
                      : row.discussion
                        ? gt`Open discussion`
                        : gt`Open team`}
                  <MoveRightIcon />
                </Button>
              )}
            </div>
            <p
              dir="auto"
              className="max-h-28 overflow-auto whitespace-pre-wrap text-[13px] leading-relaxed wrap-anywhere text-muted-foreground"
            >
              {preview}
            </p>
          </div>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
