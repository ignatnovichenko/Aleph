import { WorkActions } from "./WorkActions.tsx";
import { useState, useEffect, useRef } from "react";
import { useGT } from "gt-react";
import { ArrowUpRightIcon, MonitorIcon } from "lucide-react";
import type { Bot } from "@t3tools/tasks-contracts/v1";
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
import type { Row } from "./workCenterModel.ts";
import { DesktopFeed, FollowCase, PinButton, type Display } from "./DesktopWatch.tsx";
import { StatusMark, useLanes, ShortDate } from "./WorkBoard.tsx";

type Target = (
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
export function quickLook(target: Target) {
  return {
    "aria-keyshortcuts": "Space",
    "data-work-preview": "",
    ref: (node: HTMLButtonElement | null) => {
      if (!node) return;
      targets.set(node, target);
      return () => {
        targets.delete(node);
      };
    },
  };
}

function TaskPreview({ row, environmentId, projectId }: Place & { row: Row }) {
  const gt = useGT();
  const lanes = useLanes();
  const task = row.task;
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
        <div>
          <div className="flex items-center gap-3 text-xs">
            <span className="min-w-0 flex-1 truncate">{row.step || row.process.method.name}</span>
            {Math.min(row.process.current + 1, row.process.count)} / {row.process.count}
          </div>
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary"
              style={{
                width:
                  Math.min(
                    100,
                    (100 * (row.process.current + 1)) / Math.max(row.process.count, 1),
                  ) + "%",
              }}
            />
          </div>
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
function AgentPreview({ target }: { target: Extract<Target, { kind: "agent" }> }) {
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
        <div key={r.key} className="flex items-start gap-2.5 border-t py-2.5 text-[13px]">
          <span className="pt-1">
            <StatusMark lane={r.lane} />
          </span>
          <span className="min-w-0 flex-1 wrap-anywhere">
            {r.title}
            {r.step && <span className="block text-xs text-muted-foreground">{r.step}</span>}
          </span>
          <span className="text-xs text-muted-foreground">{lanes[r.lane].title}</span>
        </div>
      ))}
    </>
  );
}
export function QuickLook(place: Place) {
  const gt = useGT();
  const [item, select] = useState<Target | null>(null);
  const panel = useRef<HTMLDivElement>(null);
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
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Tab") pointerMoved = false;
      if (
        (e.key !== " " && !(item && e.key === "Enter")) ||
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
        if (focused?.closest("button:focus-visible")) return;
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) {
          select(null);
          if (e.key === "Enter") item.open();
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
        select(value);
      }
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("focusin", onFocus, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("focusin", onFocus, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [item]);
  if (!item) return null;
  const title =
    item.kind === "display"
      ? item.goal || item.display.name
      : item.kind === "agent"
        ? item.bot.agent.name
        : item.row.title;
  const caption =
    item.kind === "display"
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
      >
        <div ref={panel} tabIndex={-1} className="flex min-h-0 flex-col outline-none">
          <DialogHeader className="pe-12">
            <DialogDescription className="text-xs">{caption}</DialogDescription>
            <DialogTitle className="line-clamp-3 text-[17px] font-medium leading-snug">
              {title}
            </DialogTitle>
          </DialogHeader>
          <div className="min-h-0 overflow-y-auto px-6 pb-4">
            {item.kind === "display" ? (
              <div className="aspect-[8/5] overflow-hidden rounded-lg border">
                <DesktopFeed environmentId={place.environmentId} display={item.display} large />
              </div>
            ) : item.kind === "agent" ? (
              <AgentPreview target={item} />
            ) : (
              <TaskPreview {...place} row={item.row} />
            )}
          </div>
          <DialogFooter className="items-center">
            <span className="me-auto hidden text-xs text-muted-foreground sm:inline">{gt`Space to close`}</span>
            {item.kind === "task" && <WorkActions row={item.row} before={() => select(null)} />}
            {item.kind === "task" && item.row.process && (
              <FollowCase {...place} record={item.row.process} />
            )}
            {item.kind === "display" && <PinButton {...place} display={item.display} />}
            <Button
              size="sm"
              onClick={() => {
                select(null);
                item.open();
              }}
            >
              {item.kind === "agent"
                ? gt`Open chat`
                : item.kind === "display"
                  ? gt`Open desktop`
                  : gt`Open`}
              <ArrowUpRightIcon />
            </Button>
          </DialogFooter>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
