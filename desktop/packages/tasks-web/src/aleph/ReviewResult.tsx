import { useState, useRef } from "react";
import { useGT } from "gt-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  BOTS_RPC_METHODS,
  type DirectionRun,
  type DirectionTask,
  type LeadScope,
  type TaskAgentRunId,
  type ReviewTeamOutcome,
} from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";

export function ReviewResult({
  result,
  parts,
  run,
  task,
  environmentId,
  scope,
  reload,
}: {
  parts: readonly DirectionTask[];
  result: { text: string; runId: TaskAgentRunId; remote: boolean };
  run: DirectionRun;
  task: DirectionTask;
  environmentId: EnvironmentId;
  scope: LeadScope;
  reload: () => void;
}) {
  const gt = useGT();
  const access = useTasksWebAccess(environmentId);
  const allow =
    useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.reviewResult) &&
    access.canMutateAgents &&
    access.canMutateTasks &&
    !run.queuePausedAt;
  const [whole, setWhole] = useState(false);
  const [includeParts, setIncludeParts] = useState(true);
  const [mode, setMode] = useState<"accept" | "revise" | null>(null);
  const [excerpt, setExcerpt] = useState("");
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [outcome, setOutcome] = useState<ReviewTeamOutcome | "error">();
  const source = useRef<HTMLParagraphElement>(null);
  const busy = useRef(false);
  const select = () => {
    if (sending || mode !== "revise") return;
    const selection = window.getSelection();
    if (
      !selection ||
      !source.current ||
      !source.current.contains(selection.anchorNode) ||
      !source.current.contains(selection.focusNode)
    )
      return;
    const piece = selection.toString().trim();
    if (piece && result.text.includes(piece)) setExcerpt(piece);
  };
  const submit = async () => {
    if (!allow || busy.current || outcome || !mode) return;
    busy.current = true;
    setSending(true);
    try {
      const answer = await readTasksWebClient(environmentId).bots.reviewResult({
        ...scope,
        taskId: task.id,
        runId: result.runId,
        updatedAt: task.updatedAt,
        teamRun: run.id,
        action: mode,
        ...(mode === "accept" && includeParts && parts.length
          ? { completeParts: parts.map((t) => t.id) }
          : {}),
        ...(mode === "revise" ? { note: note.trim(), ...(excerpt ? { excerpt } : {}) } : {}),
      });
      setOutcome(answer);
      if (answer !== "unknown") reload();
    } catch {
      setOutcome("error");
    } finally {
      busy.current = false;
      setSending(false);
    }
  };
  const accepted =
    run.accepted?.runId === result.runId &&
    run.accepted.taskId === task.id &&
    run.accepted.version === task.updatedAt;
  const longer = result.text.length > 900;
  return (
    <div className="space-y-2">
      {mode === "revise" && (
        <p className="text-xs text-muted-foreground">{gt`Select a passage in the result to attach it, or comment on the whole result.`}</p>
      )}
      <p
        ref={source}
        onMouseUp={select}
        onTouchEnd={select}
        onKeyUp={select}
        tabIndex={mode === "revise" ? 0 : undefined}
        className="max-h-72 overflow-auto whitespace-pre-wrap select-text wrap-anywhere"
        dir="auto"
      >
        {longer && !whole ? result.text.slice(0, 900) + "…" : result.text}
      </p>
      {longer && !mode && (
        <Button size="sm" variant="ghost" onClick={() => setWhole((v) => !v)}>
          {whole ? gt`Collapse` : gt`Read full result`}
        </Button>
      )}
      {(accepted && (!allow || !parts.length || (!mode && !outcome))) || outcome === "accepted" ? (
        <>
          <p className="text-xs font-medium">{gt`Result accepted. No external delivery.`}</p>
          {allow && parts.length > 0 && !outcome && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setMode("accept");
                setIncludeParts(true);
              }}
            >{gt`Review remaining handoffs`}</Button>
          )}
        </>
      ) : outcome ? (
        <p role="status">
          {outcome === "revising"
            ? gt`The coordinator received your feedback. Other specialists were not restarted.`
            : outcome === "unknown"
              ? gt`Check the coordinator chat before sending feedback again.`
              : gt`Open the task to check the latest result and delivery status.`}
        </p>
      ) : (
        allow &&
        (!mode ? (
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setWhole(true);
                setMode("accept");
              }}
            >{gt`Accept result`}</Button>
            {!result.remote && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setWhole(true);
                  setMode("revise");
                }}
              >{gt`Request changes`}</Button>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            {mode === "accept" ? (
              <>
                {!accepted && (
                  <p className="text-xs">{gt`Mark this result as done? Nothing will be sent outside the project.`}</p>
                )}
                {parts.length > 0 && (
                  <div className="space-y-1">
                    <label className="flex items-start gap-2 text-xs">
                      {!accepted && (
                        <input
                          type="checkbox"
                          checked={includeParts}
                          disabled={sending}
                          onChange={(e) => setIncludeParts(e.currentTarget.checked)}
                        />
                      )}
                      {gt`Mark the included specialist tasks as done`}
                    </label>
                    <ul className="list-disc space-y-0.5 ps-5 text-xs text-muted-foreground">
                      {parts.map((t) => (
                        <li className="wrap-anywhere" dir="auto" key={t.id}>
                          {t.title}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            ) : (
              <>
                {excerpt && (
                  <blockquote className="space-y-1 border-s-2 ps-2 text-xs">
                    <p className="line-clamp-4 wrap-anywhere">{excerpt}</p>
                    {excerpt.length > 1200 && (
                      <p role="alert">{gt`Select a shorter passage, up to 1,200 characters.`}</p>
                    )}
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={sending}
                      onClick={() => setExcerpt("")}
                    >{gt`Remove quote`}</Button>
                  </blockquote>
                )}
                <Textarea
                  rows={2}
                  maxLength={1600}
                  value={note}
                  aria-label={gt`Feedback for the coordinator`}
                  placeholder={gt`What should change? Only the coordinator will resume.`}
                  disabled={sending}
                  onChange={(event) => setNote(event.target.value)}
                />
              </>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={
                  sending ||
                  (mode === "revise" &&
                    (!note.trim() || note.trim().startsWith("/") || excerpt.length > 1200))
                }
                onClick={() => void submit()}
              >
                {mode === "accept" ? gt`Mark as done` : gt`Send feedback`}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={sending}
                onClick={() => setMode(null)}
              >{gt`Cancel`}</Button>
            </div>
          </div>
        ))
      )}
    </div>
  );
}
