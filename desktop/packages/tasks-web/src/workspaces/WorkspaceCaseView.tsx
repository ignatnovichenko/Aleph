import { useUnwritten } from "./useWorkspaceLeave.ts";
import { useState, type ReactNode } from "react";
import { useGT } from "gt-react";
import {
  Menu,
  MenuTrigger,
  MenuPopup,
  MenuItem,
} from "../../../../apps/web/src/components/ui/menu.tsx";
import type { TasksWebProject } from "../ui/shared.ts";
import { InputHistory, WorkspaceInputReview } from "./WorkspaceInputReview.tsx";
import { CaseRoute } from "./CaseRoute.tsx";
import { CaseProgress } from "./CaseProgress.tsx";
import { BotAvatar } from "../bots/botData.tsx";
import {
  ArrowUpRightIcon,
  ChevronRightIcon,
  MessageCircleIcon,
  EllipsisIcon,
  ArrowLeftIcon,
} from "lucide-react";
import {
  nextWorkspaceBoundary,
  type WorkspaceInputDecision,
  evidenceLabel,
  workspaceEvidence,
  workspaceResult,
  type CaseHeader,
  type WorkspaceCase,
  type WorkspaceDecision,
  type WorkspacePartial,
} from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { DialogFooter, DialogPanel } from "../../../../apps/web/src/components/ui/dialog.tsx";
import { useDirectionStatus } from "../aleph/useDirectionStatus.ts";
import { ReviewFindings } from "./ReviewFindings.tsx";
import { CheckQuote } from "./WorkspaceDesktop.tsx";
import {
  Check,
  Field,
  StageDetails,
  FileButton,
  FileLine,
  type FilePick,
  type Roster,
  validPick,
} from "./Fields.tsx";

export function useCasePhase() {
  const gt = useGT();
  const names = {
    running: gt`In progress`,
    review: gt`Your decision`,
    changed: gt`Assignment changed`,
    done: gt`Completed`,
    cancelled: gt`Stopped`,
  };
  return (phase: CaseHeader["phase"]) => names[phase];
}

function Output({ text }: { readonly text: string }) {
  const gt = useGT();
  return (
    <p dir="auto" className="whitespace-pre-wrap wrap-anywhere text-sm">
      {text || gt`No result recorded.`}
    </p>
  );
}
const emptyPartial: WorkspacePartial = { accepted: "", remaining: "", sources: [] };
function PartialReview({
  record,
  value,
  set,
  shareQuote,
}: {
  readonly record: WorkspaceCase;
  readonly value: WorkspacePartial;
  readonly set: (next: WorkspacePartial) => void;
  readonly shareQuote: boolean;
}) {
  const gt = useGT();
  return (
    <>
      <Field
        label={gt`What can you accept now?`}
        value={value.accepted}
        limit={6000}
        onChange={(accepted) => set({ ...value, accepted })}
      />
      <p className="text-xs font-medium text-muted-foreground">{gt`Evidence for this decision`}</p>
      {workspaceEvidence(record).map(({ key, name }) => {
        if (key.startsWith("check:") && !shareQuote) return null;
        const selected = value.sources.find((s) => s.key === key);
        const other = value.sources.filter((s) => s.key !== key);
        return (
          <div key={key} className="space-y-1">
            <Check
              label={
                key.startsWith("file:")
                  ? name
                  : (key.startsWith("check:") ? gt`Excerpt from app check` : gt`Previous result`) +
                    " · " +
                    name
              }
              value={!!selected}
              onChange={(v) =>
                set({ ...value, sources: v ? [...other, { key, location: "" }] : other })
              }
            />
            {selected ? (
              <div className="ps-6">
                <Field
                  rows={1}
                  limit={500}
                  label={
                    key.startsWith("check:") ? gt`App and exact location` : gt`Page, row or section`
                  }
                  value={selected.location}
                  onChange={(location) =>
                    set({
                      ...value,
                      sources: value.sources.map((s) => (s.key === key ? { key, location } : s)),
                    })
                  }
                />
              </div>
            ) : null}
          </div>
        );
      })}
      <Field
        label={gt`What still needs work?`}
        value={value.remaining}
        limit={6000}
        onChange={(remaining) => set({ ...value, remaining })}
      />
    </>
  );
}
type Action = Exclude<WorkspaceDecision["action"], "revise">;
export function WorkspaceCaseView({
  caseReview,
  project,
  roster,
  returnTo,
  openCase,
  canInspect,
  extra,
  record,
  canWrite,
  busy,
  back,
  open,
  repeat,
  setup,
  intake,
  chat,
  decide,
  desktop,
  comparisons,
}: {
  readonly caseReview: boolean;
  readonly project: TasksWebProject;
  readonly roster: Roster;
  readonly returnTo?: string | undefined;
  readonly openCase: (id: string) => void;
  readonly canInspect: boolean;
  readonly extra?: ReactNode;
  readonly desktop: ReactNode;
  readonly comparisons: ReactNode;
  readonly record: WorkspaceCase;
  readonly canWrite: boolean;
  readonly busy: boolean;
  readonly back: () => void;
  readonly open: (id: string) => void;
  readonly decide: (
    action: WorkspaceDecision["action"],
    note: string,
    files: readonly FilePick[],
    partial: WorkspacePartial | undefined,
    shareQuote: boolean,
    inputs?: WorkspaceInputDecision,
  ) => void;
  readonly repeat: (() => void) | null;
  readonly setup: (() => void) | null;
  readonly chat: (() => void) | null;
  readonly intake: (() => void) | null;
}) {
  const gt = useGT();
  const label = useCasePhase();
  const status = useDirectionStatus();
  const [selection, setSelection] = useState<{ action: Action; revision: number } | null>(null);
  const [note, setNote] = useState("");
  const [files, setFiles] = useState<readonly FilePick[]>([]);
  const [part, setPart] = useState(emptyPartial);
  const [shareQuote, setShareQuote] = useState(false);
  useUnwritten(!!selection && (!!note || !!files.length || part !== emptyPartial));
  const partial = selection?.action === "partial";
  const invalidPart =
    partial &&
    (!part.accepted.trim() ||
      !part.remaining.trim() ||
      !part.sources.length ||
      part.sources.some((s) => !s.location.trim()));
  const conflict = record.inputNotice?.from ?? Infinity;
  const stale = conflict <= record.current;
  const blocked = conflict <= nextWorkspaceBoundary(record);
  const changed =
    selection !== null &&
    (selection.revision !== record.revision ||
      (selection.action !== "cancel" && (selection.action === "approve" ? blocked : stale)));
  const current = record.stages[record.current]!;
  const last = record.history.at(-1);
  const next = record.stages[record.current + 1];
  const approving = selection?.action === "approve";
  const cancelling = selection?.action === "cancel";
  const interrupted = record.phase === "changed";
  const recipient =
    !selection || cancelling ? null : approving ? (next?.receivePrevious ? next : null) : current;
  const active = record.phase === "running" || record.phase === "review";
  const output = workspaceResult(record);
  const choose = (action: Action) => {
    setSelection({ action, revision: record.revision });
    setNote("");
    setFiles([]);
    setPart(emptyPartial);
    setShareQuote(false);
  };
  const names = [
    ...current.templates.map((t) => t.name),
    ...current.files.map((i) => record.files[i]?.name),
    ...files.map((p) => p.file.name),
  ];
  const duplicate = names.length !== new Set(names).size;
  const explanation = partial
    ? gt`Only the accepted part will be recorded. The same bot will correct the rest and return the full result for your approval. No later stage starts yet.`
    : cancelling
      ? gt`No later stages will start. Stop any running bot separately in Tasks. Existing results will stay here.`
      : approving
        ? next
          ? next.receivePrevious
            ? gt`The next bot receives this result and your decision.`
            : record.corrections?.length
              ? gt`The next agent receives the shared changes to the case, without this result or your approval note.`
              : gt`The next bot starts without this result or your decision.`
          : gt`This records your approval and completes the case.`
        : gt`A new task goes to the same bot with its last result and your instructions. The previous attempt stays in the history.`;
  return (
    <>
      <DialogPanel
        className="aleph-surface space-y-4 text-sm"
        key={selection?.action ?? "progress"}
      >
        {returnTo && (
          <button
            type="button"
            disabled={busy}
            onClick={back}
            className="flex items-center gap-1.5 text-start text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeftIcon className="size-3.5 shrink-0" />
            <bdi className="line-clamp-2 wrap-anywhere">{returnTo}</bdi>
          </button>
        )}
        <div data-case-heading="" className="space-y-1.5">
          <h3 className="text-xl font-semibold tracking-tight wrap-anywhere" dir="auto">
            {record.name}
          </h3>
          <p className="text-xs text-muted-foreground">
            <bdi>{record.method.name}</bdi> · v{record.method.version} ·{" "}
            {stale ? gt`Review updated inputs` : label(record.phase)}
          </p>
          {record.corrections?.length ? (
            <div className="space-y-1 rounded-lg bg-muted/50 p-2 text-xs">
              <p className="font-medium">{gt`Changes shared with the remaining steps`}</p>
              {record.corrections.map((c) => (
                <p key={c.at} className="wrap-anywhere">
                  {c.from + 1}. <del className="text-muted-foreground">{c.previous}</del> → {c.next}
                </p>
              ))}
            </div>
          ) : null}
          {record.instructions ? (
            <details className="text-xs">
              <summary className="cursor-pointer">{gt`Case brief`}</summary>
              <Output text={record.instructions} />
            </details>
          ) : null}
          {!selection && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1.5">
              {chat && (
                <Button size="sm" variant="outline" disabled={busy} onClick={chat}>
                  <MessageCircleIcon />
                  {gt`Case discussion`}
                </Button>
              )}
              {extra}
              {(setup || intake || repeat) && (
                <Menu>
                  <MenuTrigger
                    render={
                      <Button
                        size="icon-sm"
                        variant="ghost-muted"
                        disabled={busy}
                        aria-label={gt`Case actions`}
                      />
                    }
                  >
                    <EllipsisIcon />
                  </MenuTrigger>
                  <MenuPopup align="start">
                    {intake && record.intake && (
                      <MenuItem onClick={intake}>
                        {gt`Ongoing process`} · <bdi>{record.intake.label}</bdi>
                      </MenuItem>
                    )}
                    {setup && <MenuItem onClick={setup}>{gt`Keep this process running`}</MenuItem>}
                    {repeat && (
                      <MenuItem onClick={repeat}>{gt`New case with this method`}</MenuItem>
                    )}
                  </MenuPopup>
                </Menu>
              )}
            </div>
          )}
        </div>
        {!selection && (
          <>
            {!record.inputNotice && <CaseRoute record={record} roster={roster} compact />}
            <WorkspaceInputReview
              project={project}
              record={record}
              roster={roster}
              busy={busy}
              canWrite={canWrite}
              canInspect={canInspect}
              openCase={openCase}
              openTask={open}
              submit={(inputs, reason, uploads) =>
                decide("revise", reason, uploads, undefined, false, inputs)
              }
            />
          </>
        )}
        {record.phase === "changed" ? (
          <p className="text-sm text-destructive">{gt`The task or bot changed. Handoffs are stopped. Check the last task and any external actions before closing this case.`}</p>
        ) : null}
        {record.phase === "cancelled" ? (
          <p className="text-xs text-muted-foreground">{gt`Further handoffs are off. Check Tasks for any bot still working.`}</p>
        ) : null}
        {active || record.phase === "done" ? (
          <div className="space-y-3 pb-3">
            <div className="flex items-start justify-between gap-2">
              <span className="mt-1 flex size-7 shrink-0 items-center justify-center">
                <BotAvatar
                  id={current.agentId}
                  appearance={roster.get(current.agentId)?.appearance}
                  state={record.phase === "running" && !stale ? "working" : "idle"}
                  size={21}
                />
              </span>
              <div className="min-w-0 flex-1">
                <h4 className="font-medium wrap-anywhere">
                  {record.current + 1}/{record.count} · <bdi>{current.name}</bdi>
                </h4>
                <p className="text-xs text-muted-foreground">
                  {current.agentName}
                  {record.latest ? <> · {status(record.latest.status)}</> : null}
                </p>
              </div>
              <Button size="sm" variant="ghost" onClick={() => open(record.taskId)}>
                {gt`Open task`}
                <ArrowUpRightIcon />
              </Button>
            </div>
            {record.parallel && (
              <div className="divide-y rounded-lg border px-3">
                <p className="py-2 font-medium">
                  {gt`Parallel work`} · {record.progress?.filter((p) => p.ready).length ?? 0}/
                  {record.parallel.length}
                </p>
                {record.parallel.map((p, i) => {
                  const person = current.specialists?.[i],
                    info = record.progress?.find((x) => x.taskId === p.taskId);
                  return (
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 py-2 text-start hover:text-primary"
                      key={p.taskId}
                      onClick={() => open(p.taskId)}
                    >
                      <span className="min-w-0 flex-1">
                        <bdi>{person?.agentName}</bdi>
                        <span className="block text-xs text-muted-foreground">
                          {person?.instruction}
                        </span>
                      </span>
                      <span className="text-xs">
                        {info?.ready
                          ? gt`Ready`
                          : info && info.status !== "Pending"
                            ? status(info.status)
                            : gt`In progress`}
                      </span>
                      <ArrowUpRightIcon className="size-3" />
                    </button>
                  );
                })}
                <p className="py-2 text-xs text-muted-foreground">
                  {gt`Combines the results`} · {current.agentName}
                </p>
              </div>
            )}
            {record.reports?.map((report) => (
              <details key={report.taskId} className="rounded-lg bg-muted/60 px-3 py-2.5">
                <summary className="cursor-pointer text-[13px] font-medium">
                  {report.name} · {gt`Independent result`}
                </summary>
                <p className="mb-1 mt-2 text-xs text-muted-foreground">{report.instruction}</p>
                <Output text={report.text} />
              </details>
            ))}
            {current.stopWhen ? (
              <p className="wrap-anywhere">
                <span className="font-medium">{gt`Stop conditions`} · </span>
                <bdi>{current.stopWhen}</bdi>
              </p>
            ) : null}
            <StageDetails stage={current} />
            {current.files.length ? (
              <p className="text-xs wrap-anywhere">
                {gt`Case files`} · {current.files.map((i) => record.files[i]?.name).join(", ")}
              </p>
            ) : null}
            {record.ownerReview?.text && (
              <p className="text-xs font-medium text-muted-foreground">
                {record.phase === "done"
                  ? gt`Edited copy. The approved text is in case history.`
                  : gt`Edited copy. This version will be used for your decision.`}
              </p>
            )}
            {output !== undefined ? (
              selection || stale ? (
                <details>
                  <summary className="cursor-pointer">
                    {stale ? gt`View the result based on earlier data` : gt`Review result`}
                  </summary>
                  <Output text={output} />
                </details>
              ) : (
                <Output text={output} />
              )
            ) : null}
            {record.phase === "done" && last?.note ? (
              <p className="whitespace-pre-wrap wrap-anywhere text-xs">
                {gt`Your decision`} · {last.note}
              </p>
            ) : null}
            {record.phase === "running" &&
            (record.latest?.runStatus === "failed" ||
              record.latest?.runStatus === "interrupted" ||
              record.latest?.runStatus === "stopped") ? (
              <p className="text-xs text-destructive">{gt`This attempt stopped. Review it in Tasks before continuing.`}</p>
            ) : null}
            {record.phase === "review" && !record.pending?.canApprove ? (
              <p className="text-xs text-muted-foreground">{gt`The bot has not delivered a complete result. Send a decision or correction to the same stage.`}</p>
            ) : null}
            {record.phase === "review" && next ? (
              <p className="text-xs text-muted-foreground">
                {gt`Next`} · <bdi>{next.name}</bdi> · <bdi>{next.agentName}</bdi>
              </p>
            ) : null}
            {record.check?.quote ? <CheckQuote check={record.check} /> : null}
            {!selection && !stale && canWrite && record.phase === "review" ? desktop : null}
          </div>
        ) : (
          <Button size="sm" variant="outline" onClick={() => open(record.taskId)}>
            {gt`Open last task`}
            <ArrowUpRightIcon />
          </Button>
        )}
        {!selection && !stale ? comparisons : null}
        {!selection && <InputHistory record={record} open={open} />}
        {selection ? (
          <div className="space-y-2">
            {changed ? (
              <p
                role="alert"
                className="text-destructive"
              >{gt`This case changed. Go back and review the current result.`}</p>
            ) : (
              <>
                <p className="text-sm">{explanation}</p>
                {recipient && record.check?.quote ? (
                  <Check
                    label={gt`Share this excerpt with` + " " + recipient.agentName}
                    value={shareQuote}
                    onChange={(v) => {
                      setShareQuote(v);
                      if (!v)
                        setPart({
                          ...part,
                          sources: part.sources.filter((s) => !s.key.startsWith("check:")),
                        });
                    }}
                  />
                ) : null}
                {partial ? (
                  <PartialReview
                    record={record}
                    value={part}
                    set={setPart}
                    shareQuote={shareQuote}
                  />
                ) : null}
                {partial &&
                !shareQuote &&
                record.check?.quote &&
                workspaceEvidence(record).length === 1 ? (
                  <p className="text-xs text-muted-foreground">{gt`To cite this excerpt, allow the bot handling the correction to see it.`}</p>
                ) : null}
                {!cancelling ? (
                  <Field
                    label={
                      partial
                        ? gt`Why this part is supported`
                        : approving
                          ? gt`Record your decision`
                          : gt`What should the bot correct?`
                    }
                    value={note}
                    onChange={setNote}
                    rows={3}
                  />
                ) : null}
                {selection.action === "return" || partial ? (
                  <>
                    <FileButton
                      label={gt`Attach evidence for this stage only`}
                      onPick={(picks) => setFiles([...files, ...picks])}
                    />
                    {files.map((item) => (
                      <FileLine
                        key={item.key}
                        name={item.file.name}
                        invalid={!validPick(item)}
                        onRemove={() => setFiles(files.filter((f) => f.key !== item.key))}
                      />
                    ))}
                    {duplicate ? (
                      <p className="text-xs text-destructive">{gt`Use a new name for each correction so the original evidence stays identifiable.`}</p>
                    ) : null}
                  </>
                ) : null}
              </>
            )}
          </div>
        ) : null}
        {record.history.length ? (
          <div>
            <h4 className="text-xs font-medium text-muted-foreground">{gt`Case history`}</h4>
            <div className="divide-y">
              {record.history.map((event) => (
                <details key={event.taskId} className="space-y-2 py-2">
                  <summary className="cursor-pointer wrap-anywhere">
                    <bdi>{record.stages[event.stage]!.name}</bdi> ·{" "}
                    {event.decision === "passed"
                      ? gt`Completed by bot`
                      : event.decision === "approved"
                        ? gt`Approved`
                        : event.decision === "partial"
                          ? gt`Accepted in part`
                          : gt`Sent back`}
                  </summary>
                  <p className="text-xs text-muted-foreground">
                    <bdi>{record.stages[event.stage]!.agentName}</bdi> ·{" "}
                    {new Date(event.at).toLocaleString()}
                  </p>
                  {event.reports?.map((report) => (
                    <details key={report.taskId}>
                      <summary className="cursor-pointer">
                        {report.name} · {gt`Independent result`}
                      </summary>
                      <Output text={report.text} />
                    </details>
                  ))}
                  <StageDetails stage={record.stages[event.stage]!} />
                  {event.files.length ? (
                    <p className="text-xs">
                      {gt`Case files`} · {event.files.map((i) => record.files[i]?.name).join(", ")}
                    </p>
                  ) : null}
                  <Output text={event.result} />
                  {event.original && (
                    <details className="space-y-1 text-xs">
                      <summary className="cursor-pointer">{gt`Original task output`}</summary>
                      <Output text={event.original} />
                    </details>
                  )}
                  {event.ownerReview && <ReviewFindings review={event.ownerReview} />}
                  {event.check?.quote ? (
                    <>
                      <CheckQuote check={event.check} />
                      <p className="text-xs text-muted-foreground">
                        {event.sharedQuote
                          ? gt`Sharing approved for the next task`
                          : gt`Kept in case history only`}
                      </p>
                    </>
                  ) : null}
                  {event.partial ? (
                    <div className="space-y-1 border-s ps-3">
                      <p className="text-xs font-medium text-muted-foreground">{gt`Accepted in part`}</p>
                      <Output text={event.partial.accepted} />
                      {event.partial.sources.map((ref) => (
                        <p key={ref.key} className="text-xs wrap-anywhere">
                          <bdi>{evidenceLabel(record, ref.key)}</bdi> · <bdi>{ref.location}</bdi>
                        </p>
                      ))}
                      <p className="text-xs font-medium text-muted-foreground">{gt`Still open`}</p>
                      <Output text={event.partial.remaining} />
                    </div>
                  ) : null}
                  {event.note ? (
                    <p className="whitespace-pre-wrap wrap-anywhere">
                      {gt`Your decision`} · {event.note}
                    </p>
                  ) : null}
                  <Button variant="outline" size="sm" onClick={() => open(event.taskId)}>
                    {gt`Open task`}
                    <ArrowUpRightIcon />
                  </Button>
                </details>
              ))}
            </div>
          </div>
        ) : null}
        {active && next ? (
          <details className="text-sm" data-case-upcoming="">
            <summary className="cursor-pointer">
              {gt`Upcoming stages`} · {record.count - record.current - 1}
            </summary>
            <ol className="mt-1 divide-y">
              {record.stages.slice(record.current + 1).map((s, i) => (
                <li className="py-2" key={`${record.id}:${s.agentId}:${record.current + i + 1}`}>
                  <p className="wrap-anywhere">
                    {record.current + i + 2}. <bdi>{s.name}</bdi> · <bdi>{s.agentName}</bdi>
                  </p>
                  <StageDetails stage={s} />
                  <p className="text-xs text-muted-foreground">
                    {gt`Case files`} ·{" "}
                    {s.files.map((j) => record.files[j]?.name).join(", ") || gt`None`}
                  </p>
                </li>
              ))}
            </ol>
          </details>
        ) : null}
      </DialogPanel>
      {caseReview ? (
        <CaseProgress
          record={record}
          roster={roster}
          status={stale ? gt`Review updated inputs` : label(record.phase)}
        />
      ) : null}
      <DialogFooter className="sm:flex-wrap">
        {selection ? (
          <>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => setSelection(null)}
            >{gt`Back`}</Button>
            <Button
              disabled={
                !canWrite ||
                busy ||
                changed ||
                invalidPart ||
                duplicate ||
                files.some((p) => !validPick(p)) ||
                (!cancelling && !note.trim())
              }
              onClick={() =>
                decide(selection.action, note.trim(), files, partial ? part : undefined, shareQuote)
              }
            >
              {cancelling
                ? interrupted
                  ? gt`Close case`
                  : gt`Stop handoffs`
                : approving
                  ? next
                    ? gt`Approve and continue`
                    : gt`Approve and finish`
                  : partial
                    ? gt`Record and send back`
                    : gt`Send for revision`}
            </Button>
          </>
        ) : (
          <>
            {(active || interrupted) && canWrite ? (
              <Button variant="ghost" size="sm" onClick={() => choose("cancel")}>
                {interrupted ? gt`Close case` : gt`Stop handoffs`}
              </Button>
            ) : null}
            {record.phase === "review" && canWrite && !stale ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => choose("return")}
                >{gt`Return to bot`}</Button>
                {record.pending?.result.trim() && workspaceEvidence(record).length ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => choose("partial")}
                  >{gt`Accept part`}</Button>
                ) : null}
                {record.pending?.canApprove && !blocked ? (
                  <Button size="sm" onClick={() => choose("approve")}>
                    {gt`Review decision`}
                    <ChevronRightIcon />
                  </Button>
                ) : null}
              </>
            ) : (
              <Button variant="outline" size="sm" onClick={back}>{gt`Back`}</Button>
            )}
          </>
        )}
      </DialogFooter>
    </>
  );
}
