import { useState, useRef, useEffect } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { WorkspaceConsultation } from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../../../apps/web/src/components/ui/dialog.tsx";
import {
  composerDraftHasUserContent,
  useComposerDraftStore,
} from "../../../../apps/web/src/composerDraftStore.ts";
import { readThreadShell } from "../../../../apps/web/src/state/entities.ts";
import { BotAvatar, useBots } from "../bots/botData.tsx";
import { readTasksWebClient } from "../environmentApi.ts";
import { AgentMode } from "./Fields.tsx";

export function ConsultationReview({
  environmentId,
  projectId,
  threadId,
  draft,
  canPost,
  close,
  open,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  threadId: ThreadId;
  draft: WorkspaceConsultation;
  canPost: boolean;
  close: () => void;
  open: (methodId: string, questionId: string) => void;
}) {
  const gt = useGT();
  const list = useBots(environmentId);
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const { workspace, recipients, directThreadId, directLead } = draft;
  const reviewer = workspace?.lead ?? directLead;
  const roster = new Map(
    list.bots
      .filter((b) => b.projectId === projectId && b.agent.enabled && !b.agent.archivedAt)
      .map((b) => [b.agent.id, b]),
  );
  const stale =
    !list.loaded ||
    list.failed ||
    !list.enabled ||
    (reviewer ? [...recipients, reviewer] : recipients).some((person) => {
      const bot = roster.get(person.agentId);
      return (
        !bot ||
        bot.agent.updatedAt !== person.agentUpdatedAt ||
        (person !== reviewer && directThreadId !== null && bot.threadId !== directThreadId)
      );
    });
  const confirm = async (asDraft = false) => {
    if (lock.current || stale) return;
    const client = readTasksWebClient(environmentId).bots;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      if (reviewer && canPost && !asDraft) {
        const methodId = workspace?.methodId ?? "@" + draft.id;
        await client.workspaceChat({
          projectId,
          methodId,
          caseId: null,
          action: { kind: "approve", id: draft.id, threadId },
        });
        if (alive.current) open(methodId, draft.id);
        return;
      }
      if (!directThreadId || workspace) return;
      const target = scopeThreadRef(environmentId, directThreadId);
      const ready = () => {
        const shell = readThreadShell(target);
        if (
          !shell ||
          shell.deletedAt ||
          shell.archivedAt ||
          shell.projectId !== projectId ||
          shell.delegatedFrom ||
          shell.workflowRun ||
          shell.linkOrigin
        ) {
          setError(gt`The specialist chat is unavailable.`);
          return false;
        }
        const existing = useComposerDraftStore.getState().getComposerDraft(target);
        if (existing && (existing.prompt.length > 0 || composerDraftHasUserContent(existing))) {
          setError(gt`A draft is already open in that chat. Finish it first.`);
          return false;
        }
        return true;
      };
      if (!ready()) return;
      const approved = await client.workspaceOffer({
        projectId,
        threadId,
        id: draft.id,
        action: "draft",
      });
      if (!alive.current) return;
      if (
        !approved ||
        !("question" in approved) ||
        approved.directThreadId !== directThreadId ||
        approved.question !== draft.question
      ) {
        setError(gt`This draft is unavailable. Check your connection and the current lead.`);
        return;
      }
      if (!ready()) return;
      useComposerDraftStore.getState().setPrompt(target, draft.question);
      close();
      void navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId, threadId: directThreadId },
      });
    } catch {
      if (alive.current)
        setError(
          gt`Could not confirm the handoff. Check the discussion or the original chat before trying again.`,
        );
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(visible) => {
        if (!visible && !busy) close();
      }}
    >
      <DialogPopup bottomStickOnMobile className="sm:max-w-lg" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{gt`Review the question`}</DialogTitle>
          <DialogDescription>
            {workspace ? (
              <bdi>{workspace.name}</bdi>
            ) : directLead ? (
              gt`Question for a specialist`
            ) : (
              gt`Personal chat draft`
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-3 text-sm">
          <p
            dir="auto"
            className="rounded-2xl bg-muted px-3 py-2 whitespace-pre-wrap wrap-anywhere"
          >
            {draft.question}
          </p>
          <div className="divide-y">
            {recipients.map((person) => (
              <div key={person.agentId} className="flex items-center gap-2 py-1.5">
                <BotAvatar
                  id={person.agentId}
                  appearance={roster.get(person.agentId)?.appearance}
                  size={18}
                  state="idle"
                />
                <div className="min-w-0 flex-1">
                  {reviewer ? (
                    <AgentMode bot={roster.get(person.agentId)} />
                  ) : (
                    <bdi className="break-all font-medium">{person.name}</bdi>
                  )}
                  {person.role ? (
                    <bdi className="text-xs text-muted-foreground wrap-anywhere">{person.role}</bdi>
                  ) : person.grantId ? (
                    <span className="text-xs text-muted-foreground">{gt`Invited specialist`}</span>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
          <div>
            <p className="font-medium">{gt`Why these recipients?`}</p>
            <p dir="auto" className="whitespace-pre-wrap text-muted-foreground wrap-anywhere">
              {draft.reason}
            </p>
          </div>
          <p className="text-xs text-muted-foreground">
            {reviewer && canPost
              ? gt`Each specialist receives this question and their role in a separate task. No files or chat history are attached. ${{ name: reviewer.name }} receives the answers to prepare a summary. Existing project permissions apply.`
              : gt`Opens a draft in this bot’s personal chat with its usual history. Review it there before sending.`}
          </p>
          {reviewer && canPost ? <AgentMode bot={roster.get(reviewer.agentId)} /> : null}
          {directLead && canPost && (
            <p className="text-xs text-muted-foreground">{gt`For a conversation with the specialist's usual history, open a draft in their personal chat instead.`}</p>
          )}
          {error || stale || (workspace && !canPost) ? (
            <p role="alert" className="text-xs text-destructive">
              {error || gt`A recipient or permission changed. Request a new draft.`}
            </p>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={close}>{gt`Cancel`}</Button>
          {directLead && canPost && (
            <Button
              variant="outline"
              disabled={busy || stale}
              onClick={() => void confirm(true)}
            >{gt`Open unsent draft`}</Button>
          )}
          <Button
            disabled={busy || stale || (!!workspace && !canPost)}
            onClick={() => void confirm()}
          >
            {reviewer && canPost ? gt`Ask and open discussion` : gt`Open unsent draft`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
