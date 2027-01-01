import { useEffect, useState } from "react";
import { useGT } from "gt-react";
import { ArrowUpRightIcon, PauseIcon, PlayIcon, RefreshCwIcon } from "lucide-react";
import {
  resolveWorkspace,
  type BatchSummary,
  type BatchReport,
  type BatchRow,
  type WorkspaceBatchRequest,
} from "@t3tools/tasks-contracts/v1";
import { Input } from "../../../../apps/web/src/components/ui/input.tsx";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { useOpenTask } from "../ui/openTask.ts";
import { readTasksWebClient } from "../environmentApi.ts";
import { OperationDialog, ReviewPages, useOperation } from "./OperationDialog.tsx";
import { Check, Choice } from "./Fields.tsx";
import type { OperationScope } from "./WorkspaceOperations.tsx";
import { WorkspaceBatchLaunch } from "./WorkspaceBatchLaunch.tsx";

export function useBatchLabel() {
  const gt = useGT();
  const states = {
    pilot: gt`Sample in progress`,
    confirm: gt`Review sample`,
    running: gt`In progress`,
    paused: gt`On hold`,
    stopped: gt`Stopped`,
    stale: gt`Method or bot changed`,
    incomplete: gt`Sample stopped`,
    finished: gt`Finished`,
  };
  return (value: BatchSummary["state"]) => states[value];
}

type Entry = BatchReport["entries"][number];
type Decision = {
  kind: "approve" | "exclude" | "stop" | "resume";
  proof: string;
  exclude: number[];
};
const failed = (row: Entry) =>
  row.status === "inputs" || row.status === "changed" || row.status === "failed";
const active = (row: Entry) => row.status === "waiting" && !row.pilot;

export function WorkspaceBatchQueue({
  project,
  index,
  busy,
  id,
  initial,
  close,
  refresh,
  open,
  onAssignment,
  roster,
  changedBatch,
}: OperationScope & {
  id: string;
  initial?: BatchReport;
  close: () => void;
  changedBatch: (report: BatchReport) => void;
}) {
  const gt = useGT();
  const label = useBatchLabel();
  const task = useOpenTask();
  const { pending, error, setError, send } = useOperation();
  const [data, setData] = useState<BatchReport | null>(initial ?? null);
  const [broken, setBroken] = useState(false);
  const [retry, setRetry] = useState(0);
  const [filter, setFilter] = useState("all");
  const [query, search] = useState("");
  const term = query.trim().toLocaleLowerCase();
  const [recovery, setRecovery] = useState<{
    rows: readonly BatchRow[];
    summary: BatchSummary;
  } | null>(null);
  const [detail, setDetail] = useState<{ line: number; row: BatchRow } | null>(null);
  const [omit, setOmit] = useState<Set<number>>(() => new Set());
  const [decision, confirm] = useState<Decision | null>(null);
  const client = readTasksWebClient(project.environmentId);
  const projectId = project.id;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- WorkspaceHome refreshes the index on native task events, including failed attempts with unchanged case revisions.
  useEffect(() => {
    let live = true;
    if (pending) return;
    void client.bots.workspaceBatch({ projectId, id, command: { kind: "report" } }).then(
      (response) => {
        if (!live) return;
        if (response.report) setData(response.report);
        setBroken(!response.report);
      },
      () => {
        if (live) setBroken(true);
      },
    );
    return () => {
      live = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- A new workspace snapshot or the refresh button explicitly invalidates the batch report.
  }, [client, projectId, id, index, retry, pending]);

  const entries = data?.entries ?? [];
  const state = data?.summary;
  const recoverable = state?.state === "stale" || state?.state === "incomplete";
  const method = recoverable
    ? index.methods.find((item) => item.id === state?.methodId)
    : undefined;
  const plan = method && resolveWorkspace(index.methods, method.id);
  const actionable = !!state?.waiting && state.state !== "stopped";
  const canApprove =
    state?.state === "confirm" && !entries.some((e) => e.pilot && e.status === "inputs");
  const paused = state?.state === "paused";
  const disabled = busy || pending || broken;
  const stale = !!decision && decision.proof !== data?.proof;
  const excluded = entries.filter((item) => active(item) && omit.has(item.line)).map((e) => e.line);
  const count = (state?.waiting ?? 0) - excluded.length;
  const exceptions = entries.filter(failed).length;
  const status = {
    waiting: gt`Queued`,
    running: gt`In progress`,
    review: gt`Your decision`,
    failed: gt`Attempt stopped`,
    inputs: gt`Review updated inputs`,
    changed: gt`Assignment changed`,
    done: gt`Completed`,
    cancelled: gt`Stopped`,
    excluded: gt`Excluded`,
    duplicate: gt`Duplicate skipped`,
  };
  const submit = (command: WorkspaceBatchRequest["command"]) => {
    if (disabled || stale) return;
    void send(
      () => client.bots.workspaceBatch({ projectId, id, command }),
      (response) => {
        if (response.report) setData(response.report);
        if (command.kind === "recover") {
          if (state && response.unstarted)
            setRecovery({ rows: response.unstarted, summary: state });
          return;
        }
        if (command.kind === "row") {
          if (response.row) setDetail({ line: command.line, row: response.row });
          return;
        }
        confirm(null);
        setOmit(new Set());
        refresh();
      },
      gt`The queue or workspace changed. Review the current list before trying again.`,
    );
  };
  function choose(kind: Decision["kind"]) {
    if (!data || disabled) return;
    setError("");
    confirm({ kind, proof: data.proof, exclude: excluded });
  }
  function apply() {
    if (!decision || !state || stale) return;
    const revision = state.revision;
    if (decision.kind === "approve" || decision.kind === "exclude")
      submit({ kind: decision.kind, revision, exclude: decision.exclude, proof: decision.proof });
    else submit({ kind: decision.kind, revision });
  }
  const visible = decision
    ? entries.filter((e) =>
        decision.kind === "exclude"
          ? decision.exclude.includes(e.line)
          : e.status === "waiting" || (decision.kind === "approve" && e.pilot),
      )
    : entries.filter(
        (e) =>
          (!term || e.name.toLocaleLowerCase().includes(term) || String(e.line) === term) &&
          (filter === "all" ||
            (filter === "pilot" ? e.pilot : filter === "failed" ? failed(e) : e.status === filter)),
      );
  const options = [
    { id: "all", name: gt`All rows` },
    { id: "pilot", name: gt`Sample` },
    { id: "review", name: gt`Your decision` },
    { id: "failed", name: gt`Exceptions` },
    { id: "waiting", name: gt`Queued` },
    { id: "done", name: gt`Completed` },
  ];
  const title =
    decision?.kind === "approve"
      ? gt`Confirm remaining cases`
      : decision?.kind === "exclude"
        ? gt`Exclude selected rows`
        : decision?.kind === "stop"
          ? gt`Stop the queue`
          : decision?.kind === "resume"
            ? gt`Resume the queue`
            : gt`Batch progress`;
  if (recovery && method && roster && plan?.ok)
    return (
      <WorkspaceBatchLaunch
        recovery={recovery}
        project={project}
        roster={roster}
        method={method}
        stages={plan.stages}
        busy={busy || broken || state?.revision !== recovery.summary.revision}
        close={() => setRecovery(null)}
        started={(report) => {
          setRecovery(null);
          changedBatch(report);
          refresh();
        }}
      />
    );
  return (
    <OperationDialog
      title={title}
      subject={state ? state.name + " · v" + state.version : project.name}
      close={close}
      pending={pending}
      step={decision?.kind ?? "progress"}
      error={
        broken
          ? gt`Could not update this view. Refresh before continuing.`
          : stale
            ? gt`The queue changed. Review the rows and confirm again.`
            : error
      }
      actions={
        <>
          <Button
            disabled={pending}
            variant="outline"
            onClick={() => {
              if (!decision) return close();
              confirm(null);
              setError("");
            }}
          >
            {decision ? gt`Back` : gt`Close`}
          </Button>
          {decision ? (
            <Button
              disabled={
                disabled ||
                stale ||
                ((decision.kind === "approve" || decision.kind === "resume") && !!data?.paused)
              }
              onClick={apply}
            >
              {decision.kind === "approve"
                ? gt`Approve and queue`
                : decision.kind === "exclude"
                  ? gt`Exclude selected rows`
                  : title}
            </Button>
          ) : (
            state &&
            actionable && (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={disabled}
                  onClick={() => choose("stop")}
                >{gt`Stop the queue`}</Button>
                {recoverable ? (
                  <Button
                    size="sm"
                    disabled={disabled || !plan?.ok || !roster || !!data?.paused}
                    onClick={() => submit({ kind: "recover", revision: state.revision })}
                  >
                    {gt`Review unstarted rows`} · {state.waiting}
                  </Button>
                ) : (
                  <>
                    {excluded.length > 0 && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={disabled}
                        onClick={() => choose("exclude")}
                      >
                        {gt`Exclude`} · {excluded.length}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={disabled || (paused && !!data?.paused)}
                      onClick={() =>
                        paused
                          ? choose("resume")
                          : submit({ kind: "pause", revision: state.revision })
                      }
                    >
                      {paused ? <PlayIcon /> : <PauseIcon />}
                      {paused ? gt`Resume` : gt`Pause`}
                    </Button>
                    {canApprove && (
                      <Button
                        size="sm"
                        disabled={disabled || !count || !!data?.paused}
                        onClick={() => choose("approve")}
                      >
                        {gt`Review remaining cases`} · {count}
                      </Button>
                    )}
                  </>
                )}
              </>
            )
          )}
        </>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        {state && <span className="min-w-0 flex-1 text-sm font-medium">{label(state.state)}</span>}
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt`Refresh`}
          disabled={pending}
          onClick={() => {
            setRetry((n) => n + 1);
            setError("");
          }}
        >
          <RefreshCwIcon />
        </Button>
      </div>
      {!state ? (
        !broken && <p>{gt`Loading workspaces…`}</p>
      ) : (
        <>
          <div className="space-y-2 text-xs">
            <div
              role="progressbar"
              className="flex h-1.5 w-full overflow-hidden rounded-full bg-foreground/10"
              aria-label={gt`Completed`}
              aria-valuenow={state.done}
              aria-valuemin={0}
              aria-valuemax={Math.max(1, state.total - state.skipped)}
            >
              <span
                className="bg-emerald-500 motion-safe:transition-[width]"
                style={{
                  width: (100 * state.done) / Math.max(1, state.total - state.skipped) + "%",
                }}
              />
              <span
                className="bg-sky-500/60 motion-safe:transition-[width]"
                style={{
                  width: (100 * state.active) / Math.max(1, state.total - state.skipped) + "%",
                }}
              />
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums text-muted-foreground">
              <span>
                <span
                  aria-hidden
                  className="me-1 inline-block size-1.5 rounded-full bg-emerald-500"
                />
                {gt`Completed`} · {state.done}/{state.total - state.skipped}
              </span>
              <span>
                <span
                  aria-hidden
                  className="me-1 inline-block size-1.5 rounded-full bg-sky-500/60"
                />
                {gt`Open at once`} · {state.active}/{state.parallel}
              </span>
              <span>
                {gt`Queued`} · {state.waiting}
              </span>
              <span>
                {gt`Rows skipped`} · {state.skipped}
              </span>
            </div>
          </div>
          {data?.paused && (
            <p role="status" className="text-xs font-medium">
              {gt`All agents are paused. New cases will wait for you to resume work.`}
            </p>
          )}
          {decision ? (
            <div className="space-y-2 rounded-lg bg-muted/50 p-3 text-xs">
              {decision.kind === "approve" ? (
                <>
                  <p className="font-medium">
                    {gt`Cases`} · {count} · {gt`All assignments before retries`} ·{" "}
                    {count * state.assignments}
                  </p>
                  <p>{gt`The remaining cases use the reviewed process and model connections. Each assignment can incur costs. Rows marked for exclusion will be skipped.`}</p>
                </>
              ) : decision.kind === "stop" ? (
                <p>{gt`This discards waiting rows. Open cases continue. To stop an existing assignment, open its task.`}</p>
              ) : decision.kind === "resume" ? (
                <p>{gt`Resume new case starts under the original limits. A sample still needs a separate decision before the remaining rows can run.`}</p>
              ) : (
                <p>{gt`These rows will be removed from the queue. Open cases are unaffected.`}</p>
              )}
            </div>
          ) : (
            <>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {canApprove
                  ? gt`Review the sample below. You can exclude rows before releasing the rest.`
                  : paused
                    ? gt`New cases are paused. Open cases continue through their own steps.`
                    : state.state === "stale"
                      ? gt`The process or an agent changed. Waiting rows are saved. Review a new sample using only rows that never started.`
                      : state.state === "incomplete"
                        ? gt`No sample case finished. You can try a new sample using only rows that never started.`
                        : state.state === "pilot"
                          ? gt`Complete the sample first. Open a case to review its result. Other rows stay on hold.`
                          : state.state === "running"
                            ? gt`Cases waiting for your decision or a retry keep their place. Exclude rows only before they start.`
                            : gt`Open any case to see its result and history.`}
              </p>
              {recoverable && (!roster || !plan?.ok) && (
                <p className="text-xs text-destructive">{gt`Open the workspace and check the missing steps or agents before continuing.`}</p>
              )}
              {(exceptions > 0 || state.review > 0) && (
                <div className="flex flex-wrap gap-2">
                  {state.review > 0 && (
                    <Button
                      size="sm"
                      variant={filter === "review" ? "secondary" : "outline"}
                      aria-pressed={filter === "review"}
                      onClick={() => {
                        setFilter(filter === "review" ? "all" : "review");
                        search("");
                      }}
                    >
                      {gt`Your decision`} · {state.review}
                    </Button>
                  )}
                  {exceptions > 0 && (
                    <Button
                      size="sm"
                      variant={filter === "failed" ? "secondary" : "outline"}
                      aria-pressed={filter === "failed"}
                      onClick={() => {
                        setFilter(filter === "failed" ? "all" : "failed");
                        search("");
                      }}
                    >
                      {gt`Exceptions`} · {exceptions}
                    </Button>
                  )}
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <Choice
                  label={gt`Filter cases`}
                  value={filter}
                  options={options}
                  onChange={setFilter}
                />
                {entries.length > 10 && (
                  <Input
                    type="search"
                    value={query}
                    maxLength={200}
                    aria-label={gt`Find by case or line number`}
                    placeholder={gt`Find by case or line number`}
                    className="h-8 min-w-40 flex-1 text-xs"
                    onChange={(event) => search(event.target.value)}
                  />
                )}
                {state.waiting > 0 && !recoverable && excluded.length > 0 && (
                  <span className="text-muted-foreground">
                    {gt`Marked for exclusion`} · {excluded.length}
                  </span>
                )}
              </div>
            </>
          )}
          {!visible.length && (
            <p className="text-xs text-muted-foreground">{gt`No cases match this filter.`}</p>
          )}
          <ReviewPages key={decision?.kind ?? filter + "-" + term} items={visible}>
            {(page) => (
              <ol className="divide-y border-y">
                {page.map((item) => {
                  const selected = decision
                    ? decision.kind === "stop" ||
                      (decision.kind !== "resume" && decision.exclude.includes(item.line))
                    : omit.has(item.line) && active(item);
                  return (
                    <li key={item.line} className="space-y-1 py-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs tabular-nums text-muted-foreground">
                          {item.line}
                        </span>
                        <div className="min-w-0 flex-1">
                          {item.caseId && !decision ? (
                            <button
                              type="button"
                              className="flex w-full items-center gap-1 text-start font-medium hover:underline focus-visible:outline-ring"
                              disabled={pending}
                              onClick={() => {
                                if (item.caseId) open(item.caseId, id);
                              }}
                            >
                              <bdi className="truncate">{item.name}</bdi>
                              <ArrowUpRightIcon className="size-3 shrink-0" />
                            </button>
                          ) : item.status === "waiting" ? (
                            <button
                              className="block w-full truncate text-start hover:underline focus-visible:outline-ring"
                              type="button"
                              disabled={disabled}
                              aria-expanded={detail?.line === item.line}
                              onClick={() =>
                                detail?.line === item.line
                                  ? setDetail(null)
                                  : submit({ kind: "row", line: item.line })
                              }
                            >
                              <bdi>{item.name}</bdi>
                            </button>
                          ) : (
                            <bdi className="block truncate">{item.name}</bdi>
                          )}
                          <span
                            className={
                              failed(item)
                                ? "text-xs text-destructive"
                                : "text-xs text-muted-foreground"
                            }
                          >
                            {item.pilot && <>{gt`Sample`} · </>}
                            {selected ? gt`Marked for exclusion` : status[item.status]}
                          </span>
                        </div>
                        {!decision && !recoverable && active(item) && !disabled && (
                          <Check
                            label={gt`Exclude`}
                            value={selected}
                            onChange={(checked) => {
                              const next = new Set(omit);
                              if (checked) next.add(item.line);
                              else next.delete(item.line);
                              setOmit(next);
                            }}
                          />
                        )}
                      </div>
                      {item.status === "changed" && !decision && (
                        <p className="text-xs text-muted-foreground">{gt`Open the case and inspect its last task. Close the case to release its place in this queue.`}</p>
                      )}
                      {item.exceptionTask && !decision && (
                        <div className="space-y-1">
                          <p className="text-xs text-muted-foreground">{gt`Check what the agent already did before resuming. This case keeps its place in the queue.`}</p>
                          <div className="flex flex-wrap gap-2">
                            {onAssignment && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={pending}
                                onClick={() => {
                                  if (item.exceptionTask) {
                                    close();
                                    onAssignment(item.exceptionTask);
                                  }
                                }}
                              >{gt`Review handover`}</Button>
                            )}
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={pending}
                              onClick={() => {
                                if (item.exceptionTask) {
                                  close();
                                  task.open(project.environmentId, item.exceptionTask);
                                }
                              }}
                            >
                              {gt`Open task`}
                              <ArrowUpRightIcon />
                            </Button>
                          </div>
                        </div>
                      )}
                      {item.excerpt && (
                        <div className="rounded-lg bg-muted/50 px-3 py-2 text-xs">
                          <p className="mb-1 text-muted-foreground">{gt`Result preview`}</p>
                          <p
                            dir="auto"
                            className="max-h-36 overflow-y-auto whitespace-pre-wrap wrap-anywhere"
                          >
                            {item.excerpt}
                          </p>
                        </div>
                      )}
                      {item.status === "waiting" && detail?.line === item.line && (
                        <p
                          className="rounded-lg bg-muted/50 p-2 text-xs whitespace-pre-wrap wrap-anywhere"
                          dir="auto"
                        >
                          {detail.row.instructions || gt`No additional instructions`}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </ReviewPages>
        </>
      )}
    </OperationDialog>
  );
}
