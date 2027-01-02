import { useMemo, useRef, useState } from "react";
import { useGT } from "gt-react";
import { ChevronsUpDownIcon, PlayIcon, FlaskConicalIcon, CheckIcon } from "lucide-react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { LabPreview, LabTrial, LabVariant } from "@t3tools/tasks-contracts/v1";
import { compareDrafts } from "@t3tools/client-runtime/draft-review";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { readTasksWebClient } from "../environmentApi.ts";
import { Choice, Field } from "./Fields.tsx";

function Answers({ result }: { readonly result: LabTrial }) {
  const gt = useGT();
  const [picked, setPicked] = useState<"left" | "right" | null>(null);
  const [reverse] = useState(() => crypto.getRandomValues(new Uint8Array(1))[0]! >= 128);
  const [diff, setDiff] = useState(true);
  const x = reverse ? result.after : result.before,
    y = reverse ? result.before : result.after;
  const changes = useMemo(() => compareDrafts(x.answer, y.answer), [x.answer, y.answer]);
  return (
    <section className="@container space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>{picked ? gt`Your comparison` : gt`Choose a draft to reveal the method`}</strong>
        <Button variant="ghost" size="sm" aria-pressed={diff} onClick={() => setDiff((v) => !v)}>
          {diff ? gt`Hide changes` : gt`Highlight changes`}
        </Button>
      </div>
      {!changes.changes && <p>{gt`The drafts are identical.`}</p>}
      <div className="grid gap-2 @min-[480px]:grid-cols-2">
        {(["left", "right"] as const).map((side) => {
          const isCurrent = (side === "left") !== reverse;
          const answer = isCurrent ? result.before : result.after;
          return (
            <article
              className="flex min-w-0 flex-col gap-2 rounded-xl border bg-background p-3"
              key={side}
            >
              <div className="flex items-center justify-between gap-2 font-medium">
                {picked
                  ? isCurrent
                    ? gt`Current process`
                    : gt`Proposed process`
                  : side === "left"
                    ? gt`Draft A`
                    : gt`Draft B`}
                {picked === side && <CheckIcon className="size-4" />}
              </div>
              <div
                className="max-h-60 flex-1 overflow-y-auto leading-relaxed wrap-anywhere whitespace-pre-wrap"
                dir="auto"
              >
                {changes[side].map((part) =>
                  part.changed && diff ? (
                    <mark className="bg-amber-400/25 text-foreground" key={part.offset}>
                      {part.value}
                    </mark>
                  ) : (
                    <span key={part.offset}>{part.value}</span>
                  ),
                )}
              </div>
              {picked ? (
                <p className="tabular-nums text-muted-foreground">
                  {gt`Work time`} ·{" "}
                  {(answer.millis / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })}{" "}
                  {gt`sec`}
                  <br />
                  {gt`Tokens`} · {answer.tokens?.toLocaleString() ?? "…"}
                </p>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setPicked(side)}
                >{gt`Prefer this draft`}</Button>
              )}
            </article>
          );
        })}
      </div>
      <p className="text-muted-foreground">{gt`This choice only reveals the drafts. It does not change the workspace.`}</p>
      {picked && (
        <p className="text-muted-foreground">
          {gt`Model calls`} · {result.calls}.{" "}
          {gt`Cost and time include the same shared work on each side. Shared requests are made only once.`}
        </p>
      )}
    </section>
  );
}

export function WorkspaceTrial({
  projectId,
  environmentId,
  methodId,
  version,
  preview,
  variant,
  disabled,
  lock,
}: {
  readonly projectId: ProjectId;
  readonly environmentId: EnvironmentId;
  readonly methodId: string;
  readonly version: number;
  readonly preview: LabPreview;
  readonly variant: LabVariant;
  readonly disabled: boolean;
  readonly lock: (value: boolean) => void;
}) {
  const gt = useGT();
  const [item, setItem] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<"read" | "run" | null>(null);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<LabTrial | null>(null);
  const inFlight = useRef(false);
  const readId = useRef(0);
  if (!preview.ticket || !preview.actors.length || !preview.samples.length) return null;
  const client = readTasksWebClient(environmentId);
  const read = async (id: string) => {
    const sample = preview.samples.find((s) => s.id === id);
    if (!sample || disabled || inFlight.current) return;
    const seq = ++readId.current;
    setLoading(true);
    setItem(id);
    setText("");
    setError(null);
    try {
      const record = await client.bots.workspaceCase({ projectId, id });
      if (readId.current !== seq) return;
      const stage = record.stages[sample.position];
      if (record.method.id !== methodId || record.method.version !== sample.version || !stage)
        throw new Error();
      const prior = stage.receivePrevious
        ? record.history.findLast(
            (h) =>
              h.stage === sample.position - 1 &&
              (h.decision === "approved" || h.decision === "passed"),
          )
        : null;
      // Show only changes that the chosen step actually received, before
      // asking the owner to approve the text that leaves the machine.
      const amendments = (record.corrections ?? [])
        .filter((c) => c.from <= sample.position)
        .map((c) => c.previous + " → " + c.next);
      setText([record.instructions, ...amendments, prior?.result].filter(Boolean).join("\n\n"));
    } catch {
      if (seq === readId.current) setError("read");
    } finally {
      if (seq === readId.current) setLoading(false);
    }
  };
  const run = async () => {
    if (
      !item ||
      !preview.ticket ||
      error ||
      loading ||
      !text.trim() ||
      text.length > 12000 ||
      disabled ||
      inFlight.current
    )
      return;
    inFlight.current = true;
    setRunning(true);
    lock(true);
    try {
      const data = await client.bots.workspaceLab({
        projectId,
        methodId,
        version,
        variant: { ...variant, instruction: variant.instruction?.trim() || undefined },
        receipt: preview.receipt,
        action: "trial",
        trial: { ticket: preview.ticket, caseId: item, text: text.trim() },
      });
      if (!data.trial) throw new Error();
      setResult(data.trial);
    } catch {
      setError("run");
    } finally {
      setRunning(false);
      lock(false);
    }
  };
  return (
    <details className="rounded-xl border bg-muted/20 p-2.5">
      <summary className="flex cursor-pointer items-center gap-2 font-medium">
        <FlaskConicalIcon className="size-4" />
        {gt`Try both versions with Codex`}
        <ChevronsUpDownIcon className="ms-auto size-3.5 text-muted-foreground" />
      </summary>
      <div className="mt-3 space-y-2.5">
        {result ? (
          <Answers result={result} />
        ) : error === "run" ? (
          <p role="alert">{gt`The comparison did not finish. Check pause, model access and the Codex CLI. Some requests may have run. Compare on copies again for a new authorization.`}</p>
        ) : (
          <>
            <p>{gt`Pick a past case, then review the text. No files, tools, bot memories or external actions. Only standard Codex profiles on the same connection are supported.`}</p>
            <fieldset disabled={disabled || running} className="space-y-2">
              <Choice
                label={gt`Choose a case`}
                value={item}
                options={preview.samples.map((s) => ({
                  id: s.id,
                  name: s.name + " · v" + s.version,
                }))}
                onChange={(id) => void read(id)}
              />
              {loading ? (
                <p role="status">{gt`Loading case…`}</p>
              ) : error ? (
                <p role="alert">{gt`Could not load this case. Refresh the comparison.`}</p>
              ) : (
                item && (
                  <>
                    <Field
                      label={gt`Text for both copies`}
                      value={text}
                      limit={12000}
                      rows={5}
                      onChange={setText}
                    />
                    {text.length > 12000 && (
                      <p role="alert">{gt`Shorten the input to 12,000 characters before sending.`}</p>
                    )}
                  </>
                )
              )}
              <details className="space-y-2 rounded-lg bg-background p-2">
                <summary className="cursor-pointer">
                  {gt`Roles and instructions sent with your text`} · {preview.actors.length}
                </summary>
                {preview.actors.map((a) => (
                  <div key={a.side + a.id} className="space-y-0.5 border-t pt-2 wrap-anywhere">
                    <strong>
                      {a.side === "before"
                        ? gt`Current process`
                        : a.side === "after"
                          ? gt`Proposed process`
                          : a.side === "shared"
                            ? gt`Both versions`
                            : gt`Added specialist`}{" "}
                      · {a.name}
                    </strong>
                    <p>
                      {a.instance} · {a.model}
                    </p>
                    <p className="max-h-28 overflow-y-auto whitespace-pre-wrap text-muted-foreground">
                      {a.prompt}
                    </p>
                  </div>
                ))}
              </details>
            </fieldset>
            <p className="text-muted-foreground">{gt`The models receive the reviewed text, their own instructions and any specialist replies for their version. This uses your Codex allowance. Results stay here until you leave the comparison.`}</p>
            <Button
              size="sm"
              variant="outline"
              disabled={
                !item ||
                loading ||
                disabled ||
                !!error ||
                running ||
                !text.trim() ||
                text.length > 12000
              }
              onClick={() => void run()}
            >
              <PlayIcon />
              {running ? gt`Comparing drafts…` : gt`Send to Codex`} · {preview.actors.length}
            </Button>
          </>
        )}
      </div>
    </details>
  );
}
