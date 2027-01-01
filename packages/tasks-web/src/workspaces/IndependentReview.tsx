import { useState } from "react";
import { useGT } from "gt-react";
import { BookOpenCheckIcon, ClipboardCopyIcon, FileSearchIcon, Undo2Icon } from "lucide-react";
import {
  workspaceResult,
  workspaceReviewSources,
  type WorkspaceCase,
  type ReviewPassage,
  type ReviewSource,
  type ReviewVerdict,
  type WorkspaceResultsRequest,
} from "@t3tools/tasks-contracts/v1";
import { reviewPassages } from "@t3tools/client-runtime/workspace-operations";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import type { TasksWebProject } from "../ui/shared.ts";
import { useProjectConnections } from "../bots/ConnectionDetails.tsx";
import { readTasksWebClient } from "../environmentApi.ts";
import { Check, Choice, Field, type Roster } from "./Fields.tsx";
import { OperationDialog, useOperation } from "./OperationDialog.tsx";
import {
  ManualFindings,
  Materials,
  Passages,
  sourceDraft,
  type SourceDraft,
} from "./ReviewMaterials.tsx";
import { ReviewFindings } from "./ReviewFindings.tsx";

type Props = {
  project: TasksWebProject;
  record: WorkspaceCase;
  roster: Roster;
  canWrite: boolean;
  refresh: () => void;
};
type Edit = number | "restore";
type DialogProps = Props & { close: () => void };
type Command = WorkspaceResultsRequest["command"];
type ReviewInput = Extract<Command, { kind: "prepare" }>;
const bound = ({ id, revision, taskId }: WorkspaceCase) => ({ id, revision, taskId });

export function IndependentReview(props: Props) {
  const gt = useGT();
  const { record, canWrite } = props;
  const [dialog, show] = useState<"check" | Edit | null>(null);
  const [notice, setNotice] = useState("");
  const raw = record.phase === "done" ? record.history.at(-1)?.result : record.pending?.result;
  const text = workspaceResult(record);
  const review = record.ownerReview;
  const active =
    canWrite &&
    !!text?.trim() &&
    (record.phase === "done" || (record.phase === "review" && !!record.pending?.canApprove));
  const close = () => show(null);
  if (!active && !review && !record.savedReviews?.length) return null;
  return (
    <section className="space-y-2">
      {review && <ReviewFindings review={review} revise={active ? (i) => show(i) : undefined} />}
      {record.savedReviews?.length ? (
        <details className="space-y-2 text-xs">
          <summary className="cursor-pointer text-muted-foreground">
            {gt`Earlier reviews`} · {record.savedReviews.length}
          </summary>
          {record.savedReviews.map((previous) => (
            <details
              key={previous.taskId + ":" + previous.at}
              className="space-y-2 rounded-lg border p-3"
            >
              <summary className="cursor-pointer">
                {record.stages[previous.stage]?.name} · {new Date(previous.at).toLocaleString()}
              </summary>
              {previous.review.text && (
                <p dir="auto" className="whitespace-pre-wrap wrap-anywhere">
                  {previous.review.text}
                </p>
              )}
              <ReviewFindings review={previous.review} />
            </details>
          ))}
        </details>
      ) : null}
      {review?.text && (
        <details className="space-y-1 text-xs">
          <summary className="cursor-pointer text-muted-foreground">
            {record.phase === "done" ? gt`Approved text` : gt`Original task output`}
          </summary>
          <p dir="auto" className="whitespace-pre-wrap wrap-anywhere">
            {raw}
          </p>
        </details>
      )}
      {active && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => show("check")}>
            <BookOpenCheckIcon />
            {review?.assessment ? gt`Check again` : gt`Check against sources`}
          </Button>
          {review?.text && (
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={(event) => {
                  const clipboard =
                    event.currentTarget.ownerDocument.defaultView?.navigator.clipboard;
                  if (!clipboard) return setNotice(gt`Could not copy the text.`);
                  void clipboard.writeText(review.text!).then(
                    () => setNotice(gt`Copied`),
                    () => setNotice(gt`Could not copy the text.`),
                  );
                }}
              >
                <ClipboardCopyIcon />
                {gt`Copy edited text`}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => show("restore")}>
                <Undo2Icon />
                {gt`Restore original`}
              </Button>
            </>
          )}
        </div>
      )}
      {notice && (
        <p role="status" className="text-xs text-muted-foreground">
          {notice}
        </p>
      )}
      {dialog === "check" ? (
        <CheckDialog {...props} close={close} />
      ) : dialog !== null ? (
        <PassageEdit {...props} edit={dialog} close={close} />
      ) : null}
    </section>
  );
}

function PassageEdit({
  project,
  record,
  edit,
  canWrite,
  refresh,
  close,
}: DialogProps & { edit: Edit }) {
  const gt = useGT();
  const [snapshot] = useState(record);
  const restore = edit === "restore";
  const item = restore ? null : snapshot.ownerReview?.assessment?.items[edit];
  const [next, setNext] = useState(item?.suggestion || item?.text || "");
  const { pending, error, send } = useOperation();
  const stale =
    !canWrite || snapshot.revision !== record.revision || snapshot.taskId !== record.taskId;
  const valid =
    restore ||
    (!!item && item.status !== "supported" && !!next.trim() && next.trim() !== item.text);
  const text = workspaceResult(snapshot) ?? "";
  const original =
    snapshot.phase === "done" ? snapshot.history.at(-1)?.result : snapshot.pending?.result;
  function save() {
    if (!valid || pending || stale) return;
    const command: Command = restore
      ? { kind: "restore", ...bound(snapshot) }
      : { kind: "revise", ...bound(snapshot), item: edit, next: next.trim() };
    void send(
      () =>
        readTasksWebClient(project.environmentId).bots.workspaceResults({
          projectId: project.id,
          command,
        }),
      () => {
        close();
        refresh();
      },
      gt`Could not edit this passage. Check the original result and protected text.`,
    );
  }
  return (
    <OperationDialog
      title={restore ? gt`Restore original` : gt`Edit passage`}
      subject={snapshot.name}
      close={close}
      pending={pending}
      error={stale ? gt`This case changed. Go back and review the current result.` : error}
      actions={
        <>
          <Button variant="outline" disabled={pending} onClick={close}>{gt`Cancel`}</Button>
          <Button disabled={!valid || stale || pending} onClick={save}>
            {restore ? gt`Restore original` : gt`Apply to copy`}
          </Button>
        </>
      }
    >
      {restore ? (
        <p className="text-xs text-muted-foreground">{gt`The edited copy and its checks will move to earlier reviews. The original result will be displayed again.`}</p>
      ) : (
        <Field
          rows={4}
          label={gt`Corrected passage`}
          limit={1600}
          value={next}
          onChange={setNext}
        />
      )}
      <div className="space-y-2 rounded-lg bg-muted/50 p-3 text-xs">
        <p className="font-medium">{gt`Result preview`}</p>
        {restore ? (
          <p className="max-h-64 overflow-auto whitespace-pre-wrap wrap-anywhere" dir="auto">
            {original}
          </p>
        ) : (
          item && (
            <p dir="auto" className="leading-relaxed whitespace-pre-wrap wrap-anywhere">
              {item.start > 220 ? "…" : ""}
              {text.slice(Math.max(0, item.start - 220), item.start)}
              <del className="bg-destructive/10 text-destructive">{item.text}</del>{" "}
              <ins className="bg-emerald-500/15 no-underline">{next.trim()}</ins>
              {text.slice(item.start + item.text.length, item.start + item.text.length + 220)}
              {text.length > item.start + item.text.length + 220 ? "…" : ""}
            </p>
          )
        )}
      </div>
      {!restore && (
        <p className="text-xs text-muted-foreground">{gt`Only the highlighted passage will change. It will be marked unverified until checked again. The original task and existing approvals stay unchanged.`}</p>
      )}
    </OperationDialog>
  );
}

type Authorization = { request: ReviewInput; ticket: string; model: string };
function CheckDialog({ project, record, roster, canWrite, refresh, close }: DialogProps) {
  const gt = useGT();
  const [snapshot] = useState(record);
  const text = workspaceResult(snapshot) ?? "";
  const previous =
    snapshot.ownerReview?.assessment ??
    (snapshot.phase === "done" ? snapshot.history.at(-1)?.ownerReview?.assessment : undefined);
  const [available, setAvailable] = useState<ReviewPassage[]>(
    () => previous?.items.map(({ start, text }) => ({ start, text })) ?? reviewPassages(text),
  );
  const [items, setItems] = useState<ReviewPassage[]>(available);
  const [sources, setSources] = useState<SourceDraft[]>(() => {
    const choices = workspaceReviewSources(snapshot);
    if (!previous) return [sourceDraft(choices.find((s) => s.text))];
    return previous.sources.map((s) => {
      const item = choices.find((c) => c.key === s.key && c.name === s.name);
      if (s.key === "manual") return { ...sourceDraft(), ...s };
      const base = sourceDraft(item);
      return { ...base, ...s, full: item?.file ? s.text : base.full };
    });
  });
  const [savedDraft, saveDraft] = useState<{
    items: ReviewPassage[];
    sources: ReviewSource[];
    verdicts: ReviewVerdict[];
  } | null>(null);
  const [consent, setConsent] = useState(false);
  const [authorization, authorize] = useState<Authorization | null>(null);
  const [findings, recordFindings] = useState<ReviewVerdict[] | null>(null);
  const { pending, error, setError, send } = useOperation();
  const client = readTasksWebClient(project.environmentId);
  const projectId = project.id;
  const submit = (command: Command) => client.bots.workspaceResults({ projectId, command });
  const connections = useProjectConnections(project);
  const candidates = Array.from(roster.values()).filter((bot) => {
    const account = connections.get(bot.agent.config.modelSelection.instanceId);
    return account?.driverKind === "codex" && account.enabled && account.installed;
  });
  const [choice, choose] = useState<string | null>(
    () =>
      candidates.find((b) => b.agent.id !== snapshot.stages[snapshot.current]?.agentId)?.agent.id ??
      candidates[0]?.agent.id ??
      null,
  );
  const agent = candidates.find((b) => b.agent.id === choice)?.agent;
  const stale =
    !canWrite ||
    snapshot.revision !== record.revision ||
    snapshot.taskId !== record.taskId ||
    (!!authorization && authorization.request.agentUpdatedAt !== agent?.updatedAt);
  const locked = pending || stale;
  const issue =
    items.length === 0 ||
    items.length > 12 ||
    items.reduce((sum, c) => sum + c.text.length, 0) > 12000
      ? gt`Select 1–12 passages with up to 12,000 characters in total.`
      : sources.reduce((sum, s) => sum + s.text.length, 0) > 24000
        ? gt`Use up to 24,000 characters across all source excerpts.`
        : sources.some(
              (s) =>
                !s.name.trim() ||
                !s.text.trim() ||
                (s.key !== "manual" && !s.full?.includes(s.text.trim())),
            )
          ? gt`Add a named source and exact text for every excerpt.`
          : "";
  const ready = !locked && !issue && (!choice || !!agent);
  const checked = sources.map((s) => ({ key: s.key, name: s.name.trim(), text: s.text.trim() }));
  const audit = { ...bound(snapshot), items, sources: checked };
  function next() {
    if (!ready) return;
    if (!agent) {
      recordFindings(
        items.map<ReviewVerdict>((item) => {
          const index = savedDraft?.items.findIndex(
            (p) => p.start === item.start && p.text === item.text,
          );
          const old = index !== undefined ? savedDraft?.verdicts[index] : undefined;
          if (!old)
            return { status: "unverified", source: 0, quote: "", reason: "", suggestion: "" };
          const earlier = savedDraft?.sources[old.source ?? 0];
          const origin = checked.findIndex(
            (s) =>
              !!earlier &&
              s.key === earlier.key &&
              s.name === earlier.name &&
              s.text === earlier.text,
          );
          return origin < 0 ? { ...old, source: 0, quote: "" } : { ...old, source: origin };
        }),
      );
      return;
    }
    const request: ReviewInput = {
      kind: "prepare",
      ...audit,
      agentId: agent.id,
      agentUpdatedAt: agent.updatedAt,
    };
    void send(
      () => submit(request),
      (data) => {
        if (data.ticket && data.model)
          authorize({ request, ticket: data.ticket, model: data.model });
      },
      gt`Could not prepare this check. Review the sources, case and Codex connection.`,
    );
  }
  const manualValid = findings?.every(
    (f) =>
      f.status === "unverified" ||
      (!!f.quote.trim() &&
        !!f.reason.trim() &&
        f.source !== null &&
        checked[f.source]?.text.includes(f.quote.trim())),
  );
  function done() {
    close();
    refresh();
  }
  function save() {
    if (!ready) return;
    if (authorization && consent) {
      const current = authorization;
      setConsent(false);
      void send(
        () =>
          submit({ ...current.request, kind: "verify", ticket: current.ticket, confirmed: true }),
        done,
        gt`The check could not be saved. Check the case history before starting a new request. An attempted call may have used your allowance.`,
      );
    } else if (findings && manualValid) {
      void send(
        () => submit({ ...audit, kind: "record", verdicts: findings }),
        done,
        gt`Could not save your review. Check the case and the exact quotations.`,
      );
    }
  }
  function back() {
    if (!authorization && !findings) return close();
    if (findings) saveDraft({ items, sources: checked, verdicts: findings });
    authorize(null);
    recordFindings(null);
    setConsent(false);
    setError("");
  }
  return (
    <OperationDialog
      title={
        authorization
          ? gt`Confirm independent check`
          : findings
            ? gt`Record your review`
            : gt`Check against sources`
      }
      subject={snapshot.name + " · " + snapshot.stages[snapshot.current]?.name}
      step={authorization ? "confirm" : findings ? "manual" : "select"}
      close={close}
      pending={pending}
      error={stale ? gt`This case changed. Go back and review the current result.` : error}
      actions={
        <>
          <Button disabled={pending} variant="outline" onClick={back}>
            {authorization || findings ? gt`Back` : gt`Cancel`}
          </Button>
          {authorization || findings ? (
            <Button
              onClick={save}
              disabled={!ready || (authorization ? !consent || !!error : !manualValid)}
            >
              {authorization
                ? pending
                  ? gt`Checking…`
                  : gt`Run one Codex check`
                : gt`Save review`}
            </Button>
          ) : (
            <Button disabled={!ready} onClick={next}>
              <FileSearchIcon />
              {choice ? gt`Review what will be sent` : gt`Review manually`}
            </Button>
          )}
        </>
      }
    >
      {authorization ? (
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">{gt`Only the numbered passages and source excerpts below go to Codex. This separate session has no tools, chat history or file access. Review the text for private information before sending.`}</p>
          <p className="text-xs font-medium wrap-anywhere">
            <bdi>{authorization.model}</bdi> · <bdi>{agent?.config.modelSelection.instanceId}</bdi>
          </p>
          {[
            { label: gt`Passages to check`, rows: authorization.request.items },
            { label: gt`Source excerpts`, rows: authorization.request.sources },
          ].map((section) => (
            <div className="space-y-1" key={section.label}>
              <h3 className="text-xs font-medium">{section.label}</h3>
              <ol className="max-h-52 divide-y overflow-y-auto rounded-lg border px-3 text-xs">
                {section.rows.map((row, i) => (
                  <li
                    className="py-2 whitespace-pre-wrap wrap-anywhere"
                    key={
                      "start" in row
                        ? row.start
                        : row.key + ":" + row.name + ":" + row.text.slice(0, 80)
                    }
                  >
                    {i + 1}. <bdi>{row.text}</bdi>
                  </li>
                ))}
              </ol>
            </div>
          ))}
          <Check
            label={gt`I approve one model call. It may use my subscription or incur a charge.`}
            value={consent}
            onChange={setConsent}
          />
        </div>
      ) : findings ? (
        <fieldset disabled={pending} className="min-w-0 space-y-3">
          <p className="text-xs text-muted-foreground">{gt`For each finding, quote the selected source and explain your decision. Manual checks do not use a model.`}</p>
          <ManualFindings
            items={items}
            sources={checked}
            verdicts={findings}
            set={recordFindings}
          />
        </fieldset>
      ) : (
        <fieldset disabled={pending} className="min-w-0 space-y-3">
          {previous && (
            <p className="text-xs text-muted-foreground">{gt`The previous passages and excerpts are selected. Review them before starting a new check. The earlier findings will stay in history.`}</p>
          )}
          <Passages
            text={text}
            items={items}
            set={setItems}
            available={available}
            setAvailable={setAvailable}
          />
          <Materials
            record={snapshot}
            sources={sources}
            set={setSources}
            load={(key, loaded) => {
              void send(
                () => submit({ kind: "file", ...bound(snapshot), key }),
                (result) => {
                  if (result.source) loaded(result.source.text);
                },
                gt`Cannot read this file. Paste a named excerpt or choose a different source.`,
              );
            }}
          />
          <div className="space-y-2 border-t pt-3">
            <p className="font-medium">{gt`How to check`}</p>
            <Choice
              label={gt`How to check`}
              value={choice ?? "manual"}
              options={[
                ...candidates.map((b) => ({
                  id: b.agent.id,
                  name: "Codex · " + b.agent.config.modelSelection.model + " · " + b.agent.name,
                })),
                { id: "manual", name: gt`Manual check, no model call` },
              ]}
              onChange={(id) => choose(id === "manual" ? null : id)}
            />
            <p className="text-xs leading-relaxed text-muted-foreground">
              {!candidates.length
                ? gt`No local Codex bot is available. You can still record your own findings.`
                : choice
                  ? gt`Uses only the selected bot’s model and connection. A separate confirmation is required before any model call.`
                  : gt`The source excerpts and findings stay with this case. No agent will receive them.`}
            </p>
          </div>
          {issue && (
            <p className="text-xs text-muted-foreground" role="status">
              {issue}
            </p>
          )}
        </fieldset>
      )}
    </OperationDialog>
  );
}
