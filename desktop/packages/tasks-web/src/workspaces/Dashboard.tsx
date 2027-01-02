import { useState, useRef } from "react";
import { useGT } from "gt-react";
import {
  ArrowUpIcon,
  ArrowDownIcon,
  GripVerticalIcon,
  MessageCircleIcon,
  PanelsTopLeftIcon,
  PlusIcon,
  SlidersHorizontalIcon,
  XIcon,
  LayersIcon,
  ListIcon,
} from "lucide-react";
import {
  resolveWorkspace,
  type Bot,
  type CaseHeader,
  type WorkspaceIndex,
} from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { DialogPanel } from "../../../../apps/web/src/components/ui/dialog.tsx";
import { DashboardEditor } from "./DashboardEditor.tsx";
import { DashboardPanel, needsDecision, useLabSnapshot } from "./DashboardPanels.tsx";
import type { View } from "./WorkspaceHome.tsx";
import type { Place } from "../aleph/Station.tsx";
import type { Roster } from "./Fields.tsx";
import {
  arrange,
  initialLayout,
  readLayout,
  serializeLayout,
  slices,
  type Layout,
  type Panel,
  type Filter,
} from "./dashboardLayout.ts";

function read(scope: string | null) {
  try {
    return (scope && readLayout(localStorage.getItem(scope))) || initialLayout();
  } catch {
    return initialLayout();
  }
}
function matches(c: CaseHeader, filter: Filter) {
  switch (filter) {
    case "all":
      return true;
    case "active":
      return c.phase === "running";
    case "done":
      return c.phase === "done";
    case "review":
      return needsDecision(c);
  }
}
type Props = Place & {
  index: WorkspaceIndex;
  id: string;
  roster: Roster;
  scope: string | null;
  lead: Bot | undefined;
  canStudy: boolean;
  canStart: boolean;
  canChat: boolean;
  offline: boolean;
  go: (v: View) => void;
  close: () => void;
  back: () => void;
};
export default function Dashboard(props: Props) {
  const {
    index,
    id,
    environmentId,
    projectId,
    roster,
    scope,
    lead,
    canStudy,
    canStart,
    canChat,
    go,
    close,
    back,
    offline,
  } = props;
  const gt = useGT();
  const name = scope ? "aleph.workspace.layout:1:" + JSON.stringify([scope, id]) : null;
  const [view, set] = useState<Layout>(() => read(name));
  const [history, remember] = useState<Layout[]>([]);
  const [local, stored] = useState(!!scope);
  const [editing, edit] = useState(false);
  const [listing, list] = useState(false);
  const drag = useRef<Panel | null>(null);
  const [over, highlight] = useState<Panel | null>(null);
  const method = index.methods.find((m) => m.id === id);
  const plan = resolveWorkspace(index.methods, id);
  const items = index.cases
    .filter((c) => c.method.id === id)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const cases = items.filter((c) => matches(c, view.filter));
  const place = { environmentId, projectId };
  const lab = useLabSnapshot(
    place,
    { id, version: method?.version ?? 0 },
    canStudy && !offline && !!method && view.panels.some((p) => p === "usage" || p === "quality"),
    items
      .filter((c) => c.phase === "done" || c.phase === "cancelled")
      .map((c) => c.id + "." + c.revision)
      .join(),
  );
  if (!method || !plan.ok)
    return (
      <DialogPanel>
        <p>{gt`This method is no longer available. Review the library.`}</p>
        <Button size="sm" onClick={back}>{gt`Back to workspaces`}</Button>
      </DialogPanel>
    );
  const apply = (next: Layout, rollback = false) => {
    if (serializeLayout(view) === serializeLayout(next)) return;
    remember((previous) => (rollback ? previous.slice(0, -1) : [...previous.slice(-19), view]));
    set(next);
    if (name)
      try {
        localStorage.setItem(name, serializeLayout(next));
        stored(true);
      } catch {
        stored(false);
      }
  };
  const labels: Record<Panel, string> = {
    activity: gt`Activity`,
    decisions: gt`Needs you`,
    stages: gt`Stages`,
    cases: gt`Cases`,
    agents: gt`Agents by stage`,
    documents: gt`Template files`,
    usage: gt`Median tokens per step`,
    quality: gt`Passed on first review`,
    desktops: gt`Active desktops`,
    sheet: gt`Table summary`,
  };
  const filters: Record<Filter, string> = {
    all: gt`All cases`,
    active: gt`In progress`,
    review: gt`Your decision`,
    done: gt`Completed`,
  };
  const inspect = () => go({ kind: "method", id });
  const start =
    canStart &&
    !offline &&
    plan.stages.every(
      (s) =>
        roster.has(s.agentId) &&
        !s.specialists?.some((p) => roster.get(p.agentId)?.agent.updatedAt !== p.agentUpdatedAt),
    )
      ? (file?: File) =>
          go({
            kind: "start",
            method,
            stages: plan.stages,
            ...(file ? { seed: { name: file.name, instructions: "", files: [file] } } : {}),
          })
      : undefined;
  const move = (p: Panel, i: number) => {
    const key = view.panels[i];
    if (key) apply(arrange(view, p, key));
  };
  return (
    <DialogPanel className="@container space-y-4 pb-7 text-sm">
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <PanelsTopLeftIcon className="size-4 shrink-0 text-muted-foreground" />
          <h3 className="truncate text-base font-semibold tracking-tight">{method.name}</h3>
          <span className="text-xs text-muted-foreground">v{method.version}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Button
            size="icon-sm"
            variant="ghost"
            title={gt({ context: "An Aleph business process with stages and agents" })`Workspace`}
            aria-label={gt({
              context: "An Aleph business process with stages and agents",
            })`Workspace`}
            onClick={inspect}
          >
            <LayersIcon />
          </Button>
          {canChat && (
            <Button
              size="icon-sm"
              variant="ghost"
              title={gt`Team chat`}
              aria-label={gt`Team chat`}
              disabled={offline}
              onClick={() => go({ kind: "chat", id })}
            >
              <MessageCircleIcon />
            </Button>
          )}
          <Button
            size="sm"
            variant={editing ? "secondary" : "ghost"}
            aria-pressed={editing}
            onClick={() => edit(!editing)}
          >
            <SlidersHorizontalIcon />
            {gt`Customize`}
          </Button>
          {start && (
            <Button size="sm" onClick={() => start()}>
              <PlusIcon />
              {gt`Start case`}
            </Button>
          )}
        </div>
      </header>
      {editing && (
        <DashboardEditor
          view={view}
          labels={labels}
          filters={filters}
          apply={apply}
          place={place}
          lead={canStart && !offline ? lead : undefined}
          close={() => edit(false)}
          undo={history.length ? () => apply(history.at(-1)!, true) : undefined}
        />
      )}
      {!local && (
        <p
          role="status"
          className="text-xs text-muted-foreground"
        >{gt`Layout changes will last until you leave this view.`}</p>
      )}
      <nav className="flex flex-wrap items-center gap-1 border-b pb-3">
        {slices.map((f) => (
          <Button
            key={f}
            variant={view.filter === f ? "secondary" : "ghost"}
            aria-pressed={view.filter === f}
            size="xs"
            onClick={() => apply({ ...view, filter: f })}
          >
            {filters[f]}
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {items.filter((c) => matches(c, f)).length}
            </span>
          </Button>
        ))}
        {!view.panels.includes("cases") && (
          <Button
            size="xs"
            variant={listing ? "secondary" : "ghost"}
            className="ms-auto"
            aria-expanded={listing}
            onClick={() => list(!listing)}
          >
            <ListIcon />
            {gt`Case list`}
          </Button>
        )}
      </nav>
      {listing && !view.panels.includes("cases") && (
        <div className="max-h-72 overflow-auto border-b pb-3">
          <DashboardPanel
            which="cases"
            cases={cases}
            method={method}
            stages={plan.stages}
            roster={roster}
            place={place}
            open={(key) => go({ kind: "case", id: key })}
            inspect={inspect}
            go={close}
            start={start}
            metrics={lab}
            mayRead={!offline && canStudy}
          />
        </div>
      )}
      <div
        className={`grid grid-cols-1 items-start gap-x-8 gap-y-5 ${view.columns === 2 ? "@min-[600px]:grid-cols-2" : ""}`}
      >
        {view.panels.map((p, i) => (
          <section
            key={p}
            aria-label={labels[p]}
            onDragOver={(e) => {
              if (drag.current) {
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                highlight(p);
              }
            }}
            onDrop={(e) => {
              if (drag.current) {
                e.preventDefault();
                move(drag.current, i);
                drag.current = null;
                highlight(null);
              }
            }}
            className={`min-w-0 transition-colors ${over === p ? "rounded-md bg-muted ring-4 ring-muted" : ""} ${p === "sheet" || (i === view.panels.length - 1 && i % 2 === 0) ? "col-span-full" : ""}`}
          >
            <h4 className="mb-2 flex min-h-6 items-center gap-1.5 text-[13px] font-medium">
              {editing && (
                <span
                  className="cursor-grab p-1 text-muted-foreground"
                  draggable
                  onDragStart={(e) => {
                    drag.current = p;
                    e.dataTransfer.setData("application/x-aleph-widget", p);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragEnd={() => {
                    drag.current = null;
                    highlight(null);
                  }}
                >
                  <GripVerticalIcon className="size-3.5" />
                </span>
              )}
              <span className="min-w-0 flex-1 truncate">{labels[p]}</span>
              {editing && (
                <>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    disabled={i === 0}
                    aria-label={gt`Move earlier` + " · " + labels[p]}
                    onClick={() => move(p, i - 1)}
                  >
                    <ArrowUpIcon />
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    disabled={i === view.panels.length - 1}
                    aria-label={gt`Move later` + " · " + labels[p]}
                    onClick={() => move(p, i + 1)}
                  >
                    <ArrowDownIcon />
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    disabled={view.panels.length < 2}
                    aria-label={gt`Remove panel` + " · " + labels[p]}
                    onClick={() => apply({ ...view, panels: view.panels.filter((v) => v !== p) })}
                  >
                    <XIcon />
                  </Button>
                </>
              )}
            </h4>
            <DashboardPanel
              which={p}
              cases={cases}
              method={method}
              stages={plan.stages}
              roster={roster}
              place={place}
              open={(key) => go({ kind: "case", id: key })}
              inspect={inspect}
              go={close}
              start={start}
              metrics={lab}
              mayRead={!offline && (p === "desktops" || canStudy)}
            />
          </section>
        ))}
      </div>
    </DialogPanel>
  );
}
