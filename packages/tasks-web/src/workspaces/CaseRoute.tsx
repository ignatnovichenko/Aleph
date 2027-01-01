import { namedRows } from "../aleph/namedRows.ts";
import { useState } from "react";
import { useGT } from "gt-react";
import {
  ArrowDownLeftIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FileTextIcon,
  RotateCcwIcon,
} from "lucide-react";
import type { WorkspaceCase } from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { BotAvatar } from "../bots/botData.tsx";
import type { Roster } from "./Fields.tsx";

type Impact = ReadonlyMap<number, "source" | "previous">;

/** Scrub through a handoff without switching the active stage or losing the
 * current decision. A single native range control works for long methods too. */
export function CaseRoute({
  record,
  roster,
  affected,
  compact = false,
}: {
  record: WorkspaceCase;
  roster: Roster;
  affected?: Impact;
  compact?: boolean;
}) {
  const gt = useGT();
  const origin = affected?.keys().next().value ?? record.current;
  const [picked, pick] = useState<number>();
  const [hover, point] = useState<number>();
  const selected = picked ?? origin;
  const i = hover ?? selected;
  const stage = record.stages[i];
  if (!stage || (!affected && record.count < 2)) return null;
  const mode = affected?.get(i);
  const completed = i < record.current || record.phase === "done";
  const bot = roster.get(stage.agentId);
  const sources = [
    ...stage.templates.map((f) => f.name),
    ...stage.files.map((n) => record.files[n]?.name),
  ];
  const label =
    mode === "source"
      ? gt`Uses the source`
      : mode === "previous"
        ? gt`Uses the previous result`
        : affected
          ? gt`Independent`
          : i === record.current && !completed
            ? gt`Current step`
            : completed
              ? gt`Completed`
              : record.preserved?.some((h) => h.stage === i)
                ? gt`Already approved`
                : gt`Upcoming`;
  const direction =
    stage.path.length > 1
      ? stage.path
          .slice(1)
          .map((entry) => entry.name)
          .join(" / ")
      : null;
  return (
    <section
      data-case-scrubber={compact ? "" : undefined}
      aria-label={gt`Handoff path`}
      className="min-w-0 text-[13px]"
    >
      <div className="flex items-center gap-2">
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {i + 1} / {record.count}
        </span>
        <div
          className="relative flex h-7 min-w-0 flex-1 items-center gap-[2px] rounded-sm has-focus-visible:ring-2 has-focus-visible:ring-primary/50"
          dir="ltr"
          onPointerLeave={() => point(undefined)}
          onPointerMove={(e) => {
            if (e.pointerType !== "mouse" || e.buttons) return;
            const rect = e.currentTarget.getBoundingClientRect();
            point(
              Math.max(
                0,
                Math.min(
                  record.count - 1,
                  Math.floor(((e.clientX - rect.left) / rect.width) * record.count),
                ),
              ),
            );
          }}
        >
          {namedRows(record.stages).map(({ value: s, key }, index) => {
            const kind = affected?.get(index);
            const tone =
              kind === "source"
                ? "bg-warning"
                : kind === "previous"
                  ? "bg-warning/45"
                  : affected
                    ? "bg-muted-foreground/20"
                    : index === record.current && record.phase !== "done"
                      ? "bg-primary"
                      : index < record.current || record.phase === "done"
                        ? "bg-foreground/65"
                        : "bg-muted-foreground/20";
            return (
              <span
                aria-hidden
                key={key}
                className={
                  "min-w-0 flex-1 rounded-full motion-safe:transition-[height,background-color] " +
                  tone +
                  (index === i ? " h-2.5" : " h-1") +
                  (index > 0 && !s.receivePrevious && record.count <= 30 ? " ms-1.5" : "")
                }
              />
            );
          })}
          {record.count > 1 && (
            <input
              type="range"
              min={0}
              max={record.count - 1}
              step={1}
              value={selected}
              aria-label={gt`Explore the steps`}
              aria-valuetext={selected + 1 + " · " + record.stages[selected]!.name}
              className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0"
              onKeyDown={() => point(undefined)}
              onPointerDown={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const target = Math.max(
                  0,
                  Math.min(
                    record.count - 1,
                    Math.floor(((e.clientX - rect.left) / rect.width) * record.count),
                  ),
                );
                point(undefined);
                pick(target);
              }}
              onChange={(e) => {
                point(undefined);
                pick(e.currentTarget.valueAsNumber);
              }}
            />
          )}
        </div>
        {record.count > 1 && (
          <div className="flex items-center">
            {picked !== undefined && picked !== origin ? (
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Reset position`}
                title={gt`Reset position`}
                onClick={() => pick(undefined)}
              >
                <RotateCcwIcon />
              </Button>
            ) : null}
            <Button
              size="icon-xs"
              variant="ghost-muted"
              disabled={!selected}
              aria-label={gt`Previous step`}
              onClick={() => pick(selected - 1)}
            >
              <ChevronLeftIcon />
            </Button>
            <Button
              size="icon-xs"
              variant="ghost-muted"
              disabled={selected >= record.count - 1}
              aria-label={gt`Next step`}
              onClick={() => pick(selected + 1)}
            >
              <ChevronRightIcon />
            </Button>
          </div>
        )}
      </div>
      {(affected || !compact || i !== origin) && (
        <div className="flex items-start gap-2 py-1.5">
          <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center">
            <BotAvatar id={stage.agentId} appearance={bot?.appearance} state="idle" size={19} />
          </span>
          <div className="min-w-0 space-y-0.5 wrap-anywhere">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <bdi className="font-medium">{stage.name}</bdi>
              <span
                className={
                  "text-xs " + (mode ? "text-warning-foreground" : "text-muted-foreground")
                }
              >
                {label}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              <bdi>
                {[stage.agentName, ...(stage.specialists ?? []).map((s) => s.agentName)].join(", ")}
              </bdi>
              {direction && (
                <>
                  {" "}
                  · <bdi>{direction}</bdi>
                </>
              )}
            </p>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
              {stage.receivePrevious && i > 0 && (
                <span className="inline-flex items-center gap-1">
                  <ArrowDownLeftIcon className="size-3 shrink-0" />
                  <bdi>{record.stages[i - 1]!.name}</bdi>
                </span>
              )}
              {!!sources.length && (
                <span className="inline-flex min-w-0 items-start gap-1">
                  <FileTextIcon className="mt-0.5 size-3 shrink-0" />
                  <bdi>{sources.join(", ")}</bdi>
                </span>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
