import { useState, useRef, useEffect, useMemo } from "react";
import { useGT } from "gt-react";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  CheckIcon,
  FileTextIcon,
  LayersIcon,
  UsersRoundIcon,
  SearchIcon,
  ClipboardListIcon,
} from "lucide-react";
import {
  artifactMarkdownLink,
  captureDirectionTask,
  matchesDirectionTask,
  resolveWorkspace,
  BOTS_RPC_METHODS,
  type Bot,
  type StaffSnapshot,
} from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  Dialog,
  DialogTitle,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
} from "../../../../apps/web/src/components/ui/dialog.tsx";
import { formatComposerTaskQuote } from "../../../../apps/web/src/components/chat/composerTaskDrag.ts";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { useEnvironmentSessionId } from "../../../../apps/web/src/state/session.ts";
import { useSidebarProjectSnapshots } from "../ui/useWorkspaceData.ts";
import { taskProjectsOf } from "../ui/taskProjects.ts";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";
import { BotAvatar, useBots } from "../bots/botData.tsx";
import { WorkspaceHome, type View } from "../workspaces/WorkspaceHome.tsx";
import { useArtifacts } from "../artifacts/artifactData.ts";
import { type Change, RosterEditor } from "./RosterEditor.tsx";
import { Dispatch } from "./Dispatch.tsx";
import { usePauseStatus } from "./GlobalPause.tsx";
import { SpokenNote } from "./Station.tsx";
import {
  type Transfer,
  type Parcel,
  parcelKey,
  agentParcel,
  documentParcel,
  fits,
  requests,
} from "./relay.ts";
import { prepareDraft } from "./suggestion.ts";
import { workPage } from "./WorkTabs.tsx";
import { overview, type Overview } from "./workCenterModel.ts";

type DocumentItem = Extract<Parcel, { kind: "document" }>;
type TaskItem = Extract<Parcel, { kind: "task" }>;
function name(p: Parcel) {
  switch (p.kind) {
    case "agent":
      return p.bot.agent.name;
    case "document":
      return p.artifact.title;
    case "team":
      return p.crew.roster.name;
    case "task":
      return p.task.title;
    case "method":
      return p.method.name;
    case "files":
      return p.files.map((f) => f.name).join(", ");
    case "tabs":
      return "Chromium";
  }
}
function Face({ p }: { p: Parcel }) {
  if (p.kind === "agent")
    return <BotAvatar appearance={p.bot.appearance} state="idle" size={26} id={p.bot.agent.id} />;
  const Icon =
    p.kind === "team"
      ? UsersRoundIcon
      : p.kind === "method"
        ? LayersIcon
        : p.kind === "task"
          ? ClipboardListIcon
          : FileTextIcon;
  return (
    <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-muted/75">
      <Icon className="size-4 text-muted-foreground" />
    </span>
  );
}
async function verifyTask({ task, environmentId, projectId }: TaskItem) {
  const current = (
    await readTasksWebClient(environmentId).tasks.items({ ids: [task.id], omitText: true })
  ).tasks[0];
  if (
    !current ||
    current.projectId !== projectId ||
    current.archivedAt ||
    !matchesDirectionTask(current, captureDirectionTask(task))
  )
    throw Error();
}
async function verifyDocument({ artifact, environmentId, projectId }: DocumentItem) {
  const live = await readTasksWebClient(environmentId).artifacts.get({ id: artifact.id });
  if (
    live.projectId !== projectId ||
    live.archivedAt ||
    live.currentVersion !== artifact.currentVersion
  )
    throw Error();
}
export default function TransferDialog({ request }: { request: Transfer }) {
  const gt = useGT(),
    navigate = useNavigate();
  const { first } = request;
  const { environmentId, projectId } = first;
  const place = { environmentId, projectId };
  const project = taskProjectsOf(useSidebarProjectSnapshots(false)).find(
    (p) => p.environmentId === environmentId && p.id === projectId,
  );
  const session = useEnvironmentSessionId(environmentId);
  const [start] = useState(session);
  const access = useTasksWebAccess(environmentId);
  const { bots: all, loaded, failed } = useBots(environmentId);
  const bots = useMemo(
    () => all.filter((b) => b.projectId === projectId && b.agent.enabled && !b.agent.archivedAt),
    [all, projectId],
  );
  const [second, pick] = useState(request.second);
  const [view, change] = useState<View>();
  const [filter, search] = useState(""),
    [text, write] = useState("");
  const [error, warn] = useState(""),
    [busy, wait] = useState(false);
  const blocked = usePauseStatus();
  const [chosen, select] = useState(0);
  const [data, set] = useState<Overview>();
  const [staff, people] = useState<StaffSnapshot>();
  const lock = useRef(false),
    mounted = useRef(true);
  const current = useRef(session);
  const identity = useRef(all);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- validate visible transfer participants once async document reads finish.
  useEffect(() => {
    current.current = session;
    identity.current = all;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ignore slow document reads after closing transfer.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const enabled =
    !!project && start === session && access.canReadAgents && access.canReadTasks && !failed;
  const methods = useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.workspaces);
  const canStaff = useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.staff);
  const canWrite =
    useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.changeStaff) &&
    access.canMutateAgents &&
    access.canMutateTasks;
  const { artifacts } = useArtifacts(
    !second && enabled && ["method", "agent"].includes(first.kind) ? [environmentId] : [],
  );
  const client = readTasksWebClient(environmentId);
  const staffError = gt`Refresh and check the team members and project permissions.`;
  const withPeople =
    canStaff && (first.kind === "team" || second?.kind === "team" || first.kind === "task");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- source lists are scoped to this one open menu.
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    if (!second && ["team", "agent", "document"].includes(first.kind))
      void overview(
        environmentId,
        projectId,
        null,
        methods && first.kind === "document",
        false,
        () => !live,
      )
        .then((v) => {
          if (live) set(v);
        })
        .catch(() => {
          if (live) set(undefined);
        });
    if (withPeople)
      void readTasksWebClient(environmentId)
        .bots.staff({ projectId })
        .then((v) => {
          if (live) people(v);
        })
        .catch(() => {
          if (live) warn(staffError);
        });
    return () => {
      live = false;
    };
  }, [environmentId, projectId, enabled, withPeople, first.kind, second, methods, staffError]);
  const destination: Parcel[] = [];
  if (!second) {
    for (const bot of bots) destination.push(agentParcel(environmentId, bot));
    for (const crew of staff?.crews ?? [])
      if (!crew.archived) destination.push({ ...place, kind: "team", crew });
    for (const artifact of artifacts)
      if (artifact.projectId === projectId && !artifact.archivedAt)
        destination.push(documentParcel(artifact));
    for (const method of data?.workspace?.methods ?? [])
      destination.push({ ...place, method, kind: "method" });
    for (const task of data?.tasks ?? []) destination.push({ ...place, kind: "task", task });
  }
  const list = destination.filter(
    (b) => fits(first, b) && name(b).toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const valid = second && fits(first, second);
  const sources = second ? [first, second] : [first];
  const agents = sources.flatMap((p) => (p.kind === "agent" ? [p.bot] : []));
  const target = agents[0];
  const method = sources.find((p) => p.kind === "method");
  const team = sources.find((p) => p.kind === "team");
  const subject = sources.find((p) => p.kind === "task");
  const doc = sources.find((p) => p.kind === "document");
  const dropped = sources.find((p) => p.kind === "files");
  const currentCrew = staff?.crews.find((c) => c.roster.id === team?.crew.roster.id && !c.archived);
  const present = (bot: Bot) =>
    identity.current.some(
      (b) =>
        b.projectId === projectId &&
        b.threadId === bot.threadId &&
        b.agent.id === bot.agent.id &&
        b.agent.updatedAt === bot.agent.updatedAt &&
        b.agent.enabled &&
        !b.agent.archivedAt,
    );
  const expired =
    (loaded &&
      agents.some(
        (b) =>
          !bots.some(
            (p) =>
              p.agent.id === b.agent.id &&
              p.agent.updatedAt === b.agent.updatedAt &&
              p.threadId === b.threadId,
          ),
      )) ||
    !!(team && staff && currentCrew?.revision !== team.crew.revision);
  const fresh = () => mounted.current && start === current.current && agents.every(present);
  const close = () => requests.close(request.key);
  const exit = () => {
    close();
    void navigate(workPage(environmentId, "screens", projectId));
  };
  const send: Change = async (action) => {
    if (lock.current || !fresh() || !canWrite || blocked) throw Error();
    lock.current = true;
    try {
      if (subject) await verifyTask(subject);
      if (team) {
        const crews = (await client.bots.staff({ projectId })).crews;
        if (
          !crews.some(
            (c) =>
              c.roster.id === team.crew.roster.id &&
              c.revision === team.crew.revision &&
              !c.archived,
          )
        )
          throw Error();
      }
      if (!fresh()) throw Error();
      await client.bots.changeStaff({ projectId, change: action });
    } finally {
      lock.current = false;
    }
  };
  const startCase = async () => {
    if (lock.current || !method || !enabled) return;
    lock.current = true;
    wait(true);
    warn("");
    try {
      const index = await client.bots.workspaces({ projectId });
      const live = index.methods.find(
        (m) => m.id === method.method.id && m.version === method.method.version,
      );
      if (!live) throw Error();
      const path = resolveWorkspace(index.methods, live.id);
      if (!path.ok) throw Error();
      const files = [...(dropped?.files ?? [])];
      if (doc) await verifyDocument(doc);
      if (doc && !index.linkedInputs) {
        const { id, currentVersion, kind, title } = doc.artifact;
        const version = await client.artifacts.getVersion({ id, version: currentVersion });
        const stem = title.replace(/[^\p{L}\p{N}_. -]/gu, "_").slice(0, 100);
        files.push(
          new File(
            [version.content],
            stem + "-v" + currentVersion + (kind === "markdown" ? ".md" : ".html.txt"),
            { type: "text/plain" },
          ),
        );
      }
      if (!fresh() || (!doc && !files.length) || files.length > 32) throw Error();
      change({
        kind: "start",
        method: live,
        linkedInputs: index.linkedInputs,
        stages: path.stages,
        seed: {
          ...(doc && index.linkedInputs
            ? {
                links: [
                  {
                    title: doc.artifact.title,
                    link: {
                      kind: "artifact",
                      id: doc.artifact.id,
                      version: doc.artifact.currentVersion,
                    },
                  },
                ],
              }
            : {}),
          name: (doc?.artifact.title ?? files[0]!.name).slice(0, 110),
          instructions: text,
          files,
        },
      });
    } catch {
      warn(gt`Check the file, permissions and workspace version before trying again.`);
    } finally {
      lock.current = false;
      wait(false);
    }
  };
  const actions = doc
    ? [gt`Review`, gt`Extract key facts`, gt`Ask a question`]
    : [gt`Check the task`, gt`Suggest next steps`, gt`Ask a question`];
  const message = async () => {
    if (!target || lock.current || !valid || !enabled) return;
    lock.current = true;
    wait(true);
    warn("");
    try {
      if (doc) await verifyDocument(doc);
      if (subject) await verifyTask(subject);
      const ref = doc
        ? artifactMarkdownLink(
            { id: doc.artifact.id, version: doc.artifact.currentVersion },
            doc.artifact.title,
          )
        : subject
          ? formatComposerTaskQuote({
              environmentId,
              taskId: subject.task.id,
              title: subject.task.title,
            })
          : null;
      if (!fresh() || !ref) throw Error();
      const prompt = [chosen === 2 ? "" : actions[chosen], ref, text.trim()]
        .filter(Boolean)
        .join("\n\n");
      if (!prepareDraft(place, target, prompt)) {
        warn(gt`Your existing draft is still in the chat. Finish it first.`);
        return;
      }
      close();
      void navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId, threadId: target.threadId },
      });
    } catch {
      warn(gt`The source or recipient changed. Pick them again.`);
    } finally {
      lock.current = false;
      wait(false);
    }
  };
  if (project && enabled && view)
    return (
      <WorkspaceHome
        project={project}
        projects={[project]}
        choose={() => {}}
        initial={view}
        close={close}
      />
    );
  const stale = !enabled || expired;
  const header = !second
    ? gt`Choose a destination`
    : agents.length === 2
      ? gt`Form a team`
      : method
        ? gt`Start with a document`
        : team
          ? gt`Give the team a task`
          : gt`Prepare an assignment`;
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !lock.current) close();
      }}
    >
      <DialogPopup className="w-[min(94vw,640px)] max-w-[660px]">
        <DialogHeader className="pe-12">
          <DialogTitle className="text-base">{header}</DialogTitle>
          <DialogDescription>{project?.name}</DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-4 text-sm">
          {stale ? (
            <p role="alert">{gt`The source or recipient changed. Pick them again.`}</p>
          ) : (
            <>
              <div className="flex items-center gap-2 rounded-xl bg-muted/50 px-3 py-2.5">
                {sources.map((p, i) => (
                  <div key={parcelKey(p)} className="flex min-w-0 flex-1 items-center gap-2">
                    {i === 1 && (
                      <ArrowRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <Face p={p} />
                    <span className="line-clamp-2 text-[13px] font-medium wrap-anywhere">
                      {name(p)}
                    </span>
                  </div>
                ))}
              </div>
              {!second ? (
                <>
                  <label className="flex items-center gap-2 rounded-lg border px-3 py-2">
                    <SearchIcon className="size-3.5 text-muted-foreground" />
                    <input
                      type="search"
                      className="min-w-0 flex-1 bg-transparent outline-none"
                      placeholder={gt`Search`}
                      value={filter}
                      onChange={(e) => search(e.target.value)}
                    />
                  </label>
                  <div className="max-h-[45vh] overflow-auto">
                    {list.slice(0, 150).map((p) => (
                      <button
                        type="button"
                        className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-start hover:bg-muted"
                        key={parcelKey(p)}
                        onClick={() => {
                          pick(p);
                          warn("");
                        }}
                      >
                        <Face p={p} />
                        <span className="min-w-0 flex-1 truncate">{name(p)}</span>
                        <span className="text-xs text-muted-foreground">
                          {p.kind === "agent"
                            ? gt`Agent`
                            : p.kind === "task"
                              ? gt`Task`
                              : p.kind === "team"
                                ? gt`Team`
                                : p.kind === "method"
                                  ? gt({
                                      context: "An Aleph business process with stages and agents",
                                    })`Workspace`
                                  : gt`Document`}
                        </span>
                      </button>
                    ))}
                    {!list.length && (
                      <p className="p-3 text-muted-foreground">{gt`No matching items in this project.`}</p>
                    )}
                    {list.length > 150 && (
                      <p className="text-xs text-muted-foreground">{gt`Narrow the search to see more.`}</p>
                    )}
                  </div>
                </>
              ) : !valid ? null : method ? (
                <>
                  {doc && (
                    <p className="text-xs text-muted-foreground">{gt`This attaches a text copy of the saved version. Linked files and interactive state stay in the original. Choose the recipients at the next step.`}</p>
                  )}
                  <SpokenNote
                    {...place}
                    text={text}
                    setText={write}
                    label={gt`Instructions for this case`}
                  />
                  <div className="flex justify-end">
                    <Button
                      disabled={!access.canMutateTasks || busy || !methods}
                      onClick={() => void startCase()}
                    >
                      {gt`Choose recipients`}
                      <ArrowRightIcon />
                    </Button>
                  </div>
                </>
              ) : agents.length === 2 ? (
                <>
                  {canWrite && loaded ? (
                    <RosterEditor
                      {...place}
                      bots={bots}
                      origin={{ pair: agents }}
                      close={(id) => {
                        if (id) exit();
                        else close();
                      }}
                      send={send}
                      openDraft={(draft) => change({ kind: "edit", original: null, draft })}
                    />
                  ) : (
                    <p>{gt`Check project permissions.`}</p>
                  )}
                </>
              ) : team && subject ? (
                <>
                  {!canWrite ? (
                    <p>{gt`Check project permissions.`}</p>
                  ) : staff && currentCrew ? (
                    <>
                      <p className="text-xs text-muted-foreground">{gt`This creates linked assignments. The source task, its owner and its status stay in place. Review each role before starting.`}</p>
                      <Dispatch
                        {...place}
                        bots={bots}
                        origin={{
                          crew: currentCrew,
                          goal: [
                            subject.task.title,
                            formatComposerTaskQuote({
                              environmentId,
                              taskId: subject.task.id,
                              title: subject.task.title,
                            }),
                          ]
                            .filter(Boolean)
                            .join("\n\n")
                            .slice(0, 4000),
                        }}
                        data={staff}
                        send={send}
                        close={close}
                        launched={exit}
                      />
                    </>
                  ) : (
                    <p>{gt`Loading…`}</p>
                  )}
                </>
              ) : (
                <>
                  <div className="flex flex-wrap gap-1">
                    {actions.map((a, i) => (
                      <Button
                        size="sm"
                        key={a}
                        variant={i === chosen ? "secondary" : "ghost"}
                        aria-pressed={i === chosen}
                        onClick={() => select(i)}
                      >
                        {i === chosen && <CheckIcon />}
                        {a}
                      </Button>
                    ))}
                  </div>
                  <SpokenNote
                    {...place}
                    text={text}
                    setText={write}
                    label={chosen === 2 ? gt`What do you want to know?` : gt`Add instructions`}
                  />
                  <p className="text-xs text-muted-foreground">{gt`You will see the reference and instructions in the agent’s chat before sending.`}</p>
                  <div className="flex justify-end">
                    <Button
                      disabled={busy || !target || !loaded || (chosen === 2 && !text.trim())}
                      onClick={() => void message()}
                    >
                      {gt`Open a chat draft`}
                      <ArrowUpRightIcon />
                    </Button>
                  </div>
                </>
              )}
              {error && (
                <p role="alert" className="text-xs text-destructive">
                  {error}
                </p>
              )}
              {!request.second && second && (
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    pick(undefined);
                    warn("");
                  }}
                >{gt`Choose again`}</Button>
              )}
            </>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
