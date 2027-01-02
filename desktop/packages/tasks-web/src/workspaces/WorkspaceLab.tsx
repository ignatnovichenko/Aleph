import { useState, useRef, useEffect, useEffectEvent } from "react";
import { useGT } from "gt-react";
import {
  ChartNoAxesCombinedIcon,
  ChevronDownIcon,
  Undo2Icon,
  RotateCwIcon,
  CheckIcon,
} from "lucide-react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type {
  WorkspaceMethod,
  LabRequest,
  LabResponse,
  LabScore,
  LabVariant,
  LabStep,
  TaskAgentId,
} from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { readTasksWebClient } from "../environmentApi.ts";
import { WorkspaceTrial } from "./WorkspaceTrial.tsx";
import { Choice, Field, type Roster } from "./Fields.tsx";

function MetricRow({ score, label }: { readonly score: LabScore | null; readonly label: string }) {
  const gt = useGT();
  const duration = (ms: number | null) => {
    if (ms === null) return "…";
    const seconds = Math.round(ms / 1000),
      minutes = Math.round(seconds / 60),
      hours = Math.round((minutes / 60) * 10) / 10;
    return ms < 1000 && ms > 0
      ? gt`< 1 s`
      : seconds < 60
        ? gt`${seconds} s`
        : minutes < 60
          ? gt`${minutes} min`
          : gt`${hours.toLocaleString()} h`;
  };
  return (
    <tr className="border-t border-border/60">
      <th className="py-2 pe-2 text-start font-medium">{label}</th>
      {score ? (
        <>
          <td>
            {score.first}/{score.total}
          </td>
          <td>{duration(score.execution)}</td>
          <td>{duration(score.wait)}</td>
          <td>{duration(score.elapsed)}</td>
          <td>{score.tokens?.toLocaleString() ?? "…"}</td>
          <td>{score.reviews}</td>
          <td>{score.failures}</td>
        </>
      ) : (
        <td
          colSpan={7}
          className="text-center text-muted-foreground"
        >{gt`No comparable runs yet`}</td>
      )}
    </tr>
  );
}

type LabProps = {
  readonly projectId: ProjectId;
  readonly environmentId: EnvironmentId;
  readonly method: WorkspaceMethod;
  readonly roster: Roster;
  readonly disabled: boolean;
  readonly refresh: () => void;
};
export function WorkspaceLab(props: LabProps) {
  const [expanded, setExpanded] = useState(false);
  return (
    <VersionLab
      key={props.method.version}
      {...props}
      expanded={expanded}
      toggle={() => setExpanded((v) => !v)}
    />
  );
}

function VersionLab({
  projectId,
  environmentId,
  method,
  roster,
  disabled,
  refresh,
  expanded,
  toggle,
}: LabProps & { readonly expanded: boolean; readonly toggle: () => void }) {
  const gt = useGT();
  const [data, setData] = useState<LabResponse | null>(null);
  const [draft, setDraft] = useState<LabVariant | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [trying, setTrying] = useState(false);
  const [undo, setUndo] = useState(false);
  const [saved, setSaved] = useState(false);
  const pending = useRef(false);
  const steps = data?.steps ?? [];
  const selected = steps.find((s) => s.step === draft?.step);
  const current = selected ? method.steps[selected.step] : null;
  const stage = current?.kind === "stage" ? current : null;
  const disabledNow = disabled || busy || saved || trying;
  const preview = data?.preview;
  const options = (index: number) => {
    const step = method.steps[index];
    if (step?.kind !== "stage") return [];
    return Array.from(roster.values())
      .filter(
        (b) =>
          b.agent.id !== step.agentId && !step.specialists?.some((p) => p.agentId === b.agent.id),
      )
      .map((b) => ({ id: b.agent.id, name: b.agent.name }));
  };
  const initial = (s: LabStep): LabVariant => {
    const item = method.steps[s.step];
    const agent = s.candidate ?? options(s.step)[0]?.id;
    const review = s.suggestion === "returns" && item?.kind === "stage";
    return s.suggestion === "move" || (!agent && s.reorder)
      ? { step: s.step, kind: "earlier" }
      : review
        ? { step: s.step, kind: "review", agent, instruction: item.checks }
        : { step: s.step, kind: "swap", agent };
  };
  const choose = (v: LabVariant) => {
    if (pending.current) return;
    setUndo(false);
    setError(false);
    setDraft(v);
    setData((prev) => (prev ? { ...prev, preview: undefined } : null));
  };
  const invoke = async (action: LabRequest["action"]) => {
    if (disabledNow || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(false);
    try {
      const variant = draft
        ? { ...draft, instruction: draft.instruction?.trim() || undefined }
        : undefined;
      const response = await readTasksWebClient(environmentId).bots.workspaceLab({
        projectId,
        methodId: method.id,
        version: method.version,
        action,
        ...(action === "apply" || action === "compare" ? { variant } : {}),
        ...(action === "apply"
          ? { receipt: preview?.receipt }
          : action === "undo"
            ? { receipt: data?.undo?.receipt }
            : {}),
      });
      if (action === "apply" || action === "undo") {
        setSaved(true);
        refresh();
        return;
      }
      setData(response);
      setUndo(false);
      if (action === "inspect") {
        const order = (s: LabStep) =>
          (s.suggestion !== "observe" ? 1e10 : 0) +
          s.score.changes * 1e8 +
          s.score.failures * 1e7 +
          (s.score.elapsed ?? 0);
        const first = response.steps
          .filter((s) => s.score.total)
          .sort((a, b) => order(b) - order(a))[0];
        setDraft(first ? initial(first) : null);
      }
    } catch {
      setError(true);
      setData(null);
      setDraft(null);
      refresh();
    } finally {
      setBusy(false);
      pending.current = false;
    }
  };
  const inspect = useEffectEvent(() => {
    if (!data && !error && !saved) void invoke("inspect");
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetch once when an open inspector follows a newly saved external version.
  useEffect(() => {
    if (!expanded || disabled) return;
    let live = true;
    queueMicrotask(() => {
      if (live) inspect();
    });
    return () => {
      live = false;
    };
  }, [expanded, disabled]);
  const reason = (s: LabStep) => {
    switch (s.suggestion) {
      case "returns":
        return gt`Work came back for revision. Try a second opinion before the handoff.`;
      case "wait":
        return gt`Most of the delay was waiting for review. A faster model would not shorten that wait.`;
      case "speed":
        return gt`Another agent completed similar steps faster.`;
      case "tokens":
        return gt`Another agent used fewer tokens on similar steps.`;
      case "move":
        return gt`This step waited for review. Try putting it earlier.`;
      case "failure":
        return gt`A run stopped or failed. Try another specialist.`;
      default:
        return gt`Compare a change of your choice.`;
    }
  };
  const maxDuration = steps.reduce((n, x) => Math.max(n, x.score.elapsed ?? 0), 1);
  const valid =
    draft &&
    (draft.kind === "earlier"
      ? selected?.reorder
      : options(draft.step).some((o) => o.id === draft.agent) &&
        (draft.kind !== "review" || !!draft.instruction?.trim()));
  return (
    <section className="rounded-xl border bg-muted/15">
      <button
        className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-medium hover:bg-muted/60"
        type="button"
        aria-expanded={expanded}
        onClick={toggle}
      >
        <ChartNoAxesCombinedIcon className="size-4 text-muted-foreground" />
        {gt`Improve this workspace`}
        <ChevronDownIcon className={`ms-auto size-4 ${expanded ? "rotate-180" : ""}`} />
      </button>
      {expanded && (
        <div className="space-y-3 border-t px-3 py-3 text-xs">
          {busy && <p role="status">{gt`Checking case history…`}</p>}
          {saved && (
            <div role="status" className="flex items-center justify-between gap-2">
              <p>{gt`Saved a new version. Ongoing cases keep their original steps.`}</p>
              <Button variant="ghost" size="sm" onClick={refresh}>{gt`Refresh`}</Button>
            </div>
          )}
          {error && (
            <div role="alert" className="flex items-center justify-between gap-2">
              {gt`The comparison expired or the workspace changed. Check the current version.`}
              <Button
                size="sm"
                variant="outline"
                disabled={disabledNow}
                onClick={() => void invoke("inspect")}
              >{gt`Refresh`}</Button>
            </div>
          )}
          {data && !saved && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <span className="me-auto text-muted-foreground">
                  v{method.version} · {gt`Closed cases with this version`} · {data.cases}
                </span>
                {data.undo && (
                  <Button
                    size="sm"
                    disabled={disabledNow}
                    variant="outline"
                    onClick={() => setUndo((v) => !v)}
                  >
                    <Undo2Icon />
                    {gt`Restore`} v{data.undo.version}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={disabledNow}
                  aria-label={gt`Refresh`}
                  onClick={() => void invoke("inspect")}
                >
                  <RotateCwIcon />
                </Button>
              </div>
              {!!data.priorVersions?.length && (
                <p className="text-muted-foreground">
                  {gt`Also using matching cases with identical steps and participants`} ·{" "}
                  {data.priorVersions.map((v) => "v" + v).join(", ")}
                </p>
              )}
              {data.parents.length > 0 && (
                <p className="wrap-anywhere text-muted-foreground">
                  {gt`Also used in`} · {data.parents.join(", ")}
                </p>
              )}
              {undo && data.undo ? (
                <div className="space-y-2">
                  <p>{gt`Restore the previous steps as a new version? This only affects future cases. Review access again after saving.`}</p>
                  <Button
                    size="sm"
                    disabled={disabledNow}
                    onClick={() => void invoke("undo")}
                  >{gt`Confirm restore`}</Button>
                </div>
              ) : !steps.length ? (
                <p>{gt`Open a nested workspace to compare its own steps.`}</p>
              ) : !draft || !selected || !stage ? (
                <p className="text-muted-foreground">
                  {data.cases
                    ? gt`No matching runs with the current agents. Cases with different agents or instructions are excluded.`
                    : gt`Complete a case to see where time goes and compare changes here.`}
                </p>
              ) : (
                <>
                  <div className="max-h-44 overflow-y-auto rounded-lg bg-background">
                    {steps.map((s) => {
                      const step = method.steps[s.step];
                      if (step?.kind !== "stage") return null;
                      return (
                        <button
                          key={s.step}
                          type="button"
                          disabled={disabledNow || !s.score.total}
                          aria-pressed={s === selected}
                          onClick={() => choose(initial(s))}
                          className="relative flex w-full items-center gap-3 border-b px-2 py-2 text-start last:border-none hover:bg-muted/50 disabled:opacity-50 aria-pressed:bg-muted"
                        >
                          <span className="min-w-0 flex-1 truncate">
                            {s.step + 1}. {step.name}
                          </span>
                          <span className="text-muted-foreground tabular-nums">
                            {gt`Revisions`} · {s.score.changes}
                          </span>
                          <span
                            className="flex h-1.5 w-[18%] overflow-hidden rounded-full bg-muted-foreground/10"
                            aria-hidden
                          >
                            <span
                              className="block h-full rounded-full bg-foreground/55"
                              style={{
                                width: `${(100 * (s.score.execution ?? 0)) / maxDuration}%`,
                              }}
                            />
                            <span
                              className="block h-full bg-amber-500/60"
                              style={{ width: `${(100 * (s.score.wait ?? 0)) / maxDuration}%` }}
                            />
                          </span>
                          {s === selected ? (
                            <CheckIcon className="size-3" />
                          ) : (
                            <span className="size-3" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-medium wrap-anywhere">
                      {stage.name} · {roster.get(stage.agentId)?.agent.name ?? gt`Unavailable`}
                    </p>
                    <p className="text-muted-foreground">{reason(selected)}</p>
                  </div>
                  <fieldset disabled={disabledNow} className="space-y-2">
                    <div className="flex flex-wrap gap-1">
                      {(["swap", "review", "earlier"] as const).map((kind) => {
                        const before = method.steps[draft.step - 1];
                        if (kind === "earlier" && !selected.reorder) return null;
                        return (
                          <Button
                            key={kind}
                            size="sm"
                            variant={draft.kind === kind ? "secondary" : "ghost"}
                            aria-pressed={draft.kind === kind}
                            disabled={
                              disabledNow ||
                              (kind === "review" && (stage.specialists?.length ?? 0) >= 48)
                            }
                            onClick={() => {
                              if (draft.kind === kind) return;
                              choose(
                                kind === "earlier"
                                  ? { step: draft.step, kind }
                                  : {
                                      step: draft.step,
                                      kind,
                                      agent: draft.agent ?? options(draft.step)[0]?.id,
                                      ...(kind === "review" ? { instruction: stage.checks } : {}),
                                    },
                              );
                            }}
                          >
                            {kind === "swap" ? (
                              gt`Change agent`
                            ) : kind === "review" ? (
                              gt`Add specialist`
                            ) : (
                              <>
                                {gt`Move before`}{" "}
                                <span className="max-w-32 truncate">
                                  {before?.kind === "stage" ? before.name : ""}
                                </span>
                              </>
                            )}
                          </Button>
                        );
                      })}
                    </div>
                    {draft.kind !== "earlier" ? (
                      options(draft.step).length ? (
                        <Choice
                          label={gt`Agent`}
                          value={draft.agent ?? null}
                          options={options(draft.step)}
                          onChange={(id) => choose({ ...draft, agent: id as TaskAgentId })}
                        />
                      ) : (
                        <p>{gt`Add another agent to the project to compare assignments.`}</p>
                      )
                    ) : (
                      <p>{gt`No results were shared between these steps in the sampled cases. Check that the steps can still run in either order.`}</p>
                    )}
                    {draft.kind === "review" && (
                      <Field
                        value={draft.instruction ?? ""}
                        onChange={(instruction) => choose({ ...draft, instruction })}
                        label={gt`Independent assignment`}
                        limit={6000}
                      />
                    )}
                  </fieldset>
                  <div className="overflow-x-auto">
                    <table className="w-full text-end whitespace-nowrap tabular-nums [&_td]:ps-3 [&_th]:pb-1">
                      <thead className="text-muted-foreground">
                        <tr>
                          <th />
                          <th>{gt`First pass`}</th>
                          <th>{gt`Work time`}</th>
                          <th>{gt`Review wait`}</th>
                          <th>{gt`Total time`}</th>
                          <th>{gt`Tokens`}</th>
                          <th>{gt`Reviews`}</th>
                          <th>{gt`Failures`}</th>
                        </tr>
                      </thead>
                      <tbody>
                        <MetricRow label={gt`Current`} score={selected.score} />
                        {preview && <MetricRow label={gt`Estimate`} score={preview.after} />}
                      </tbody>
                    </table>
                  </div>
                  <p className="text-muted-foreground">{gt`Medians per completed step. Work time counts parallel runs once. Amber shows time waiting for review. Total time also includes queues. Reviews and failures are totals.`}</p>
                  {!preview ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        disabled={disabledNow || !valid}
                        onClick={() => void invoke("compare")}
                      >{gt`Compare on copies`}</Button>
                      <span className="text-muted-foreground">{gt`Local simulation. No messages, model calls or file changes.`}</span>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {draft.kind === "review" ? (
                        <p>{gt`Each attempt will add a separate assignment before the coordinator. Time, cost and first-pass quality are unknown until a real run.`}</p>
                      ) : draft.kind === "swap" && !preview.after ? (
                        <p>{gt`No comparable run for this agent. You can still change the assignment, but the time and cost are unknown.`}</p>
                      ) : preview.savedUntilStep !== null ? (
                        <p>
                          {gt`Average head start in seconds`} ·{" "}
                          {Math.round(preview.savedUntilStep / 1000)}.{" "}
                          {gt`Overall time is unchanged in this simulation.`}
                        </p>
                      ) : (
                        <p>{gt`The estimate uses the selected agent’s past runs with matching instructions and checks. It is not a new model response.`}</p>
                      )}
                      <details>
                        <summary className="cursor-pointer text-muted-foreground">
                          {gt`Cases in this comparison`} · {preview.samples.length}
                        </summary>
                        <div className="mt-1 max-h-36 overflow-y-auto divide-y">
                          {preview.samples.map((s) => (
                            <div
                              key={s.id}
                              className="flex items-center justify-between gap-2 py-1.5"
                            >
                              <span className="truncate">
                                {s.name} · v{s.version}
                              </span>
                              <span className="shrink-0">
                                {s.changes
                                  ? gt`One extra assignment per attempt`
                                  : s.after
                                    ? gt`Matched`
                                    : gt`No match`}
                              </span>
                            </div>
                          ))}
                        </div>
                      </details>
                      {draft.kind !== "earlier" && !preview.ticket && (
                        <p className="text-muted-foreground">{gt`A live trial needs a supported Codex connection shared by all participants, with up to four specialists per step. Only the local estimate is available here.`}</p>
                      )}
                      <WorkspaceTrial
                        key={preview.receipt}
                        projectId={projectId}
                        environmentId={environmentId}
                        methodId={method.id}
                        version={method.version}
                        preview={preview}
                        variant={draft}
                        disabled={disabledNow}
                        lock={setTrying}
                      />
                      <p>{gt`Only future cases will change. Review access and automatic starts again after saving. You can restore the previous version here.`}</p>
                      <Button
                        size="sm"
                        disabled={disabledNow || !valid}
                        onClick={() => void invoke("apply")}
                      >{gt`Apply to future cases`}</Button>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
