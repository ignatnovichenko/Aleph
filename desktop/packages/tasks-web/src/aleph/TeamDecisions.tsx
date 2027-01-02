import { TeamSpending } from "./TeamUsage.tsx";
import { useEffect, useRef, useState } from "react";
import { useGT } from "gt-react";
import { ArrowUpRightIcon, CheckIcon, RotateCwIcon } from "lucide-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  BOTS_RPC_METHODS,
  type AnswerTeamResult,
  type LeadScope,
  type TaskId,
  type TaskAgentId,
  type TeamDecisionList,
  type TeamQuestion,
} from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";
import { Member, type Specialists } from "./DirectionTeam.tsx";
import type { RunReview } from "./directionState.ts";

interface Props {
  environmentId: EnvironmentId;
  scope: LeadScope;
  review: RunReview;
  specialists: Specialists;
  onOpen: (taskId: TaskId) => void;
  reloadDirection: () => void;
}

function identicalQuestions(questions: readonly TeamQuestion[]) {
  const groups = new Map<string, TeamQuestion[]>();
  for (const q of questions) {
    const group = groups.get(q.question);
    if (group) group.push(q);
    else groups.set(q.question, [q]);
  }
  return [...groups.values()];
}

// A changed status is a reason to refresh. Never subscribe to the transcript
// or reload other workers' result bodies on each streaming token.
export function TeamDecisions({
  environmentId,
  scope,
  review,
  specialists,
  onOpen,
  reloadDirection,
}: Props) {
  const gt = useGT();
  const access = useTasksWebAccess(environmentId);
  const canRead =
    useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.teamDecisions) &&
    access.canReadAgents &&
    access.canReadTasks &&
    !review.stale;
  const canWrite =
    useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.answerTeam) &&
    access.canMutateAgents &&
    !review.run.queuePausedAt;
  const [snapshot, setSnapshot] = useState<{ key: string; data: TeamDecisionList } | null>(null);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);
  const [selection, setSelection] = useState<TeamQuestion[]>([]);
  const [answer, setAnswer] = useState("");
  const [posting, setPosting] = useState(false);
  const [receipt, setReceipt] = useState<AnswerTeamResult>();
  const [uncertain, setUncertain] = useState(false);
  const busy = useRef(false);
  const teamRun = review.run.id;
  const key = JSON.stringify([
    teamRun,
    reload,
    review.run.phase,
    review.run.tokenBudget,
    review.run.budgetHold,
    review.rows.map(({ task }) => [
      task?.id,
      task?.updatedAt,
      task?.latestRunStatus,
      task?.assigneeAgentRunId,
    ]),
  ]);
  useEffect(() => {
    if (!canRead) return;
    let disposed = false;
    setError(false);
    void readTasksWebClient(environmentId)
      .bots.teamDecisions({ ...scope, teamRun })
      .then((data) => {
        if (!disposed) setSnapshot({ data, key });
      })
      .catch(() => {
        if (!disposed) setError(true);
      });
    return () => {
      disposed = true;
    };
  }, [canRead, scope, environmentId, teamRun, key]);
  if (!canRead) return null;
  const questions = snapshot?.data.questions ?? [];
  const history = snapshot?.data.answers ?? [];
  const ready = !error && snapshot?.key === key;
  const matches = (a: TeamQuestion, b: TeamQuestion) =>
    a.runId === b.runId &&
    a.updatedAt === b.updatedAt &&
    a.agentId === b.agentId &&
    a.taskId === b.taskId &&
    a.question === b.question;
  const changed = selection.some((q) => !questions.some((latest) => matches(latest, q)));
  const selected = (q: TeamQuestion) => selection.some((s) => matches(s, q));
  const ok =
    ready &&
    canWrite &&
    !changed &&
    !!selection.length &&
    !!answer.trim() &&
    !answer.trimStart().startsWith("/") &&
    !posting;
  const find = (id: TaskId) => review.rows.find((r) => r.entry.taskId === id);
  const name = (id: TaskAgentId) => specialists.names.get(id) ?? id.slice(-6);
  const submit = async () => {
    if (!ok || busy.current) return;
    busy.current = true;
    setPosting(true);
    setReceipt(undefined);
    setUncertain(false);
    try {
      const result = await readTasksWebClient(environmentId).bots.answerTeam({
        ...scope,
        teamRun,
        answer: answer.trim(),
        recipients: selection,
      });
      setReceipt(result);
      if (result.every((r) => r.status === "sent")) setAnswer("");
    } catch {
      setUncertain(true);
    } finally {
      busy.current = false;
      setSelection([]);
      setPosting(false);
      setReload((n) => n + 1);
    }
  };
  const spending = (
    <TeamSpending
      usage={snapshot?.data.usage}
      environmentId={environmentId}
      scope={scope}
      run={review.run}
      reload={() => setReload((n) => n + 1)}
      reloadDirection={reloadDirection}
    />
  );
  if (
    !review.decisions &&
    !questions.length &&
    !history.length &&
    !receipt &&
    !uncertain &&
    !posting &&
    !answer &&
    !error
  )
    return spending;
  return (
    <section className="space-y-2 border-y border-border/60 py-3">
      {spending}
      {!!review.decisions && (
        <div className="flex items-center justify-between gap-2">
          <h4 className="font-medium">{gt`Your decision`}</h4>
          <Button
            size="sm"
            variant="ghost"
            disabled={posting}
            onClick={() => setReload((n) => n + 1)}
          >
            <RotateCwIcon />
            {gt`Refresh questions`}
          </Button>
        </div>
      )}
      {error ? (
        <div role="alert" className="flex flex-wrap gap-2 text-destructive">
          {gt`Questions could not be refreshed. You can still open each task.`}
          <Button
            size="sm"
            variant="outline"
            onClick={() => setReload((n) => n + 1)}
          >{gt`Try again`}</Button>
        </div>
      ) : !ready && review.decisions ? (
        <p role="status">{gt`Checking questions…`}</p>
      ) : null}
      {identicalQuestions(questions).map((group) => (
        <div key={group[0]!.runId} className="space-y-2">
          <p className="whitespace-pre-wrap wrap-anywhere" dir="auto">
            {group[0]!.question.startsWith("@lead ") && (
              <span className="mb-1 block text-xs text-muted-foreground">{gt`Factual question for the lead. You can answer it directly.`}</span>
            )}
            {group[0]!.question.replace(/^@lead /, "")}
          </p>
          {group.map((q) => (
            <div key={q.runId} className="flex items-start gap-1">
              <label className="flex min-w-0 flex-1 items-start gap-2 py-1">
                {canWrite && (
                  <input
                    type="checkbox"
                    className="mt-1 accent-foreground"
                    checked={selected(q)}
                    disabled={!ready || posting}
                    onChange={() =>
                      setSelection((old) =>
                        old.some((item) => matches(item, q))
                          ? old.filter((item) => !matches(item, q))
                          : [...old.filter((item) => item.taskId !== q.taskId), q],
                      )
                    }
                  />
                )}
                <span className="min-w-0">
                  <Member specialists={specialists} id={q.agentId} />
                  <span className="block text-xs wrap-anywhere text-muted-foreground" dir="auto">
                    {find(q.taskId)?.entry.instruction}
                  </span>
                </span>
              </label>
              <Button size="sm" variant="ghost" onClick={() => onOpen(q.taskId)}>
                {gt`Open task`}
                <ArrowUpRightIcon />
              </Button>
            </div>
          ))}
        </div>
      ))}
      {ready && questions.length < review.decisions && (
        <p className="text-xs text-muted-foreground">
          {gt`Open the other tasks directly. Permissions, live chats and remote runs require individual attention.`}
        </p>
      )}
      {canWrite && (questions.length > 0 || selection.length > 0 || !!answer) && (
        <div className="space-y-2">
          {changed && (
            <div role="alert" className="flex flex-wrap items-center gap-2 text-xs">
              {gt`A selected question changed. Choose the recipients again.`}
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setSelection([])}
              >{gt`Clear selection`}</Button>
            </div>
          )}
          <label className="block space-y-1">
            <span className="text-xs text-muted-foreground">{gt`Only selected specialists receive this answer. App permissions stay unchanged.`}</span>
            <Textarea
              value={answer}
              maxLength={1600}
              disabled={posting}
              rows={2}
              placeholder={gt`What should the team do in this case?`}
              dir="auto"
              onChange={(event) => setAnswer(event.target.value)}
            />
          </label>
          {answer.trimStart().startsWith("/") && (
            <p
              role="alert"
              className="text-xs text-destructive"
            >{gt`Write an answer without a slash command.`}</p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p dir="auto" className="min-w-0 flex-1 text-xs wrap-anywhere text-muted-foreground">
              {selection.map((q) => name(q.agentId)).join(", ")}
            </p>
            <Button size="sm" onClick={() => void submit()} disabled={!ok}>
              {posting ? gt`Sending…` : gt`Reply and continue`}
              {selection.length ? " · " + selection.length : null}
            </Button>
          </div>
        </div>
      )}
      {uncertain && (
        <p
          role="alert"
          className="text-destructive"
        >{gt`Delivery is uncertain. Check the original chats before sending anything else.`}</p>
      )}
      {receipt?.length ? (
        <ul role="status" className="space-y-1 text-xs">
          {receipt.map((r) => (
            <li key={r.taskId} className="flex items-center gap-1.5">
              {r.status === "sent" ? <CheckIcon className="size-3" /> : null}
              <bdi>{name(find(r.taskId)?.entry.agentId ?? scope.agentId)}</bdi>
              {r.status === "sent"
                ? gt`Work resumed`
                : r.status === "changed"
                  ? gt`Not sent. Reopen this task to review the change.`
                  : gt`Check delivery in the task chat before replying again.`}
            </li>
          ))}
        </ul>
      ) : null}
      {history.length > 0 && (
        <details className="pt-1 text-xs">
          <summary className="cursor-pointer text-muted-foreground">
            {gt`Previous decisions`} · {new Set(history.map((h) => h.batch)).size}
          </summary>
          <ul className="divide-y divide-border/60">
            {history.map((h) => (
              <li key={h.runId} className="space-y-1 py-2">
                <button
                  type="button"
                  className="flex w-full flex-wrap items-center gap-2 text-start hover:underline"
                  onClick={() => onOpen(h.taskId)}
                >
                  <bdi className="font-medium">{name(h.agentId)}</bdi>
                  <time className="text-muted-foreground" dateTime={h.answeredAt}>
                    {new Date(h.answeredAt).toLocaleString()}
                  </time>
                  <ArrowUpRightIcon className="size-3" />
                </button>
                <p className="whitespace-pre-wrap wrap-anywhere text-muted-foreground" dir="auto">
                  {h.batch.startsWith("revision:") && (
                    <span className="block font-medium">{gt`Requested changes to the result`}</span>
                  )}
                  {h.question.replace(/^@lead /, "")}
                </p>
                <p className="whitespace-pre-wrap wrap-anywhere" dir="auto">
                  {h.batch.startsWith("lead-note:") && (
                    <span className="mb-1 block text-xs text-muted-foreground">{gt`The lead shared a fact you approved`}</span>
                  )}
                  {h.answer}
                </p>
                <p className="text-muted-foreground">
                  {!h.delivered
                    ? gt`Check delivery in the task chat before replying again.`
                    : h.status === "completed"
                      ? gt`The follow-up finished. Check the task for its outcome.`
                      : h.status === "running"
                        ? gt`Work resumed`
                        : gt`Open the task to check progress.`}
                </p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
