import { useNowMinute } from "../../../../apps/web/src/hooks/useNowMinute.ts";
import { useState, useEffect, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowUpRightIcon, ChevronRightIcon, FileIcon, MonitorIcon } from "lucide-react";
import type {
  CaseHeader,
  WorkspaceMethod,
  ExpandedStage,
  LabResponse,
  TaskAgentId,
} from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { BotAvatar } from "../bots/botData.tsx";
import type { Place } from "../aleph/Station.tsx";
import { readTasksWebClient } from "../environmentApi.ts";
import { useDeskIndex } from "../aleph/deskIndex.ts";
import type { Panel } from "./dashboardLayout.ts";
import type { Roster } from "./Fields.tsx";
import { useCasePhase } from "./WorkspaceCaseView.tsx";
import { DashboardSheet } from "./DashboardSheet.tsx";

export const needsDecision = (c: CaseHeader) => c.phase === "review" || c.phase === "changed";
const date = (d: Date) => d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
const yy = (d: Date) => [d.getFullYear(), d.getMonth(), d.getDate()].join("-");
const row =
  "group flex min-h-9 w-full items-center gap-2 rounded-md p-1.5 text-start text-xs transition-colors hover:bg-muted focus-visible:bg-muted";
function Empty({ children }: { children: ReactNode }) {
  return <p className="py-2 text-xs leading-relaxed text-muted-foreground">{children}</p>;
}
function Gauge({ value, total }: { value: number; total: number }) {
  return (
    <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
      <div
        className="h-full rounded-full bg-foreground/65 motion-safe:transition-[width]"
        style={{ width: (value / Math.max(1, total)) * 100 + "%" }}
      />
    </div>
  );
}
function List({ cases, open }: { cases: readonly CaseHeader[]; open: (id: string) => void }) {
  const gt = useGT(),
    phase = useCasePhase();
  const [limit, more] = useState(7);
  return cases.length ? (
    <div className="-mx-1">
      {cases.slice(0, limit).map((c) => (
        <button key={c.id} onClick={() => open(c.id)} className={row}>
          <span
            className={`size-1.5 shrink-0 rounded-full ${needsDecision(c) ? "bg-amber-500" : c.phase === "running" ? "bg-sky-500" : c.phase === "done" ? "bg-emerald-500" : "bg-muted-foreground/50"}`}
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{c.name}</span>
            <span className="block truncate text-[11px] text-muted-foreground">
              {phase(c.phase)} · {c.current + 1}/{c.count} {c.stepLabel}
            </span>
          </span>
          <span className="text-[11px] text-muted-foreground">v{c.method.version}</span>
          <ChevronRightIcon className="size-3.5 text-muted-foreground" />
        </button>
      ))}
      {limit < cases.length && (
        <Button size="xs" variant="ghost" onClick={() => more(limit + 20)}>
          {gt`Show more`} · {cases.length - limit}
        </Button>
      )}
    </div>
  ) : (
    <Empty>{gt`No cases in this selection.`}</Empty>
  );
}
function Activity({ cases, open }: { cases: readonly CaseHeader[]; open: (id: string) => void }) {
  const gt = useGT();
  const [picked, select] = useState<string>();
  const bins = new Map<string, CaseHeader[]>();
  for (const c of cases) {
    const key = yy(new Date(c.updatedAt));
    const group = bins.get(key) ?? [];
    group.push(c);
    bins.set(key, group);
  }
  const now = new Date(useNowMinute() + ":00Z");
  const days = Array.from({ length: 14 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i - 13);
    const items = bins.get(yy(d)) ?? [];
    return { d, key: yy(d), n: items.length, items };
  });
  const peak = Math.max(1, ...days.map((d) => d.n));
  const selected = days.find((d) => d.key === picked);
  return (
    <>
      <div className="flex items-baseline gap-2">
        <strong className="text-2xl font-medium tracking-tight tabular-nums">
          {selected?.n ?? days.reduce((a, b) => a + b.n, 0)}
        </strong>
        <span className="text-xs text-muted-foreground">
          {selected ? date(selected.d) : gt`Cases updated in 14 days`}
        </span>
      </div>
      <div className="mt-1 flex h-[88px] items-end gap-1">
        {days.map((day) => (
          <button
            key={day.key}
            disabled={!day.n}
            aria-label={date(day.d) + " · " + day.n}
            aria-pressed={picked === day.key}
            onClick={() => select(picked === day.key ? undefined : day.key)}
            className="group flex h-full min-w-0 flex-1 flex-col justify-end rounded-sm"
          >
            <span
              className={`block w-full rounded-sm motion-safe:transition-all ${selected === day ? "bg-sky-500" : day.n ? "bg-foreground/70 group-hover:bg-foreground" : "bg-muted-foreground/25"}`}
              style={{ height: day.n ? Math.max(5, (day.n / peak) * 100) + "%" : 2 }}
            />
          </button>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-muted-foreground">
        <span>{date(days[0]!.d)}</span>
        <span>{gt`Today`}</span>
      </div>
      {selected ? (
        <List cases={selected.items} open={open} />
      ) : (
        <p className="mt-1 text-[11px] text-muted-foreground">{gt`Each case appears on its latest update date.`}</p>
      )}
    </>
  );
}
export function useLabSnapshot(
  { environmentId, projectId }: Place,
  method: Pick<WorkspaceMethod, "id" | "version">,
  enabled: boolean,
  revision: string,
) {
  const key = JSON.stringify([environmentId, projectId, method.id, method.version, revision]);
  const [data, set] = useState<{ key: string; value: LabResponse | null }>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Fetch a read-only score only when closed work or the visible workspace version changes.
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const timer = setTimeout(() => {
      void readTasksWebClient(environmentId)
        .bots.workspaceLab({
          projectId,
          methodId: method.id,
          version: method.version,
          action: "inspect",
        })
        .then(
          (value) => {
            if (live) set({ key, value });
          },
          () => {
            if (live) set({ key, value: null });
          },
        );
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key, enabled, environmentId, projectId, method.id, method.version]);
  return enabled && data?.key === key ? data.value : undefined;
}

export function DashboardPanel({
  which,
  cases,
  method,
  stages,
  roster,
  place,
  open,
  inspect,
  go,
  start,
  metrics,
  mayRead,
}: {
  which: Panel;
  cases: readonly CaseHeader[];
  method: WorkspaceMethod;
  stages: readonly ExpandedStage[];
  roster: Roster;
  place: Place;
  open: (id: string) => void;
  inspect: () => void;
  go: () => void;
  start: ((f: File) => void) | undefined;
  metrics: LabResponse | null | undefined;
  mayRead: boolean;
}) {
  const gt = useGT(),
    navigate = useNavigate();
  const [key, pick] = useState<string>();
  const screens = useDeskIndex(place.environmentId, which === "desktops" && mayRead);
  if (which === "sheet") return <DashboardSheet start={start} />;
  if (which === "activity") return <Activity cases={cases} open={open} />;
  if (which === "decisions") {
    const decisions = cases.filter(needsDecision);
    return decisions.length ? (
      <List cases={decisions} open={open} />
    ) : (
      <Empty>{gt`No open decisions in this selection.`}</Empty>
    );
  }
  if (which === "cases") return <List cases={cases} open={open} />;
  if (which === "desktops") {
    if (!mayRead || screens === null) return <Empty>{gt`Desktop list is unavailable.`}</Empty>;
    if (!screens) return <Empty>{gt`Checking desktops…`}</Empty>;
    const ids = new Set<string>(cases.flatMap((c) => [c.taskId, ...(c.groupTaskIds ?? [])]));
    const visible = screens.filter((s) => s.worker && ids.has(s.worker.taskId));
    return visible.length ? (
      <>
        {visible.map((s) => (
          <button
            key={s.id}
            className={row}
            onClick={() => {
              go();
              void navigate({
                to: "/work",
                search: {
                  environment: place.environmentId,
                  deskProject: place.projectId,
                  view: "screens",
                  desktop: s.id,
                },
              } as never);
            }}
          >
            <MonitorIcon className="size-4" />
            <span className="min-w-0 flex-1 truncate">{s.name}</span>
            <ArrowUpRightIcon className="size-3" />
          </button>
        ))}
      </>
    ) : (
      <Empty>{gt`No desktops assigned to these cases.`}</Empty>
    );
  }
  if (which === "documents") {
    const files = stages.flatMap((stage, step) =>
      stage.templates.map((file, column) => ({
        name: file.name,
        stage: stage.name,
        slot: step + "." + column,
      })),
    );
    return files.length ? (
      <>
        {files.map(({ name, stage, slot }) => (
          <button key={slot} className={row} onClick={inspect}>
            <FileIcon className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0">
              <span className="block truncate">{name}</span>
              <span className="block truncate text-muted-foreground">{stage}</span>
            </span>
          </button>
        ))}
      </>
    ) : (
      <Empty>{gt`No files attached to the template. Open a case to see its materials.`}</Empty>
    );
  }
  if (which === "usage" || which === "quality") {
    if (!mayRead || metrics === null) return <Empty>{gt`Case history is unavailable.`}</Empty>;
    if (!metrics) return <Empty>{gt`Checking case history…`}</Empty>;
    const samples = metrics.steps.filter((s) => s.score.total > 0);
    const peak = Math.max(1, ...samples.map((s) => s.score.tokens ?? 0));
    return samples.length ? (
      <>
        <p className="mb-1 text-[11px] text-muted-foreground">
          {gt`Closed cases with this version`} · {metrics.cases}
        </p>
        {samples.map(({ score, step }) => (
          <button key={step} onClick={inspect} className={row}>
            <span className="min-w-0 flex-1 space-y-1">
              <span className="flex items-center justify-between gap-2">
                <span className="truncate">
                  {method.steps[step]?.kind === "stage" ? method.steps[step].name : step + 1}
                </span>
                <span className="shrink-0 tabular-nums">
                  {which === "usage"
                    ? (score.tokens?.toLocaleString() ?? gt`Not measured`)
                    : score.first + " / " + score.total}
                </span>
              </span>
              {which === "usage" ? (
                <Gauge value={score.tokens ?? 0} total={peak} />
              ) : (
                <Gauge value={score.first} total={score.total} />
              )}
              {which === "quality" && (
                <span className="block text-[11px] text-muted-foreground">
                  {gt`Revisions`} · {score.changes}　{gt`Failures`} · {score.failures}
                  {score.elapsed !== null
                    ? "　" +
                      gt`Median time` +
                      " · " +
                      Math.round(score.elapsed / 1000) +
                      " " +
                      gt`sec`
                    : ""}
                </span>
              )}
            </span>
          </button>
        ))}
      </>
    ) : (
      <Empty>{gt`No comparable runs yet`}</Empty>
    );
  }
  const current = cases.filter(
    (c) => c.method.version === method.version && c.phase !== "done" && c.phase !== "cancelled",
  );
  if (cases.length && !current.length)
    return <Empty>{gt`No open cases for this version in the selected filter.`}</Empty>;
  const group = new Map<TaskAgentId, Set<number>>();
  for (const [i, s] of stages.entries()) {
    for (const id of [s.agentId, ...(s.specialists ?? []).map((p) => p.agentId)]) {
      const ids = group.get(id) ?? new Set<number>();
      ids.add(i);
      group.set(id, ids);
    }
  }
  const list =
    which === "stages"
      ? stages.map((s, i) => ({
          name: s.name,
          id: String(i),
          bot: undefined,
          items: current.filter((c) => c.current === i),
        }))
      : Array.from(group, ([id, positions]) => ({
          name: roster.get(id)?.agent.name ?? gt`Unavailable`,
          id,
          bot: roster.get(id),
          items: current.filter((c) => positions.has(c.current)),
        }));
  const selected = list.find((l) => l.id === key);
  return (
    <>
      <p className="mb-1 text-[11px] text-muted-foreground">
        {gt`Open cases at each step`} · v{method.version}
      </p>
      {list.map((l, i) => (
        <button
          key={l.id}
          onClick={() => pick(key === l.id ? undefined : l.id)}
          className={row + " aria-pressed:bg-muted"}
          aria-pressed={key === l.id}
        >
          {l.bot ? (
            <BotAvatar id={l.bot.agent.id} appearance={l.bot.appearance} size={20} state="idle" />
          ) : (
            <span className="w-5 text-center text-muted-foreground">{i + 1}</span>
          )}
          <span className="min-w-0 flex-1 space-y-1">
            <span className="block truncate">{l.name}</span>
            <Gauge value={l.items.length} total={current.length} />
          </span>
          <span className="min-w-6 text-end tabular-nums">{l.items.length}</span>
        </button>
      ))}
      {selected && <List cases={selected.items} open={open} />}
    </>
  );
}
