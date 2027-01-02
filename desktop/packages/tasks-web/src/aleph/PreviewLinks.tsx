import { useState } from "react";
import { useGT } from "gt-react";
import { ArrowDownRightIcon, ArrowUpLeftIcon, ChevronRightIcon } from "lucide-react";
import type { Bot } from "@t3tools/tasks-contracts/v1";
import { BotAvatar } from "../bots/botData.tsx";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { StatusMark, useLanes } from "./WorkBoard.tsx";
import { agentParticipates, sourceNotice, type Row } from "./workCenterModel.ts";

export type PeekReference = { kind: "task" | "agent"; key: string; label: string };
export const previewRow = (r: Row): PeekReference => ({ kind: "task", key: r.key, label: r.title });

function consumes(target: Row, source: Row) {
  if (source.process) {
    if (
      target.process?.sourceIds?.some(
        (ref) => ref.kind === "case" && ref.id === source.process?.id,
      ) ||
      target.team?.inputHold?.cases.includes(source.process.id)
    )
      return true;
  }
  return target.team?.brief.tasks.some(
    (ref) =>
      ref.id === source.task?.id ||
      source.team?.run?.assignments.some((a) => a.taskId === ref.id) ||
      source.members?.some((t) => t.id === ref.id),
  );
}

// Route only through an explicit assignment or source link. Two items that
// happen to use the same bot are not evidence of a dependency.
export function PreviewLinks({
  row,
  bots,
  rows,
  go,
}: {
  row: Row;
  bots: readonly Bot[];
  rows: readonly Row[];
  go: (r: PeekReference) => void;
}) {
  const gt = useGT();
  const lanes = useLanes();
  const [unfold, show] = useState(false);
  const links: { item: Row; source: boolean }[] = [];
  for (const item of rows) {
    if (item.key === row.key) continue;
    if (consumes(row, item)) links.push({ item, source: true });
    else if (consumes(item, row)) links.push({ item, source: false });
  }
  const agents = bots.filter((b) => agentParticipates(b.agent.id, row));
  if (!links.length && !agents.length) return null;
  links.sort(
    (a, b) =>
      Number(!!sourceNotice(b.item)) - Number(!!sourceNotice(a.item)) ||
      Number(b.source) - Number(a.source),
  );
  return (
    <section className="mt-4 space-y-2 border-t pt-3">
      {!!agents.length && (
        <div className="aleph-scroll flex items-center gap-1 overflow-x-auto py-0.5">
          {agents.map((bot) => (
            <button
              type="button"
              className="aleph-row inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-1.5 text-[13px] hover:bg-accent"
              key={bot.agent.id}
              onClick={() => go({ kind: "agent", key: bot.agent.id, label: bot.agent.name })}
            >
              <BotAvatar
                appearance={bot.appearance}
                id={bot.agent.id}
                size={19}
                state={row.lane === "running" ? "working" : "idle"}
              />
              <bdi className="max-w-52 truncate">{bot.agent.name}</bdi>
              <ChevronRightIcon className="size-3 text-muted-foreground" />
            </button>
          ))}
        </div>
      )}
      {!!links.length && (
        <div className="-mx-1">
          {links.slice(0, unfold ? undefined : 3).map(({ item, source }) => (
            <button
              type="button"
              key={item.key}
              onClick={() => go(previewRow(item))}
              className="aleph-row group flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-start hover:bg-accent"
            >
              <StatusMark lane={item.lane} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                  {source ? (
                    <>
                      <ArrowUpLeftIcon className="size-3" />
                      {gt`Source`}
                    </>
                  ) : (
                    <>
                      <ArrowDownRightIcon className="size-3" />
                      {gt`Uses this result`}
                    </>
                  )}
                  {" · "}
                  {sourceNotice(item) ? gt`Sources changed` : lanes[item.lane].title}
                </span>
                <bdi className="line-clamp-2 text-[13px] leading-snug wrap-anywhere">
                  {item.title}
                </bdi>
              </span>
              <ChevronRightIcon className="size-3.5 text-muted-foreground opacity-60 group-hover:opacity-100" />
            </button>
          ))}
          {links.length > 3 && (
            <Button size="xs" variant="ghost-muted" onClick={() => show(!unfold)}>
              {unfold ? gt`Show less` : gt`Show all` + " · " + links.length}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
