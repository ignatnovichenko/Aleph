import { useState } from "react";
import { useGT } from "gt-react";
import { ChevronRightIcon, FileDiffIcon, UsersRoundIcon } from "lucide-react";
import { BotAvatar } from "../bots/botData.tsx";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { quickLook } from "./QuickLook.tsx";
import { matches, type Row } from "./workCenterModel.ts";
import { useLanes, ShortDate, StatusMark } from "./WorkBoard.tsx";
import { useWorkChoice } from "./WorkPosition.tsx";

type Bucket = {
  key: string;
  index: number;
  count: number;
  label: string;
  version: number;
  rows: Row[];
};
function groups(rows: readonly Row[]) {
  // Columns belong to running snapshots, not the current workspace template.
  // Never project an older case onto the labels of newly rearranged steps.
  const groups = new Map<string, Bucket>();
  for (const row of rows) {
    const c = row.process;
    if (!c || row.lane === "done") continue;
    const label = row.step ?? "";
    const key = JSON.stringify([c.method.version, c.count, c.current, label]);
    const entry: Bucket = groups.get(key) ?? {
      key,
      index: c.current,
      count: c.count,
      label,
      version: c.method.version,
      rows: [],
    };
    entry.rows.push(row);
    groups.set(key, entry);
  }
  return Array.from(groups.values()).sort(
    (a, b) => b.version - a.version || a.index - b.index || b.rows.length - a.rows.length,
  );
}

export function ProcessPath({
  id,
  search,
  version,
  rows,
  open,
}: {
  id: string;
  search: string;
  version: number;
  rows: readonly Row[];
  open: (row: Row) => void;
}) {
  const lanes = useLanes(),
    gt = useGT();
  const [picked, select] = useWorkChoice<string | null>("lane:" + id, null);
  const [more, setMore] = useState(0);
  const [history, setHistory] = useWorkChoice("history:" + id, false);
  const hits = search.trim() ? rows.filter((r) => matches(r, search)) : rows;
  const scoped = hits.length ? hits : rows;
  const done = scoped.filter((r) => r.lane === "done");
  const live = scoped.filter((r) => r.lane !== "done");
  const buckets = groups(live);
  const selected =
    buckets.length > 1 && !search.trim() ? buckets.find((b) => b.key === picked) : undefined;
  const past = !!done.length && (history || !!search.trim() || !live.length) && !selected;
  const list = selected?.rows ?? (past ? [...live, ...done] : live);
  if (!list.length) return null;
  const limit = 5 + more;
  const show = (key: string | null) => {
    select(key);
    setMore(0);
  };
  const tracks = new Map<number, Bucket[]>();
  for (const b of buckets) {
    const same = tracks.get(b.version) ?? [];
    same.push(b);
    tracks.set(b.version, same);
  }
  return (
    <div className="mt-2">
      {buckets.length > 1 && !search.trim() && (
        <div className="mb-1.5 space-y-2 py-1">
          {[...tracks].map(([rev, group]) => (
            <div
              className="aleph-scroll flex items-stretch overflow-x-auto rounded-xl bg-foreground/[.034] p-1"
              key={rev}
            >
              {(tracks.size > 1 || rev !== version) && (
                <span className="grid shrink-0 place-items-center px-2 text-[11px] font-medium tabular-nums text-muted-foreground">
                  v{rev}
                </span>
              )}
              {group.map((b) => (
                <button
                  key={b.key}
                  data-aleph-branch=""
                  type="button"
                  className="aleph-row group/step relative flex min-w-[min(169px,75%)] flex-1 items-center gap-2 rounded-lg px-2 py-2 text-start text-xs leading-4 text-muted-foreground hover:bg-foreground/5 hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs"
                  aria-pressed={b === selected}
                  aria-label={
                    gt`Step` +
                    " " +
                    (b.index + 1) +
                    "/" +
                    b.count +
                    " · " +
                    b.label +
                    " · " +
                    gt`Cases` +
                    " " +
                    b.rows.length
                  }
                  onClick={() => show(b === selected ? null : b.key)}
                >
                  <span className="grid size-5 shrink-0 place-items-center rounded-full bg-foreground/[.075] text-[11px] font-medium tabular-nums text-foreground">
                    {b.index + 1}
                  </span>
                  <span className="min-w-0 flex-1 wrap-anywhere" dir="auto">
                    {b.label}
                  </span>
                  <span className="inline-flex items-center gap-1.5 pe-1 font-medium tabular-nums">
                    <span className="flex items-center -space-x-0.5">
                      {b.rows.slice(0, 3).map((r) => (
                        <span
                          key={r.key}
                          className={
                            "size-1.5 rounded-full ring-1 ring-background " + lanes[r.lane].dot
                          }
                        />
                      ))}
                    </span>
                    {b.rows.length}
                  </span>
                  <ChevronRightIcon className="absolute -end-1.5 z-10 size-3 text-muted-foreground/60 group-last/step:hidden rtl:rotate-180" />
                </button>
              ))}
            </div>
          ))}
          {selected && (
            <Button variant="ghost" size="xs" onClick={() => show(null)}>
              {gt`Show all`} · {live.length}
            </Button>
          )}
        </div>
      )}
      <ul className="divide-y divide-border/40">
        {list.slice(0, limit).map((r) => {
          const c = r.process!;
          const label = lanes[r.lane].title;
          return (
            <li key={r.key}>
              <button
                type="button"
                {...quickLook({ kind: "task", row: r, open: () => open(r) })}
                onClick={() => open(r)}
                className="aleph-row group/process flex w-full items-center gap-2 rounded-lg px-2 py-2 text-start hover:bg-foreground/[0.035] @md/process:gap-3"
              >
                <span aria-label={label} role="img">
                  <StatusMark lane={r.lane} />
                </span>
                <span className="min-w-0 flex-1">
                  <span dir="auto" className="line-clamp-2 text-[13px] leading-5 wrap-anywhere">
                    {r.title}
                  </span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
                    <span className="tabular-nums">
                      {c.method.version !== version && "v" + c.method.version + " · "}
                      {c.current + 1}/{c.count}
                    </span>
                    {r.step && (
                      <span className="line-clamp-2 wrap-anywhere" dir="auto">
                        {r.step}
                      </span>
                    )}
                    {c.inputNotice && (
                      <span className="flex items-center gap-1 text-amber-700 dark:text-amber-400">
                        <FileDiffIcon className="size-3" />
                        {gt`Sources changed`}
                      </span>
                    )}
                  </span>
                </span>
                {r.members?.length ? (
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <UsersRoundIcon className="size-3.5" />
                    {r.members.length}
                  </span>
                ) : (
                  r.bot && (
                    <span aria-label={r.bot.agent.name} role="img">
                      <BotAvatar
                        id={r.bot.agent.id}
                        appearance={r.bot.appearance}
                        state={r.lane === "running" ? "working" : "idle"}
                        size={16}
                      />
                    </span>
                  )
                )}
                <span className="hidden max-w-36 text-xs text-muted-foreground @xl/process:block">
                  {label}
                </span>
                <span className="hidden text-xs tabular-nums text-muted-foreground @lg/process:block">
                  <ShortDate value={r.stamp} />
                </span>
                <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground opacity-0 group-hover/process:opacity-100 group-focus-visible/process:opacity-100" />
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center gap-1">
        {list.length > 5 && (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => setMore(limit < list.length ? more + 15 : 0)}
          >
            {limit < list.length ? gt`Show more` + " · " + (list.length - limit) : gt`Show less`}
          </Button>
        )}
        {!!done.length && !!live.length && !search.trim() && (
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() => {
              show(null);
              setHistory(!past);
              setMore(past ? 0 : Math.max(0, live.length));
            }}
            aria-expanded={past}
          >
            <StatusMark lane="done" />
            {past ? gt`Hide completed` : gt`Show completed`} · {done.length}
          </Button>
        )}
      </div>
    </div>
  );
}
