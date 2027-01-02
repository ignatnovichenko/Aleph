import { useMemo, useState } from "react";
import { useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  ArrowRightIcon,
  XIcon,
  CheckIcon,
  LayersIcon,
  FileTextIcon,
} from "lucide-react";
import type { ImpactTarget, ImpactChoice, ImpactAction } from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { RowFace, StatusMark, useLanes } from "./WorkBoard.tsx";
import type { Row, Lane } from "./workCenterModel.ts";

type Model = {
  items: readonly ImpactTarget[];
  rows: readonly Row[];
  plan: readonly ImpactChoice[];
  actions: Record<ImpactAction, string>;
  descriptions: Record<ImpactAction, string>;
  previous: string;
  next: string;
  busy: boolean;
  inspect: (key: string) => void;
  chosen: string;
  select: (key: string) => void;
  toggle: (item: ImpactTarget, name: ImpactAction) => void;
};
type Band = Lane | "templates";
function sourceLane(t: ImpactTarget, row: Row | undefined): Band {
  if (row) return row.lane;
  if (t.kind === "method") return "templates";
  return t.state === "work"
    ? "running"
    : t.state === "pending"
      ? "waiting"
      : t.state === "risk"
        ? "blocked"
        : "done";
}
function projection(a: ImpactAction): Band {
  return a === "review" || a === "pause"
    ? "waiting"
    : a === "template"
      ? "templates"
      : a === "correct"
        ? "running"
        : "waiting";
}
export function DecisionProjection({
  items,
  rows,
  plan,
  actions,
  descriptions,
  busy,
  inspect,
  chosen,
  select,
  toggle,
  previous,
  next,
}: Model) {
  const gt = useGT(),
    lanes = useLanes();
  const [only, filter] = useState(false);
  const [after, flip] = useState(true);
  const byId = useMemo(() => {
    const index = new Map<string, Row>();
    for (const r of rows) {
      if (r.process) index.set("case:" + r.process.id, r);
      if (r.task) index.set("task:" + r.task.id, r);
      for (const member of r.members ?? []) index.set("task:" + member.id, r);
    }
    return index;
  }, [rows]);
  const picks = new Map(plan.map((p) => [p.key, p.action]));
  const scope = only ? items.filter((t) => picks.has(t.key)) : items;
  const active = scope.find((t) => t.key === chosen) ?? scope[0];
  const selected = active ? picks.get(active.key) : undefined;
  const lanesOrder: Band[] = ["waiting", "running", "review", "blocked", "done", "templates"];
  const origin = (t: ImpactTarget) => byId.get(t.kind + ":" + t.id);
  const predicted = (item: ImpactTarget) => {
    const pick = picks.get(item.key);
    return after && pick ? projection(pick) : null;
  };
  const counts = new Map<ImpactAction, number>();
  for (const p of plan) counts.set(p.action, (counts.get(p.action) ?? 0) + 1);
  const b = (a: ImpactAction) => counts.get(a) ?? 0;
  const recipients = new Set(
    plan.flatMap((p) => {
      const t = items.find((n) => n.key === p.key);
      if (!t || p.action === "review" || p.action === "template") return [];
      return p.action === "propagate" ? t.recipients : t.agents;
    }),
  );
  return (
    <div className="space-y-3 pb-3">
      <div className="flex flex-wrap items-center gap-2 border-y px-5 py-2 text-xs">
        <div className="flex gap-0.5 rounded-lg bg-muted/60 p-0.5">
          {[false, true].map((f) => (
            <Button
              variant={after === f ? "outline" : "ghost"}
              size="xs"
              aria-pressed={after === f}
              key={String(f)}
              onClick={() => flip(f)}
            >
              {f ? gt`Preview` : gt`Now`}
            </Button>
          ))}
        </div>
        <span className="flex flex-wrap gap-x-3 text-muted-foreground">
          <span>
            {gt`My new tasks`}{" "}
            <b className="font-medium text-foreground tabular-nums">+{b("review") + b("pause")}</b>
          </span>
          <span>
            {gt`Steps to restart`}{" "}
            <b className="font-medium text-foreground">{b("redo") + b("propagate")}</b>
          </span>
          <span>
            {gt`Agents affected`} <b className="font-medium text-foreground">{recipients.size}</b>
          </span>
        </span>
        <label className="ms-auto flex items-center gap-1.5">
          <input
            type="checkbox"
            className="accent-foreground"
            checked={only}
            onChange={(e) => filter(e.target.checked)}
          />
          {gt`Selected only`}
        </label>
      </div>
      <div className="flex items-start gap-3 overflow-x-auto overscroll-contain px-4 pb-2">
        {lanesOrder.map((band) => {
          const originals = scope.filter((t) => sourceLane(t, origin(t)) === band);
          const ghosts = scope.filter((t) => predicted(t) === band);
          if (!ghosts.length && !originals.length) return null;
          return (
            <section key={band} className="min-w-[203px] flex-1 rounded-xl bg-muted/45 p-1.5">
              <h3 className="flex items-center gap-1.5 px-1.5 py-1 text-[13px] font-medium">
                {band === "templates" ? (
                  <LayersIcon className="size-3.5" />
                ) : (
                  <StatusMark lane={band} />
                )}
                {band === "templates" ? gt`Future cases` : lanes[band].title}
                <span className="text-xs text-muted-foreground tabular-nums">
                  {originals.length}
                </span>
                {ghosts.length > 0 && (
                  <span className="ms-auto text-xs text-blue-600 dark:text-blue-300">
                    +{ghosts.length}
                  </span>
                )}
              </h3>
              <div className="max-h-[min(34vh,335px)] space-y-1.5 overflow-y-auto p-0.5">
                {ghosts.map((t) => {
                  const a = picks.get(t.key)!;
                  return (
                    <div
                      key={t.key}
                      data-impact-preview={a}
                      className="relative rounded-[10px] border border-dashed border-blue-500/45 bg-blue-500/5 text-blue-900 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 dark:text-blue-200"
                    >
                      <button
                        type="button"
                        className="block w-full p-2.5 pe-6 text-start text-xs leading-5"
                        onClick={() => select(t.key)}
                      >
                        <span className="flex items-center gap-1 font-medium">
                          <ArrowRightIcon className="size-3 shrink-0" />
                          {a === "pause"
                            ? gt`Hold and follow up`
                            : a === "review"
                              ? gt`New review task`
                              : a === "template"
                                ? gt`New version`
                                : a === "correct"
                                  ? gt`Correction request`
                                  : gt`Restart requested`}
                        </span>
                        <span className="line-clamp-2 text-foreground">{t.title}</span>
                        <span className="line-clamp-2 break-all">
                          <del className="opacity-60">{previous}</del> → {next}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        className="absolute end-1 top-1 rounded-md p-1 hover:bg-blue-500/10"
                        aria-label={gt`Exclude` + " · " + t.title}
                        onClick={() => toggle(t, a)}
                      >
                        <XIcon className="size-3.5" />
                      </button>
                    </div>
                  );
                })}
                {originals.map((t) => {
                  const r = origin(t),
                    on = t.key === active?.key,
                    choice = picks.get(t.key);
                  return (
                    <button
                      key={t.key}
                      type="button"
                      aria-pressed={on}
                      className="block w-full space-y-1.5 rounded-[10px] bg-background p-2.5 text-start shadow-xs ring-1 ring-foreground/5 hover:ring-foreground/20 aria-pressed:ring-primary/45"
                      onClick={() => select(t.key)}
                    >
                      <span className="flex items-center gap-2 text-xs text-muted-foreground">
                        {r ? <RowFace row={r} /> : <FileTextIcon className="size-3.5" />}
                        <span className="truncate">
                          {t.agents.join(", ") || (t.occurrences ? gt`Exact match` : gt`Related`)}
                        </span>
                        {choice && (
                          <CheckIcon className="ms-auto size-3.5 shrink-0 text-blue-600" />
                        )}
                      </span>
                      <span className="line-clamp-2 text-[13px] font-medium break-words">
                        {t.title}
                      </span>
                      <span className="line-clamp-2 text-xs text-muted-foreground">
                        {choice && after ? actions[choice] : t.excerpt}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
        {!scope.length && (
          <p className="p-3 text-xs text-muted-foreground">{gt`No destinations selected. Turn off the filter to choose one.`}</p>
        )}
      </div>
      {active && (
        <div className="space-y-2 border-t px-5 pt-3">
          <div className="flex items-center gap-2">
            <h4 className="min-w-0 flex-1 truncate font-medium">{active.title}</h4>
            <Button variant="ghost" size="xs" onClick={() => inspect(active.key)}>
              {gt`Evidence and dependencies`}
              <ArrowUpRightIcon />
            </Button>
          </div>
          <div className="flex flex-wrap gap-1">
            {active.options.map((option) => (
              <Button
                variant={selected === option ? "default" : "outline"}
                size="xs"
                key={option}
                disabled={busy || (!selected && plan.length >= 50)}
                aria-pressed={selected === option}
                onClick={() => {
                  toggle(active, option);
                  select(active.key);
                  flip(true);
                }}
              >
                {selected === option && <CheckIcon />}
                {actions[option]}
              </Button>
            ))}
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {selected
              ? descriptions[selected]
              : gt`Choose an action to see its effect. Dashed cards are proposals. Nothing has run yet.`}
          </p>
          {selected && (
            <p className="text-xs">
              {(selected === "propagate"
                ? active.recipients
                : selected === "review"
                  ? []
                  : active.agents
              ).join(" · ")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
