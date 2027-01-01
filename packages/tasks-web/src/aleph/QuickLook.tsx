import { SharedTooltipTrigger } from "../../../../apps/web/src/components/ui/shared-tooltip.tsx";
import { agentParticipates } from "./workCenterModel.ts";
import { PreviewLinks, previewRow, type PeekReference } from "./PreviewLinks.tsx";
import { WorkActions } from "./WorkActions.tsx";
import { useState, useEffect, useRef, type ReactNode } from "react";
import { useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  ArrowLeftIcon,
  WaypointsIcon,
  MonitorIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FileDiffIcon,
} from "lucide-react";
import {
  BOTS_RPC_METHODS,
  workspaceResult,
  affectedWorkspaceStages,
  type WorkspaceCase,
  type Bot,
} from "@t3tools/tasks-contracts/v1";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { CaseRoute } from "../workspaces/CaseRoute.tsx";
import { WorkLoading } from "./WorkSearch.tsx";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  Dialog,
  DialogHeader,
  DialogTitle,
  DialogPopup,
  DialogFooter,
  DialogDescription,
} from "../../../../apps/web/src/components/ui/dialog.tsx";
import { useTasksWebAccess, readTasksWebClient } from "../environmentApi.ts";
import { BotAvatar } from "../bots/botData.tsx";
import type { Place } from "./Station.tsx";
import { sourceNotice, type Row } from "./workCenterModel.ts";
import { DesktopFeed, FollowCase, PinButton, type Display } from "./DesktopWatch.tsx";
import { StatusMark, useLanes, ShortDate } from "./WorkBoard.tsx";

type Target = (
  | {
      kind: "resource";
      id: string;
      version: string;
      title: string;
      caption: string;
      preview: ReactNode;
      action: string;
    }
  | {
      kind: "task";
      row: Row;
    }
  | {
      kind: "agent";
      bot: Bot;
      work: readonly Row[];
      detail?: string | undefined;
    }
  | {
      kind: "display";
      display: Display;
      goal?: string | undefined;
    }
) & { open: () => void };

// A single listener for the work center. No keyboard handlers or subscriptions
// per card and no matching by title when different projects use the same names.
const targets = new WeakMap<HTMLElement, Target>();
const previewKey = (target: Target) =>
  target.kind +
  ":" +
  (target.kind === "task"
    ? target.row.key
    : target.kind === "agent"
      ? target.bot.agent.id
      : target.kind === "resource"
        ? target.id
        : JSON.stringify([
            target.display.id,
            target.display.thread,
            target.display.worker?.taskId,
          ]));
function revision(t: Target) {
  switch (t.kind) {
    case "agent":
      return JSON.stringify([
        t.bot.agent.updatedAt,
        t.detail,
        t.work.map((r) => [r.key, r.stamp, r.lane, sourceNotice(r)?.token]),
      ]);
    case "task":
      return JSON.stringify([
        t.row.stamp,
        t.row.lane,
        t.row.process?.revision,
        sourceNotice(t.row)?.token,
        t.row.request,
      ]);
    case "display":
      return JSON.stringify([
        t.display.controlVersion,
        t.display.privacy?.revision,
        t.display.manual,
      ]);
    case "resource":
      return t.version;
  }
}
let onTargetChange: ((key: string) => void) | undefined;
const currentTarget = (key: string) => {
  const node = entry(key);
  return node && targets.get(node);
};
const previewEvent = "aleph-preview-work";
export function previewWork(item: Target) {
  // Menu focus is released before the preview enters its own focus scope.
  const key = previewKey(item);
  requestAnimationFrame(() => window.dispatchEvent(new CustomEvent(previewEvent, { detail: key })));
}
const entry = (key: string) =>
  document.querySelector<HTMLElement>('[data-work-preview="' + CSS.escape(key) + '"]');
type Sequence = { item: Target; keys: string[]; index: number; path?: readonly PeekReference[] };
function capture(item: Target): Sequence {
  const keys = new Set<string>();
  for (const node of document.querySelectorAll<HTMLElement>("[data-work-preview]")) {
    const value = targets.get(node);
    if (value?.kind === item.kind && !node.closest("[hidden],[inert]")) keys.add(previewKey(value));
  }
  keys.add(previewKey(item));
  const order = [...keys];
  return { item, keys: order, index: order.indexOf(previewKey(item)) };
}
function adjacent(sequence: Sequence, move: number): Sequence {
  const keys = sequence.keys;
  for (let i = sequence.index + move; i >= 0 && i < keys.length; i += move) {
    const node = entry(keys[i]!);
    const item = node && targets.get(node);
    if (item) return { item, keys, index: i };
  }
  return sequence;
}
export function quickLook(target: Target) {
  return {
    "aria-keyshortcuts": "Space",
    "data-work-preview": previewKey(target),
    ref: (node: HTMLButtonElement | null) => {
      if (!node) return;
      targets.set(node, target);
      if (onTargetChange) onTargetChange(previewKey(target));
      return () => {
        targets.delete(node);
        if (onTargetChange) onTargetChange(previewKey(target));
      };
    },
  };
}

type PreviewPlace = Place & { bots: readonly Bot[] };
type Links = PreviewPlace & {
  rows: readonly Row[];
  chat: (bot: Bot) => void;
  open: (row: Row) => void;
  onMap?: ((key: string) => void) | undefined;
};
function resolvePeek(rel: PeekReference, place: Links): Target | undefined {
  if (rel.kind === "agent") {
    const bot = place.bots.find((b) => b.agent.id === rel.key);
    if (!bot) return;
    return {
      kind: "agent",
      bot,
      work: place.rows.filter((r) => agentParticipates(rel.key, r)),
      open: () => place.chat(bot),
    };
  }
  const row = place.rows.find((r) => r.key === rel.key);
  if (!row) return;
  return { kind: "task", row, open: () => place.open(row) };
}
function titleOf(item: Target) {
  return item.kind === "resource"
    ? item.title
    : item.kind === "display"
      ? item.goal || item.display.name
      : item.kind === "agent"
        ? item.bot.agent.name
        : item.row.title;
}
function mapId(target: Target) {
  if (target.kind === "task") {
    const row = target.row;
    if (row.process) return "case:" + row.process.id;
    if (row.team) return "team:" + row.team.id;
    if (row.task) return "task:" + row.task.id;
  }
  if (target.kind === "agent") return "agent:" + target.bot.agent.id;
  if (target.kind === "resource" && target.id.startsWith("workspace:"))
    return target.id.replace(/^workspace:/u, "method:");
  if (target.kind === "resource" && target.id.startsWith("team:")) return target.id;
}
function ProcessPreview({ environmentId, projectId, row, bots }: PreviewPlace & { row: Row }) {
  const gt = useGT();
  const id = row.process?.id;
  const revision = row.process?.revision;
  const notice = row.process?.inputNotice?.token;
  const read = useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.workspaceCase);
  const [detail, loaded] = useState<WorkspaceCase | null>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- omit stage data from the board feed and read just the preview the user settles on.
  useEffect(() => {
    if (!read || !id) return;
    let live = true;
    const timer = setTimeout(() => {
      void readTasksWebClient(environmentId)
        .bots.workspaceCase({ projectId, id })
        .then(
          (record) => {
            if (live)
              loaded(
                record.id === id &&
                  record.revision === revision &&
                  record.inputNotice?.token === notice
                  ? record
                  : null,
              );
          },
          () => {
            if (live) loaded(null);
          },
        );
    }, 110);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [environmentId, projectId, id, revision, notice, read]);
  if (read && id && detail === undefined) return <WorkLoading />;
  if (
    !read ||
    !detail ||
    detail.revision !== revision ||
    detail.inputNotice?.token !== notice ||
    !!notice !== !!detail.inputs?.items.some((i) => i.changed)
  )
    return (
      <p className="text-[13px] text-muted-foreground">{gt`Open the case to see the latest details.`}</p>
    );
  const changed = detail.inputs?.items.filter((i) => i.changed) ?? [];
  const result = workspaceResult(detail);
  return (
    <>
      {changed.length > 0 && (
        <div className="flex items-start gap-2 text-[13px] leading-relaxed text-amber-700 dark:text-amber-300">
          <FileDiffIcon className="mt-0.5 size-4 shrink-0" />
          <span className="wrap-anywhere">
            {gt`Sources changed`} · {changed.map((i) => i.name).join(", ")}
          </span>
        </div>
      )}
      <CaseRoute
        record={detail}
        roster={new Map(bots.map((b) => [b.agent.id, b]))}
        {...(changed.length
          ? {
              affected: affectedWorkspaceStages(
                detail.stages,
                changed.flatMap((i) => i.stages),
              ),
            }
          : {})}
      />
      {result && (
        <div className="border-t pt-3">
          <p className="mb-1.5 text-xs text-muted-foreground">
            {changed.length ? gt`Result with previous inputs` : gt`Result`}
          </p>
          <p className="text-sm leading-6 whitespace-pre-wrap wrap-anywhere" dir="auto">
            {result.length > 2400 ? result.slice(0, 2400) + "…" : result}
          </p>
        </div>
      )}
    </>
  );
}

function TaskPreview({ row, environmentId, projectId, bots }: PreviewPlace & { row: Row }) {
  const gt = useGT();
  const lanes = useLanes();
  const task = row.process || row.team ? undefined : row.task;
  const access = useTasksWebAccess(environmentId);
  const [body, show] = useState<string>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetch the omitted body for only the visible task and ignore late replies on close.
  useEffect(() => {
    if (!task || !access.canReadTasks) return;
    let live = true;
    void readTasksWebClient(environmentId)
      .tasks.items({ ids: [task.id] })
      .then(
        ({ tasks }) => {
          if (!live) return;
          const item = tasks.find(
            (t) =>
              t.id === task.id &&
              t.projectId === projectId &&
              !t.archivedAt &&
              t.updatedAt === task.updatedAt,
          );
          const result = item?.output?.trim();
          show(
            (result && !result.includes("(run task-agent-run-")
              ? result
              : item?.description?.trim()) ?? "",
          );
        },
        () => {
          if (live) show("");
        },
      );
    return () => {
      live = false;
    };
  }, [environmentId, projectId, task, access.canReadTasks]);
  const text = row.team?.brief.outcome || body;
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-[13px]">
        <StatusMark lane={row.lane} />
        {lanes[row.lane].title}
        {row.duty?.screen && <MonitorIcon className="size-4 text-muted-foreground" />}
        <span className="ms-auto">
          <ShortDate value={row.stamp} />
        </span>
      </div>
      {row.process && (
        <ProcessPreview environmentId={environmentId} projectId={projectId} row={row} bots={bots} />
      )}
      {row.team?.inputHold && (
        <div className="border-s-2 border-amber-500/60 ps-3 text-[13px]">
          <p className="font-medium">{gt`Sources changed`}</p>
          <p className="text-muted-foreground">
            {row.team.inputHold.replacements?.length
              ? gt`An updated result is ready. Compare it before sending it to the team.`
              : gt`The team used a result that has since changed. Review the affected tasks before continuing.`}
          </p>
        </div>
      )}
      {row.duty?.status === "held" && (
        <div className="rounded-lg bg-amber-500/10 px-3 py-2 text-[13px] text-amber-800 dark:text-amber-200">{gt`Review handover`}</div>
      )}
      {text ? (
        <div dir="auto" className="whitespace-pre-wrap text-sm leading-6 wrap-anywhere">
          {text.length > 2200 ? text.slice(0, 2200) + "…" : text}
        </div>
      ) : (
        task &&
        access.canReadTasks && (
          <p className="text-[13px] text-muted-foreground">
            {body === undefined ? gt`Loading…` : gt`Open the task to see its current details.`}
          </p>
        )
      )}
    </div>
  );
}
function AgentPreview({
  target,
  go,
}: {
  target: Extract<Target, { kind: "agent" }>;
  go: (r: PeekReference) => void;
}) {
  const gt = useGT(),
    lanes = useLanes();
  const active = target.work
    .filter((r) => r.lane !== "done")
    .sort((a, b) => Number(b.lane === "running") - Number(a.lane === "running"));
  const bot = target.bot;
  return (
    <>
      <div className="mb-3 flex items-center gap-3">
        <BotAvatar
          appearance={bot.appearance}
          id={bot.agent.id}
          size={32}
          state={active.some((r) => r.lane === "running") ? "working" : "idle"}
        />
        <div className="min-w-0">
          <p className="truncate text-sm">
            {target.detail || bot.agent.config.modelSelection.model}
          </p>
          <p className="text-xs text-muted-foreground">
            {gt`Open tasks`} · {active.length}
          </p>
        </div>
      </div>
      {active.map((r) => (
        <button
          key={r.key}
          type="button"
          onClick={() => go(previewRow(r))}
          className="aleph-row flex w-full items-start gap-2.5 rounded-lg px-2 py-2.5 text-start text-[13px] hover:bg-accent"
        >
          <span className="pt-1">
            <StatusMark lane={r.lane} />
          </span>
          <span className="min-w-0 flex-1 wrap-anywhere">
            {r.title}
            {r.step && <span className="block text-xs text-muted-foreground">{r.step}</span>}
          </span>
          <span className="text-xs text-muted-foreground">
            {sourceNotice(r) ? gt`Sources changed` : lanes[r.lane].title}
          </span>
          <ChevronRightIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
        </button>
      ))}
    </>
  );
}
export function QuickLook(place: Links) {
  const gt = useGT();
  const [sequence, select] = useState<Sequence | null>(null);
  const source = sequence?.item;
  const path = sequence?.path;
  const rel = path?.at(-1);
  const nested = rel ? resolvePeek(rel, place) : undefined;
  const item = nested ?? source;
  const panel = useRef<HTMLDivElement>(null);
  const follow = (r: PeekReference) => {
    if (!sequence) return;
    const visited = path ?? [];
    const index = visited.findIndex((a) => a.kind === r.kind && a.key === r.key);
    const root = previewKey(sequence.item) === r.kind + ":" + r.key;
    select({
      ...sequence,
      path: root ? [] : index >= 0 ? visited.slice(0, index + 1) : [...visited.slice(-11), r],
    });
    panel.current?.focus({ preventScroll: true });
  };
  const ascend = () => {
    if (sequence && path?.length) select({ ...sequence, path: path.slice(0, -1) });
    panel.current?.focus({ preventScroll: true });
  };
  const [lost, unavailable] = useState<string | null>(null);
  // A list can change behind the preview. React detaches and reattaches refs
  // during a move, so compare once after the commit and only for this entry.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribe to visible preview bindings, without subscribing every card to a store.
  useEffect(() => {
    if (!source) return;
    const key = previewKey(source);
    const stamp = revision(source);
    let frame = 0;
    const listen = (id: string) => {
      if (id !== key || frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const now = currentTarget(key);
        unavailable(now ? null : key);
        if (now && revision(now) !== stamp)
          select((previous) => (previous?.item === source ? { ...previous, item: now } : previous));
      });
    };
    onTargetChange = listen;
    listen(key);
    return () => {
      if (onTargetChange === listen) onTargetChange = undefined;
      if (frame) cancelAnimationFrame(frame);
    };
  }, [source]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- handle Space only over preview targets, never while typing or interacting with another dialog.
  useEffect(() => {
    // A click in the sidebar can leave focus there long after the pointer has
    // moved over a card. Prefer the last input method, without stealing spaces
    // from editors or activating a stale hover after keyboard navigation.
    let pointerMoved = false;
    const onMove = () => {
      pointerMoved = true;
    };
    const onFocus = () => {
      pointerMoved = false;
    };
    const show = (event: Event) => {
      if (!(event instanceof CustomEvent) || typeof event.detail !== "string" || item) return;
      const node = entry(event.detail);
      const target = node && targets.get(node);
      if (node && target) {
        node.focus({ preventScroll: true });
        select(capture(target));
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Tab") pointerMoved = false;
      if (
        item &&
        path?.length &&
        (e.key === "Backspace" || (e.altKey && e.key === "ArrowLeft")) &&
        !e.isComposing &&
        !e.defaultPrevented &&
        !(
          e.target instanceof HTMLElement &&
          (e.target.isContentEditable || e.target.closest("input,textarea,[role=textbox]"))
        )
      ) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) ascend();
        return;
      }
      if (
        (e.key !== " " &&
          !(item && ["Enter", "ArrowLeft", "ArrowRight", "j", "k"].includes(e.key))) ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        e.isComposing ||
        e.defaultPrevented
      )
        return;
      const focused = document.activeElement;
      if (item) {
        if (!panel.current || (focused !== document.body && !panel.current.contains(focused)))
          return;
        if (
          focused instanceof HTMLElement &&
          (focused.isContentEditable || focused.closest("input,textarea,select,[role=slider]"))
        )
          return;
        if (
          sequence &&
          (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "j" || e.key === "k")
        ) {
          e.preventDefault();
          e.stopPropagation();
          select(adjacent(sequence, e.key === "ArrowRight" || e.key === "j" ? 1 : -1));
          return;
        }
        if (focused?.closest("button:focus-visible")) return;
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) {
          select(null);
          if (e.key === "Enter") (rel ? nested : currentTarget(previewKey(item)))?.open();
        }
        return;
      }
      if (document.querySelector('[aria-modal="true"],[role="menu"],[role="listbox"]')) return;
      if (
        focused instanceof HTMLElement &&
        (focused.isContentEditable ||
          focused.closest(
            'input, textarea, select, [role="textbox"], [role="combobox"], [role="searchbox"], [role="slider"], [role="spinbutton"]',
          ))
      )
        return;
      const hovered =
        pointerMoved || focused === document.body || focused === document.documentElement
          ? document.querySelector<HTMLElement>("[data-work-preview]:hover")
          : null;
      const target = hovered ?? focused;
      if (!(target instanceof HTMLElement) || target.closest('[inert],[contenteditable="true"]'))
        return;
      const value = targets.get(target);
      if (!value) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) {
        // Return focus to the card when the dialog closes, including on hover.
        target.focus({ preventScroll: true });
        select(capture(value));
      }
    };
    window.addEventListener(previewEvent, show);
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("focusin", onFocus, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener(previewEvent, show);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("focusin", onFocus, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [item, sequence, path, rel, nested, ascend]);
  if (!item || !sequence) return null;
  const absent = rel ? !nested : lost === previewKey(item);
  const title = rel && !nested ? rel.label : titleOf(item);
  const parent = rel ? (path?.at(-2)?.label ?? titleOf(sequence.item)) : null;
  const map = mapId(item);
  const caption =
    item.kind === "resource"
      ? item.caption
      : item.kind === "display"
        ? gt`Live desktop`
        : item.kind === "agent"
          ? gt`Agent`
          : item.row.process?.method.name || item.row.bot?.agent.name || gt`Task`;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) select(null);
      }}
    >
      <DialogPopup
        className={
          item.kind === "display" ? "w-[min(91vw,118vh)] max-w-5xl" : "w-[min(90vw,540px)] max-w-xl"
        }
        initialFocus={panel}
        finalFocus={() => {
          const el = entry(previewKey(sequence.item));
          if (el) el.scrollIntoView({ block: "nearest", inline: "nearest" });
          return el ?? false;
        }}
      >
        <div ref={panel} tabIndex={-1} className="aleph-surface flex min-h-0 flex-col outline-none">
          <DialogHeader className="pe-12">
            {parent ? (
              <SharedTooltipTrigger
                label={gt`Back` + " · Alt ←"}
                render={
                  <button
                    type="button"
                    className="flex w-fit max-w-full items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                    onClick={ascend}
                  >
                    <ArrowLeftIcon className="size-3.5 shrink-0" />
                    <bdi className="min-w-0 truncate">{parent}</bdi>
                  </button>
                }
              />
            ) : (
              sequence.keys.length > 1 && (
                <div className="flex items-center gap-1 text-[12px] tabular-nums text-muted-foreground">
                  <Button
                    variant="ghost-muted"
                    size="icon-xs"
                    aria-label={gt`Previous preview`}
                    title={gt`Previous preview` + " · ←"}
                    disabled={sequence.index === 0}
                    onClick={() => select(adjacent(sequence, -1))}
                  >
                    <ChevronLeftIcon />
                  </Button>
                  <span>
                    {sequence.index + 1} / {sequence.keys.length}
                  </span>
                  <Button
                    variant="ghost-muted"
                    size="icon-xs"
                    aria-label={gt`Next preview`}
                    title={gt`Next preview` + " · →"}
                    disabled={sequence.index === sequence.keys.length - 1}
                    onClick={() => select(adjacent(sequence, 1))}
                  >
                    <ChevronRightIcon />
                  </Button>
                </div>
              )
            )}
            <DialogDescription className="text-xs">
              {absent ? gt`Preview` : caption}
            </DialogDescription>
            <DialogTitle
              aria-live="polite"
              className="max-h-[22vh] overflow-y-auto text-[17px] font-medium leading-snug wrap-anywhere"
            >
              {title}
            </DialogTitle>
          </DialogHeader>
          <div
            key={previewKey(item)}
            className="aleph-scroll aleph-reveal min-h-0 overflow-y-auto px-6 pb-4"
          >
            {absent ? (
              <p
                role="status"
                className="text-sm text-muted-foreground"
              >{gt`This item is no longer in the list.`}</p>
            ) : item.kind === "resource" ? (
              item.preview
            ) : item.kind === "display" ? (
              <div className="aspect-[8/5] overflow-hidden rounded-lg border">
                <DesktopFeed environmentId={place.environmentId} display={item.display} large />
              </div>
            ) : item.kind === "agent" ? (
              <AgentPreview target={item} go={follow} />
            ) : (
              <TaskPreview
                key={
                  item.row.process
                    ? JSON.stringify([
                        item.row.process.revision,
                        item.row.process.inputNotice?.token,
                      ])
                    : item.row.key
                }
                {...place}
                row={item.row}
              />
            )}
            {!absent && item.kind === "task" && (
              <PreviewLinks row={item.row} bots={place.bots} rows={place.rows} go={follow} />
            )}
          </div>
          <DialogFooter className="flex-wrap items-center">
            <span className="me-auto hidden text-xs text-muted-foreground sm:inline">{gt`Space to close`}</span>
            {!absent && map && place.onMap && (
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={gt`Show on work map`}
                title={gt`Show on work map`}
                onClick={() => {
                  select(null);
                  place.onMap?.(map);
                }}
              >
                <WaypointsIcon />
              </Button>
            )}
            {!absent && item.kind === "task" && (
              <WorkActions row={item.row} before={() => select(null)} />
            )}
            {!absent && item.kind === "task" && item.row.process && (
              <FollowCase {...place} record={item.row.process} />
            )}
            {!absent && item.kind === "display" && <PinButton {...place} display={item.display} />}
            <Button
              size="sm"
              disabled={absent}
              onClick={() => {
                const target = rel ? nested : currentTarget(previewKey(item));
                select(null);
                target?.open();
              }}
            >
              {item.kind === "resource"
                ? item.action
                : item.kind === "agent"
                  ? gt`Open chat`
                  : item.kind === "display"
                    ? gt`Open desktop`
                    : sourceNotice(item.row)
                      ? gt`Review sources`
                      : gt`Open`}
              <ArrowUpRightIcon />
            </Button>
          </DialogFooter>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
