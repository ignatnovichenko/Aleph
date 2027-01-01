import { useUnwritten } from "./useWorkspaceLeave.ts";
import { useState } from "react";
import { useGT } from "gt-react";
import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  FileTextIcon,
  GitCompareArrowsIcon,
  HistoryIcon,
  Link2Icon,
  RotateCcwIcon,
} from "lucide-react";
import {
  type WorkspaceCase,
  type WorkspaceInput,
  type WorkspaceInputDecision,
  type WorkspaceInputPreview,
  type WorkspaceInputs,
} from "@t3tools/tasks-contracts/v1";
import { SourceDiff } from "./SourceDiff.tsx";
import { workspaceInputImpact } from "@t3tools/client-runtime/workspace-operations";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { readTasksWebClient } from "../environmentApi.ts";
import type { TasksWebProject } from "../ui/shared.ts";
import { CaseRoute } from "./CaseRoute.tsx";
import { FileButton, validPick, type FilePick, type Roster } from "./Fields.tsx";

interface Props {
  project: TasksWebProject;
  record: WorkspaceCase;
  roster: Roster;
  canWrite: boolean;
  canInspect: boolean;
  busy: boolean;
  openCase: (id: string) => void;
  openTask: (id: string) => void;
  submit: (decision: WorkspaceInputDecision, note: string, uploads: readonly FilePick[]) => void;
}

function InspectInput({
  record,
  project,
  item,
  proof,
}: Pick<Props, "record" | "project"> & { item: WorkspaceInput; proof: string }) {
  const gt = useGT();
  const [preview, set] = useState<WorkspaceInputPreview | "pending" | "failed" | null>(null);
  const [open, expand] = useState(false);
  const read = async () => {
    if (open) {
      expand(false);
      return;
    }
    expand(true);
    if (preview && preview !== "failed") return;
    set("pending");
    try {
      const data = await readTasksWebClient(project.environmentId).bots.workspaceCheck({
        projectId: project.id,
        id: record.id,
        taskId: record.taskId,
        revision: record.revision,
        command: { kind: "inspectInput", key: item.key, proof },
      });
      set(data.input?.key === item.key && data.input.proof === proof ? data.input : "failed");
    } catch {
      set("failed");
    }
  };
  return (
    <div className="w-full min-w-0 space-y-2">
      <button
        type="button"
        className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        aria-expanded={open}
        onClick={() => void read()}
      >
        <GitCompareArrowsIcon className="size-3.5" />
        {open ? gt`Hide comparison` : gt`Compare versions`}
      </button>
      {open && (
        <div className="aleph-reveal">
          {preview === "pending" ? (
            <p
              role="status"
              className="text-xs text-muted-foreground"
            >{gt`Reading both versions…`}</p>
          ) : preview === "failed" ? (
            <p
              role="alert"
              className="text-xs text-destructive"
            >{gt`Could not load these versions. Refresh the case.`}</p>
          ) : (
            preview && <SourceDiff preview={preview} />
          )}
        </div>
      )}
    </div>
  );
}

type Choice = "update" | "keep" | FilePick;
function InputChoice({
  item,
  selected,
  change,
  disabled,
}: {
  item: WorkspaceInput;
  selected: Choice | undefined;
  change: (decision: Choice | undefined) => void;
  disabled: boolean;
}) {
  const gt = useGT();
  if (item.kind === "file" && item.blocked) return null;
  if (item.kind === "file")
    return typeof selected === "object" ? (
      <div className="flex items-center gap-2">
        <bdi
          className={
            "min-w-0 text-xs wrap-anywhere " + (validPick(selected) ? "" : "text-destructive")
          }
        >
          {selected.file.name}
        </bdi>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Undo`}
          onClick={() => change(undefined)}
          disabled={disabled}
        >
          <RotateCcwIcon />
        </Button>
      </div>
    ) : (
      <FileButton single label={gt`Replace file`} onPick={([file]) => change(file)} />
    );
  if (!item.changed && !item.retained) return null;
  const actions = (["keep", "update"] as const).filter((kind) =>
    kind === "keep" ? item.changed && !item.mustRepeat : !item.blocked,
  );
  return (
    <div
      role="group"
      aria-label={item.name}
      className="flex flex-wrap gap-0.5 rounded-2xl border border-foreground/5 bg-background/65 p-0.5"
    >
      {actions.map((action) => (
        <Button
          key={action}
          size="xs-pill"
          variant={selected === action ? "secondary" : "ghost-muted"}
          aria-pressed={selected === action}
          disabled={disabled}
          onClick={() => change(selected === action ? undefined : action)}
        >
          {selected === action ? <CheckIcon /> : null}
          {action === "keep"
            ? gt`Keep this copy`
            : item.kind === "receipt"
              ? gt`Repeat step`
              : gt`Use latest`}
        </Button>
      ))}
    </div>
  );
}

function DecisionForm({
  project,
  record,
  roster,
  canWrite,
  canInspect,
  busy,
  openCase,
  openTask,
  submit,
  inputs,
}: Props & { inputs: WorkspaceInputs }) {
  const gt = useGT();
  const [draft, write] = useState<{ proof: string; values: Map<string, Choice> }>();
  const [all, seeAll] = useState(false);
  const [note, annotate] = useState("");
  const [focus, show] = useState<string>();
  const stale = !!draft && draft.proof !== inputs.proof;
  const values = draft?.values ?? new Map<string, Choice>();
  useUnwritten(!!note || !!values.size);
  const editable = canWrite && !busy && record.phase !== "changed" && record.phase !== "cancelled";
  const waiting = inputs.items.filter((item) => item.changed);
  const visible = all || !waiting.length ? inputs.items : waiting;
  const uploads: FilePick[] = [];
  const choices: WorkspaceInputDecision["choices"] = inputs.items.flatMap((item) => {
    const choice = values.get(item.key);
    if (!choice) return [];
    if (typeof choice === "object") uploads.push(choice);
    return [{ key: item.key, action: typeof choice === "object" ? ("replace" as const) : choice }];
  });
  const targets = choices.length
    ? choices
    : waiting.map((item) => ({ key: item.key, action: "update" as const }));
  const plan = workspaceInputImpact(record, targets);
  const spotlight =
    focus && inputs.items.some((item) => item.key === focus)
      ? workspaceInputImpact(record, [{ key: focus, action: "update" }]).affected
      : null;
  const undecided = waiting.filter((item) => !values.has(item.key)).length;
  const fixed = choices.length > 0 && choices.every((action) => action.action === "keep");
  const invalid = uploads.some((file) => !validPick(file));
  const held = plan.restart && (inputs.active > 0 || inputs.unresolved > 0);
  const affected = spotlight ?? plan.affected;
  const update = (key: string, choice: Choice | undefined) => {
    const entries = new Map(values);
    if (choice) entries.set(key, choice);
    else entries.delete(key);
    write(entries.size ? { proof: inputs.proof, values: entries } : undefined);
  };
  const names = {
    template: gt`Shared file`,
    file: gt`Case file`,
    case: gt`Case result`,
    receipt: gt`Earlier answer changed`,
    artifact: gt`Artifact`,
  };
  return (
    <div className="aleph-reveal min-w-0 space-y-3 pb-2">
      <ul className="divide-y divide-border/60">
        {visible.map((item) => {
          const selected = values.get(item.key);
          const offered = item.offered && item.offered !== item.name;
          const Icon =
            item.kind === "receipt" ? HistoryIcon : item.kind === "file" ? FileTextIcon : Link2Icon;
          return (
            <li key={item.key} className="min-w-0 space-y-1.5 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <button
                  type="button"
                  className="flex min-w-0 flex-1 basis-48 items-start gap-2 text-start hover:text-primary"
                  aria-pressed={item.key === focus}
                  onClick={() => show(focus === item.key ? undefined : item.key)}
                >
                  <Icon
                    className={
                      "mt-0.5 size-4 shrink-0 " +
                      (item.changed ? "text-warning-foreground" : "text-muted-foreground")
                    }
                  />
                  <span className="min-w-0 space-y-0.5">
                    <span className="block text-[13px] font-medium wrap-anywhere">
                      <bdi>{item.name}</bdi>
                      {offered && (
                        <>
                          <ArrowRightIcon className="mx-1.5 inline size-3.5 text-muted-foreground" />
                          <bdi>{item.offered}</bdi>
                        </>
                      )}
                    </span>
                    <span className="block text-xs leading-relaxed text-muted-foreground">
                      {names[item.kind]}
                      {item.kind !== "receipt" && (
                        <>
                          {" "}
                          · v{item.version}
                          {item.latest && item.latest !== item.version ? (
                            <> → v{item.latest}</>
                          ) : null}
                        </>
                      )}
                      {item.retained && !item.changed && <> · {gt`Earlier version kept`}</>}
                      {" · "}
                      {gt`Steps`} {item.stages.map((s) => s + 1).join(", ")}
                    </span>
                  </span>
                </button>
                {editable && (
                  <InputChoice
                    item={item}
                    selected={selected}
                    change={(value) => update(item.key, value)}
                    disabled={stale}
                  />
                )}
              </div>
              {item.mustRepeat && (
                <p className="ps-6 text-xs text-muted-foreground">{gt`An answer awaiting approval changed. Repeat this step before reviewing it.`}</p>
              )}
              {item.blocked ? (
                <p className="ps-6 text-xs leading-relaxed text-muted-foreground">
                  {item.blocked === "access"
                    ? gt`A recipient or their access changed. Review the team before sending a new copy.`
                    : item.blocked === "dependency"
                      ? gt`Resolve the original case first or keep the saved text.`
                      : item.kind === "case"
                        ? gt`No current approved result. The previous copy stays in this case.`
                        : gt`The source is unavailable. You can keep the saved copy.`}
                </p>
              ) : null}
              {item.via && !item.blocked ? (
                <p className="ps-6 text-xs text-muted-foreground">
                  {gt`Changes in upstream sources`} · {item.via}
                </p>
              ) : null}
              <div className="flex min-w-0 flex-col items-start gap-1.5 pt-1 ps-6">
                {item.upstream && (
                  <button
                    type="button"
                    onClick={() => openCase(item.upstream!)}
                    disabled={busy}
                    className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                  >
                    {gt`Open source case`}
                    <ArrowUpRightIcon className="size-3.5" />
                  </button>
                )}
                {canInspect &&
                  !item.blocked &&
                  item.kind !== "receipt" &&
                  (item.changed || item.retained) && (
                    <InspectInput
                      key={inputs.proof}
                      project={project}
                      record={record}
                      item={item}
                      proof={inputs.proof}
                    />
                  )}
              </div>
            </li>
          );
        })}
      </ul>
      {!all && waiting.length > 0 && visible.length < inputs.items.length && (
        <button
          type="button"
          className="text-xs text-muted-foreground hover:text-foreground"
          onClick={() => seeAll(true)}
        >
          {gt`Show all materials`} · {inputs.items.length}
        </button>
      )}
      {stale ? (
        <div role="alert" className="space-y-2">
          <p className="text-[13px] leading-relaxed">{gt`Work changed while you were reviewing. Check the new versions before deciding.`}</p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              write(undefined);
              show(undefined);
            }}
          >{gt`Review again`}</Button>
        </div>
      ) : (
        <>
          {affected.size > 0 && (
            <div className="space-y-1.5 rounded-xl bg-muted/40 px-3 py-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-medium">
                  {spotlight ? gt`Path from this source` : gt`Impact of updating`}
                </span>
                <span className="text-muted-foreground">
                  {gt`Steps`} · {affected.size}
                </span>
                {spotlight ? (
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => show(undefined)}
                  >{gt`Show all`}</Button>
                ) : (
                  <span className="text-muted-foreground">
                    {gt`Agents`} · {plan.recipients.size}
                  </span>
                )}
              </div>
              <CaseRoute key={focus ?? "all"} record={record} roster={roster} affected={affected} />
              {!spotlight && plan.preserve.size > 0 && (
                <p className="text-xs text-muted-foreground">
                  {gt`Approved steps kept`} · {[...plan.preserve].map((i) => i + 1).join(", ")}
                </p>
              )}
              {inputs.dependents > 0 && (
                <p className="text-xs text-muted-foreground">
                  {gt`Linked cases will be flagged for review`} · {inputs.dependents}
                </p>
              )}
            </div>
          )}
          {editable && (waiting.length > 0 || choices.length > 0) && (
            <>
              {held && (
                <p role="status" className="text-xs leading-relaxed text-muted-foreground">
                  {inputs.unresolved
                    ? gt`Check the pending operation before repeating any work.`
                    : gt`The current agent is still working. Wait for it to finish or stop it in Tasks before restarting.`}{" "}
                  <button
                    type="button"
                    onClick={() => openTask(record.taskId)}
                    className="font-medium text-foreground hover:underline"
                  >
                    {gt`Open task`} ↗
                  </button>
                </p>
              )}
              {invalid && (
                <p className="text-xs text-destructive">{gt`Choose a nonempty file up to 50 MB.`}</p>
              )}
              {choices.length > 0 && undecided === 0 && (
                <div className="space-y-2">
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {fixed
                      ? gt`These copies stay in use. A further change will ask for a new decision.`
                      : plan.restart
                        ? gt`The previous results stay in history. Only affected completed steps and the open assignment can run again. Check any external actions first.`
                        : gt`Only upcoming stages receive the selected versions. The current task continues.`}
                  </p>
                  <details className="text-xs">
                    <summary className="cursor-pointer text-muted-foreground">{gt`Add a private note to the decision`}</summary>
                    <textarea
                      rows={2}
                      maxLength={4000}
                      value={note}
                      aria-label={gt`Decision note`}
                      className="mt-2 w-full resize-none rounded-lg bg-muted/40 p-2 text-[13px] leading-relaxed [field-sizing:content]"
                      onChange={(e) => annotate(e.target.value)}
                    />
                  </details>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-end gap-2">
                {!!choices.length && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      write(undefined);
                      show(undefined);
                      annotate("");
                    }}
                  >{gt`Reset`}</Button>
                )}
                {undecided ? (
                  <span role="status" className="text-xs text-muted-foreground">
                    {gt`Sources awaiting your choice`} · {undecided}
                  </span>
                ) : (
                  <Button
                    size="sm"
                    disabled={held || busy || invalid || !choices.length}
                    onClick={() => submit({ proof: inputs.proof, choices }, note.trim(), uploads)}
                  >
                    {fixed
                      ? gt`Confirm saved copies`
                      : plan.restart
                        ? gt`Restart from step` + " " + (plan.first! + 1)
                        : gt`Update upcoming steps`}
                  </Button>
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

export function WorkspaceInputReview(props: Props) {
  const gt = useGT();
  const { record } = props;
  const [expand, toggle] = useState<boolean>();
  const inputs = record.inputs;
  if (!inputs?.items.length) return null;
  const changed = record.inputNotice;
  const open = expand ?? !!changed;
  return (
    <section
      className={
        changed
          ? "min-w-0 rounded-2xl border border-warning/25 bg-warning-surface/25 px-3"
          : "min-w-0 border-y border-border/70"
      }
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => toggle(!open)}
        className="flex w-full items-center gap-2 py-2.5 text-start"
      >
        {changed ? (
          <CircleAlertIcon className="size-4 shrink-0 text-warning-foreground" />
        ) : (
          <Link2Icon className="size-4 shrink-0 text-muted-foreground" />
        )}
        <span className="min-w-0 flex-1">
          <span className="text-[13px] font-medium">
            {changed ? gt`Inputs changed` : gt`Materials and sources`} ·{" "}
            {changed?.count ?? inputs.items.length}
          </span>
          {changed && (
            <span className="block text-xs leading-relaxed text-muted-foreground">
              {changed.from <= record.current
                ? record.phase === "done"
                  ? gt`This result uses earlier data.`
                  : gt`Handoffs are on hold for this case.`
                : gt`The current work can continue. Review the source before the affected step.`}{" "}
              {gt`From step`} {changed.from + 1} · <bdi>{record.stages[changed.from]?.name}</bdi>
            </span>
          )}
        </span>
        {open ? (
          <ChevronDownIcon className="size-4 text-muted-foreground" />
        ) : (
          <ChevronRightIcon className="size-4 text-muted-foreground" />
        )}
      </button>
      <div hidden={!open}>
        {open || expand !== undefined ? <DecisionForm {...props} inputs={inputs} /> : null}
      </div>
    </section>
  );
}

export function InputHistory({
  record,
  open,
}: {
  record: WorkspaceCase;
  open: (id: string) => void;
}) {
  const gt = useGT();
  if (!record.inputHistory?.length) return null;
  return (
    <details>
      <summary className="cursor-pointer text-[13px] font-medium">
        {gt`Source decisions`} · {record.inputHistory.length}
      </summary>
      <div className="divide-y">
        {(record.parked ?? []).map((held) => (
          <div key={held.taskId} className="flex items-center justify-between gap-2 py-2">
            <span className="min-w-0 wrap-anywhere">
              <bdi>{record.stages[held.stage]?.name}</bdi> ·{" "}
              {held.pending ? gt`Review saved` : gt`Assignment saved`}
            </span>
            <Button size="xs" variant="ghost-muted" onClick={() => open(held.taskId)}>
              {gt`Open task`}
              <ArrowUpRightIcon />
            </Button>
          </div>
        ))}
        {record.inputHistory.toReversed().map((entry) => (
          <div key={entry.revision} className="space-y-1.5 py-3 text-[13px]">
            <p className="text-xs text-muted-foreground">
              {new Date(entry.at).toLocaleString()}
              {entry.restarted != null && (
                <>
                  {" "}
                  · {gt`Restarted from step`} {entry.restarted + 1}
                </>
              )}
            </p>
            {entry.changes.map((item) => (
              <p key={item.key} className="wrap-anywhere">
                <bdi>{item.name}</bdi> · v{item.version}{" "}
                {item.action === "keep" ? (
                  gt`Kept`
                ) : (
                  <>
                    → <bdi>{item.offered}</bdi> {item.latest && "v" + item.latest}
                  </>
                )}
              </p>
            ))}
            {entry.note && <p className="whitespace-pre-wrap wrap-anywhere">{entry.note}</p>}
            {entry.retired.map((review) => (
              <details key={review.taskId}>
                <summary className="cursor-pointer text-muted-foreground">
                  {gt`Earlier result`} · {review.stage + 1} ·{" "}
                  <bdi>{record.stages[review.stage]?.name}</bdi>
                </summary>
                <p className="mt-2 whitespace-pre-wrap wrap-anywhere">{review.result}</p>
                {review.note && <p className="mt-1 text-muted-foreground">{review.note}</p>}
                <Button size="xs" variant="ghost" onClick={() => open(review.taskId)}>
                  {gt`Open task`}
                  <ArrowUpRightIcon />
                </Button>
              </details>
            ))}
            {entry.superseded?.map((held) => (
              <details key={held.taskId}>
                <summary className="cursor-pointer text-muted-foreground">
                  {gt`Previous draft`} · {held.stage + 1} ·{" "}
                  <bdi>{record.stages[held.stage]?.name}</bdi>
                </summary>
                <p className="whitespace-pre-wrap wrap-anywhere">
                  {held.ownerReview?.text ?? held.pending?.result ?? gt`Earlier assignment`}
                </p>
                {(held.parallel?.map((p) => p.taskId) ?? [held.taskId]).map((id, i) => (
                  <Button key={id} size="xs" variant="ghost" onClick={() => open(id)}>
                    {gt`Open task`} {held.parallel ? i + 1 : null}
                    <ArrowUpRightIcon />
                  </Button>
                ))}
              </details>
            ))}
            {entry.previous && (
              <details>
                <summary className="cursor-pointer">{gt`Previous draft`}</summary>
                <p className="whitespace-pre-wrap wrap-anywhere">
                  {entry.reviewed?.text ?? entry.previous.result}
                </p>
              </details>
            )}
            {entry.tasks?.map((t, index) => (
              <Button key={t} size="xs" variant="ghost-muted" onClick={() => open(t)}>
                {gt`Previous task`} {index + 1}
                <ArrowUpRightIcon />
              </Button>
            ))}
          </div>
        ))}
      </div>
    </details>
  );
}
