import { botInConversation, ownsConversation } from "@t3tools/tasks-client/bots/bots";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { LeadMandates, type MandateReview } from "../aleph/LeadMandates.tsx";
import { TeamProposalNotice } from "../aleph/TeamProposalNotice.tsx";
import { TelegramInbox } from "../aleph/TelegramInbox.tsx";
import { useGT } from "gt-react";
import { LayersIcon, XIcon } from "lucide-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  BOTS_RPC_METHODS,
  resolveWorkspace,
  type Bot,
  type WorkspaceConsultation,
} from "@t3tools/tasks-contracts/v1";
import { SharedTooltipTrigger } from "../../../../apps/web/src/components/ui/shared-tooltip.tsx";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { useThreadShell } from "../../../../apps/web/src/state/entities.ts";
import { useEnvironmentSessionId } from "../../../../apps/web/src/state/session.ts";
import { useBots } from "../bots/botData.tsx";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";
import { useSidebarProjectSnapshots } from "../ui/useWorkspaceData.ts";
import { taskProjectsOf } from "../ui/taskProjects.ts";
import type { View } from "./WorkspaceHome.tsx";

const Home = lazy(() => import("./WorkspaceHome.tsx").then((m) => ({ default: m.WorkspaceHome })));
const ConsultationReview = lazy(() =>
  import("./ConsultationReview.tsx").then((m) => ({ default: m.ConsultationReview })),
);
const ConsultationReply = lazy(() =>
  import("./ConsultationReply.tsx").then((m) => ({ default: m.ConsultationReply })),
);
type Chat = { environmentId: EnvironmentId; threadId: ThreadId };
type Scope = Chat & { projectId: ProjectId };

// Actions below the editor belong to the appointed lead and its current project.
export function WorkspaceHeader(props: Chat) {
  const thread = useThreadShell(scopeThreadRef(props.environmentId, props.threadId));
  const session = useEnvironmentSessionId(props.environmentId);
  if (
    !thread ||
    thread.delegatedFrom ||
    thread.linkOrigin ||
    thread.workflowRun ||
    thread.worktreePath ||
    thread.sidebarHidden ||
    thread.archivedAt ||
    thread.deletedAt
  )
    return null;
  return (
    <Actions
      key={JSON.stringify([session, props.environmentId, thread.projectId, props.threadId])}
      {...props}
      projectId={thread.projectId}
    />
  );
}
export default function AlephChatActions(props: Scope) {
  const list = useBots(props.environmentId);
  const session = useEnvironmentSessionId(props.environmentId);
  const owner =
    list.enabled && list.loaded && !list.failed
      ? list.bots.find(
          (b) => ownsConversation(b, props.threadId) && b.projectId === props.projectId,
        )
      : null;
  const bot = owner ? botInConversation(owner, props.threadId) : undefined;
  if (owner?.conversations?.some((c) => c.threadId === props.threadId && c.mode === "isolated"))
    return null;
  if (!bot?.lead || !bot.agent.enabled || bot.agent.archivedAt) return null;
  if (!bot.lead.selected)
    return bot.lead.workspaceOfferId ? (
      <div className="mb-1 flex flex-wrap items-center gap-1">
        <Actions
          key={JSON.stringify([session, bot.threadId, bot.lead.revision])}
          {...props}
          bot={bot}
        />
      </div>
    ) : null;
  return (
    <div
      data-aleph-shortcuts=""
      className="aleph-reveal mx-auto mt-1.5 flex w-fit max-w-full flex-wrap items-center justify-center gap-x-1 gap-y-0.5 empty:hidden"
    >
      <TeamProposalNotice
        key={JSON.stringify(["teams", session, bot.lead.revision])}
        environmentId={props.environmentId}
        bot={bot}
      />
      <Actions
        key={JSON.stringify([
          session,
          props.environmentId,
          bot.projectId,
          bot.threadId,
          bot.lead.revision,
        ])}
        {...props}
        bot={bot}
      />
      {owner?.threadId === props.threadId && (
        <TelegramInbox
          key={JSON.stringify([
            "telegram",
            session,
            props.environmentId,
            bot.projectId,
            bot.threadId,
            bot.lead.revision,
          ])}
          environmentId={props.environmentId}
          bot={bot}
        />
      )}
    </div>
  );
}

function Actions({ environmentId, threadId, projectId, bot }: Scope & { bot?: Bot }) {
  const gt = useGT();
  const snapshots = useSidebarProjectSnapshots(false);
  const project = taskProjectsOf(snapshots).find(
    (p) => p.environmentId === environmentId && p.id === projectId,
  );
  const access = useTasksWebAccess(environmentId);
  const allowed = useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.workspaces);
  const offers = useExperimentalFeatureRpcPermission(
    environmentId,
    BOTS_RPC_METHODS.workspaceOffer,
  );
  const [view, setView] = useState<View | null>(null);
  const [mandate, setMandate] = useState<MandateReview | null>(null);
  const [consultation, setConsultation] = useState<WorkspaceConsultation | null>(null);
  const chat = useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.workspaceChat);
  const canWrite = access.canMutateAgents && access.canMutateTasks;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const alive = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ignore replies after switching out of the chat that requested a workspace offer.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const id = bot?.lead?.workspaceOfferId;
  const current = bot?.lead?.workspaceCaseId;
  const discussion = bot?.lead?.selected ? bot.lead.workspaceDiscussion : undefined;
  if (!project || !allowed || !access.canReadAgents || !access.canReadTasks) return null;
  const handle = async (action: "dismiss" | "open") => {
    if (lock.current || !id || !offers) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const client = readTasksWebClient(environmentId).bots;
      const offer = await client.workspaceOffer({ projectId, id, threadId, action });
      if (!alive.current || !offer || action === "dismiss") return;
      if ("mandate" in offer) {
        setMandate(offer);
        return;
      }
      if ("question" in offer) {
        setConsultation(offer);
        return;
      }
      if ("design" in offer) {
        setView({
          kind: "template",
          origin: { kind: "design", design: offer.design, proposal: { id: offer.id, threadId } },
        });
        return;
      }
      const { methods } = await client.workspaces({ projectId });
      if (!alive.current) return;
      const method = methods.find((m) => m.id === offer.methodId);
      const plan = resolveWorkspace(methods, offer.methodId);
      const known = new Map(offer.versions.map((v) => [v.id, v.version]));
      if (
        !method ||
        !plan.ok ||
        plan.stages.some((stage) => stage.path.some((m) => known.get(m.id) !== m.version))
      ) {
        setError(gt`The method changed. Dismiss this draft and review the current workspace.`);
        return;
      }
      setView({ kind: "start", method, stages: plan.stages, offer });
    } catch {
      if (alive.current)
        setError(gt`This draft is unavailable. Check your connection and the current lead.`);
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const title = gt`Workspaces`;
  return (
    <>
      {bot?.lead?.selected && access.canMutateAutomations && canWrite && (
        <LeadMandates
          environmentId={environmentId}
          bot={bot}
          proposal={mandate}
          close={() => setMandate(null)}
        />
      )}
      {id && offers && access.canMutateAgents && access.canMutateTasks ? (
        <div className="flex items-center rounded-full border bg-background shadow-xs">
          <Button
            disabled={busy}
            size="xs-pill"
            variant="ghost"
            onClick={() => void handle("open")}
          >
            {bot?.lead?.mandateOffer
              ? gt`Review the ongoing assignment`
              : bot?.lead?.workspaceConsultation
                ? gt`Review the question`
                : gt`Review workspace draft`}
          </Button>
          <SharedTooltipTrigger
            label={gt`Dismiss draft`}
            render={
              <Button
                disabled={busy}
                size="icon-xs-pill"
                variant="ghost-muted"
                aria-label={gt`Dismiss draft`}
                onClick={() => void handle("dismiss")}
              >
                <XIcon />
              </Button>
            }
          />
        </div>
      ) : null}
      {consultation && offers && canWrite && bot?.lead?.selected ? (
        <Suspense fallback={null}>
          <ConsultationReview
            key={consultation.id}
            environmentId={environmentId}
            projectId={projectId}
            threadId={threadId}
            draft={consultation}
            canPost={chat}
            close={() => setConsultation(null)}
            open={(methodId, questionId) => {
              setConsultation(null);
              setView({ kind: "chat", id: methodId, questionId });
            }}
          />
        </Suspense>
      ) : null}
      {discussion && chat && canWrite && !view ? (
        <Suspense fallback={null}>
          <ConsultationReply
            key={discussion.questionId}
            environmentId={environmentId}
            projectId={projectId}
            methodId={discussion.methodId}
            questionId={discussion.questionId}
            open={() =>
              setView({ kind: "chat", id: discussion.methodId, questionId: discussion.questionId })
            }
          />
        </Suspense>
      ) : null}
      {current ? (
        <Button
          variant="outline"
          size="xs-pill"
          disabled={busy}
          onClick={() => setView({ kind: "case", id: current })}
        >{gt`Open case`}</Button>
      ) : null}
      <Button
        aria-label={title}
        disabled={busy}
        size={bot ? "sm-pill" : "icon-xs"}
        variant={bot ? "ghost" : "ghost-muted"}
        onClick={() => {
          setError("");
          setView({ kind: "library" });
        }}
      >
        <LayersIcon />
        {bot ? title : null}
      </Button>
      {error ? (
        <p role="alert" className="w-full text-xs text-destructive">
          {error}
        </p>
      ) : null}
      {view ? (
        <Suspense fallback={null}>
          <Home
            project={project}
            projects={[project]}
            initial={view}
            choose={() => {}}
            close={() => setView(null)}
          />
        </Suspense>
      ) : null}
    </>
  );
}
