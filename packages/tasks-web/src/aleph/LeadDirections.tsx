import { WorkspaceViewLayout } from "../ui/WorkspaceViewLayout.tsx";
import { useEffect, useRef, useState } from "react";
import { useGT } from "gt-react";
import { ArrowLeftIcon, PlusIcon, RefreshCwIcon } from "lucide-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  BOTS_RPC_METHODS,
  type Bot,
  type ChangeDirection,
  type LeadDirection,
  type LeadScope,
  type StartDirection,
} from "@t3tools/tasks-contracts/v1";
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
import { toastManager } from "../../../../apps/web/src/components/ui/toast.tsx";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { useComposerDraftStore } from "../../../../apps/web/src/composerDraftStore.ts";
import { randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { useAlephDisplayName } from "../../../../apps/web/src/alephPrincipal.ts";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { useScratchProject } from "../../../../apps/web/src/hooks/useScratchProject.ts";
import { useProjects } from "../../../../apps/web/src/state/entities.ts";
import { useEnvironmentSessionId } from "../../../../apps/web/src/state/session.ts";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";
import {
  readDirections,
  reviewDirection,
  reviewRun,
  type DirectionSnapshot,
} from "./directionState.ts";
import { DirectionForm, type DirectionSeed } from "./DirectionForm.tsx";
import { prepareTeam, TeamDetails, useSpecialists } from "./DirectionTeam.tsx";
import { DirectionLaunch } from "./DirectionLaunch.tsx";
import { RepeatChanged } from "./RepeatChanged.tsx";
import { DirectionProgress } from "./DirectionProgress.tsx";
import { BriefDetails, ScopeReview } from "./DirectionBoard.tsx";
import { CompanyInbox } from "./CompanyInbox.tsx";
import { DayOverview } from "./DayOverview.tsx";

interface Props {
  readonly page?: boolean;
  readonly openCase?: (id: string) => void;
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly initialId?: string | undefined;
  readonly seed?: DirectionSeed | undefined;
  readonly onClose: () => void;
  readonly openChat: () => void;
}

type Screen =
  | { kind: "index" }
  | { kind: "show"; id: string }
  | { kind: "launch"; original: LeadDirection }
  | { kind: "release" | "archive"; original: LeadDirection }
  | { kind: "edit"; id: string; original: LeadDirection | null; reviewing: boolean };

export function LeadDirections(props: Props) {
  const sessionId = useEnvironmentSessionId(props.environmentId);
  // Don't reuse a previous user's snapshot, drafts or read markers after reconnecting.
  return (
    <DirectionsForSession
      key={JSON.stringify([props.environmentId, sessionId])}
      {...props}
      sessionId={sessionId}
    />
  );
}

/** Only explicitly confirming a launch in the separate review can issue tasks.
 * Neither opening this view nor saving a brief starts work. */
function DirectionsForSession({
  page = false,
  openCase,
  environmentId,
  bot,
  initialId,
  seed,
  onClose,
  openChat,
  sessionId,
}: Props & { readonly sessionId: string | null }) {
  const gt = useGT();
  const access = useTasksWebAccess(environmentId);
  const writable = useExperimentalFeatureRpcPermission(
    environmentId,
    BOTS_RPC_METHODS.changeDirection,
  );
  const canWrite = writable && access.canMutateAgents;
  const canLaunch =
    useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.startDirection) &&
    access.canMutateAgents;
  const [scope] = useState<LeadScope>(() => ({
    agentId: bot.agent.id,
    leadRevision: bot.lead!.revision,
    projectId: bot.projectId,
  }));
  const specialists = useSpecialists(environmentId, scope);
  const name = useAlephDisplayName(bot);
  const { scratchWorkspaceRootFor } = useScratchProject();
  const project = useProjects().find(
    (item) => item.environmentId === environmentId && item.id === scope.projectId,
  );
  const [snapshot, setSnapshot] = useState<DirectionSnapshot | null>(null);
  const [draftSeed, setDraftSeed] = useState(seed);
  const [screen, setScreen] = useState<Screen>(
    initialId
      ? { kind: "show", id: initialId }
      : seed
        ? { kind: "edit", original: null, id: randomUUID(), reviewing: false }
        : { kind: "index" },
  );
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState(false);
  const requestReload = useRef<() => void>(() => {});
  const stale =
    !bot.lead?.selected ||
    bot.lead.revision !== scope.leadRevision ||
    bot.agent.id !== scope.agentId ||
    bot.projectId !== scope.projectId ||
    !access.canReadTasks ||
    !access.canReadAgents;
  const mutable = screen.kind === "index" || screen.kind === "show" || screen.kind === "launch";

  // A handoff can open a fresh draft directly, before the index has loaded.
  // Read once, then freeze the sources for the duration of the edit.
  const loadSnapshot = mutable || snapshot === null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the native task stream subscribed only while this project and lead still own the view.
  useEffect(() => {
    if (stale || !loadSnapshot) return;
    let disposed = false;
    let loading = false;
    let again = false;
    let loaded: DirectionSnapshot | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const client = readTasksWebClient(environmentId);
    const reload = async () => {
      if (disposed) return;
      if (loading) {
        again = true;
        return;
      }
      loading = true;
      try {
        const data = await readDirections(client, scope, environmentId);
        if (!disposed) {
          loaded = data;
          setSnapshot(data);
          setError(false);
        }
      } catch {
        if (!disposed) setError(true);
      } finally {
        loading = false;
        if (again && !disposed) {
          again = false;
          void reload();
        }
      }
    };
    requestReload.current = () => void reload();
    void reload();
    const stop = client.tasks.subscribe(
      (change) => {
        if (
          change.kind !== "sync" &&
          loaded &&
          !change.agentsChanged &&
          !change.runsChanged &&
          !change.taskIds.some((id) => loaded?.tasks.has(id) || loaded?.teamTasks.has(id))
        )
          return;
        if (timer !== undefined) return;
        timer = setTimeout(() => {
          timer = undefined;
          void reload();
        }, 180);
      },
      () => {
        if (!disposed) setError(true);
      },
    );
    return () => {
      disposed = true;
      requestReload.current = () => {};
      clearTimeout(timer);
      stop();
    };
  }, [scope, environmentId, stale, loadSnapshot]);

  const save = async (input: ChangeDirection) => {
    if (pending.current || stale || !canWrite) return false;
    pending.current = true;
    setBusy(true);
    try {
      await readTasksWebClient(environmentId).bots.changeDirection(input);
      setDraftSeed(undefined);
      setScreen(input.action === "archive" ? { kind: "index" } : { kind: "show", id: input.id });
      setSnapshot(null);
      requestReload.current();
      return true;
    } catch {
      toastManager.add({
        type: "error",
        title: gt`Could not confirm the change. Review the current work.`,
      });
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  const activeId =
    screen.kind === "show" ? screen.id : screen.kind === "launch" ? screen.original.id : null;
  const current = snapshot?.directions.find((item) => item.id === activeId);
  const progress = current && snapshot ? reviewRun(current, snapshot.teamTasks) : null;
  const review = current && snapshot ? reviewDirection(current.brief, snapshot.tasks) : null;
  const launch = async (input: StartDirection) => {
    if (
      pending.current ||
      stale ||
      !canLaunch ||
      error ||
      (!current?.assigned && !(current?.proposed && input.acceptProposal)) ||
      current.run ||
      current.id !== input.id ||
      current.version !== input.expectedVersion ||
      current.inputHold ||
      review?.changed ||
      !prepareTeam(current.brief.team, specialists) ||
      input.assignments.some(
        ({ agentId, agentUpdatedAt }) =>
          specialists.available.get(agentId)?.agent.updatedAt !== agentUpdatedAt,
      )
    )
      return false;
    pending.current = true;
    setBusy(true);
    try {
      await readTasksWebClient(environmentId).bots.startDirection(input);
      setSnapshot(null);
      setScreen({ kind: "show", id: input.id });
      return true;
    } catch {
      // The response can be lost after the server commits. Never retry a write.
      return false;
    } finally {
      requestReload.current();
      pending.current = false;
      setBusy(false);
    }
  };
  const edit = (original: LeadDirection | null) =>
    setScreen({
      kind: "edit",
      original,
      reviewing: false,
      id: original?.id ?? randomUUID(),
    });
  const title =
    screen.kind === "launch"
      ? gt`Review team launch`
      : screen.kind === "edit"
        ? screen.reviewing
          ? gt`Review handover`
          : screen.original
            ? gt`Edit direction`
            : gt`New direction`
        : screen.kind === "release"
          ? gt`Take back responsibility`
          : screen.kind === "archive"
            ? gt`Archive direction`
            : screen.kind === "index"
              ? gt`Day overview`
              : gt`Directions`;
  const discuss = (direction: LeadDirection) => {
    const target = scopeThreadRef(environmentId, bot.threadId);
    const store = useComposerDraftStore.getState();
    const draft = store.getComposerDraft(target);
    // Keep an unrelated draft and any pending attachments intact.
    if (
      draft &&
      (draft.prompt.trim() ||
        draft.images.length ||
        draft.files.length ||
        draft.persistedAttachments.length ||
        draft.reviewComments.length ||
        draft.terminalContexts.length ||
        draft.threadContexts.length ||
        draft.previewAnnotations.length ||
        draft.environmentContexts.length)
    ) {
      toastManager.add({
        type: "info",
        title: gt`Your existing draft is still in the chat. Finish it first.`,
      });
    } else {
      const question = gt`Check the current tasks. What is at risk, what is already done and which decisions do you need from me? Do not change anything yet.`;
      store.setPrompt(target, `${direction.brief.goal}\n\n${question}`);
    }
    onClose();
    openChat();
  };

  const contents = (
    <>
      {" "}
      {stale ? (
        <DialogPanel>
          <p
            role="alert"
            className="text-sm"
          >{gt`The selection changed. Reopen this menu to review it.`}</p>
        </DialogPanel>
      ) : !snapshot || (error && mutable && screen.kind !== "launch") ? (
        <DialogPanel>
          {error ? (
            <div role="alert" className="space-y-3">
              <p className="text-sm">{gt`Could not load directions.`}</p>
              <Button
                variant="outline"
                onClick={() => {
                  setError(false);
                  requestReload.current();
                }}
              >{gt`Retry`}</Button>
            </div>
          ) : (
            <span className="text-sm text-muted-foreground" role="status">{gt`Loading…`}</span>
          )}
        </DialogPanel>
      ) : screen.kind === "launch" ? (
        <DirectionLaunch
          scope={scope}
          environmentId={environmentId}
          original={screen.original}
          current={current}
          snapshot={snapshot}
          specialists={specialists}
          canLaunch={canLaunch && !error}
          busy={busy}
          onLaunch={launch}
          onBack={() => setScreen({ kind: "show", id: screen.original.id })}
        />
      ) : screen.kind === "edit" ? (
        <DirectionForm
          seed={draftSeed}
          environmentId={environmentId}
          scope={scope}
          specialists={specialists}
          snapshot={snapshot}
          original={screen.original}
          reviewing={screen.reviewing}
          busy={busy}
          onReview={(reviewing) => setScreen({ ...screen, reviewing })}
          onBack={() => {
            setDraftSeed(undefined);
            return setScreen(
              screen.original ? { kind: "show", id: screen.original.id } : { kind: "index" },
            );
          }}
          onSave={(brief) =>
            save({
              ...scope,
              id: screen.id,
              expectedVersion: screen.original?.version ?? 0,
              action: "assign",
              brief,
            })
          }
        />
      ) : screen.kind === "release" || screen.kind === "archive" ? (
        <>
          <DialogPanel>
            <h3 dir="auto" className="font-medium wrap-anywhere">
              {screen.original.brief.goal}
            </h3>
            <p className="text-sm text-muted-foreground">
              {screen.kind === "release"
                ? gt`You take over from the lead. The brief leaves its next work context. Tasks keep running and earlier messages stay in the chat.`
                : gt`This direction leaves the active list. Tasks and chats stay in Up. Nothing will be stopped or marked done.`}
            </p>
            {screen.original.brief.team && screen.original.assigned ? (
              <p className="text-sm">{gt`No further assignments will start for this version. Stop running tasks separately in Tasks.`}</p>
            ) : null}
          </DialogPanel>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => setScreen({ kind: "show", id: screen.original.id })}
            >{gt`Cancel`}</Button>
            <Button
              disabled={busy}
              onClick={() =>
                void save({
                  ...scope,
                  id: screen.original.id,
                  expectedVersion: screen.original.version,
                  action: screen.kind,
                })
              }
            >
              {title}
            </Button>
          </DialogFooter>
        </>
      ) : current && review ? (
        <>
          <DialogPanel>
            <div>
              <span className="text-xs text-muted-foreground">
                {current.proposed
                  ? gt`Lead’s proposal`
                  : current.assigned
                    ? gt`With your lead`
                    : gt`With you`}
              </span>
              <h3 className="text-base font-medium wrap-anywhere" dir="auto">
                {current.brief.goal}
              </h3>
            </div>
            {current.inputHold && (
              <div
                role="status"
                className="aleph-reveal flex flex-wrap items-start gap-2 border-s-2 border-amber-500/60 ps-3 text-[13px] leading-relaxed"
              >
                <div className="min-w-0 flex-1 basis-52">
                  <p className="font-medium">{gt`Sources changed`}</p>
                  <p className="text-muted-foreground">
                    {current.inputHold.reason === "review"
                      ? gt`A source case needs a decision. Resolve it first. Completed work is still available.`
                      : current.inputHold.replacements?.length
                        ? gt`An updated result is ready. Compare it before sending it to the team.`
                        : gt`The team used a result that has since changed. Review the affected tasks before continuing.`}
                  </p>
                </div>
                {openCase &&
                  current.inputHold.cases.map((id, i) => (
                    <Button key={id} size="sm" variant="outline" onClick={() => openCase(id)}>
                      {gt`Open source case`}
                      {current.inputHold!.cases.length > 1 ? " " + (i + 1) : ""}
                    </Button>
                  ))}
              </div>
            )}
            {progress ? (
              <RepeatChanged
                key={progress.run.id + "-refresh"}
                original={current}
                review={review}
                work={progress}
                scope={scope}
                specialists={specialists}
                environmentId={environmentId}
                reload={() => requestReload.current()}
                onClose={onClose}
              />
            ) : null}
            {progress ? (
              <DirectionProgress
                reloadDirection={() => requestReload.current()}
                key={progress.run.id}
                review={progress}
                sourcesOnHold={!!current.inputHold}
                specialists={specialists}
                environmentId={environmentId}
                scope={scope}
                onClose={onClose}
                onOpenChat={() => {
                  onClose();
                  openChat();
                }}
              />
            ) : null}
            {canLaunch &&
            (current.assigned || current.proposed) &&
            current.brief.team &&
            !current.run ? (
              <div className="space-y-1">
                <Button
                  disabled={
                    (!!current.proposed && !!current.brief.preparation?.conflicts.length) ||
                    !!current.inputHold ||
                    !!review.changed ||
                    !prepareTeam(current.brief.team, specialists)
                  }
                  onClick={() => setScreen({ kind: "launch", original: current })}
                >{gt`Review team launch`}</Button>
                {review.changed ? (
                  <p className="text-xs text-muted-foreground">{gt`Linked tasks changed. Edit this direction and review the current work before starting.`}</p>
                ) : null}
              </div>
            ) : null}
            <BriefDetails direction={current.brief} />
            {!progress ? <TeamDetails team={current.brief.team} specialists={specialists} /> : null}
            <ScopeReview
              snapshot={snapshot}
              environmentId={environmentId}
              canWrite={current.assigned && canWrite}
              onClose={onClose}
              preview={false}
              review={review}
            />
          </DialogPanel>
          {canWrite ? (
            <DialogFooter className="flex-wrap">
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  setScreen({ kind: current.assigned ? "release" : "archive", original: current })
                }
              >
                {current.assigned ? gt`Take back` : gt`Archive direction`}
              </Button>
              <Button
                size="sm"
                variant={current.assigned ? "outline" : "default"}
                onClick={() => edit(current)}
              >
                {current.proposed
                  ? gt`Edit proposal`
                  : current.assigned
                    ? gt`Edit direction`
                    : gt`Hand over`}
              </Button>
              {current.assigned && !progress ? (
                <Button size="sm" onClick={() => discuss(current)}>{gt`Discuss with lead`}</Button>
              ) : null}
            </DialogFooter>
          ) : null}
        </>
      ) : (
        <>
          <DialogPanel>
            {canWrite && (
              <CompanyInbox
                environmentId={environmentId}
                projectId={scope.projectId}
                onDraft={(draft) => {
                  setDraftSeed(draft);
                  edit(null);
                }}
              />
            )}
            <DayOverview
              environmentId={environmentId}
              sessionId={sessionId}
              scope={scope}
              snapshot={snapshot}
              onClose={onClose}
              onPick={(item) => setScreen({ kind: "show", id: item.id })}
            />
          </DialogPanel>
          <DialogFooter>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt`Refresh`}
              onClick={() => requestReload.current()}
            >
              <RefreshCwIcon />
            </Button>
            {canWrite ? (
              <Button onClick={() => edit(null)}>
                <PlusIcon />
                {gt`New direction`}
              </Button>
            ) : null}
          </DialogFooter>
        </>
      )}
    </>
  );
  if (page) {
    const leave = () => {
      if (busy) return;
      if (screen.kind === "show" && !initialId) setScreen({ kind: "index" });
      else onClose();
    };
    return (
      <WorkspaceViewLayout
        title={title}
        inset={false}
        navigateOnEscape={false}
        leadingAction={{
          icon: <ArrowLeftIcon className="size-4" />,
          ariaLabel: gt`Back`,
          onClick: leave,
          disabled: busy,
        }}
        onNavigateBack={leave}
        toolbar={
          <div className="no-drag flex flex-1 items-center justify-end gap-1 text-[13px] text-muted-foreground">
            <span className="truncate">{name}</span>
          </div>
        }
      >
        <div className="mx-auto flex h-full min-h-0 w-full max-w-3xl flex-1 flex-col pt-2 [&_[data-slot=dialog-footer]]:rounded-none [&_[data-slot=dialog-footer]]:bg-transparent [&_[data-slot=dialog-footer]]:border-border/60">
          {contents}
        </div>
      </WorkspaceViewLayout>
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogPopup bottomStickOnMobile className="sm:max-w-xl" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 pe-6">
            {screen.kind === "show" ? (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={gt`Back`}
                onClick={() => setScreen({ kind: "index" })}
              >
                <ArrowLeftIcon />
              </Button>
            ) : null}
            {title}
          </DialogTitle>
          <DialogDescription className="truncate">
            <bdi>{name}</bdi>
            {project ? (
              <>
                {" "}
                ·{" "}
                <bdi>
                  {isScratchProject(project, scratchWorkspaceRootFor(environmentId))
                    ? gt`No project`
                    : project.title}
                </bdi>
              </>
            ) : null}
          </DialogDescription>
        </DialogHeader>
        {contents}
      </DialogPopup>
    </Dialog>
  );
}
