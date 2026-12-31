import { useState, useRef } from "react";
import { useLocale, useGT } from "gt-react";
import {
  HandIcon,
  MonitorIcon,
  EyeIcon,
  MousePointer2Icon,
  CircleStopIcon,
  SendIcon,
} from "lucide-react";
import type {
  ComputerUseRuntimeSnapshot,
  DesktopActivity,
  DesktopDecision,
  DesktopMode,
  DesktopSession,
  DesktopTarget,
} from "@t3tools/computer-use-contracts/rpc";
import { newMessageId, cn } from "../../../../apps/web/src/lib/utils.ts";
import type { DesktopOpen } from "../../../../apps/web/src/lib/alephDesktop.ts";
import { readThreadShell } from "../../../../apps/web/src/state/entities.ts";
import {
  TextFieldDictationCover,
  TextFieldSpeechControls,
  useTextFieldSpeech,
} from "../../../../apps/web/src/speech/useTextFieldSpeech.tsx";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Input } from "../../../../apps/web/src/components/ui/input.tsx";
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";
import {
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogPanel,
  DialogFooter,
} from "../../../../apps/web/src/components/ui/dialog.tsx";
import { DesktopWatchForm } from "./DesktopWatchForm.tsx";
import { DesktopHistory } from "./DesktopReview.tsx";

interface Props {
  target: DesktopOpen;
  host: ComputerUseRuntimeSnapshot;
  session: DesktopSession | undefined;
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
  recent,
  busy,
  error,
  decide,
  shortcut,
}: Props) {
  const gt = useGT();
  const locale = useLocale();
  const { threadId, environmentId } = target;
  const chat = readThreadShell({ threadId, environmentId });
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
  const active = session && !session.paused && session.until > Date.now();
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
  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2 pe-6">
          <MonitorIcon className="size-4" />
          {gt`Work in an app`}
        </DialogTitle>
        <DialogDescription className="truncate">
          {chat?.title} · {sky ? "OpenSkydive" : gt`Built-in`}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel className="space-y-4">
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
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1.5 text-xs font-medium">
            {gt`Application`}
            {settings.allowedApps.length ? (
              <select
                className="block h-8 w-full truncate rounded-lg border bg-background px-2 text-sm"
                value={
                  settings.allowedApps.find((x) => x.toLowerCase() === app.toLowerCase()) ?? ""
                }
                onChange={(event) => {
                  setApp(event.target.value);
                  setAnchor("");
                }}
              >
                <option value="">{gt`Choose an app`}</option>
                {settings.allowedApps.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            ) : (
              <Input
                value={app}
                maxLength={256}
                placeholder="Microsoft Excel"
                onChange={(event) => setApp(event.target.value)}
              />
            )}
          </label>
          <label className="space-y-1.5 text-xs font-medium">
            {gt`Document title or unique text`}
            <Input
              value={anchor}
              maxLength={256}
              onChange={(event) => setAnchor(event.target.value)}
              placeholder={gt`For example, Customer agreement`}
            />
          </label>
        </div>
        <div className="space-y-2">
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1">
            {choices.map(({ id, icon: Icon, label }) => (
              <button
                type="button"
                className={cn(
                  "flex items-center justify-center gap-1.5 rounded-lg px-1 py-2 text-xs font-medium disabled:opacity-40",
                  mode === id
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
                key={id}
                disabled={id !== "guide" && !canWrite}
                aria-pressed={mode === id}
                onClick={() => setMode(id)}
              >
                <Icon className="hidden size-3.5 sm:block" />
                {label}
              </button>
            ))}
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {choices.find((c) => c.id === mode)?.detail}
          </p>
        </div>
        <div className="rounded-xl border bg-background p-2">
          <TextFieldDictationCover speech={speech}>
            <Textarea
              ref={textareaRef}
              value={request}
              onChange={(event) => setRequest(event.target.value)}
              maxLength={8000}
              disabled={busy}
              readOnly={speech.freezesEditor}
              className="min-h-20 resize-y border-0 shadow-none focus-visible:ring-0"
              aria-label={gt`Desktop assignment`}
              placeholder={gt`Compare the terms with the customer’s comments. Show what changed and which terms still need approval.`}
            />
          </TextFieldDictationCover>
          <div className="flex flex-wrap items-center gap-2 px-1 pt-1 text-xs text-muted-foreground">
            <select
              className="rounded-md bg-muted px-1.5 py-1"
              aria-label={gt`Time limit`}
              value={minutes}
              onChange={(e) =>
                setMinutes(Number(e.target.value) as DesktopTarget["durationMinutes"])
              }
            >
              {[5, 15, 30, 60].map((n) => (
                <option key={n} value={n}>{gt`${{ n }} min`}</option>
              ))}
            </select>
            {mode !== "guide" ? (
              <label className="flex items-center gap-1">
                <input
                  type="number"
                  value={max}
                  min="1"
                  max="100"
                  step="1"
                  className="w-14 rounded-md bg-muted px-1.5 py-1"
                  onChange={(e) => setMax(e.target.value)}
                />
                {gt`actions`}
              </label>
            ) : null}
            <div className="ms-auto flex items-center">
              <TextFieldSpeechControls speech={speech} disabled={busy} />
            </div>
          </div>
        </div>
        {shortcut}
        {supervised ? (
          <p className="text-xs leading-relaxed text-muted-foreground">{gt`In a supervised chat, enter a request and review each action, including reads and screenshots. Recurring checks are unavailable.`}</p>
        ) : null}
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
        <p className="text-xs leading-relaxed text-muted-foreground">{gt`Applies to desktop tools in this chat. The selected model can see the app content. A title check uses visible text, not a window lock. Other tools keep their own permissions.`}</p>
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
        <DesktopHistory rows={recent} />
      </DialogPanel>
      {!repeating ? (
        <DialogFooter>
          {error ? (
            <p role="alert" className="me-auto text-xs text-destructive">
              {error}
            </p>
          ) : null}
          <Button disabled={!ready || busy || speech.blocksSubmission || release} onClick={assign}>
            <SendIcon className="size-3.5" />
            {request.trim() ? gt`Send to this chat` : gt`Use for this chat`}
          </Button>
        </DialogFooter>
      ) : null}
    </>
  );
}
