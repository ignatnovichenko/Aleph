import { useState, useRef, useEffect } from "react";
import { useLocale, useGT, useMessages } from "gt-react";
import {
  HandIcon,
  MonitorIcon,
  EyeIcon,
  MousePointer2Icon,
  CircleStopIcon,
  ArrowUpIcon,
  AppWindowIcon,
  ChevronDownIcon,
  CheckIcon,
  ClockIcon,
} from "lucide-react";
import type {
  ComputerUseRuntimeSnapshot,
  DesktopActivity,
  DesktopDecision,
  DesktopMode,
  DesktopSession,
  DesktopTarget,
} from "@t3tools/computer-use-contracts/rpc";
import { newMessageId } from "../../../../apps/web/src/lib/utils.ts";
import type { DesktopOpen } from "../../../../apps/web/src/lib/alephDesktop.ts";
import { readAlephConversationTitle } from "../../../../apps/web/src/alephPrincipal.ts";
import { readThreadShell } from "../../../../apps/web/src/state/entities.ts";
import {
  TextFieldDictationCover,
  TextFieldSpeechControls,
  useTextFieldSpeech,
} from "../../../../apps/web/src/speech/useTextFieldSpeech.tsx";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectItem,
  SelectPopup,
} from "../../../../apps/web/src/components/ui/select.tsx";
import { DesktopWatchForm } from "./DesktopWatchForm.tsx";
import { DesktopHistory } from "./DesktopReview.tsx";

interface Props {
  target: DesktopOpen;
  host: ComputerUseRuntimeSnapshot;
  session: DesktopSession | undefined;
  nowMs: number;
  recent: ReadonlyArray<DesktopActivity>;
  busy: boolean;
  error: string;
  decide: (decision: DesktopDecision) => void;
  shortcut?: React.ReactNode;
}
export function DesktopForm({
  target,
  host,
  session,
  nowMs,
  recent,
  busy,
  error,
  decide,
  shortcut,
}: Props) {
  const gt = useGT();
  const locale = useLocale();
  const { threadId, environmentId } = target;
  const m = useMessages();
  const chat = readThreadShell({ threadId, environmentId });
  const chatTitle = readAlephConversationTitle(target, chat?.title ?? "", m);
  const settings = host.settings;
  const supervised = chat?.runtimeMode === "approval-required";
  const sky = settings.engine === "openskydive";
  const [app, setApp] = useState(
    target.app ??
      session?.app ??
      (settings.allowedApps.length === 1 ? (settings.allowedApps[0] ?? "") : ""),
  );
  const [anchor, setAnchor] = useState(
    target.anchor ?? (target.app ? "" : (session?.anchor ?? "")),
  );
  const [request, setRequest] = useState(target.request ?? "");
  const [mode, setMode] = useState<DesktopMode>(
    settings.mode === "observe" ? "guide" : (target.mode ?? session?.mode ?? "guide"),
  );
  const [minutes, setMinutes] = useState<DesktopTarget["durationMinutes"]>(15);
  const [max, setMax] = useState("10");
  const [repeating, setRepeating] = useState(false);
  const [release, setRelease] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const speech = useTextFieldSpeech({
    environmentId,
    projectId: chat?.projectId,
    ownerKey: JSON.stringify(["desktop", environmentId, threadId]),
    text: request,
    textareaRef,
    onTextChange: setRequest,
    disabled: busy,
  });
  const allowed = settings.allowedApps.length
    ? settings.allowedApps.some((x) => x.toLowerCase() === app.trim().toLowerCase())
    : !sky;
  const active = session && !session.paused && session.until > nowMs;
  const canWrite = settings.mode === "control" && chat?.interactionMode !== "plan";
  const count = Number(max);
  const ready =
    settings.enabled &&
    (!supervised || request.trim()) &&
    app.trim() &&
    allowed &&
    (mode === "guide" || (canWrite && Number.isInteger(count) && count > 0 && count <= 100)) &&
    (mode !== "perform" || anchor.trim());
  const choices = [
    {
      id: "guide",
      icon: EyeIcon,
      label: gt`Guide me`,
      detail: gt`Read this app and explain what to do. All input is blocked.`,
    },
    {
      id: "together",
      icon: HandIcon,
      label: gt`With me`,
      detail: gt`Review each change or sequence before the agent sends it to the app.`,
    },
    {
      id: "perform",
      icon: MousePointer2Icon,
      label: gt`Do it for me`,
      detail:
        supervised || settings.requireActionApproval
          ? gt`This computer still requires approval for every change.`
          : gt`Allow changes in one app for a limited time. You can pause at any moment.`,
    },
  ] as const;
  const assign = () => {
    if (!ready || busy || speech.blocksSubmission) return;
    const text = request.trim();
    decide({
      kind: "start",
      target: {
        thread: threadId,
        app: app.trim(),
        anchor: anchor.trim(),
        mode,
        durationMinutes: minutes,
        maxActions: mode === "guide" ? 1 : count,
      },
      ...(text
        ? {
            assignment: {
              request: text,
              messageId: newMessageId(),
              language: locale.startsWith("ru") ? ("ru" as const) : ("en" as const),
            },
          }
        : {}),
    });
  };
  const [local, setLocal] = useState<{
    accessibility: boolean | null;
    hyprland: boolean;
    windows: ReadonlyArray<{ app: string; title: string }>;
  }>();
  const [picking, setPicking] = useState(false);
  const [reading, read] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- probe the local desktop bridge on open, discard its async reply when switching hosts
  useEffect(() => {
    let live = true;
    const bridge = window.desktopBridge;
    if (!sky && bridge?.alephLocalWindows)
      void bridge
        .getHostEnvironmentId?.()
        .then(async (id) => {
          if (live && id === environmentId) {
            const state = await bridge.alephLocalWindows?.(false);
            if (live) setLocal(state);
          }
        })
        .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [environmentId, sky]);
  const pickWindow = async () => {
    if (picking) {
      setPicking(false);
      return;
    }
    read(true);
    try {
      const result = await window.desktopBridge?.alephLocalWindows?.(true);
      if (result) {
        setLocal(result);
        setPicking(true);
      }
    } catch {
      setPicking(true);
    } finally {
      read(false);
    }
  };
  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-4 text-sm">
      <div className="flex items-center gap-2 pe-6 pb-3">
        <MonitorIcon className="size-4 shrink-0 text-muted-foreground" />
        <h2 className="truncate text-sm font-medium">{chatTitle || gt`Work in an app`}</h2>
        <span className="ms-auto text-xs text-muted-foreground">
          {sky ? "OpenSkydive" : gt`Built-in`}
        </span>
      </div>
      <div className="space-y-4">
        {session ? (
          <div className="flex items-center justify-between gap-2 rounded-xl bg-muted/50 px-3 py-2 text-xs">
            <div className="min-w-0">
              <div className="truncate font-medium">
                {session.app || gt`Desktop control`} ·{" "}
                {active
                  ? gt`Until ${{ time: new Date(session.until).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }) }}`
                  : gt`Paused`}
              </div>
              <div className="truncate text-muted-foreground">
                {session.mode === "guide"
                  ? gt`Read only`
                  : gt`Remaining actions: ${{ count: session.remaining }}`}
              </div>
            </div>
            {active ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => decide({ kind: "pause", thread: threadId })}
              >
                <CircleStopIcon className="size-3.5" />
                {gt`Pause`}
              </Button>
            ) : (
              <Button
                size="xs"
                variant="ghost"
                disabled={busy}
                onClick={() => setRelease(true)}
              >{gt`Restore defaults`}</Button>
            )}
          </div>
        ) : null}
        {release ? (
          <div className="space-y-2 text-sm">
            <p>{gt`Use this computer’s normal access rules for this chat again? The one-app restriction will be removed.`}</p>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => setRelease(false)}
              >{gt`Keep paused`}</Button>
              <Button
                size="sm"
                disabled={busy}
                onClick={() => decide({ kind: "release", thread: threadId })}
              >{gt`Restore defaults`}</Button>
            </div>
          </div>
        ) : null}

        {local?.accessibility === false && !sky ? (
          <div
            role="status"
            className="space-y-1.5 rounded-xl bg-muted/60 p-3 text-xs leading-relaxed"
          >
            <p>{gt`Linux needs Python and AT-SPI to read windows. On Omarchy, install the following packages and restart Aleph.`}</p>
            <code className="select-text break-words">
              sudo pacman -S --needed python-gobject at-spi2-core
            </code>
          </div>
        ) : null}
        <div className="space-y-1">
          {local?.hyprland && (
            <Button
              size="sm"
              className="w-full justify-start"
              variant="ghost"
              disabled={busy || reading}
              aria-expanded={picking}
              onClick={() => void pickWindow()}
            >
              <AppWindowIcon />
              {gt`Choose an open window`}
              <ChevronDownIcon className="ms-auto" />
            </Button>
          )}
          {picking && (
            <div className="max-h-52 overflow-auto">
              {!local?.windows.length && (
                <p className="py-2 text-xs text-muted-foreground">{gt`No visible windows found. Enter the application name below.`}</p>
              )}
              {local?.windows.map((w) => {
                const allowedName = settings.allowedApps.find(
                  (a) => a.toLowerCase() === w.app.toLowerCase(),
                );
                return (
                  <button
                    key={JSON.stringify([w.app, w.title])}
                    className="flex w-full min-w-0 items-center gap-2 rounded-lg px-2 py-2 text-start hover:bg-muted disabled:opacity-40"
                    disabled={!!settings.allowedApps.length && !allowedName}
                    onClick={() => {
                      setApp(allowedName ?? w.app);
                      setAnchor(w.title);
                      setPicking(false);
                    }}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px]">{w.app}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {w.title}
                      </span>
                    </span>
                    {app === w.app && anchor === w.title && <CheckIcon className="size-4" />}
                  </button>
                );
              })}
            </div>
          )}
          <div className="divide-y divide-border/60 rounded-xl bg-muted/55 px-3">
            <div className="flex min-h-10 items-center gap-2">
              <span className="shrink-0 text-[13px] text-muted-foreground">{gt`Application`}</span>
              {settings.allowedApps.length ? (
                <Select<string>
                  value={
                    settings.allowedApps.find((x) => x.toLowerCase() === app.toLowerCase()) ?? null
                  }
                  onValueChange={(name) => {
                    if (name) {
                      setApp(name);
                      setAnchor("");
                    }
                  }}
                >
                  <SelectTrigger
                    size="sm"
                    className="ms-auto max-w-[63%] truncate"
                    variant="ghost"
                    aria-label={gt`Application`}
                  >
                    <SelectValue placeholder={gt`Choose an app`} />
                  </SelectTrigger>
                  <SelectPopup>
                    {settings.allowedApps.map((name) => (
                      <SelectItem key={name} value={name}>
                        {name}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              ) : (
                <input
                  className="min-w-0 flex-1 bg-transparent py-2 text-right text-[13px] outline-none focus:underline"
                  value={app}
                  aria-label={gt`Application`}
                  maxLength={256}
                  placeholder={gt`App name`}
                  onChange={(e) => {
                    setApp(e.target.value);
                    if (anchor) setAnchor("");
                  }}
                />
              )}
            </div>
            <label className="flex min-h-10 items-center gap-2">
              <span className="shrink-0 text-[13px] text-muted-foreground">{gt`Window`}</span>
              <input
                className="min-w-0 flex-1 truncate bg-transparent py-2 text-right text-[13px] outline-none focus:underline"
                value={anchor}
                aria-label={gt`Document title or unique text`}
                maxLength={256}
                placeholder={gt`Document title or unique text`}
                onChange={(e) => setAnchor(e.target.value)}
              />
            </label>
          </div>
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-1">
            <Select<string>
              value={mode}
              onValueChange={(v) => {
                const next = choices.find((c) => c.id === v);
                if (next) setMode(next.id);
              }}
            >
              <SelectTrigger
                variant="ghost"
                size="sm"
                aria-label={gt`Desktop control`}
                className="font-medium"
              >
                <SelectValue>{choices.find((c) => c.id === mode)?.label}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {choices.map(({ id, icon: Icon, label, detail }) => (
                  <SelectItem key={id} disabled={id !== "guide" && !canWrite} value={id}>
                    <span className="flex items-center gap-2">
                      <Icon />
                      {label}
                    </span>
                    <span className="mt-1 block max-w-60 whitespace-normal text-xs text-muted-foreground">
                      {detail}
                    </span>
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            <Select<number>
              value={minutes}
              onValueChange={(n) => {
                if (n) setMinutes(n as DesktopTarget["durationMinutes"]);
              }}
            >
              <SelectTrigger
                variant="ghost"
                size="sm"
                className="text-xs text-muted-foreground"
                aria-label={gt`Time limit`}
              >
                <ClockIcon className="size-3.5" />
                <SelectValue>{gt`${{ n: minutes }} min`}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {[5, 15, 30, 60].map((n) => (
                  <SelectItem key={n} value={n}>{gt`${{ n }} min`}</SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
          <p className="px-1 text-[13px] leading-relaxed text-muted-foreground">
            {choices.find((c) => c.id === mode)?.detail}
          </p>
          {mode !== "guide" && (
            <label className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
              <input
                type="number"
                step={1}
                min={1}
                max={100}
                value={max}
                className="w-16 rounded-lg bg-muted px-2 py-1"
                onChange={(e) => setMax(e.target.value)}
              />
              {gt`actions`}
            </label>
          )}
        </div>
        <div className="rounded-[22px] border border-foreground/10 bg-background px-2 py-2 shadow-[0_3px_14px_rgba(0,0,0,0.045)] focus-within:border-foreground/20">
          <TextFieldDictationCover speech={speech}>
            <textarea
              ref={textareaRef}
              rows={3}
              value={request}
              onChange={(e) => setRequest(e.target.value)}
              maxLength={8000}
              disabled={busy}
              readOnly={speech.freezesEditor}
              className="block max-h-56 min-h-20 w-full resize-none bg-transparent px-2.5 py-2 text-sm leading-5 outline-none [field-sizing:content]"
              aria-label={gt`Desktop assignment`}
              placeholder={gt`What should I do in this window?`}
              onKeyDown={(e) => {
                if (
                  !repeating &&
                  !release &&
                  (e.metaKey || e.ctrlKey) &&
                  e.key === "Enter" &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  assign();
                }
              }}
            />
          </TextFieldDictationCover>
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <span className="me-auto min-w-0 truncate ps-2 text-xs">
              {app || gt`Choose an app`}
            </span>
            <TextFieldSpeechControls speech={speech} disabled={busy} />
            {!repeating && (
              <Button
                className="rounded-full bg-foreground text-background hover:bg-foreground/85"
                aria-label={request.trim() ? gt`Send to this chat` : gt`Use for this chat`}
                title={request.trim() ? gt`Send to this chat` : gt`Use for this chat`}
                size="icon-sm"
                disabled={!ready || busy || speech.blocksSubmission || release}
                onClick={assign}
              >
                <ArrowUpIcon className="size-4" />
              </Button>
            )}
          </div>
        </div>
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        {!settings.enabled || !allowed || !canWrite || (mode === "perform" && !anchor.trim()) ? (
          <p className="text-xs text-orange-600 dark:text-orange-300">
            {!settings.enabled
              ? gt`Enable desktop access in Settings › Computer Use.`
              : !allowed
                ? gt`Select an allowed app or add it in Settings › Computer Use.`
                : !canWrite
                  ? gt`This chat or computer is in observation mode.`
                  : gt`Enter a unique label from the intended document.`}
          </p>
        ) : null}

        <p className="text-xs leading-relaxed text-muted-foreground">
          {gt`The selected model can see this app. A title check uses visible text and cannot lock a window.`}
          {supervised && " " + gt`You approve each read and change.`}
        </p>
        {shortcut}
        {!supervised && (
          <DesktopWatchForm
            thread={threadId}
            app={app}
            anchor={anchor}
            request={request}
            permitted={
              !supervised &&
              settings.enabled &&
              !!app.trim() &&
              allowed &&
              settings.allowedApps.length > 0
            }
            onExpanded={setRepeating}
          />
        )}
        <DesktopHistory rows={recent} />
      </div>
    </section>
  );
}
