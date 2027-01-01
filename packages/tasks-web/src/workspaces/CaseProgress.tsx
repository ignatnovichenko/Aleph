import type { WorkspaceCase } from "@t3tools/tasks-contracts/v1";
import { useGT } from "gt-react";
import { ArrowDownLeftIcon, CheckIcon, ChevronDownIcon, LayersIcon } from "lucide-react";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "../../../../apps/web/src/components/ui/collapsible.tsx";
import { namedRows } from "../aleph/namedRows.ts";
import { BotAvatar } from "../bots/botData.tsx";
import { type Roster, StageInstructions } from "./Fields.tsx";

// Inspect other steps without changing the open decision or its draft.
export function CaseProgress({
  record,
  roster,
  status,
}: {
  readonly record: WorkspaceCase;
  readonly roster: Roster;
  readonly status: string;
}) {
  const gt = useGT();
  return (
    <aside
      data-case-progress=""
      aria-label={gt`Handoff path`}
      className="hidden min-h-0 min-w-0 flex-col text-sm"
    >
      <header className="drag-region flex h-(--workspace-topbar-height) shrink-0 items-center gap-2 ps-5 text-sm font-medium">
        <LayersIcon className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{gt`Stages`}</span>
      </header>
      <div className="min-h-0 overflow-y-auto overscroll-contain px-4 pt-3 pb-5">
        <div data-case-summary="" className="mb-5 space-y-2 rounded-xl p-4">
          <div className="flex items-start gap-2 font-medium">
            <bdi className="flex-1 wrap-anywhere">{record.method.name}</bdi>
            <span className="text-xs font-normal text-muted-foreground">
              v{record.method.version}
            </span>
          </div>
          <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
            <span className="flex-1 wrap-anywhere">{status}</span>
            <span className="text-xs tabular-nums" dir="ltr">
              {Math.min(record.count, record.current + 1)} / {record.count}
            </span>
          </div>
        </div>
        <ol>
          {namedRows(record.stages).map(({ value: stage, key }, index) => {
            const done = index < record.current || record.phase === "done";
            const current = index === record.current && !done;
            const preserved = !current && !done && record.preserved?.some((h) => h.stage === index);
            const state = current
              ? gt`Current step`
              : done
                ? gt`Completed`
                : preserved
                  ? gt`Already approved`
                  : gt`Upcoming`;
            const previous =
              stage.receivePrevious && index > 0 ? record.stages[index - 1] : undefined;
            return (
              <li
                key={key}
                aria-current={current ? "step" : undefined}
                data-stage-state={current ? "current" : done || preserved ? "complete" : "pending"}
                className="relative"
              >
                <Collapsible>
                  <CollapsibleTrigger className="group/step relative flex w-full items-start gap-3 rounded-xl px-2 py-3 text-start hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring">
                    <span data-stage-marker="" aria-hidden="true">
                      {done || preserved ? (
                        <CheckIcon strokeWidth={3} className="size-2.5" />
                      ) : null}
                    </span>
                    <span className="min-w-0 flex-1 space-y-1.5 wrap-anywhere">
                      <span className="sr-only">{state} · </span>
                      <bdi className="block font-medium">{stage.name}</bdi>
                      <span className="flex items-start gap-1.5 text-xs leading-[17px] text-muted-foreground">
                        <BotAvatar
                          id={stage.agentId}
                          appearance={roster.get(stage.agentId)?.appearance}
                          size={16}
                          state="idle"
                        />
                        <bdi>
                          {[
                            stage.agentName,
                            ...(stage.specialists ?? []).map((s) => s.agentName),
                          ].join(", ")}
                        </bdi>
                      </span>
                    </span>
                    <ChevronDownIcon className="mt-1 size-3.5 shrink-0 text-muted-foreground opacity-60 group-aria-expanded/step:rotate-180 motion-safe:transition-transform" />
                  </CollapsibleTrigger>
                  <CollapsiblePanel>
                    <div className="space-y-2 pe-2 pb-4 ps-9 text-xs leading-relaxed wrap-anywhere">
                      <p className="font-medium">{state}</p>
                      {stage.path.length > 1 && (
                        <bdi className="block">
                          {stage.path
                            .slice(1)
                            .map((part) => part.name)
                            .join(" / ")}
                        </bdi>
                      )}
                      {previous && (
                        <p className="flex items-start gap-1">
                          <ArrowDownLeftIcon className="mt-0.5 size-3 shrink-0" />
                          <bdi>{previous.name}</bdi>
                        </p>
                      )}
                      <p>
                        {gt`Case files`} ·{" "}
                        <bdi>
                          {stage.files.map((file) => record.files[file]?.name).join(", ") ||
                            gt`None`}
                        </bdi>
                      </p>
                      <StageInstructions stage={stage} />
                    </div>
                  </CollapsiblePanel>
                </Collapsible>
              </li>
            );
          })}
        </ol>
      </div>
    </aside>
  );
}
