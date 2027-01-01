import { SharedTooltipTrigger } from "../../../../apps/web/src/components/ui/shared-tooltip.tsx";
import { useGT } from "gt-react";
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  LayersIcon,
  GripVerticalIcon,
  PaperclipIcon,
  CheckIcon,
  UserRoundCheckIcon,
  MonitorIcon,
} from "lucide-react";
import { BotAvatar } from "../bots/botData.tsx";
import type { Bot } from "@t3tools/tasks-contracts/v1";
import type { DraftRow } from "./drafts.ts";

type Item = {
  row: DraftRow;
  title: string;
  agent: Bot | undefined;
  issue: string | null;
};
type Movement = {
  activate: (id: string) => void;
  move: (from: number, delta: number) => void;
  disabled: boolean;
};
type Props = Movement & { items: Item[]; current: string | undefined };
const constraints = { activationConstraint: { distance: 6 } };
const modifiers = [restrictToVerticalAxis, restrictToParentElement];

export function DraftOutline({ items, current, ...controls }: Props) {
  const gt = useGT();
  const sensors = useSensors(useSensor(PointerSensor, constraints));
  const order = items.map((x) => x.row.key);
  return (
    <DndContext
      sensors={sensors}
      modifiers={modifiers}
      collisionDetection={closestCenter}
      onDragEnd={({ active, over }) => {
        if (!over || active.id === over.id || controls.disabled) return;
        const before = order.indexOf(String(active.id));
        const after = order.indexOf(String(over.id));
        if (before >= 0 && after >= 0) controls.move(before, after - before);
      }}
    >
      <SortableContext items={order} strategy={verticalListSortingStrategy}>
        <ol aria-label={gt`Steps`} className="space-y-0.5">
          {items.map((item, index) => (
            <Line
              key={item.row.key}
              index={index}
              {...controls}
              current={item.row.key === current}
              item={item}
              count={items.length}
            />
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  );
}

function Line({
  item,
  index,
  count,
  current,
  activate,
  disabled,
  move,
}: Movement & { item: Item; current: boolean; index: number; count: number }) {
  const { title, agent, issue, row } = item;
  const step = row.step;
  const gt = useGT();
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: row.key,
    disabled: disabled || count === 1,
    transition: { duration: 175, easing: "cubic-bezier(.2,.8,.25,1)" },
  });
  const drag = gt`Drag to reorder or press Alt + ↑ / ↓`;
  return (
    <li
      ref={setNodeRef}
      className={
        "group/stage relative min-w-0 motion-reduce:!transition-none " +
        (isDragging ? "z-[2] rounded-lg bg-background shadow-md ring-1 ring-border" : "")
      }
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      {index < count - 1 && (
        <div aria-hidden className="absolute start-[19px] top-8 -bottom-3 w-px bg-foreground/10" />
      )}
      <SharedTooltipTrigger
        label={title + (issue ? " · " + issue : "") + (count > 1 ? "\n" + drag : "")}
        render={
          <button
            type="button"
            aria-current={current ? "step" : undefined}
            aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
            onKeyDown={(event) => {
              if (
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                (event.key !== "ArrowUp" && event.key !== "ArrowDown")
              )
                return;
              const delta = event.key === "ArrowUp" ? -1 : 1;
              event.preventDefault();
              if (index + delta < 0 || index + delta >= count) return;
              if (event.altKey) {
                const el = event.currentTarget;
                move(index, delta);
                requestAnimationFrame(() => {
                  if (el.isConnected) {
                    el.focus({ preventScroll: true });
                    el.scrollIntoView({ block: "nearest" });
                  }
                });
                return;
              }
              const li = event.currentTarget.parentElement;
              const next = (
                delta < 0 ? li?.previousElementSibling : li?.nextElementSibling
              )?.querySelector("button");
              next?.focus();
              next?.click();
            }}
            {...listeners}
            className={
              "aleph-row relative flex w-full items-start gap-2 rounded-lg py-2.5 pe-2 ps-2 text-start " +
              (current ? "bg-muted" : "hover:bg-muted/60")
            }
            onClick={() => activate(row.key)}
          >
            <span className="relative mt-px flex size-[23px] shrink-0 items-center justify-center rounded-full bg-background text-xs tabular-nums text-muted-foreground ring-1 ring-border">
              {count > 1 && (
                <GripVerticalIcon
                  aria-hidden
                  className="absolute hidden size-3.5 cursor-grab group-hover/stage:block active:cursor-grabbing"
                />
              )}
              <span className={count > 1 ? "group-hover/stage:opacity-0" : ""}>{index + 1}</span>
            </span>
            <span className="min-w-0 flex-1">
              <span
                dir="auto"
                className="line-clamp-2 text-[13px] leading-5 font-medium wrap-anywhere"
              >
                {title}
              </span>
              <span className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                {agent ? (
                  <BotAvatar
                    id={agent.agent.id}
                    appearance={agent.appearance}
                    state="idle"
                    size={14}
                  />
                ) : step.kind === "include" ? (
                  <LayersIcon className="size-3.5 shrink-0" />
                ) : null}
                <span className="truncate">
                  {agent?.agent.name ||
                    (step.kind === "include"
                      ? gt`Nested workspace`
                      : step.role || gt`Choose a bot`)}
                </span>
                {step.kind === "stage" && !!step.specialists?.length && (
                  <span className="tabular-nums">+{step.specialists.length}</span>
                )}
              </span>
              {current && issue && (
                <span className="mt-1 block text-xs leading-4 text-amber-700 dark:text-amber-400">
                  {issue}
                </span>
              )}
              {step.kind === "stage" &&
                (!!step.templates.length ||
                  !!row.picks.length ||
                  (step.station && step.station !== "none") ||
                  step.stopWhen.trim()) && (
                  <span className="mt-1.5 flex flex-wrap items-center gap-2 text-muted-foreground">
                    {(!!step.templates.length || !!row.picks.length) && (
                      <span className="inline-flex items-center gap-1 text-xs tabular-nums">
                        <PaperclipIcon className="size-3" />
                        {step.templates.length + row.picks.filter((p) => !p.replaces).length}
                      </span>
                    )}
                    {step.station && step.station !== "none" && (
                      <MonitorIcon aria-label={gt`Desktop for this step`} className="size-3" />
                    )}
                    {!!step.stopWhen.trim() && (
                      <UserRoundCheckIcon
                        aria-label={gt`When to stop and ask you`}
                        className="size-3"
                      />
                    )}
                  </span>
                )}
            </span>
            {issue ? (
              <span
                aria-label={issue}
                className="mt-2 size-1.5 shrink-0 rounded-full bg-amber-500"
              />
            ) : (
              <CheckIcon
                aria-label={gt`Ready`}
                className="mt-1 size-3 shrink-0 text-muted-foreground"
              />
            )}
          </button>
        }
      />
    </li>
  );
}
