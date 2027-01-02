import { DecisionProjection } from "./DecisionProjection.tsx";
import type { Row } from "./workCenterModel.ts";
import { useState, useRef } from "react";
import { useGT } from "gt-react";
import {
  ArrowDownRightIcon,
  ArrowRightIcon,
  ArrowUpRightIcon,
  CombineIcon,
  CheckIcon,
  SearchIcon,
  CircleAlertIcon,
  ListChecksIcon,
} from "lucide-react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  ArtifactId,
  TaskId,
  type DecisionImpactResponse,
  type ImpactAction,
  type ImpactTarget,
  type ImpactChoice,
} from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Input } from "../../../../apps/web/src/components/ui/input.tsx";
import {
  Dialog,
  DialogPopup,
  DialogTitle,
  DialogDescription,
  DialogHeader,
} from "../../../../apps/web/src/components/ui/dialog.tsx";
import { readTasksWebClient } from "../environmentApi.ts";
import { useOpenArtifact } from "../artifacts/ui/openArtifact.ts";

const states = ["sent", "risk", "work", "pending", "future", "done"] as const;

export default function DecisionMap({
  rows,
  origin,
  projectId,
  environmentId,
  projectName,
  task,
  workspace,
  refresh,
  close,
}: {
  readonly rows: readonly Row[];
  readonly origin?: Row | undefined;
  readonly projectId: ProjectId;
  readonly environmentId: EnvironmentId;
  readonly projectName: string;
  readonly task: (id: TaskId) => void;
  readonly workspace: (kind: "method" | "case", id: string) => void;
  readonly refresh: () => void;
  readonly close: () => void;
}) {
  const gt = useGT();
  const artifact = useOpenArtifact();
  const [board, project] = useState(!!origin);
  const [old, from] = useState(() => origin?.title.slice(0, 220) ?? ""),
    [next, to] = useState("");
  const [data, setData] = useState<DecisionImpactResponse | null>(null);
  const [plan, select] = useState<ImpactChoice[]>([]);
  const [focus, show] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [review, confirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lock = useRef(false);
  const items = data?.found ?? [];
  const lookup = new Map(items.map((n) => [n.key, n]));
  const ordered = states.flatMap((state) => items.filter((t) => t.state === state));
  const active = focus ? lookup.get(focus) : ordered[0];
  const previous = old.trim(),
    replacement = next.trim();
  const valid = previous.length >= 2 && replacement.length > 0 && previous !== replacement;
  const selected = plan.find((p) => p.key === active?.key);
  const action: Record<ImpactAction, string> = {
    review: gt`Create a task for me`,
    pause: gt`Pause and create a task for me`,
    correct: gt`Send a correction`,
    template: gt`Update future instructions`,
    redo: gt`Return the step for revision`,
    propagate: gt`Correct this and all later steps`,
  };
  const description: Record<ImpactAction, string> = {
    review: gt`Add the change to My tasks. Nothing will run or be sent.`,
    pause: gt`Hold queued assignments, request a stop on active ones and put a follow-up in My tasks. Completed actions stay in place.`,
    correct: gt`Send the change to the current agent only if its provider supports live corrections.`,
    template: gt`Replace matching text in the listed fields for future cases, including nested uses. Review saved permissions afterwards.`,
    redo: gt`Send the correction to this step’s agents. The previous result stays in history. This starts new work.`,
    propagate: gt`Restart the current step and add this change to the case brief for the remaining agents. Other cases will not change.`,
  };
  const category = {
    case: gt`Case`,
    method: gt({ context: "An Aleph business process with stages and agents" })`Workspace`,
    task: gt`Task`,
    artifact: gt`Artifact`,
  };
  const stateName = {
    work: gt`In progress`,
    pending: gt`Pending`,
    sent: gt`External action reported`,
    risk: gt`Check external effects`,
    done: gt`Completed or saved`,
    future: gt`Future cases`,
  };
  const source = {
    name: gt`Name`,
    instruction: gt`Instruction`,
    checks: gt`Checks`,
    guidance: gt`Guidance`,
    brief: gt`Brief`,
    result: gt`Result`,
    file: gt`File name`,
    document: gt`Document`,
    operation: gt`Operation`,
    linked: gt`Related via`,
  };
  const status = {
    recorded: gt`Saved`,
    stopping: gt`Stop requested`,
    accepted: gt`Correction delivered`,
    waiting: gt`Waiting for a decision`,
    unsupported: gt`Live correction unavailable`,
    changed: gt`Assignment changed`,
    unknown: gt`Delivery uncertain. Check the chat before retrying.`,
  };
  const recipients = (item: ImpactTarget, name: ImpactAction | undefined) =>
    name === "propagate" ? item.recipients : item.agents;
  const changes = (item: ImpactTarget) => (
    <div className="my-1 space-y-2">
      {item.changes.map((c) => (
        <div key={c.name + "-" + c.field + "-" + c.match} className="rounded-lg border p-2 text-xs">
          <p className="mb-1 text-muted-foreground">
            {c.name} · {source[c.field]} × {c.count}
          </p>
          <p className="select-text wrap-anywhere">
            <span>{c.lead}</span>
            <del className="bg-red-400/10 text-muted-foreground">{c.match}</del>{" "}
            <ins className="bg-emerald-500/15 no-underline">{replacement}</ins>
            <span>{c.tail}</span>
          </p>
        </div>
      ))}
      {item.occurrences > item.changes.reduce((n, x) => n + x.count, 0) && (
        <p className="text-xs text-muted-foreground">{gt`Only these fields will change. Other matches are for reference.`}</p>
      )}
    </div>
  );
  const related = active ? items.filter((t) => t.via.includes(active.key)) : [];
  const focusItem = (key: string) => {
    show(key);
    left.current
      ?.querySelector<HTMLElement>('[data-item="' + CSS.escape(key) + '"]')
      ?.scrollIntoView({ block: "nearest" });
    if (right.current) right.current.scrollTop = 0;
  };
  const adjacent = (current: string, delta: number) => {
    const nextItem = ordered[ordered.findIndex((item) => item.key === current) + delta];
    if (!nextItem) return;
    focusItem(nextItem.key);
    left.current
      ?.querySelector<HTMLButtonElement>('[data-item="' + CSS.escape(nextItem.key) + '"]')
      ?.focus({ preventScroll: true });
  };
  const left = useRef<HTMLDivElement>(null);
  const right = useRef<HTMLDivElement>(null);
  const excerpt = (node: ImpactTarget) => {
    const text = node.excerpt;
    const token = previous.replace(/\s+/gu, " ");
    const position = node.occurrences ? text.toLowerCase().indexOf(token.toLowerCase()) : -1;
    return position < 0 ? (
      text
    ) : (
      <>
        {text.slice(0, position)}
        <mark className="rounded-sm bg-amber-400/25 text-foreground">
          {text.slice(position, position + token.length)}
        </mark>
        {text.slice(position + token.length)}
      </>
    );
  };
  const visit = (t: ImpactTarget) => {
    if (lock.current) return;
    if (t.kind === "case" || t.kind === "method") workspace(t.kind, t.id);
    else if (t.kind === "task") task(TaskId.make(t.id));
    else {
      close();
      artifact.open({ environmentId, id: ArtifactId.make(t.id), version: null });
    }
  };
  const clear = () => {
    setData(null);
    select([]);
    show(null);
    confirm(false);
    setError(null);
  };
  const request = async (apply: boolean) => {
    if (lock.current || !valid || (apply && (!review || !plan.length))) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      const response = await readTasksWebClient(environmentId).bots.decisionImpact({
        projectId,
        previous,
        next: replacement,
        changes: apply ? plan : [],
      });
      setData(response);
      select([]);
      show(
        origin
          ? (response.found.find(
              (i) =>
                (i.kind === "task" && i.id === origin.task?.id) ||
                (i.kind === "case" && i.id === origin.process?.id),
            )?.key ?? null)
          : null,
      );
      confirm(false);
      if (apply) refresh();
    } catch (cause) {
      const stale =
        typeof cause === "object" &&
        cause &&
        "code" in cause &&
        ["decision_changed", "workspace_changed"].includes(String(cause.code));
      clear();
      setError(
        stale
          ? gt`Something changed. Refresh the map before applying any decisions.`
          : apply
            ? gt`Could not confirm all actions. Check current work before retrying.`
            : gt`Could not read the project. Try again.`,
      );
      if (apply) refresh();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const toggle = (target: ImpactTarget, name: ImpactAction) => {
    if (lock.current) return;
    const rest = plan.filter((p) => p.key !== target.key);
    if (!plan.some((p) => p.key === target.key && p.action === name))
      rest.push({ key: target.key, proof: target.proof, action: name });
    select(rest);
  };
  const menu = (
    <form
      className="flex flex-wrap items-center gap-2 border-y px-5 py-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!review) void request(false);
      }}
    >
      <Input
        aria-label={gt`Old value`}
        placeholder={gt`Old value or phrase`}
        className="min-w-32 flex-1"
        maxLength={220}
        value={old}
        disabled={busy || review}
        onChange={(e) => {
          from(e.target.value);
          clear();
        }}
      />
      <ArrowRightIcon className="size-4 text-muted-foreground" />
      <Input
        aria-label={gt`New value`}
        placeholder={gt`New value`}
        className="min-w-32 flex-1"
        maxLength={1200}
        value={next}
        disabled={busy || review}
        onChange={(e) => {
          to(e.target.value);
          clear();
        }}
      />
      <Button size="sm" type="submit" disabled={!valid || busy || review} variant="outline">
        <SearchIcon />
        {data ? gt`Refresh` : gt`Find dependencies`}
      </Button>
    </form>
  );
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !lock.current) close();
      }}
    >
      <DialogPopup
        className={
          board ? "w-[min(96vw,1250px)] max-w-[1250px]" : "w-[min(96vw,1000px)] max-w-[1000px]"
        }
      >
        <DialogHeader className="pe-12">
          <DialogTitle className="flex items-center gap-2 text-base">
            <CombineIcon className="size-4" />
            {gt`Decision impact`}
            {data && !data.results.length && !review && data.found.length > 0 && (
              <span className="ms-auto flex gap-1">
                <Button
                  size="xs"
                  variant={board ? "ghost" : "outline"}
                  aria-pressed={!board}
                  onClick={() => project(false)}
                >{gt`List`}</Button>
                <Button
                  size="xs"
                  variant={board ? "outline" : "ghost"}
                  aria-pressed={board}
                  onClick={() => project(true)}
                >{gt`Board preview`}</Button>
              </span>
            )}
          </DialogTitle>
          <DialogDescription className="truncate">
            {projectName} · {gt`Find work that may rely on information that has changed.`}
          </DialogDescription>
        </DialogHeader>
        {menu}
        <div className="min-h-0 overflow-y-auto text-sm">
          {busy && (
            <p className="px-5 py-3 text-muted-foreground" role="status">
              {review ? gt`Applying selected actions…` : gt`Checking this project…`}
            </p>
          )}
          {error && (
            <p role="alert" className="px-5 py-3">
              {error}
            </p>
          )}
          {!data && !busy && !error && (
            <div className="space-y-2 px-5 py-6">
              <h3 className="font-medium">{gt`Start with the exact wording that changed.`}</h3>
              <p className="text-muted-foreground">{gt`Search task text, workspace steps, case results, file names and current artifacts. Private chats and attachment contents are excluded. Nothing changes until you confirm.`}</p>
            </div>
          )}
          {data &&
            (!data.results.length ? (
              <div>
                {!review && (
                  <div className="flex flex-wrap gap-x-5 gap-y-1 px-5 py-3 text-xs text-muted-foreground tabular-nums">
                    <span>
                      {gt`Checked`} · {data.scanned}
                    </span>
                    <b className="font-medium text-foreground">
                      {gt`May be affected`} · {data.related}
                    </b>
                    <span>
                      {gt`No link found`} · {data.scanned - data.related}
                    </span>
                    {data.limited && (
                      <p className="w-full">{gt`Partial results. Some older items or long texts were outside the scan. Use a more specific phrase and check the sources.`}</p>
                    )}
                  </div>
                )}
                {review ? (
                  <div className="space-y-3 px-5 pb-3 pt-4">
                    <h3 className="font-medium">{gt`Confirm each destination`}</h3>
                    <p className="rounded-lg bg-muted/50 p-3 text-sm wrap-anywhere">
                      <del>{previous}</del> → {replacement}
                    </p>
                    {plan.map((p) => {
                      const item = lookup.get(p.key)!;
                      return (
                        <div key={p.key} className="border-t pt-2">
                          <Button
                            variant="ghost"
                            size="xs"
                            className="float-end"
                            disabled={busy}
                            onClick={() => {
                              toggle(item, p.action);
                              if (plan.length === 1) confirm(false);
                            }}
                          >{gt`Exclude`}</Button>
                          <p className="font-medium wrap-anywhere">
                            {item.title} · {action[p.action]}
                          </p>
                          {!!recipients(item, p.action).length && (
                            <p className="mt-1 text-xs wrap-anywhere">
                              {recipients(item, p.action).join(", ")}
                            </p>
                          )}
                          {p.action === "template" && changes(item)}
                          <p className="mt-1 text-xs text-muted-foreground">
                            {description[p.action]}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                ) : active && board ? (
                  <DecisionProjection
                    chosen={active.key}
                    select={show}
                    rows={rows}
                    items={items}
                    plan={plan}
                    actions={action}
                    descriptions={description}
                    busy={busy}
                    previous={previous}
                    next={replacement}
                    inspect={(key) => {
                      project(false);
                      show(key);
                    }}
                    toggle={toggle}
                  />
                ) : active ? (
                  <div className="grid border-t sm:grid-cols-[40%_60%]">
                    <div
                      ref={left}
                      className="max-h-[25vh] overflow-y-auto overscroll-contain p-2 sm:max-h-[min(50vh,550px)] sm:border-e"
                    >
                      {states.map((s) => {
                        const subset = ordered.filter((t) => t.state === s);
                        return subset.length ? (
                          <div key={s} className="pb-2">
                            <h4 className="px-2 py-1 text-xs font-medium text-muted-foreground">
                              {stateName[s]} · {subset.length}
                            </h4>
                            {subset.map((n) => (
                              <button
                                type="button"
                                data-item={n.key}
                                key={n.key}
                                aria-pressed={active.key === n.key}
                                tabIndex={active.key === n.key ? 0 : -1}
                                onKeyDown={(e) => {
                                  if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                                  e.preventDefault();
                                  adjacent(n.key, e.key === "ArrowUp" ? -1 : 1);
                                }}
                                disabled={busy}
                                onClick={() => focusItem(n.key)}
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-start hover:bg-muted/60 aria-pressed:bg-muted"
                              >
                                {n.parent && (
                                  <ArrowDownRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
                                )}
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate">{n.title}</span>
                                  <span className="block truncate text-xs text-muted-foreground">
                                    {category[n.kind]} · {source[n.evidence]}
                                    {n.kind === "task" &&
                                      n.agents.length > 0 &&
                                      " · " + n.agents.join(", ")}
                                  </span>
                                </span>
                                {plan.some((p) => p.key === n.key) && (
                                  <CheckIcon className="size-3.5 shrink-0" />
                                )}
                              </button>
                            ))}
                          </div>
                        ) : null;
                      })}
                    </div>
                    <div
                      ref={right}
                      className="max-h-[min(50vh,550px)] min-w-0 space-y-3 overflow-y-auto overscroll-contain border-t p-4 sm:border-none"
                    >
                      <button
                        type="button"
                        onClick={() => visit(active)}
                        className="flex w-full items-center justify-between gap-2 text-start font-semibold wrap-anywhere hover:underline"
                      >
                        {active.title}
                        <ArrowUpRightIcon className="size-4 shrink-0" />
                      </button>
                      {recipients(active, selected?.action).length > 0 && (
                        <p className="text-xs wrap-anywhere text-muted-foreground">
                          {recipients(active, selected?.action).join(" · ")}
                        </p>
                      )}
                      {(active.state === "risk" || active.state === "sent") && (
                        <div className="flex items-start gap-2 text-xs">
                          <CircleAlertIcon className="size-4 shrink-0" />
                          <p className="wrap-anywhere">
                            {active.operation}{" "}
                            {gt`Verify the external action separately. Nothing here undoes it.`}
                          </p>
                        </div>
                      )}
                      <div className="rounded-lg bg-muted/50 p-3">
                        <span className="text-xs text-muted-foreground">
                          {source[active.evidence]}
                          {active.occurrences > 0 && " · " + active.occurrences}
                        </span>
                        <p className="mt-1 line-clamp-5 select-text wrap-anywhere">
                          {excerpt(active)}
                        </p>
                      </div>
                      {active.via.map(
                        (k) =>
                          lookup.get(k) && (
                            <button
                              key={k}
                              type="button"
                              onClick={() => focusItem(k)}
                              className="flex w-full items-center gap-1 text-start text-xs text-muted-foreground hover:underline"
                            >
                              <ArrowDownRightIcon className="size-3" />
                              {gt`Related via`} ·{" "}
                              <span className="truncate">{lookup.get(k)!.title}</span>
                            </button>
                          ),
                      )}
                      {related.length > 0 && (
                        <div className="space-y-1">
                          <p className="text-xs text-muted-foreground">
                            {gt`Related work`} · {related.length}
                          </p>
                          {related.map((n) => (
                            <button
                              type="button"
                              className="flex w-full items-center gap-1 text-xs text-start hover:underline"
                              key={n.key}
                              onClick={() => focusItem(n.key)}
                            >
                              <ArrowRightIcon className="size-3 shrink-0" />
                              <span className="truncate">{n.title}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {selected?.action === "template" && changes(active)}
                      <div className="space-y-1">
                        {active.options.map((name) => (
                          <button
                            type="button"
                            key={name}
                            disabled={busy || (!selected && plan.length >= 50)}
                            aria-pressed={selected?.action === name}
                            onClick={() => toggle(active, name)}
                            className="flex w-full items-start gap-2.5 rounded-lg border border-transparent px-2.5 py-2 text-start hover:bg-muted/70 aria-pressed:border-primary/25 aria-pressed:bg-primary/5 disabled:opacity-50"
                          >
                            <span
                              aria-hidden
                              className={
                                "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border " +
                                (selected?.action === name
                                  ? "border-primary bg-primary text-primary-foreground"
                                  : "border-muted-foreground/50")
                              }
                            >
                              {selected?.action === name && (
                                <CheckIcon className="size-3" strokeWidth={3} />
                              )}
                            </span>
                            <div className="min-w-0 flex-1">
                              <span className="block font-medium">{action[name]}</span>
                              <span className="mt-0.5 block text-xs text-muted-foreground">
                                {description[name]}
                              </span>
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="border-t px-5 py-5 text-muted-foreground">{gt`No matches. Check the wording or try a shorter phrase.`}</p>
                )}
              </div>
            ) : (
              <div className="divide-y px-5">
                {data.results.map((r) => (
                  <div
                    key={r.key}
                    className="flex flex-wrap items-center justify-between gap-2 py-3"
                  >
                    <div className="min-w-0 flex-1">
                      {lookup.has(r.key) && (
                        <button
                          type="button"
                          className="text-start font-medium wrap-anywhere hover:underline"
                          onClick={() => visit(lookup.get(r.key)!)}
                        >
                          {lookup.get(r.key)?.title}{" "}
                          <ArrowUpRightIcon className="inline size-3.5 text-muted-foreground" />
                        </button>
                      )}
                      <p className="text-xs text-muted-foreground">
                        {action[r.action]} · {status[r.status]}
                      </p>
                    </div>
                    {r.task && (
                      <Button size="sm" variant="outline" onClick={() => task(r.task!)}>
                        {gt`Open task`}
                        <ArrowUpRightIcon />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            ))}
        </div>
        {data && !data.results.length && data.found.length > 0 && (
          <div className="flex items-center gap-2 border-t px-5 py-3">
            <span className="me-auto text-xs text-muted-foreground">
              {gt`Selected`} · {plan.length}/50
            </span>
            {review && (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => confirm(false)}
              >{gt`Back`}</Button>
            )}
            <Button
              size="sm"
              disabled={busy || !plan.length}
              onClick={() => (review ? void request(true) : confirm(true))}
            >
              <ListChecksIcon />
              {review ? gt`Apply selected actions` : gt`Review selection`}
            </Button>
          </div>
        )}
      </DialogPopup>
    </Dialog>
  );
}
