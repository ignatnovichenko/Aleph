import { useId, useRef, useState } from "react";
import { useGT } from "gt-react";
import { ArrowRightIcon, FileUpIcon, PlayIcon } from "lucide-react";
import {
  MAX_PILOT,
  needsWorkspaceReview,
  type BatchPilot,
  type BatchReport,
  type BatchRow,
  type BatchSummary,
  type ExpandedStage,
  type WorkspaceBatchResponse,
  type WorkspaceMethod,
} from "@t3tools/tasks-contracts/v1";
import {
  batchRecipients,
  prepareBatchRows,
  readBatchGrid,
  type BatchFormat,
} from "@t3tools/client-runtime/workspace-operations";
import { filePreviewDelimiter } from "@t3tools/shared/delimitedPreview";
import { randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";
import type { TasksWebProject } from "../ui/shared.ts";
import { readTasksWebClient } from "../environmentApi.ts";
import { useProjectConnections, stageWarning } from "../bots/ConnectionDetails.tsx";
import { AgentMode, Check, Choice, Field, StageDetails, type Roster } from "./Fields.tsx";
import { NumberField } from "./StandingWorkspaces.tsx";
import { OperationDialog, ReviewPages, useOperation } from "./OperationDialog.tsx";

export type LaunchProps = {
  project: TasksWebProject;
  method: WorkspaceMethod;
  stages: readonly ExpandedStage[];
  roster: Roster;
  busy: boolean;
};
type Preview = {
  draft: BatchPilot;
  review: NonNullable<WorkspaceBatchResponse["preview"]>;
};

// A prepared batch uses the immutable expanded step order. The same template
// may occur repeatedly at different slots in a single plan.
function stageSlot(prefix: string, stage: ExpandedStage, slot: number) {
  return [prefix, stage.agentId, slot].join("/");
}

export function WorkspaceBatchLaunch({
  project,
  method,
  stages,
  roster,
  busy,
  close,
  started,
  recovery,
}: LaunchProps & {
  recovery?: { rows: readonly BatchRow[]; summary: BatchSummary };
  close: () => void;
  started: (report: BatchReport) => void;
}) {
  const gt = useGT();
  const [id] = useState(randomUUID);
  const [name, setName] = useState(() => recovery?.summary.name ?? method.name.slice(0, 160));
  const [text, setText] = useState("");
  const [format, setFormat] = useState<BatchFormat>("lines");
  const [header, setHeader] = useState(false);
  const [title, setTitle] = useState(0);
  const [brief, setBrief] = useState(1);
  const [shared, setShared] = useState("");
  const [pilot, setPilot] = useState("1");
  const [parallel, setParallel] = useState("1");
  const [previous, setPrevious] = useState(
    () => new Set(recovery ? [] : stages.map((_, i) => i).slice(1)),
  );
  const [preview, setPreview] = useState<Preview | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const { pending, error, setError, send } = useOperation();
  const idPrefix = useId();
  const connections = useProjectConnections(project);
  const client = readTasksWebClient(project.environmentId);
  const unavailable = busy || pending;
  const grid = readBatchGrid(text, format);
  const useTitle = title < grid.columns ? title : 0;
  const useBrief = brief < grid.columns && brief !== useTitle ? brief : -1;
  const parsed = prepareBatchRows(grid, header, useTitle, useBrief, shared);
  const { errors, tooLarge } = parsed;
  const rows = recovery?.rows ?? parsed.rows;
  const minimum = recovery ? 1 : 2;
  const plan = batchRecipients(stages, roster, previous);
  const changed = preview && JSON.stringify(preview.draft.plan) !== JSON.stringify(plan);
  const assignments = stages.reduce((n, stage) => n + 1 + (stage.specialists?.length ?? 0), 0);
  const issue = !plan
    ? gt`Replace unavailable bots before starting.`
    : grid.error === "size" || tooLarge
      ? gt`Use a complete list of up to 500 cases, 32 columns and 1 million characters. Check quotes in CSV files.`
      : grid.error
        ? gt`Use UTF-8 text with the same number of columns on each row.`
        : errors.length
          ? gt`Check the rows below. Names need 1–160 characters on one line. Each combined brief can contain up to 4,000 characters.`
          : text.trim() && rows.length < minimum
            ? gt`Add at least two cases to try a sample first.`
            : !Number.isInteger(+pilot) ||
                +pilot < 1 ||
                +pilot > MAX_PILOT ||
                (rows.length > 0 && +pilot > Math.max(1, rows.length - 1)) ||
                !Number.isInteger(+parallel) ||
                +parallel < 1 ||
                +parallel > MAX_PILOT
              ? gt`Choose 1–10 cases per sample and 1–10 open cases. Leave at least one row for later.`
              : "";
  const headings = Array.from({ length: grid.columns }, (_, i) => ({
    id: String(i),
    name: i + 1 + (header && grid.rows[0]?.[i] ? " · " + grid.rows[0][i].slice(0, 80) : ""),
  }));
  function chooseFormat(value: BatchFormat) {
    setFormat(value);
    setHeader(false);
    setTitle(0);
    setBrief(1);
  }
  function importText(source: File) {
    const message = gt`Choose a UTF-8 text, CSV or TSV file up to 4 MB.`;
    if (!source.size || source.size > 4_000_000) {
      setError(message);
      return;
    }
    void send(
      async () => new TextDecoder("utf-8", { fatal: true }).decode(await source.arrayBuffer()),
      (value) => {
        if (!value.trim() || value.includes("\u0000")) return setError(message);
        const delimiter = filePreviewDelimiter({ name: source.name, mimeType: source.type });
        chooseFormat(
          delimiter === "," ? "csv" : delimiter === "\t" || value.includes("\t") ? "tsv" : "lines",
        );
        setName(source.name.replace(/\.(csv|txt|tsv)$/iu, "").slice(0, 160) || method.name);
        setText(value);
      },
      message,
    );
  }
  function inspect() {
    if (!plan || unavailable || issue || rows.length < minimum || !name.trim()) return;
    const draft: BatchPilot = {
      name: name.trim(),
      rows,
      plan,
      pilot: +pilot,
      parallel: +parallel,
      ...(recovery && {
        recovery: { id: recovery.summary.id, revision: recovery.summary.revision },
      }),
    };
    void send(
      () =>
        client.bots.workspaceBatch({
          projectId: project.id,
          id,
          command: { kind: "preview", pilot: draft },
        }),
      (data) => {
        if (data.preview) setPreview({ draft, review: data.preview });
      },
      gt`Could not review this list. Check the workspace version, agents and row sizes.`,
    );
  }
  function launch() {
    if (
      !preview ||
      unavailable ||
      changed ||
      preview.review.paused ||
      !preview.review.selected.length
    )
      return;
    void send(
      () =>
        client.bots.workspaceBatch({
          projectId: project.id,
          id,
          command: {
            kind: "launch",
            pilot: preview.draft,
            proof: preview.review.proof,
          },
        }),
      (data) => {
        if (data.report) started(data.report);
      },
      gt`Check the queue before retrying. The list, pause state or workspace may have changed.`,
    );
  }
  const eligible = preview ? preview.draft.rows.length - preview.review.duplicate.length : 0;
  return (
    <OperationDialog
      title={preview ? gt`Review the sample` : gt`Run a list`}
      subject={method.name + " · v" + method.version}
      close={close}
      pending={pending}
      step={preview ? "preview" : "input"}
      error={
        changed
          ? gt`The workspace, bot or case changed. Review the current version.`
          : preview?.review.paused
            ? gt`All agents are paused. Resume work and review this list again before starting.`
            : error
      }
      actions={
        <>
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => {
              if (!preview) return close();
              setPreview(null);
              setError("");
            }}
          >
            {preview ? gt`Edit list` : gt`Cancel`}
          </Button>
          {preview ? (
            <Button
              disabled={unavailable || !!changed || !eligible || preview.review.paused}
              onClick={launch}
            >
              <PlayIcon />
              {gt`Start sample`} · {preview.review.selected.length}
            </Button>
          ) : (
            <Button
              disabled={unavailable || !!issue || rows.length < minimum || !name.trim()}
              onClick={inspect}
            >
              {gt`Review list`}
              <ArrowRightIcon />
            </Button>
          )}
        </>
      }
    >
      {!preview ? (
        <>
          <Field label={gt`Batch name`} rows={1} value={name} onChange={setName} limit={160} />
          {recovery ? (
            <p className="text-xs text-muted-foreground">
              {gt`Only unstarted rows will move to this new batch. Check recipients and choose handoffs again. Starting the sample closes the old queue. Existing cases stay open.`}
            </p>
          ) : (
            <>
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Choice
                    label={gt`List format`}
                    value={format}
                    onChange={(value) => chooseFormat(value as BatchFormat)}
                    options={[
                      { id: "lines", name: gt`One case per line` },
                      { id: "csv", name: gt`CSV, comma or semicolon` },
                      { id: "tsv", name: gt`Tab-separated columns` },
                    ]}
                  />
                  <input
                    ref={file}
                    type="file"
                    accept=".txt,.csv,.tsv,text/plain,text/csv,text/tab-separated-values"
                    hidden
                    onChange={(event) => {
                      const target = event.currentTarget.files?.[0];
                      event.currentTarget.value = "";
                      if (target) importText(target);
                    }}
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={unavailable || !!text}
                    onClick={() => file.current?.click()}
                  >
                    <FileUpIcon />
                    {gt`Import list`}
                  </Button>
                </div>
                <Textarea
                  aria-label={gt`Case list`}
                  value={text}
                  rows={6}
                  disabled={pending}
                  placeholder={gt`Paste 2–500 case names or import a list`}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    if (!text && value.includes("\t")) chooseFormat("tsv");
                    setText(value);
                    setError("");
                  }}
                />
                <div className="flex flex-wrap items-center gap-2">
                  {text && (
                    <Check
                      label={gt`First row has column names`}
                      value={header}
                      onChange={setHeader}
                    />
                  )}
                  <span className="ms-auto text-xs text-muted-foreground" aria-live="polite">
                    {gt`Cases`} · {rows.length}
                  </span>
                  {text && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={pending}
                      onClick={() => {
                        setText("");
                        chooseFormat("lines");
                        setError("");
                      }}
                    >{gt`Clear list`}</Button>
                  )}
                </div>
              </div>
              {grid.columns > 1 && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="min-w-0 space-y-1">
                    <p className="text-xs text-muted-foreground">{gt`Case name`}</p>
                    <Choice
                      label={gt`Case name`}
                      value={String(useTitle)}
                      options={headings}
                      onChange={(v) => setTitle(+v)}
                    />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <p className="text-xs text-muted-foreground">{gt`Brief for this row`}</p>
                    <Choice
                      label={gt`Brief for this row`}
                      value={String(useBrief)}
                      options={[
                        { id: "-1", name: gt`None` },
                        ...headings.filter((x) => +x.id !== useTitle),
                      ]}
                      onChange={(v) => setBrief(+v)}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground sm:col-span-2">{gt`Only these columns go into each case. Other columns stay on this device.`}</p>
                </div>
              )}
              <Field label={gt`Shared brief for every row`} value={shared} onChange={setShared} />
            </>
          )}
          <div className="grid grid-cols-2 gap-3">
            <NumberField
              title={gt`Cases in the sample`}
              value={pilot}
              max={Math.min(MAX_PILOT, Math.max(1, rows.length - 1))}
              set={setPilot}
            />
            <NumberField
              title={gt`Open at once`}
              value={parallel}
              max={MAX_PILOT}
              set={setParallel}
            />
          </div>
          {issue && (
            <p role="alert" className="text-xs text-destructive">
              {issue} {errors.slice(0, 12).join(", ")}
            </p>
          )}
          <p className="text-xs leading-relaxed text-muted-foreground">
            {recovery && rows.length === 1
              ? gt`Only one row remains. Starting this sample will open one case.`
              : gt`The first unique rows form the sample. Reviewing this list makes no model calls. The rest need a separate decision after the sample finishes.`}
          </p>
        </>
      ) : (
        <>
          <h3 className="font-medium wrap-anywhere">
            <bdi>{preview.draft.name}</bdi>
          </h3>
          <div className="grid grid-cols-3 gap-3 rounded-lg bg-muted/50 p-3 text-xs">
            {[
              [gt`Sample`, preview.review.selected.length],
              [gt`Held for approval`, eligible - preview.review.selected.length],
              [gt`Duplicates`, preview.review.duplicate.length],
            ].map(([label, count]) => (
              <div key={label}>
                <div className="text-base font-medium tabular-nums">{count}</div>
                <div className="text-muted-foreground">{label}</div>
              </div>
            ))}
          </div>
          {!eligible && (
            <p
              role="alert"
              className="text-xs"
            >{gt`Every row is already in this list or a previous batch for this version.`}</p>
          )}
          {recovery && (
            <p className="text-xs font-medium">{gt`Only unstarted rows will move to this new batch. Check recipients and choose handoffs again. Starting the sample closes the old queue. Existing cases stay open.`}</p>
          )}
          <ReviewPages items={preview.draft.rows}>
            {(page, start) => (
              <ol className="max-h-60 divide-y overflow-y-auto rounded-lg border px-3 text-xs">
                {page.map((row, i) => {
                  const line = i + 1 + start;
                  const skip = preview.review.duplicate.includes(line);
                  const sample = preview.review.selected.includes(line);
                  return (
                    <li key={line} className="flex items-start gap-2 py-2">
                      <span className="text-muted-foreground tabular-nums">{line}</span>
                      <div className="min-w-0 flex-1 wrap-anywhere">
                        <bdi className="font-medium">{row.name}</bdi>
                        {row.instructions && (
                          <p dir="auto" className="mt-1 whitespace-pre-wrap text-muted-foreground">
                            {row.instructions}
                          </p>
                        )}
                      </div>
                      <span
                        className={sample ? "font-medium text-primary" : "text-muted-foreground"}
                      >
                        {skip
                          ? gt`Duplicate skipped`
                          : sample
                            ? gt`Sample`
                            : gt`Waiting for approval`}
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </ReviewPages>
          <p className="text-xs leading-relaxed text-muted-foreground">{gt`Duplicates with the same name and brief in this workspace version are skipped. Cases waiting for review keep their place. Agents can use their existing permissions. Each assignment can incur costs and retries.`}</p>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span>
              {gt`Open at once`} · {preview.draft.parallel}
            </span>
            <span>
              {gt`Assignments in the sample`} · {assignments * preview.review.selected.length}
            </span>
            <span>
              {gt`All assignments before retries`} · {assignments * eligible}
            </span>
          </div>
        </>
      )}
      <details open={!!preview || !!recovery} className="text-xs">
        <summary className="cursor-pointer font-medium">
          {gt`Recipients and handoffs`} · {assignments}
        </summary>
        <ol className="mt-1 divide-y">
          {stages.map((stage, i) => {
            const bot = roster.get(stage.agentId);
            const warning = bot
              ? stageWarning(
                  gt,
                  connections.get(bot.agent.config.modelSelection.instanceId),
                  project,
                  bot,
                  stage.skill,
                )
              : null;
            return (
              <li className="space-y-1 py-2" key={stageSlot(idPrefix, stage, i)}>
                <p className="font-medium">
                  {i + 1}. <bdi>{stage.name}</bdi> ·{" "}
                  {needsWorkspaceReview(stage)
                    ? gt`Owner review`
                    : gt`Continues after Done with a result`}
                </p>
                {stage.path.length > 1 && (
                  <p className="text-muted-foreground">
                    {stage.path.map((p) => p.name + " v" + p.version).join(" → ")}
                  </p>
                )}
                <AgentMode bot={bot} />
                {warning && <p>{warning}</p>}
                {stage.specialists?.map((p) => (
                  <div key={p.agentId}>
                    <AgentMode bot={roster.get(p.agentId)} />
                    <bdi>{p.instruction}</bdi>
                  </div>
                ))}
                {stage.inputs && (
                  <p className="wrap-anywhere">
                    {gt`For each new case`} · <bdi>{stage.inputs}</bdi>
                  </p>
                )}
                <StageDetails stage={stage} />
                {i > 0 &&
                  (preview ? (
                    <p>
                      {previous.has(i)
                        ? gt`Includes the previous result and decision`
                        : gt`No previous result or decision`}
                    </p>
                  ) : (
                    <Check
                      label={gt`Pass on the previous result and decision`}
                      value={previous.has(i)}
                      onChange={(v) => {
                        const next = new Set(previous);
                        if (v) next.add(i);
                        else next.delete(i);
                        setPrevious(next);
                      }}
                    />
                  ))}
              </li>
            );
          })}
        </ol>
      </details>
    </OperationDialog>
  );
}
