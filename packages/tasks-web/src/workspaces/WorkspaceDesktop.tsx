import { useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { MonitorIcon, ArrowUpRightIcon } from "lucide-react";
import {
  BOTS_RPC_METHODS,
  type Bot,
  type WorkspaceCase,
  type WorkspaceCheck,
  type WorkspaceCheckReply,
  type WorkspaceCheckRequest,
} from "@t3tools/tasks-contracts/v1";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { openDesktopControl } from "../../../../apps/web/src/lib/alephDesktop.ts";
import { usePrimaryEnvironmentId } from "../../../../apps/web/src/state/environments.ts";
import { useEnvironmentScope } from "../../../../apps/web/src/state/session.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";
import { readTasksWebClient } from "../environmentApi.ts";
import type { TasksWebProject } from "../ui/shared.ts";
import { Choice, Field } from "./Fields.tsx";

export function CheckQuote({ check }: { readonly check: WorkspaceCheck }) {
  const gt = useGT();
  if (!check.quote) return null;
  return (
    <div className="space-y-1 border-s-2 ps-3">
      <p className="text-xs text-muted-foreground">
        {gt`Excerpt from app check`} · <bdi>{check.agentName}</bdi> ·{" "}
        {new Date(check.at).toLocaleString()}
      </p>
      <blockquote className="whitespace-pre-wrap wrap-anywhere" dir="auto">
        {check.quote.text}
      </blockquote>
    </div>
  );
}

export function WorkspaceDesktop({
  project,
  record,
  bots,
  busy,
  close,
  refresh,
}: {
  readonly project: TasksWebProject;
  readonly record: WorkspaceCase;
  readonly bots: readonly Bot[];
  readonly busy: boolean;
  readonly close: () => void;
  readonly refresh: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { environmentId, id: projectId } = project;
  const primary = usePrimaryEnvironmentId();
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const desk = useExperimentalFeatureRpcPermission(
    environmentId,
    "upcomputer.computer-use.v1.desktopDecide",
  );
  const permitted = useExperimentalFeatureRpcPermission(
    environmentId,
    BOTS_RPC_METHODS.workspaceCheck,
  );
  const [expanded, setExpanded] = useState(false);
  const [selected, select] = useState<string | null>(null);
  const [request, setRequest] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [reply, setReply] = useState<WorkspaceCheckReply["preview"]>();
  const [excerpt, setExcerpt] = useState("");
  const [removing, setRemoving] = useState(false);
  const portalActive = useRef(false);
  const lock = useRef(false);
  useEffect(() => {
    portalActive.current = true;
    return () => {
      portalActive.current = false;
    };
  }, []);
  if (!operate || !permitted || !desk || environmentId !== primary) return null;
  const { check } = record;
  const stage = record.stages[record.current]!;
  const choices = bots.flatMap((b) => {
    const { agent, threadId } = b;
    if (b.projectId !== projectId || !agent.enabled || agent.archivedAt || agent.runOn != null)
      return [];
    const stageBot = agent.id === stage.agentId && stage.agentUpdatedAt === agent.updatedAt;
    if (!stageBot && !b.lead?.selected) return [];
    const target = {
      agentId: agent.id,
      agentUpdatedAt: agent.updatedAt,
      threadId,
      ...(!stageBot && b.lead?.selected ? { leadRevision: b.lead.revision } : {}),
    };
    const role = stageBot ? gt`Stage bot` : gt`Lead bot`;
    return [{ id: JSON.stringify(target), name: agent.name + " · " + role, target }];
  });
  const matching = choices.find((c) => c.target.threadId === check?.threadId);
  if (!check && !choices.length) return null;
  const chosen = choices.find((c) => c.id === selected);
  const blocked = busy || pending;
  const title = gt`Check in an app`;
  const send = async (command: WorkspaceCheckRequest["command"]): Promise<void> => {
    if (lock.current || !portalActive.current || busy) return;
    lock.current = true;
    setPending(true);
    setError("");
    try {
      const response = await readTasksWebClient(environmentId).bots.workspaceCheck({
        projectId,
        id: record.id,
        revision: record.revision,
        taskId: record.taskId,
        command,
      });
      if (!portalActive.current) return;
      if (command.kind === "prepare") {
        // Only the owner's typed question leaves here. The native form
        // remains editable, including its access mode and target window.
        const { target } = command;
        openDesktopControl({
          environmentId,
          threadId: target.threadId,
          mode: "guide",
          request: [
            request.trim(),
            gt`Give the exact value and where you found it. If you cannot verify it, say what is missing.`,
          ].join("\n"),
          onSent: (requestId) => {
            void send({ kind: "bind", target, requestId });
          },
        });
      } else if (command.kind === "preview") {
        setReply(response.preview);
        setExcerpt("");
      } else refresh();
    } catch (cause) {
      if (!portalActive.current) return;
      const code = typeof cause === "object" && cause && "code" in cause ? cause.code : null;
      setError(
        command.kind === "bind"
          ? gt`Check sent. The link could not be confirmed. Review the chat before trying again.`
          : code === "workspace_check_chat"
            ? gt`Choose an idle local chat in this project with desktop access.`
            : code === "workspace_check_pending"
              ? gt`No final answer yet. Check the original chat for progress or approvals.`
              : code === "workspace_check_unavailable"
                ? gt`There is no single completed reply to this request. Review the original chat.`
                : code === "workspace_changed"
                  ? gt`The workspace, bot or case changed. Review the current version.`
                  : gt`Could not confirm the change. Check the library and case history before trying again.`,
      );
      if (command.kind === "preview" || command.kind === "attach") {
        setReply(undefined);
        setExcerpt("");
      }
      refresh();
    } finally {
      lock.current = false;
      if (portalActive.current) setPending(false);
    }
  };
  const quote = excerpt.trim();
  const valid = quote && reply?.text.includes(quote) && quote.length <= 4000;
  return (
    <div className="space-y-2">
      {check ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <MonitorIcon className="size-4" />
            <span className="wrap-anywhere">
              {title} · <bdi>{check.agentName}</bdi> · {new Date(check.at).toLocaleString()}
            </span>
            {matching ? (
              <Button
                size="xs"
                variant="ghost"
                disabled={blocked}
                onClick={() => {
                  close();
                  void navigate({
                    to: "/$environmentId/$threadId",
                    params: { environmentId, threadId: check.threadId },
                  });
                }}
              >
                {gt`Open chat`}
                <ArrowUpRightIcon />
              </Button>
            ) : null}
          </div>
          {!check.quote && !removing ? (
            reply ? (
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">{gt`Select a passage or paste an exact quote. Check it against the original before you use it.`}</p>
                <Textarea
                  readOnly
                  aria-label={gt`Reply to this check`}
                  rows={6}
                  value={reply.text}
                  className="max-h-60 resize-y"
                  onSelect={(event) => {
                    const { selectionStart, selectionEnd, value } = event.currentTarget;
                    if (selectionEnd > selectionStart)
                      setExcerpt(value.slice(selectionStart, selectionEnd));
                  }}
                />
                <Field label={gt`Excerpt for this case`} value={excerpt} onChange={setExcerpt} />
                {quote && !valid ? (
                  <p className="text-xs text-destructive">{gt`Use up to 4,000 consecutive characters from this reply.`}</p>
                ) : null}
                <p className="text-xs text-muted-foreground">{gt`Only this excerpt, the bot name and the check reference will stay with this result. Sharing with another task is a separate choice.`}</p>
                <div className="flex flex-wrap gap-1">
                  <Button
                    size="sm"
                    disabled={blocked || !valid}
                    onClick={() =>
                      void send({
                        kind: "attach",
                        requestId: check.requestId,
                        quote: { messageId: reply.messageId, text: quote },
                      })
                    }
                  >{gt`Attach excerpt`}</Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={blocked}
                    onClick={() => {
                      setExcerpt("");
                      setReply(undefined);
                    }}
                  >{gt`Close preview`}</Button>
                </div>
              </div>
            ) : (
              <Button
                size="sm"
                variant="outline"
                disabled={blocked}
                onClick={() => void send({ kind: "preview", requestId: check.requestId })}
              >{gt`View reply to this check`}</Button>
            )
          ) : null}
          {removing ? (
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">{gt`Remove the reference and any excerpt from this case? This leaves the chat and desktop session unchanged.`}</p>
              <Button
                size="sm"
                variant="outline"
                disabled={blocked}
                onClick={() => void send({ kind: "detach", requestId: check.requestId })}
              >{gt`Remove from case`}</Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={blocked}
                onClick={() => setRemoving(false)}
              >{gt`Keep`}</Button>
            </div>
          ) : !reply ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={blocked}
              onClick={() => setRemoving(true)}
            >{gt`Unlink check`}</Button>
          ) : null}
        </div>
      ) : (
        <>
          <Button
            size="sm"
            variant="outline"
            aria-expanded={expanded}
            disabled={blocked}
            onClick={() => setExpanded(!expanded)}
          >
            <MonitorIcon />
            {title}
          </Button>
          {expanded ? (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">{gt`Use a bot’s regular chat. Only your question goes into the desktop form. Case files and the stage result stay here.`}</p>
              <Choice
                label={gt`Choose a bot chat`}
                options={choices}
                value={selected}
                onChange={select}
              />
              <Field
                label={gt`What should the bot check?`}
                value={request}
                onChange={setRequest}
                placeholder={gt`Which date is in the selected row?`}
              />
              <p className="text-xs text-muted-foreground">{gt`Choose the app and confirm access next. Keep a question in the form to link its reply to this stage.`}</p>
              <Button
                size="sm"
                variant="outline"
                disabled={blocked || !chosen || !request.trim()}
                onClick={() => {
                  if (chosen) void send({ kind: "prepare", target: chosen.target });
                }}
              >{gt`Choose app and access`}</Button>
            </div>
          ) : null}
        </>
      )}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
