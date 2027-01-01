import { SharedTooltipTrigger } from "../../../../apps/web/src/components/ui/shared-tooltip.tsx";
import { useGT } from "gt-react";
import { FileDiffIcon, LayersIcon, XIcon } from "lucide-react";
import type { Bot } from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  MenuItem,
  MenuSeparator,
  MenuShortcut,
} from "../../../../apps/web/src/components/ui/menu.tsx";
import { BotAvatar } from "../bots/botData.tsx";
import { agentParticipates, sourceNotice, type Row } from "./workCenterModel.ts";

// Isolate a relationship, without changing the saved search or board filters.
// In particular, keep the exact version of a change, not the next change to
// a similarly named file or a different question from the same agent.
export type BoardSlice = { origin: string } & (
  | { kind: "change"; versions: readonly string[] }
  | { kind: "agent"; id: string }
  | { kind: "method"; id: string }
);
export function relatedWork(slice: BoardSlice, rows: readonly Row[]) {
  if (slice.kind === "agent") return rows.filter((r) => agentParticipates(slice.id, r));
  if (slice.kind === "method")
    return rows.filter((r) => (r.process?.method.id ?? r.discussion?.methodId) === slice.id);
  const versions = new Set(slice.versions);
  return rows.filter((r) => sourceNotice(r)?.causes?.some((c) => versions.has(c)));
}

function Face({ bot }: { bot: Bot }) {
  return <BotAvatar appearance={bot.appearance} id={bot.agent.id} size={17} state="idle" />;
}

export function SliceChoices({
  row,
  rows,
  choose,
}: {
  row: Row;
  rows: readonly Row[];
  choose: (slice: BoardSlice) => void;
}) {
  const gt = useGT();
  const versions = sourceNotice(row)?.causes;
  const method = row.process?.method;
  const origin = row.key;
  const related: { value: BoardSlice; title: string; bot?: Bot }[] = [];
  if (versions?.length)
    related.push({ value: { origin, kind: "change", versions }, title: gt`Same source change` });
  if (method)
    related.push({ value: { origin, kind: "method", id: method.id }, title: method.name });
  if (row.bot)
    related.push({
      value: { origin, kind: "agent", id: row.bot.agent.id },
      title: row.bot.agent.name,
      bot: row.bot,
    });
  const options = related.flatMap((item) => {
    const count = relatedWork(item.value, rows).length;
    return count > 1 ? [{ ...item, count }] : [];
  });
  if (!options.length) return null;
  return (
    <>
      <MenuSeparator />
      <div className="px-2 pt-1.5 pb-1 text-xs text-muted-foreground">{gt`Focus board on`}</div>
      {options.map(({ value, title, bot, count }) => (
        <MenuItem key={value.kind} onClick={() => choose(value)}>
          {bot ? <Face bot={bot} /> : value.kind === "change" ? <FileDiffIcon /> : <LayersIcon />}
          <SharedTooltipTrigger
            label={title}
            render={<bdi className="max-w-56 truncate">{title}</bdi>}
          />
          <MenuShortcut>{count}</MenuShortcut>
        </MenuItem>
      ))}
    </>
  );
}

export function SliceHeading({
  slice,
  rows,
  bots,
  clear,
  count,
}: {
  slice: BoardSlice;
  rows: readonly Row[];
  bots: readonly Bot[];
  clear: () => void;
  count: number;
}) {
  const gt = useGT();
  const agent = slice.kind === "agent" ? bots.find((b) => b.agent.id === slice.id) : undefined;
  const label =
    slice.kind === "change"
      ? gt`Same source change`
      : slice.kind === "method"
        ? (rows.find((r) => r.process?.method.id === slice.id)?.process?.method.name ??
          gt({ context: "An Aleph business process with stages and agents" })`Workspace`)
        : (agent?.agent.name ?? gt`Agent`);
  return (
    <div className="aleph-reveal flex shrink-0 items-center gap-2 px-4 pb-1 text-[13px]">
      <SharedTooltipTrigger
        label={label + " · " + gt`Clear filter`}
        render={
          <button
            type="button"
            className="max-w-[72%] inline-flex h-7 items-center gap-1.5 rounded-lg bg-accent px-2 text-sm hover:bg-foreground/10"

            onClick={clear}
          >
            {agent ? (
              <Face bot={agent} />
            ) : slice.kind === "change" ? (
              <FileDiffIcon className="size-3.5" />
            ) : (
              <LayersIcon className="size-3.5" />
            )}
            <bdi className="truncate">{label}</bdi>
            <span className="ms-0.5 text-xs text-muted-foreground tabular-nums">{count}</span>
            <XIcon className="ms-1 size-3.5 shrink-0 text-muted-foreground" />
          </button>
        }
      />
      <Button
        size="xs"
        variant="ghost-muted"
        className="ms-auto"
        onClick={clear}
      >{gt`Back to board`}</Button>
    </div>
  );
}
