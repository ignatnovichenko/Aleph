import { useWorkspaceLeave, Unwritten } from "./useWorkspaceLeave.ts";
import { WorkspaceViewLayout } from "../ui/WorkspaceViewLayout.tsx";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ChevronRightIcon,
  FileDownIcon,
  LayersIcon,
  MessageCircleIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
} from "lucide-react";
import {
  BOTS_RPC_METHODS,
  canRunWorkspaceStage,
  resolveWorkspace,
  type TaskId,
  type WorkspaceMethod,
  type WorkspaceIndex,
  type WorkspaceCase,
  type StandingReport,
  type WorkspaceAccessRequest,
  type StandingWorkspaceRequest,
  type WorkspaceOffer,
  type ExpandedStage,
} from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../../../apps/web/src/components/ui/dialog.tsx";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { useEnvironmentSessionId } from "../../../../apps/web/src/state/session.ts";
import { useEnvironments } from "../../../../apps/web/src/state/environments.ts";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";
import { useOpenTask } from "../ui/openTask.ts";
import { useFloatingActions } from "../ui/FloatingActions.tsx";
import type { TasksWebProject } from "../ui/shared.ts";
import { useBots } from "../bots/botData.tsx";
import { DraftList } from "./DraftList.tsx";
import { useDraftScope, removeWorkDraft, type WorkDraft } from "./drafts.ts";
import { WorkspaceEditor } from "./WorkspaceEditor.tsx";
import { ImportTemplate, WorkspaceTemplate } from "./WorkspaceTemplate.tsx";
import type { TemplateOrigin } from "./WorkspaceTransfer.ts";
import { WorkspaceStarters, type WorkspaceStarter } from "./WorkspaceStarters.tsx";
import { WorkspaceStart } from "./WorkspaceStart.tsx";
import type { SourceChoice } from "./WorkspaceLinks.tsx";
import { FollowCase } from "../aleph/DesktopWatch.tsx";
import { WorkspaceCaseView, useCasePhase } from "./WorkspaceCaseView.tsx";
import { WorkspaceDesktop } from "./WorkspaceDesktop.tsx";
import { WorkspaceConversation } from "./WorkspaceConversation.tsx";
import { WorkspaceMethodDetail } from "./WorkspaceMethodDetail.tsx";
import { StandingDetail, StandingList, StandingSetup } from "./StandingWorkspaces.tsx";
import { CaseRows } from "./WorkspaceRows.tsx";
import { WorkspaceBatchList, WorkspaceOperations } from "./WorkspaceOperations.tsx";
import { IndependentReview } from "./IndependentReview.tsx";
import { Choice, upload } from "./Fields.tsx";

const Dashboard = lazy(() => import("./Dashboard.tsx"));
const keyOf = (p: TasksWebProject) => JSON.stringify([p.environmentId, p.id]);
export type View =
  | { kind: "library" }
  | { kind: "chat"; id: string; caseId?: string | undefined; questionId?: string }
  | { kind: "dashboard"; id: string }
  | { kind: "method"; id: string; queue?: string | undefined }
  | { kind: "process"; id: string }
  | { kind: "setup"; source: WorkspaceCase }
  | { kind: "starters" }
  | { kind: "template"; origin: TemplateOrigin }
  | {
      kind: "edit";
      original: WorkspaceMethod | null;
      starter?: WorkspaceStarter | null;
      draft?: WorkDraft;
    }
  | {
      kind: "start";
      method: WorkspaceMethod;
      stages: readonly ExpandedStage[];
      repeated?: "same" | "changed";
      offer?: WorkspaceOffer;
      seed?:
        | {
            name: string;
            instructions: string;
            files?: readonly File[];
            links?: readonly SourceChoice[];
          }
        | undefined;
      linkedInputs?: boolean | undefined;
    }
  | { kind: "case"; id: string };

export function WorkspaceButton({
  project,
  projects,
  labelled,
  caseId,
  conversation,
}: {
  readonly project: TasksWebProject;
  readonly projects: readonly TasksWebProject[];
  readonly labelled: boolean;
  readonly caseId?: string | undefined;
  readonly conversation?: string | undefined;
}) {
  const gt = useGT();
  const floating = useFloatingActions();
  const [chosen, setChosen] = useState<string | null>(null);
  const selected = chosen ? projects.find((p) => keyOf(p) === chosen) : undefined;
  const available = useExperimentalFeatureRpcPermission(
    project.environmentId,
    BOTS_RPC_METHODS.workspaces,
  );
  const session = useEnvironmentSessionId(selected?.environmentId ?? null);
  const title = conversation ? gt`Open discussion` : caseId ? gt`Open case` : gt`Workspaces`;
  if (!available) return null;
  return (
    <>
      <Button
        aria-label={title}
        variant={floating ? "floating" : "outline"}
        size={floating ? "icon-floating" : labelled ? "sm" : "icon-sm"}
        onClick={() => setChosen(keyOf(project))}
      >
        {conversation ? <MessageCircleIcon /> : <LayersIcon />}
        {labelled && !floating ? title : null}
      </Button>
      {selected ? (
        <WorkspaceHome
          key={JSON.stringify([chosen, session])}
          project={selected}
          projects={projects}
          initial={
            conversation
              ? { kind: "chat", id: conversation, caseId: caseId || undefined }
              : caseId
                ? { kind: "case", id: caseId }
                : { kind: "library" }
          }
          choose={setChosen}
          close={() => setChosen(null)}
        />
      ) : null}
    </>
  );
}

export function WorkspaceHome({
  onAssignment,
  page = false,
  project,
  projects,
  initial,
  choose,
  close,
}: {
  readonly project: TasksWebProject;
  readonly projects: readonly TasksWebProject[];
  readonly onAssignment?: ((taskId: TaskId) => void) | undefined;
  readonly page?: boolean | "panel";
  readonly initial: View;
  readonly choose: (id: string) => void;
  readonly close: () => void;
}) {
  const gt = useGT();
  const label = useCasePhase();
  const { open } = useOpenTask();
  const { environmentId, id: projectId } = project;
  const { environments } = useEnvironments();
  const options = projects.map((p) => ({
    id: keyOf(p),
    name: [p.name, environments.find((e) => e.environmentId === p.environmentId)?.label]
      .filter(Boolean)
      .join(" · "),
  }));
  const access = useTasksWebAccess(environmentId);
  const canRead =
    useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.workspaces) &&
    access.canReadAgents &&
    access.canReadTasks;
  const canSave =
    useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.saveWorkspace) &&
    access.canMutateAgents;
  const canStudy =
    useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.workspaceLab) && canSave;
  const canStart =
    useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.startWorkspace) &&
    access.canMutateAgents &&
    access.canMutateTasks;
  const canDecide =
    useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.decideWorkspace) &&
    access.canMutateAgents &&
    access.canMutateTasks;
  const canBatch =
    useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.workspaceBatch) && canStart;
  const canReview =
    useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.workspaceResults) &&
    canDecide;
  const canInspect =
    useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.workspaceCheck) &&
    canDecide;
  const canChat =
    useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.workspaceChat) && canStart;
  const canGrant =
    useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.workspaceAccess) && canSave;
  const canStand =
    useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.standingWorkspace) &&
    canStart;
  const bots = useBots(environmentId);
  const roster = new Map(
    (bots.enabled && bots.loaded && !bots.failed ? bots.bots : [])
      .filter((b) => b.projectId === projectId && canRunWorkspaceStage(b.agent, projectId))
      .map((b) => [b.agent.id, b]),
  );
  const scope = useDraftScope(environmentId, projectId);
  const [view, setView] = useState<View>(initial);
  const [index, setIndex] = useState<WorkspaceIndex | null>(
    initial.kind === "start" && initial.linkedInputs !== undefined
      ? { methods: [], cases: [], linkedInputs: initial.linkedInputs }
      : initial.kind === "template"
        ? { methods: [], cases: [] }
        : null,
  );
  const [record, setRecord] = useState<WorkspaceCase | null>(null);
  const [report, setReport] = useState<StandingReport | null>(null);
  const [readError, setReadError] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const { guard, unwritten } = useWorkspaceLeave(busy);
  const [change, setChange] = useState(0);
  const pending = useRef(false);
  const live = useRef(false);
  const active = () => live.current;
  const editing =
    view.kind === "chat" ||
    view.kind === "edit" ||
    view.kind === "start" ||
    view.kind === "template" ||
    view.kind === "setup";
  const caseId = view.kind === "case" ? view.id : null;
  const ruleId = view.kind === "process" ? view.id : null;
  const client = readTasksWebClient(environmentId);

  const needsIndex = !index && (view.kind === "edit" || view.kind === "start");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Bind pending external file uploads to the session that chose them.
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, [live]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribe to Up’s task stream while keeping an open form on its reviewed snapshot.
  useEffect(() => {
    if (!canRead || (editing && !needsIndex)) return;
    let disposed = false,
      loading = false,
      again = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      if (disposed) return;
      if (loading) {
        again = true;
        return;
      }
      loading = true;
      try {
        if (ruleId && canStand) {
          const value = await client.bots.standingWorkspace({
            projectId,
            id: ruleId,
            command: { kind: "report" },
          });
          if (!disposed && !pending.current) setReport(value);
        } else if (caseId) {
          const value = await client.bots.workspaceCase({ projectId, id: caseId });
          if (!disposed)
            setRecord((before) =>
              !before || before.id !== value.id || before.revision <= value.revision
                ? value
                : before,
            );
        } else {
          const data = await client.bots.workspaces({ projectId });
          if (!disposed) setIndex(data);
        }
        if (!disposed) setReadError(false);
      } catch {
        if (!disposed) setReadError(true);
      } finally {
        loading = false;
        if (!disposed && again) {
          again = false;
          void read();
        }
      }
    };
    void read();
    const unsubscribe = client.tasks.subscribe(
      (event) => {
        if (
          event.kind !== "sync" &&
          !event.agentsChanged &&
          !ruleId &&
          !event.taskIds.some((id) => id.startsWith("aleph-case:"))
        )
          return;
        if (timer === undefined)
          timer = setTimeout(() => {
            timer = undefined;
            void read();
          }, 180);
      },
      () => {
        if (!disposed) setReadError(true);
      },
    );
    return () => {
      disposed = true;
      clearTimeout(timer);
      unsubscribe();
    };
  }, [
    caseId,
    ruleId,
    editing,
    canRead,
    canStand,
    projectId,
    client,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- A manual refresh invalidates the subscription snapshot even with the same project and view.
    refresh,
    view.kind,
    needsIndex,
  ]);

  const [sources, follow] = useState<readonly { id: string; name: string }[]>([]);
  const [dashboardReturn, returnToDashboard] = useState<string | null>(null);
  const [queueReturn, returnToQueue] = useState<{ methodId: string; queue: string } | null>(null);
  const openFromBatch = (id: string, queue?: string) => {
    const methodId = queue ? index?.batches?.find((b) => b.id === queue)?.methodId : undefined;
    if (methodId && queue) returnToQueue({ methodId, queue });
    go({ kind: "case", id });
  };
  const go = (next: View) => {
    if (view.kind === "dashboard" && next.kind !== "library" && next.kind !== "dashboard")
      returnToDashboard(view.id);
    if (next.kind === "dashboard" || next.kind === "library") returnToDashboard(null);
    setError(null);
    if (next.kind === "library") {
      follow([]);
      setRefresh((r) => r + 1);
    }
    if (next.kind === "case") setRecord(null);
    if (next.kind === "process") setReport(null);
    setView(next);
  };
  const back = () => {
    const parent = sources.at(-1);
    if (view.kind === "case" && parent) {
      follow(sources.slice(0, -1));
      go({ kind: "case", id: parent.id });
    } else if (queueReturn) {
      returnToQueue(null);
      go({ kind: "method", id: queueReturn.methodId, queue: queueReturn.queue });
    } else if (dashboardReturn) go({ kind: "dashboard", id: dashboardReturn });
    else if (view.kind === initial.kind && (view.kind === "case" || view.kind === "dashboard"))
      close();
    else go({ kind: "library" });
  };
  const leaveDetails = guard(back);
  const repeat = async (item: WorkspaceCase) => {
    if (!canStart || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      const current = await client.bots.workspaces({ projectId });
      if (!active()) return;
      const method = current.methods.find((m) => m.id === item.method.id);
      const plan = method && resolveWorkspace(current.methods, method.id);
      if (!method || !plan?.ok) {
        setError(gt`This method is no longer available. Review the library.`);
        return;
      }
      setIndex(current);
      // Only a reference to the shared method crosses over. The next editor
      // starts empty, including file grants, decisions and customer details.
      const versions = new Map(
        item.stages.flatMap((stage) => stage.path.map((p) => [p.id, p.version] as const)),
      );
      const changed = plan.stages.some((stage) =>
        stage.path.some((ref) => versions.get(ref.id) !== ref.version),
      );
      go({ kind: "start", method, stages: plan.stages, repeated: changed ? "changed" : "same" });
    } catch {
      if (active()) setError(gt`Could not update this view. Refresh before continuing.`);
    } finally {
      pending.current = false;
      if (active()) setBusy(false);
    }
  };
  const mutate = async (action: () => Promise<WorkspaceCase | void>) => {
    if (pending.current || !canRead || !active()) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      const response = await action();
      if (!active()) return;
      if (response) {
        setRecord(response);
        setView({ kind: "case", id: response.id });
        setChange((previous) => previous + 1);
      } else back();
    } catch (cause) {
      if (!active()) return;
      const code = typeof cause === "object" && cause && "code" in cause ? cause.code : null;
      setError(
        code === "workspace_inputs_changed"
          ? gt`A source or recipient changed. Review the latest data. Nothing was sent.`
          : code === "workspace_input_conflict"
            ? gt`The same step would receive different versions of one source. Update the linked results together or separate their steps.`
            : code === "workspace_inputs_busy"
              ? gt`An agent is still working or an action needs your review. Open the task before restarting.`
              : code === "workspace_changed"
                ? gt`The workspace, bot or case changed. Review the current version.`
                : code === "workspace_files" || code === "workspace_file"
                  ? gt`Check file names, access and recipients. Reattach missing files.`
                  : code === "workspace_skill"
                    ? gt`A connected skill is unavailable. Reconnect it for the selected bot.`
                    : code === "workspace_graph"
                      ? gt`Check for a missing workspace, cycle or oversized path.`
                      : gt`Could not confirm the change. Check the library and case history before trying again.`,
      );
    } finally {
      pending.current = false;
      if (active()) {
        setBusy(false);
        setRefresh((r) => r + 1);
      }
    }
  };
  const updateAccess = async (command: WorkspaceAccessRequest["command"]) => {
    if (view.kind !== "method" || !active() || pending.current || !canGrant || readError)
      return false;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      await client.bots.workspaceAccess({ projectId, methodId: view.id, command });
      return active();
    } catch {
      if (active()) setError(gt`Could not confirm access. Review the current bot and method.`);
      return false;
    } finally {
      pending.current = false;
      if (active()) {
        setBusy(false);
        setRefresh((r) => r + 1);
      }
    }
  };
  const updateProcess = async (id: string, command: StandingWorkspaceRequest["command"]) => {
    if (!active() || pending.current || !canStand || readError) return false;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      const value = await client.bots.standingWorkspace({ projectId, id, command });
      if (!active()) return false;
      setReport(value);
      setView({ kind: "process", id });
      return true;
    } catch (reason) {
      const code = typeof reason === "object" && reason && "code" in reason ? reason.code : null;
      if (active())
        setError(
          code === "standing_unavailable"
            ? gt`Use a unique label and check the remaining places and expiry.`
            : code === "workspace_changed"
              ? gt`The workspace, bot or case changed. Review the current version.`
              : gt`Could not confirm the change. Check the library and case history before trying again.`,
        );
      return false;
    } finally {
      pending.current = false;
      if (active()) {
        setBusy(false);
        setRefresh((r) => r + 1);
      }
    }
  };
  const title =
    view.kind === "dashboard"
      ? gt`Dashboard`
      : view.kind === "chat"
        ? view.caseId
          ? gt`Case discussion`
          : gt`Workspace discussion`
        : view.kind === "method"
          ? gt({ context: "An Aleph business process with stages and agents" })`Workspace`
          : view.kind === "setup"
            ? gt`Keep this process running`
            : view.kind === "process"
              ? gt`Ongoing process`
              : view.kind === "case"
                ? gt`Case`
                : view.kind === "start"
                  ? gt`Start case`
                  : view.kind === "template"
                    ? view.origin.kind === "export"
                      ? gt`Export template`
                      : view.origin.kind === "design"
                        ? gt`Proposed workspace`
                        : gt`Import template`
                    : view.kind === "starters"
                      ? gt`New workspace`
                      : view.kind === "edit"
                        ? view.draft
                          ? gt`Draft`
                          : view.original
                            ? gt`Edit workspace`
                            : gt`New workspace`
                        : gt`Workspaces`;
  const cases =
    index?.cases.toSorted(
      (a, b) =>
        Number(!!b.inputNotice) - Number(!!a.inputNotice) ||
        Number(b.phase === "review") - Number(a.phase === "review"),
    ) ?? [];
  const caseReview =
    import.meta.env.VITE_ALEPH_DISTRIBUTION === "1" &&
    page === true &&
    canRead &&
    view.kind === "case" &&
    record?.id === view.id;
  const contents = (
    <>
      {" "}
      {!canRead ? (
        <DialogPanel>{gt`Workspaces are unavailable on this computer.`}</DialogPanel>
      ) : view.kind === "chat" ? (
        canChat ? (
          <WorkspaceConversation
            key={JSON.stringify([project.environmentId, project.id, view.id, view.caseId])}
            project={project}
            methodId={view.id}
            caseId={view.caseId ?? null}
            initialQuestion={view.questionId}
            roster={roster}
            busy={busy}
            setBusy={(value) => {
              pending.current = value;
              setBusy(value);
            }}
            open={(id) =>
              guard(() => {
                if (!pending.current) {
                  close();
                  open(environmentId, id);
                }
              })()
            }
          />
        ) : (
          <DialogPanel>{gt`Workspaces are unavailable on this computer.`}</DialogPanel>
        )
      ) : view.kind === "setup" ? (
        <StandingSetup
          source={view.source}
          roster={roster}
          busy={busy || !canStand || readError}
          cancel={() => go({ kind: "case", id: view.source.id })}
          send={updateProcess}
        />
      ) : view.kind === "process" ? (
        canStand && report?.rule.id === view.id ? (
          <StandingDetail
            key={view.id}
            report={report}
            busy={busy || readError}
            send={updateProcess}
            open={(id) => go({ kind: "case", id })}
          />
        ) : (
          <DialogPanel>
            {canStand
              ? readError
                ? null
                : gt`Loading workspaces…`
              : gt`Workspaces are unavailable on this computer.`}
          </DialogPanel>
        )
      ) : view.kind === "case" ? (
        record?.id === view.id ? (
          <WorkspaceCaseView
            caseReview={caseReview}
            project={project}
            roster={roster}
            canInspect={canInspect}
            returnTo={sources.at(-1)?.name}
            openCase={(id) =>
              guard(() => {
                if (pending.current || id === record.id) return;
                follow([...sources, { id: record.id, name: record.name }]);
                go({ kind: "case", id });
              })()
            }
            extra={
              <FollowCase environmentId={environmentId} projectId={projectId} record={record} />
            }
            key={record.id + ":" + change}
            busy={busy}
            record={record}
            canWrite={canDecide && !readError}
            chat={
              canChat
                ? guard(() => go({ kind: "chat", id: record.method.id, caseId: record.id }))
                : null
            }
            comparisons={
              <>
                <IndependentReview
                  project={project}
                  record={record}
                  roster={roster}
                  canWrite={canReview && !readError && !busy}
                  refresh={() => setRefresh((r) => r + 1)}
                />
                <CaseRows
                  project={project}
                  record={record}
                  canWrite={canDecide && !readError && !busy}
                  refresh={() => setRefresh((r) => r + 1)}
                />
              </>
            }
            desktop={
              <WorkspaceDesktop
                key={JSON.stringify([record.taskId, record.revision])}
                project={project}
                record={record}
                bots={bots.enabled && bots.loaded && !bots.failed ? bots.bots : []}
                busy={busy}
                close={close}
                refresh={() => setRefresh((r) => r + 1)}
              />
            }
            repeat={canStart && !readError ? () => void repeat(record) : null}
            setup={
              canStand && !readError && record.phase === "done" && !record.inputNotice
                ? () => go({ kind: "setup", source: record })
                : null
            }
            intake={
              canStand && record.intake
                ? () => go({ kind: "process", id: record.intake!.id })
                : null
            }
            back={leaveDetails}
            open={(id) => {
              if (!pending.current) {
                close();
                open(environmentId, id);
              }
            }}
            decide={(action, note, picks, partial, shareQuote, inputs) => {
              if (canDecide && !readError)
                void mutate(() =>
                  upload(environmentId, picks, active, (files) =>
                    client.bots.decideWorkspace({
                      projectId,
                      id: record.id,
                      taskId: record.taskId,
                      revision: record.revision,
                      action,
                      shareQuote,
                      ...(partial ? { partial } : {}),
                      ...(inputs ? { inputs } : {}),
                      note,
                      files,
                    }),
                  ),
                );
            }}
          />
        ) : (
          <DialogPanel>
            {readError ? (
              <Button variant="outline" onClick={leaveDetails}>{gt`Back to workspaces`}</Button>
            ) : (
              gt`Loading case…`
            )}
          </DialogPanel>
        )
      ) : !index ? (
        <DialogPanel>
          {readError ? (
            <Button variant="outline" onClick={() => setRefresh((r) => r + 1)}>{gt`Retry`}</Button>
          ) : (
            gt`Loading workspaces…`
          )}
        </DialogPanel>
      ) : view.kind === "dashboard" ? (
        <Suspense fallback={<DialogPanel>{gt`Loading workspaces…`}</DialogPanel>}>
          <Dashboard
            key={JSON.stringify([scope, view.id])}
            id={view.id}
            scope={scope}
            environmentId={environmentId}
            projectId={projectId}
            canStudy={canStudy}
            canStart={canStart}
            canChat={canChat}
            offline={busy || readError}
            lead={Array.from(roster.values()).find((b) => b.lead?.selected)}
            roster={roster}
            index={index}
            go={go}
            back={leaveDetails}
            close={close}
          />
        </Suspense>
      ) : view.kind === "method" ? (
        <WorkspaceMethodDetail
          dashboard={() => go({ kind: "dashboard", id: view.id })}
          index={index}
          methodId={view.id}
          renderActions={(method, stages) => (
            <WorkspaceOperations
              initialQueue={view.queue}
              onAssignment={onAssignment}
              key={method.id}
              project={project}
              method={method}
              stages={stages}
              roster={roster}
              index={index}
              busy={busy || readError}
              canBatch={canBatch}
              canReview={canReview}
              open={openFromBatch}
              refresh={() => setRefresh((r) => r + 1)}
            />
          )}
          lab={
            canStudy ? { projectId, environmentId, refresh: () => setRefresh((r) => r + 1) } : null
          }
          roster={roster}
          chat={canChat ? () => go({ kind: "chat", id: view.id }) : null}
          busy={busy || readError}
          back={leaveDetails}
          open={canStand ? (id) => go({ kind: "process", id }) : null}
          edit={canSave ? (original) => go({ kind: "edit", original }) : null}
          start={canStart ? (method, stages) => go({ kind: "start", method, stages }) : null}
          send={canGrant ? updateAccess : null}
        />
      ) : view.kind === "template" ? (
        <WorkspaceTemplate
          project={project}
          origin={view.origin}
          roster={roster}
          busy={busy || !canSave}
          back={leaveDetails}
          save={(draft) => {
            if (canSave) void mutate(() => client.bots.saveWorkspace({ projectId, ...draft }));
          }}
        />
      ) : view.kind === "starters" ? (
        <WorkspaceStarters
          methods={index.methods}
          open={(starter) => go({ kind: "edit", original: null, starter })}
        />
      ) : view.kind === "edit" ? (
        <WorkspaceEditor
          draftScope={scope}
          openedDraft={view.draft ?? null}
          onSavedDraft={page === true ? close : back}
          project={index.nativeSkills ? project : null}
          original={view.original}
          starter={view.starter ?? null}
          methods={index.methods}
          roster={roster}
          busy={busy || !canSave}
          back={leaveDetails}
          save={(files, compose, draft) => {
            if (canSave)
              void mutate(async () => {
                await upload(environmentId, files, active, (attachments) =>
                  client.bots.saveWorkspace({
                    projectId,
                    method: compose(attachments),
                    replacements: files.flatMap((f, i) =>
                      f.replaces ? [{ previous: f.replaces, upload: attachments[i]!.id }] : [],
                    ),
                  }),
                );
                // A newer local edit in another window must survive publication.
                if (scope && draft)
                  await removeWorkDraft(scope, draft.id, draft.revision).catch(() => undefined);
              });
          }}
        />
      ) : view.kind === "start" ? (
        <WorkspaceStart
          project={project}
          method={view.method}
          linkedInputs={!!(index.linkedInputs || view.linkedInputs)}
          offer={view.offer ?? null}
          seed={view.seed}
          repeated={view.repeated ?? null}
          stages={view.stages}
          roster={roster}
          busy={busy || !canStart}
          back={leaveDetails}
          start={(files, compose) => {
            if (canStart)
              void mutate(() =>
                upload(environmentId, files, active, (attachments) =>
                  client.bots.startWorkspace({ projectId, ...compose(attachments) }),
                ),
              );
          }}
        />
      ) : (
        <DialogPanel className="space-y-5 text-sm">
          {canSave && (
            <DraftList
              environmentId={environmentId}
              projectId={projectId}
              onOpen={(draft) => go({ kind: "edit", original: null, draft })}
            />
          )}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="me-auto font-medium">{gt`Library`}</h3>
              {canSave && index.portable ? (
                <ImportTemplate
                  disabled={readError}
                  open={(draft) => go({ kind: "template", origin: { kind: "file", draft } })}
                />
              ) : null}
              {canSave ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={readError}
                  onClick={() => go({ kind: "starters" })}
                >
                  <PlusIcon />
                  {gt`New workspace`}
                </Button>
              ) : null}
            </div>
            {!index.methods.length ? (
              <p className="text-muted-foreground">{gt`Build a repeatable service from steps, bots and checks. Start a case with its own files and approvals each time.`}</p>
            ) : null}
            <ul className="divide-y">
              {index.methods.map((method) => {
                const path = resolveWorkspace(index.methods, method.id);
                const ready = path.ok && path.stages.every((s) => roster.has(s.agentId));
                return (
                  <li key={method.id} className="flex items-center gap-1 py-2">
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        className="text-start font-medium wrap-anywhere hover:underline focus-visible:outline-ring"
                        onClick={() => go({ kind: "method", id: method.id })}
                      >
                        <bdi>{method.name}</bdi>{" "}
                        {method.version > 1 && (
                          <span className="text-xs text-muted-foreground">v{method.version}</span>
                        )}
                      </button>
                      <p className="truncate text-xs text-muted-foreground">
                        {path.ok
                          ? path.stages.map((stage) => stage.name).join(" → ")
                          : gt`Check nested workspaces`}
                      </p>
                      {!ready && bots.loaded ? (
                        <p className="text-xs text-destructive">{gt`Check stage assignments`}</p>
                      ) : null}
                    </div>
                    {canChat ? (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={gt`Open discussion`}
                        title={gt`Open discussion`}
                        disabled={readError}
                        onClick={() => go({ kind: "chat", id: method.id })}
                      >
                        <MessageCircleIcon />
                      </Button>
                    ) : null}
                    {canSave && index.portable ? (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={gt`Export template`}
                        title={gt`Export template`}
                        disabled={readError || !path.ok}
                        onClick={() =>
                          go({
                            kind: "template",
                            origin: { kind: "export", method, methods: index.methods },
                          })
                        }
                      >
                        <FileDownIcon />
                      </Button>
                    ) : null}
                    {canSave ? (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={gt`Edit workspace`}
                        disabled={readError}
                        onClick={() => go({ kind: "edit", original: method })}
                      >
                        <PencilIcon />
                      </Button>
                    ) : null}
                    {canStart ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!ready || readError}
                        onClick={() => {
                          if (path.ok) go({ kind: "start", method, stages: path.stages });
                        }}
                      >{gt`New case`}</Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
          {canBatch && (
            <WorkspaceBatchList
              roster={roster}
              onAssignment={onAssignment}
              project={project}
              index={index}
              busy={busy || readError}
              open={openFromBatch}
              refresh={() => setRefresh((r) => r + 1)}
            />
          )}
          {canStand ? (
            <StandingList rules={index.standing ?? []} open={(id) => go({ kind: "process", id })} />
          ) : null}
          {cases.length ? (
            <div>
              <h3 className="font-medium">{gt`Cases`}</h3>
              <ul className="divide-y">
                {cases.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 rounded-md p-2 text-start hover:bg-accent focus-visible:outline-ring"
                      onClick={() => go({ kind: "case", id: item.id })}
                    >
                      <span className="min-w-0 flex-1">
                        <bdi className="block truncate">{item.name}</bdi>
                        <span className="block truncate text-xs text-muted-foreground">
                          {item.method.name} · v{item.method.version} ·{" "}
                          {new Date(item.updatedAt).toLocaleString()}
                        </span>
                      </span>
                      <span
                        className={
                          item.inputNotice
                            ? "text-xs font-medium text-amber-700 dark:text-amber-300"
                            : item.phase === "review"
                              ? "text-xs font-medium"
                              : "text-xs text-muted-foreground"
                        }
                      >
                        {item.inputNotice ? gt`Inputs changed` : label(item.phase)} ·{" "}
                        {item.current + 1}/{item.count}
                      </span>
                      <ChevronRightIcon className="size-4 text-muted-foreground" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </DialogPanel>
      )}
    </>
  );
  if (page) {
    const leave = () => {
      if (busy) return;
      if (view.kind === "chat" && view.caseId) go({ kind: "case", id: view.caseId });
      else if (queueReturn || dashboardReturn || (sources.length && view.kind === "case")) back();
      else if (view.kind === "chat" && !view.id.startsWith("@"))
        go({ kind: "method", id: view.id });
      else if (view.kind === "edit" && view.original) go({ kind: "method", id: view.original.id });
      else if (view.kind !== initial.kind && view.kind !== "library" && initial.kind === "library")
        back();
      else close();
    };
    return (
      <WorkspaceViewLayout
        caseReview={caseReview}
        variant={page === "panel" ? "panel" : "page"}
        header={page !== "panel" || view.kind !== "library"}
        title={title}
        inset={false}
        navigateOnEscape={false}
        leadingAction={{
          icon: <ArrowLeftIcon className="size-4" />,
          ariaLabel: gt`Back`,
          onClick: guard(leave),
          disabled: busy,
        }}
        onNavigateBack={guard(leave)}
        toolbar={
          <div className="no-drag flex flex-1 items-center justify-end gap-1 text-[13px] text-muted-foreground">
            <span className="truncate">{project.name}</span>
            {queueReturn && view.kind === "case" && (
              <Button
                size="xs"
                variant="ghost"
                disabled={busy}
                onClick={leaveDetails}
              >{gt`Back to batch`}</Button>
            )}
            {(!editing || needsIndex) && (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={gt`Refresh`}
                disabled={busy}
                onClick={() => setRefresh((r) => r + 1)}
              >
                <RefreshCwIcon />
              </Button>
            )}
          </div>
        }
      >
        <div
          data-aleph-case-body={caseReview ? "" : undefined}
          className={`mx-auto flex h-full min-h-0 w-full ${view.kind === "dashboard" ? "max-w-[1160px]" : view.kind === "edit" ? "max-w-4xl" : "max-w-3xl"} flex-1 flex-col pt-2 [&_[data-slot=dialog-footer]]:rounded-none [&_[data-slot=dialog-footer]]:bg-transparent [&_[data-slot=dialog-footer]]:border-border/60`}
        >
          {error || readError ? (
            <p role="alert" className="px-6 py-2 text-sm text-destructive">
              {error ?? gt`Could not update this view. Refresh before continuing.`}
            </p>
          ) : null}
          <Unwritten value={unwritten}>{contents}</Unwritten>
        </div>
      </WorkspaceViewLayout>
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value && !pending.current) guard(close)();
      }}
    >
      <DialogPopup
        bottomStickOnMobile
        className={
          view.kind === "dashboard" || view.kind === "edit"
            ? "sm:max-w-4xl"
            : view.kind === "case" || view.kind === "start"
              ? "sm:max-w-2xl"
              : "sm:max-w-xl"
        }
        showCloseButton={!busy}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 pe-6">
            {view.kind !== "library" ? (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={gt`Back`}
                disabled={busy}
                onClick={
                  view.kind === "chat" && (view.caseId || (!dashboardReturn && !queueReturn))
                    ? () =>
                        go(
                          view.caseId
                            ? { kind: "case", id: view.caseId }
                            : { kind: "method", id: view.id },
                        )
                    : leaveDetails
                }
              >
                <ArrowLeftIcon />
              </Button>
            ) : null}
            {title}
            {!editing ? (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={gt`Refresh`}
                disabled={busy}
                onClick={() => setRefresh((r) => r + 1)}
              >
                <RefreshCwIcon />
              </Button>
            ) : null}
          </DialogTitle>
          <DialogDescription className="truncate">
            {options.find((o) => o.id === keyOf(project))?.name}
          </DialogDescription>
          {view.kind === "library" && options.length > 1 ? (
            <Choice
              label={gt`Choose project`}
              value={keyOf(project)}
              options={options}
              onChange={choose}
            />
          ) : null}
          {error || readError ? (
            <p role="alert" className="text-xs text-destructive">
              {error ?? gt`Could not update this view. Refresh before continuing.`}
            </p>
          ) : null}
        </DialogHeader>
        <Unwritten value={unwritten}>{contents}</Unwritten>
      </DialogPopup>
    </Dialog>
  );
}
