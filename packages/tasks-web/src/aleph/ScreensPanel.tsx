import { DeskCanvas } from "./DeskCanvas.tsx";
import { ActivityPointer, PointerSwitch, useCursor } from "./ActivityPointer.tsx";
import { useState, useEffect, useRef, useMemo, type KeyboardEvent } from "react";
import { useDesktopEntrance } from "./WorkMotion.tsx";
import { Routines } from "./Routines.tsx";
import { TimeShift } from "./TimeShift.tsx";
import { addFrame, useRecording, matchesScreen, RecordingNotice } from "./ScreenHistory.tsx";
import { useEnvironmentSessionId } from "../../../../apps/web/src/state/session.ts";
import { PinButton } from "./DesktopWatch.tsx";
import { useGT } from "gt-react";
import {
  MonitorIcon,
  ArrowLeftIcon,
  CircleDotIcon,
  PlusIcon,
  HandIcon,
  PlayIcon,
  MessageCircleIcon,
  PowerIcon,
  SendIcon,
  GlobeIcon,
  FolderIcon,
  FileIcon,
  SheetIcon,
  AppWindowMacIcon,
  CopyIcon,
  CheckIcon,
  ShieldCheckIcon,
} from "lucide-react";

import { canRunWorkspaceStage, TaskId } from "@t3tools/tasks-contracts/v1";
import { useOpenTask } from "../ui/openTask.ts";
import { useDemonstration, LessonEditor, LessonIntro, SavedLessons } from "./Demonstration.tsx";
import { DesktopHub, useWorkforce, type HubProps } from "./DesktopHub.tsx";
import type {
  ScreenAction,
  ScreenApp,
  Screens,
} from "../../../computer-use-contracts/src/screens.ts";
import { createComputerUseWebRpcClient } from "../../../computer-use-web/src/rpc/computerUseRpcClient.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Input } from "../../../../apps/web/src/components/ui/input.tsx";
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";
import { BotAvatar } from "../bots/botData.tsx";
import { Choice } from "../workspaces/Fields.tsx";

const keyNames: Record<string, string> = {
  Enter: "Return",
  Backspace: "BackSpace",
  Delete: "Delete",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Home: "Home",
  End: "End",
  Tab: "Tab",
  Escape: "Escape",
  PageUp: "Prior",
  PageDown: "Next",
  " ": "space",
};
const deps =
  "sudo pacman -S --needed xorg-server-xvfb python-gobject at-spi2-core gtk3 libxtst dbus openbox chromium mousepad";
type Props = Pick<
  HubProps,
  | "environmentId"
  | "focusTask"
  | "projectId"
  | "bots"
  | "chat"
  | "lead"
  | "openDraft"
  | "workspace"
  | "openTeam"
> & { initialDesktop?: string | undefined };

export default function ScreensPanel({
  environmentId,
  projectId,
  focusTask,
  bots,
  chat,
  lead,
  openDraft,
  openTeam,
  workspace,
  initialDesktop,
}: Props) {
  const [panel, show] = useState<HubProps["initial"]>(focusTask ? "jobs" : "home");
  const lesson = useDemonstration({ environmentId, projectId });
  const task = useOpenTask();
  const candidates = bots.filter((b) => canRunWorkspaceStage(b.agent, projectId));
  const gt = useGT();
  const api = useMemo(() => createComputerUseWebRpcClient(environmentId), [environmentId]);
  const [data, setData] = useState<Screens>();
  const [focus, select] = useState(initialDesktop ?? "");
  const [chosen, pick] = useState("");
  const [title, rename] = useState("");
  const [form, creating] = useState(false);
  const [trail, remember] = useState<{
    id: string;
    thread: string;
    observations: Screens["observations"];
  }>();
  const [problem, warn] = useState("");
  const [busy, wait] = useState(false);
  const [draft, type] = useState("");
  const [pasting, inserting] = useState(false);
  const [preview, setPreview] = useState<{
    id: string;
    thread: string;
    mask?: number | undefined;
    version?: number | undefined;
    task?: string | undefined;
    image: string;
  }>();
  const [confirm, check] = useState("");
  const [copied, markCopied] = useState(false);
  const [offline, setOffline] = useState(false);
  const reload = useRef<() => void>(() => {});
  const seq = useRef(0);
  const spool = useRef(Promise.resolve());
  const apps: Record<ScreenApp, { name: string; icon: typeof MonitorIcon }> = {
    browser: { name: gt`Browser`, icon: GlobeIcon },
    editor: { name: gt`Text editor`, icon: FileIcon },
    files: { name: gt`Files`, icon: FolderIcon },
    writer: { name: "Writer", icon: FileIcon },
    calc: { name: "Calc", icon: SheetIcon },
  };
  const live =
    data?.items.filter((s) =>
      bots.some((b) => (s.worker ? s.worker.agentId === b.agent.id : b.threadId === s.thread)),
    ) ?? [];
  const available = bots.filter(
    (b) =>
      b.agent.enabled &&
      !b.agent.archivedAt &&
      b.agent.runOn == null &&
      !live.some((s) => s.thread === b.threadId),
  );
  const detached = bots.filter((b) => data?.detached.includes(b.threadId));
  const current = live.find((s) => s.id === focus);
  const currentBot = bots.find((b) =>
    current?.worker ? current.worker.agentId === b.agent.id : b.threadId === current?.thread,
  );
  const owner = available.find((b) => b.threadId === chosen) ?? available[0];
  const opened = form;
  const gallery = !form && !current && !lesson.session;
  const staff = useWorkforce({ environmentId, projectId }, gallery, focusTask);
  const id = opened ? "" : (current?.id ?? "");
  const entry = useDesktopEntrance(id);
  const manual = !!current?.manual;
  const session = useEnvironmentSessionId(environmentId);
  const recording = useRecording();
  const showCursor = useCursor();
  const trace =
    recording &&
    current &&
    matchesScreen(recording, { display: current, environmentId, projectId, session })
      ? recording.token
      : undefined;
  const holder = current?.thread;
  const image =
    preview &&
    preview.id === id &&
    preview.thread === holder &&
    preview.mask === current?.privacy?.revision &&
    preview.task === current?.worker?.taskId &&
    preview.version === current?.controlVersion
      ? preview.image
      : "";
  function guarded(action: ScreenAction): ScreenAction {
    if (!("id" in action)) return action;
    const desk = live.find((s) => s.id === action.id);
    // Keep an explicit address from older open panels, so a transfer cannot
    // silently retarget a pending operation.
    return desk
      ? {
          ...action,
          expectedThread: action.expectedThread ?? desk.thread,
          ...(desk.controlVersion !== undefined
            ? { expectedControl: action.expectedControl ?? desk.controlVersion }
            : {}),
        }
      : action;
  }
  const message = gt`Cannot open the display. Check the Linux packages below and try again.`;
  const refreshFailure = gt`Could not refresh the display. Try reconnecting.`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hold one polling subscription for the visible screen and resync on explicit reconnect.
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      const version = seq.current;
      if (!document.hidden) {
        try {
          const stamp = Date.now();
          const response = await api.screen(
            id
              ? {
                  kind: "frame",
                  cursor: showCursor,
                  id,
                  ...(holder ? { expectedThread: holder } : {}),
                  ...(trace ? { trace } : {}),
                }
              : { kind: "list" },
          );
          const { frame, ...next } = response;
          if (active && seq.current === version) {
            if (trace && !document.hidden) addFrame(trace, response, stamp);
            if (id && holder) remember({ id, thread: holder, observations: response.observations });
            setData((prev) =>
              next.capacity
                ? next
                : { ...next, ...(prev?.capacity ? { capacity: prev.capacity } : {}) },
            );
            setOffline(false);
            const display = next.items.find((d) => d.id === id && d.thread === holder);
            if (frame && holder && display)
              setPreview({
                id,
                thread: holder,
                mask: display.privacy?.revision,
                version: display.controlVersion,
                task: display.worker?.taskId,
                image: "data:image/jpeg;base64," + frame,
              });
          }
        } catch {
          if (active && seq.current === version) {
            setOffline(true);
            if (id)
              void api.screen({ kind: "list" }).then(
                (d) => {
                  if (active && seq.current === version) setData(d);
                },
                () => {},
              );
          }
        }
      }
      if (active && seq.current === version)
        timer = setTimeout(
          () => void load(),
          document.hidden ? 4000 : id ? (manual ? 325 : 1100) : 3500,
        );
    }
    reload.current = () => {
      if (!active) return;
      clearTimeout(timer);
      seq.current++;
      void load();
    };
    const onVisible = () => {
      if (!document.hidden) reload.current();
    };
    document.addEventListener("visibilitychange", onVisible);
    void load();
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisible);
      seq.current++;
      clearTimeout(timer);
    };
  }, [api, id, manual, holder, trace, reload, showCursor]);
  // The display server can hand the same id to another thread. Clear pending input and confirmation on either change.
  const ownerKey = JSON.stringify([
    id,
    holder,
    session,
    projectId,
    current?.controlVersion,
    current?.worker?.taskId,
    current?.privacy?.revision,
  ]);
  const [inputOwner, setInputOwner] = useState(ownerKey);
  if (inputOwner !== ownerKey) {
    setInputOwner(ownerKey);
    inserting(false);
    type("");
    check("");
    setPreview(undefined);
  }
  const actionLock = useRef(false);
  const act = async (action: ScreenAction) => {
    if (actionLock.current || busy || pasting) return false;
    actionLock.current = true;
    seq.current++;
    wait(true);
    warn("");
    check("");
    try {
      const next = await api.screen(guarded(action));
      if (action.kind === "privacy") setPreview(undefined);
      if (action.kind === "privacy" || (action.kind === "learn" && action.mode === "clear"))
        remember(undefined);
      lesson.capture(action, next);
      if (action.kind === "create") {
        select(next.items.find((s) => s.thread === action.thread)?.id ?? "");
        creating(false);
        rename("");
        pick("");
      }
      setData(next);
      setOffline(false);
      return true;
    } catch {
      warn(
        action.kind === "create"
          ? message
          : gt`Could not complete the action. Check the session and selected program.`,
      );
      return false;
    } finally {
      actionLock.current = false;
      wait(false);
      reload.current();
    }
  };
  const send = (action: ScreenAction, after?: (ok: boolean) => void) => {
    if (!id || !manual || busy || offline || actionLock.current) return;
    const epoch = seq.current;
    const message = guarded(
      action.kind === "click" && lesson.session?.phase === "live"
        ? { ...action, describe: true }
        : action,
    );
    spool.current = spool.current.then(async () => {
      if (epoch !== seq.current) {
        after?.(false);
        return;
      }
      try {
        const response = await api.screen(message);
        if (epoch === seq.current) lesson.capture(action, response);
        after?.(epoch === seq.current);
      } catch {
        after?.(false);
        if (epoch === seq.current) {
          // Never type the remainder of an input sequence after a failed click.
          warn(gt`Input interrupted. Check the active field before continuing.`);
          reload.current();
        }
      }
    });
  };
  function keydown(event: KeyboardEvent<HTMLImageElement>) {
    if (!manual || event.nativeEvent.isComposing) return;
    const del = keyNames[event.key];
    const letter = event.key.length === 1 && /^[a-zA-Z0-9]$/.test(event.key);
    if (!del && !letter) {
      if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        send({ kind: "paste", id, text: event.key });
      }
      return;
    }
    if (event.metaKey || (event.ctrlKey && event.key.toLowerCase() === "v")) return;
    event.preventDefault();
    event.stopPropagation();
    const keys = [
      ...(event.ctrlKey ? ["Control_L"] : []),
      ...(event.altKey ? ["Alt_L"] : []),
      ...(event.shiftKey ? ["Shift_L"] : []),
      del ?? event.key.toLowerCase(),
    ];
    send({ kind: "key", id, keys });
  }
  const disabled = !owner || busy || !data?.supported || data.capacity?.remaining === 0;
  const back = () => {
    creating(false);
    select("");
    lesson.clear();
    warn("");
    check("");
  };
  const goLesson = () => {
    show("jobs");
    back();
  };
  const editor = lesson.session ? (
    <LessonEditor
      lesson={lesson}
      bots={candidates}
      manual={manual}
      owner={currentBot}
      environmentId={environmentId}
      projectId={projectId}
      preview={() => api.screen(guarded({ kind: "preview", id }))}
      open={openDraft}
      send={staff.send}
      showJobs={goLesson}
      leave={back}
    />
  ) : null;
  const caution = gt`Each desktop has its own screen, input and temporary app profile. It shares your Linux account and file permissions. Save your work outside the temporary profile before closing.`;
  return (
    <div className="@container mx-auto w-full max-w-[1280px] space-y-3 px-5 pb-5 text-sm">
      {recording && (!trace || opened || lesson.session || lesson.ready) && (
        <RecordingNotice
          active={recording}
          {...(recording.environmentId === environmentId &&
          recording.projectId === projectId &&
          !lesson.session &&
          !lesson.ready
            ? {
                focus: () => {
                  creating(false);
                  select(recording.display.id);
                  warn("");
                },
              }
            : {})}
        />
      )}
      {!gallery && !lesson.session && (
        <div
          className="aleph-scroll flex items-center gap-1.5 overflow-x-auto border-b pb-2 empty:hidden"
          onKeyDown={(event) => {
            if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            const buttons = Array.from(
              event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
            );
            const pos = buttons.findIndex((b) => b === event.target);
            if (pos === -1) return;
            event.preventDefault();
            buttons[
              (pos + (event.key === "ArrowLeft" ? -1 : 1) + buttons.length) % buttons.length
            ]?.focus();
          }}
        >
          <Button size="sm" variant="ghost" onClick={back} disabled={busy}>
            <ArrowLeftIcon />
            {gt`Overview`}
          </Button>
          {live.map((s) => (
            <Button
              variant={id === s.id ? "secondary" : "ghost"}
              aria-pressed={id === s.id}
              disabled={busy}
              className="shrink-0"
              key={s.id}
              title={[s.name, s.manual ? gt`You have control` : gt`Agent has control`].join(" · ")}
              size="sm"
              onClick={() => {
                creating(false);
                lesson.clear();
                select(s.id);
                warn("");
              }}
            >
              <span
                className={
                  s.manual
                    ? "size-1.5 rounded-full bg-muted-foreground"
                    : "size-1.5 rounded-full bg-emerald-500"
                }
              />
              <bdi className="max-w-40 truncate">{s.name}</bdi>
            </Button>
          ))}
          {live.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              className="ms-auto shrink-0"
              disabled={busy}
              onClick={() => {
                creating(true);
                warn("");
              }}
            >
              <PlusIcon />
              {gt`New desktop`}
            </Button>
          )}
        </div>
      )}
      {offline && (
        <div role="alert" className="text-sm text-destructive">
          {refreshFailure}{" "}
          <Button
            size="xs"
            variant="ghost"
            onClick={() => reload.current()}
          >{gt`Reconnect`}</Button>
        </div>
      )}
      {problem && (
        <p role="alert" className="text-destructive">
          {problem}
        </p>
      )}
      {gallery && panel === "home" && (
        <SavedLessons
          lesson={lesson}
          resume={(saved) => {
            const desk = live.find((d) => d.id === saved.desktop && d.manual);
            select(desk?.id ?? "");
            lesson.restore(saved, desk?.id);
          }}
        />
      )}
      {gallery ? (
        <DesktopHub
          environmentId={environmentId}
          projectId={projectId}
          staff={staff}
          live={live}
          supported={!!data?.supported}
          capacity={data?.capacity}
          bots={candidates}
          lead={lead}
          chat={chat}
          openDraft={openDraft}
          openTeam={openTeam}
          workspace={workspace}
          focusTask={focusTask}
          initial={panel}
          report={show}
          restore={!!detached.length}
          select={(target) => {
            entry.capture(target);
            select(target);
          }}
          create={(training) => {
            warn("");
            lesson.start(training);
            const first = training && live.find((s) => s.manual && !s.worker);
            if (first) select(first.id);
            else creating(true);
          }}
          take={async (currentId) => {
            if (await act({ kind: "take", id: currentId })) select(currentId);
          }}
        />
      ) : !current && lesson.session ? (
        <div className="mx-auto max-w-lg space-y-3">
          <p>{gt`The desktop closed. Review the steps you captured.`}</p>
          {editor}
        </div>
      ) : opened ? (
        <div className="mx-auto max-w-[470px] space-y-4 py-[min(7vh,65px)]">
          <div className="flex items-center gap-3">
            <MonitorIcon className="size-7 stroke-[1.4] text-muted-foreground" />
            {owner && (
              <BotAvatar id={owner.agent.id} appearance={owner.appearance} state="idle" size={28} />
            )}
          </div>
          <h2 className="text-xl font-semibold tracking-tight">
            {lesson.ready ? gt`Teach by demonstration` : gt`A separate desktop for your agent`}
          </h2>
          <p className="leading-relaxed text-muted-foreground">
            {lesson.ready
              ? gt`Choose a chat for the example. Open an app on the new desktop and start recording when you are ready.`
              : gt`Open apps here and hand control to one chat. You can keep working on your screen or switch back to take over.`}
          </p>
          {owner ? (
            <div className="space-y-3.5">
              <div className="grid gap-1.5">
                <span className="text-[13px] font-medium">{gt`Agent chat`}</span>
                <Choice
                  label={gt`Agent chat`}
                  options={available.map((b) => ({ id: b.threadId, name: b.agent.name }))}
                  value={owner.threadId}
                  onChange={pick}
                />
              </div>
              <label className="grid gap-1.5 text-[13px] font-medium">
                {gt`Desktop name`}
                <Input
                  aria-label={gt`Desktop name`}
                  placeholder={owner.agent.name}
                  maxLength={80}
                  value={title}
                  onChange={(e) => rename(e.target.value)}
                />
              </label>
              {data?.capacity?.remaining === 0 && (
                <p className="text-[13px] text-muted-foreground">{gt`All desktop slots are busy. Close an unused desktop or queue an assignment.`}</p>
              )}
              <p className="text-xs leading-relaxed text-muted-foreground">{caution}</p>
              <Button
                disabled={disabled}
                className="w-full"
                onClick={() =>
                  void act({
                    kind: "create",
                    thread: owner.threadId,
                    name: title.trim() || owner.agent.name.slice(0, 80),
                  })
                }
              >
                <PlusIcon />
                {busy ? gt`Starting…` : gt`Create desktop`}
              </Button>
            </div>
          ) : (
            <p>{gt`Choose a local agent without a desktop. Each chat can control one screen at a time.`}</p>
          )}
          {detached.map((b) => (
            <div key={b.threadId} className="space-y-1.5 border-t pt-3">
              <p className="text-xs">
                {b.agent.name} ·{" "}
                {gt`Desktop disconnected. This chat is still blocked from the main screen.`}
                {data?.protectedDetached?.includes(b.threadId) && (
                  <span className="block mt-1 text-muted-foreground">{gt`Private areas will return on a new desktop for this chat. Switching back to your main display removes those areas.`}</span>
                )}
              </p>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  confirm === b.threadId
                    ? void act({ kind: "release", thread: b.threadId })
                    : check(b.threadId)
                }
              >
                {confirm === b.threadId
                  ? gt`Confirm access to the main display`
                  : gt`Restore normal desktop routing`}
              </Button>
            </div>
          ))}
        </div>
      ) : (
        current &&
        currentBot && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="me-auto flex items-center gap-2.5 font-medium">
                <BotAvatar
                  id={currentBot.agent.id}
                  appearance={currentBot.appearance}
                  size={22}
                  state={manual ? "idle" : "working"}
                />
                <span className="grid gap-0.5">
                  {currentBot.agent.name}
                  <span className="text-xs font-normal text-muted-foreground">
                    {manual ? gt`You have control` : gt`Agent has control`}
                  </span>
                </span>
              </span>
              {!lesson.session && !lesson.ready && (
                <>
                  <PointerSwitch />
                  <PinButton
                    display={current}
                    environmentId={environmentId}
                    projectId={projectId}
                  />
                </>
              )}
              {manual && !lesson.session && !lesson.ready && (
                <Button size="sm" variant="outline" onClick={() => lesson.start(true)}>
                  <CircleDotIcon />
                  {gt`Demonstrate`}
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  current.worker
                    ? task.open(environmentId, TaskId.make(current.worker.taskId))
                    : chat(currentBot)
                }
              >
                <MessageCircleIcon />
                {current.worker ? gt`Open task` : gt`Open chat`}
              </Button>
              <Button
                size="sm"
                disabled={
                  busy ||
                  pasting ||
                  offline ||
                  !!lesson.session ||
                  lesson.ready ||
                  !!current.privacy?.regions.length
                }
                title={
                  current.privacy?.regions.length
                    ? gt`Remove private areas before giving live access`
                    : undefined
                }
                onClick={() => void act({ kind: manual ? "resume" : "take", id })}
              >
                {manual ? (
                  <>
                    <PlayIcon />
                    {gt`Give control to agent`}
                  </>
                ) : (
                  <>
                    <HandIcon />
                    {gt`Take control`}
                  </>
                )}
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={gt`Close desktop`}
                title={gt`Close desktop`}
                disabled={busy || pasting || !!lesson.session}
                onClick={() => check(confirm === id ? "" : id)}
              >
                <PowerIcon />
              </Button>
            </div>
            {confirm === id && (
              <div className="aleph-reveal flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
                <span className="min-w-40 flex-1 text-[13px] leading-5">{gt`Closing stops the apps and discards this temporary profile. Save documents first.`}</span>
                <Button variant="ghost" size="sm" onClick={() => check("")}>{gt`Cancel`}</Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void act({ kind: "close", id })}
                >{gt`Close desktop`}</Button>
              </div>
            )}
            {lesson.ready && <LessonIntro lesson={lesson} id={id} />}
            <div
              className={
                lesson.session
                  ? "grid items-start gap-5 @3xl:grid-cols-[minmax(0,1fr)_clamp(328px,36cqw,416px)]"
                  : ""
              }
            >
              <div
                className={
                  lesson.session ? "min-w-0 space-y-3 @3xl:sticky @3xl:top-2" : "min-w-0 space-y-3"
                }
              >
                <TimeShift
                  key={JSON.stringify([
                    session,
                    projectId,
                    id,
                    current.thread,
                    current.worker?.taskId,
                    current.privacy?.revision,
                  ])}
                  environmentId={environmentId}
                  projectId={projectId}
                  display={current}
                  image={image}
                  disabled={busy || offline}
                  hidden={!!lesson.session || lesson.ready}
                  interrupt={() => act({ kind: "take", id })}
                  protect={(regions) =>
                    act({
                      kind: "privacy",
                      id,
                      expectedThread: current.thread,
                      expectedRevision: current.privacy?.revision ?? 0,
                      regions,
                    })
                  }
                >
                  {manual && (
                    <div className="@container/tools flex flex-wrap items-center gap-1 rounded-lg bg-muted/60 p-1">
                      {current.apps.map((app) => {
                        const AppIcon = apps[app].icon;
                        return (
                          <Button
                            size="sm"
                            key={app}
                            variant="ghost"
                            disabled={busy}
                            onClick={() => void act({ kind: "launch", id, app })}
                          >
                            <AppIcon />
                            {apps[app].name}
                          </Button>
                        );
                      })}
                      {!!current.apps.length && (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={gt`Switch window`}
                          title={gt`Switch window` + " · Alt + Tab"}
                          disabled={busy || offline}
                          className="ms-auto"
                          onClick={() => send({ kind: "key", id, keys: ["Alt_L", "Tab"] })}
                        >
                          <AppWindowMacIcon />
                          <span className="@max-[600px]/tools:sr-only">{gt`Switch window`}</span>
                        </Button>
                      )}
                      {!current.apps.length && (
                        <p>{gt`Install Chromium, Mousepad, Thunar or LibreOffice to open it here.`}</p>
                      )}
                    </div>
                  )}
                  <DeskCanvas
                    key={ownerKey}
                    host={entry.screen}
                    src={image}
                    name={current.name}
                    manual={manual}
                    offline={offline}
                    busy={busy}
                    keydown={keydown}
                    click={(hit) => send({ kind: "click", id, ...hit })}
                    paste={(e) => {
                      if (!manual || offline || busy) return;
                      e.preventDefault();
                      const text = e.clipboardData.getData("text/plain");
                      if (text.length > 4000) warn(gt`Paste up to 4,000 characters at once.`);
                      else if (text) send({ kind: "paste", id, text });
                    }}
                    overlay={
                      showCursor &&
                      image &&
                      !offline &&
                      data?.cursor &&
                      !current.privacy?.regions.length &&
                      (data.cursor.actor === "person") === manual && (
                        <ActivityPointer
                          key={current.thread + ":" + current.id + ":" + data.cursor.seq}
                          cursor={data.cursor}
                          name={currentBot.agent.name}
                          identity={current.worker?.agentId ?? current.thread}
                          open={() => chat(currentBot)}
                        />
                      )
                    }
                  />
                  {manual ? (
                    <form
                      className="flex items-end gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!draft || busy || offline || pasting || actionLock.current) return;
                        inserting(true);
                        send({ kind: "paste", id, text: draft }, (ok) => {
                          if (ok) type((value) => (value === draft ? "" : value));
                          inserting(false);
                        });
                      }}
                    >
                      <Textarea
                        size="sm"
                        rows={1}
                        className="min-w-0 flex-1 [&_textarea]:max-h-28 [&_textarea]:resize-none [&_textarea]:text-[13px]"
                        value={draft}
                        aria-label={gt`Click a field on the desktop, then enter text here`}
                        onKeyDown={(event) => {
                          if (
                            event.key !== "Enter" ||
                            event.shiftKey ||
                            event.nativeEvent.isComposing
                          )
                            return;
                          event.preventDefault();
                          event.stopPropagation();
                          event.currentTarget.form?.requestSubmit();
                        }}
                        onChange={(e) => type(e.target.value)}
                        placeholder={gt`Click a field on the desktop, then enter text here`}
                        maxLength={4000}
                      />
                      <Button
                        type="submit"
                        size="sm"
                        variant="outline"
                        disabled={!draft || busy || offline || pasting}
                      >
                        <SendIcon />
                        {pasting ? gt`Inserting…` : gt`Insert text`}
                      </Button>
                    </form>
                  ) : (
                    <p className="text-xs text-muted-foreground">{gt`Use this agent’s chat with built-in Computer Use. Approvals still apply. Shell commands and other chats do not use this display.`}</p>
                  )}
                  {!lesson.session && !lesson.ready && (
                    <Routines
                      key={ownerKey}
                      display={current}
                      disabled={busy || offline}
                      samples={
                        trail?.id === id && trail.thread === current.thread
                          ? trail.observations
                          : undefined
                      }
                      environmentId={environmentId}
                      projectId={projectId}
                      act={act}
                    />
                  )}
                </TimeShift>
              </div>
              {editor}
            </div>
            <p className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
              <ShieldCheckIcon className="mt-0.5 size-4 shrink-0" />
              {caution}
            </p>
          </>
        )
      )}
      <details
        open={!!problem || data?.supported === false}
        className="mx-auto max-w-lg text-xs leading-relaxed text-muted-foreground"
      >
        <summary className="cursor-pointer">{gt`Requirements for Omarchy Linux`}</summary>
        <p className="my-1.5">{gt`Use the Linux desktop build. If the screen cannot start, install the missing components and reopen Aleph.`}</p>
        <div className="flex items-center gap-1 rounded-lg bg-muted p-2.5">
          <code className="min-w-0 flex-1 select-text break-words">{deps}</code>
          <Button
            size="icon-xs"
            variant="ghost"
            title={gt`Copy command`}
            aria-label={gt`Copy command`}
            onClick={() =>
              void navigator.clipboard.writeText(deps).then(
                () => markCopied(true),
                () => markCopied(false),
              )
            }
          >
            {copied ? <CheckIcon /> : <CopyIcon />}
          </Button>
        </div>
      </details>
    </div>
  );
}
