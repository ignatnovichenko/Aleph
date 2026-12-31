import { useState, useEffect, useRef, useMemo, type KeyboardEvent, type MouseEvent } from "react";
import { useGT } from "gt-react";
import {
  MonitorIcon,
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
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { Bot } from "@t3tools/tasks-contracts/v1";
import type {
  ScreenAction,
  ScreenApp,
  Screens,
} from "../../../computer-use-contracts/src/screens.ts";
import { createComputerUseWebRpcClient } from "../../../computer-use-web/src/rpc/computerUseRpcClient.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Input } from "../../../../apps/web/src/components/ui/input.tsx";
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
  "sudo pacman -S --needed xorg-server-xvfb python-gobject gtk3 libxtst dbus openbox chromium mousepad";
type Props = { environmentId: EnvironmentId; bots: readonly Bot[]; chat: (bot: Bot) => void };

export default function ScreensPanel({ environmentId, bots, chat }: Props) {
  const gt = useGT();
  const api = useMemo(() => createComputerUseWebRpcClient(environmentId), [environmentId]);
  const [data, setData] = useState<Screens>();
  const [focus, select] = useState("");
  const [chosen, pick] = useState("");
  const [title, rename] = useState("");
  const [form, creating] = useState(false);
  const [problem, warn] = useState("");
  const [busy, wait] = useState(false);
  const [draft, type] = useState("");
  const [preview, setPreview] = useState({ id: "", image: "" });
  const [confirm, check] = useState("");
  const [copied, markCopied] = useState(false);
  const [offline, setOffline] = useState(false);
  const [cycle, refresh] = useState(0);
  const seq = useRef(0);
  const frameRev = useRef(0);
  const spool = useRef(Promise.resolve());
  const apps: Record<ScreenApp, { name: string; icon: typeof MonitorIcon }> = {
    browser: { name: gt`Browser`, icon: GlobeIcon },
    editor: { name: gt`Text editor`, icon: FileIcon },
    files: { name: gt`Files`, icon: FolderIcon },
    writer: { name: "Writer", icon: FileIcon },
    calc: { name: "Calc", icon: SheetIcon },
  };
  const live = data?.items.filter((s) => bots.some((b) => b.threadId === s.thread)) ?? [];
  const available = bots.filter(
    (b) =>
      b.agent.enabled &&
      !b.agent.archivedAt &&
      b.agent.runOn == null &&
      !live.some((s) => s.thread === b.threadId),
  );
  const detached = bots.filter((b) => data?.detached.includes(b.threadId));
  const current = live.find((s) => s.id === focus) ?? live[0];
  const currentBot = bots.find((b) => b.threadId === current?.thread);
  const owner = available.find((b) => b.threadId === chosen) ?? available[0];
  const opened = form || !live.length;
  const id = opened ? "" : (current?.id ?? "");
  const manual = !!current?.manual;
  const message = gt`Cannot open the display. Check the Linux packages below and try again.`;
  const refreshFailure = gt`Could not refresh the display. Try reconnecting.`;
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      const version = seq.current;
      const rev = frameRev.current;
      if (!document.hidden) {
        try {
          const { frame, ...next } = await api.screen(
            id ? { kind: "frame", id } : { kind: "list" },
          );
          if (active && seq.current === version) {
            setData(next);
            setOffline(false);
            if (frame && rev === frameRev.current)
              setPreview({ id, image: "data:image/jpeg;base64," + frame });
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
      if (active)
        timer = setTimeout(
          () => void load(),
          document.hidden ? 4000 : id ? (manual ? 325 : 1100) : 3500,
        );
    }
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [api, id, manual, cycle]);
  useEffect(
    () => () => {
      seq.current++;
    },
    [id, manual],
  );
  useEffect(() => {
    type("");
    check("");
    setPreview({ id: "", image: "" });
  }, [id]);
  const act = async (action: ScreenAction) => {
    if (busy) return;
    seq.current++;
    wait(true);
    warn("");
    check("");
    try {
      const next = await api.screen(action);
      if (action.kind === "create") {
        select(next.items.find((s) => s.thread === action.thread)?.id ?? "");
        creating(false);
        rename("");
        pick("");
      }
      setData(next);
      setOffline(false);
    } catch {
      warn(
        action.kind === "create"
          ? message
          : gt`Could not complete the action. Check the session and selected program.`,
      );
    } finally {
      seq.current++;
      wait(false);
      refresh((v) => v + 1);
    }
  };
  const send = (action: ScreenAction) => {
    if (!id || !manual || busy || offline) return;
    const epoch = seq.current;
    spool.current = spool.current.then(async () => {
      if (epoch !== seq.current) return;
      try {
        await api.screen(action);
      } catch {
        warn(refreshFailure);
      }
    });
  };
  const mouse = (event: MouseEvent<HTMLImageElement>, button: 1 | 3 | 4 | 5) => {
    if (!manual) return;
    event.preventDefault();
    const el = event.currentTarget,
      r = el.getBoundingClientRect();
    el.focus({ preventScroll: true });
    send({
      kind: "click",
      id,
      button,
      x: Math.floor(((event.clientX - r.left) * 1280) / r.width),
      y: Math.floor(((event.clientY - r.top) * 800) / r.height),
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
  const disabled = !owner || busy || !data?.supported;
  const caution = gt`Each desktop has its own screen, input and temporary app profile. It shares your Linux account and file permissions. Save your work outside the temporary profile before closing.`;
  return (
    <div className="@container mx-auto w-full max-w-[1280px] space-y-3 px-5 pb-5 text-sm">
      <div className="flex items-center gap-1.5 overflow-x-auto border-b pb-2 empty:hidden">
        {live.map((s) => (
          <Button
            variant={id === s.id ? "secondary" : "ghost"}
            aria-pressed={id === s.id}
            disabled={busy}
            className="shrink-0"
            key={s.id}
            size="sm"
            onClick={() => {
              creating(false);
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
      {offline && (
        <div role="alert" className="text-sm text-destructive">
          {refreshFailure}{" "}
          <Button
            size="xs"
            variant="ghost"
            onClick={() => refresh((v) => v + 1)}
          >{gt`Reconnect`}</Button>
        </div>
      )}
      {problem && (
        <p role="alert" className="text-destructive">
          {problem}
        </p>
      )}
      {opened ? (
        <div className="mx-auto max-w-[470px] space-y-4 py-[min(7vh,65px)]">
          <div className="flex items-center gap-3">
            <MonitorIcon className="size-7 stroke-[1.4] text-muted-foreground" />
            {owner && (
              <BotAvatar id={owner.agent.id} appearance={owner.appearance} state="idle" size={28} />
            )}
          </div>
          <h2 className="text-xl font-semibold tracking-tight">{gt`A separate desktop for your agent`}</h2>
          <p className="leading-relaxed text-muted-foreground">{gt`Open apps here and hand control to one chat. You can keep working on your screen or switch back to take over.`}</p>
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
              <Button variant="outline" size="sm" onClick={() => chat(currentBot)}>
                <MessageCircleIcon />
                {gt`Open chat`}
              </Button>
              <Button
                size="sm"
                disabled={busy}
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
                disabled={busy}
                onClick={() => check(confirm === id ? "" : id)}
              >
                <PowerIcon />
              </Button>
            </div>
            {confirm === id && (
              <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
                <span>{gt`Closing stops the apps and discards this temporary profile. Save documents first.`}</span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void act({ kind: "close", id })}
                >{gt`Close desktop`}</Button>
              </div>
            )}
            {manual && (
              <div className="flex flex-wrap items-center gap-1 rounded-lg bg-muted/60 p-1">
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
                    title="Alt + Tab"
                    disabled={busy || offline}
                    className="ms-auto"
                    onClick={() => send({ kind: "key", id, keys: ["Alt_L", "Tab"] })}
                  >
                    <AppWindowMacIcon />
                    {gt`Switch window`}
                  </Button>
                )}
                {!current.apps.length && (
                  <p>{gt`Install Chromium, Mousepad, Thunar or LibreOffice to open it here.`}</p>
                )}
              </div>
            )}
            <div className="relative mx-auto aspect-[8/5] w-full max-w-[max(460px,calc(160dvh-490px))] overflow-hidden rounded-[12px] border bg-muted shadow-sm">
              {preview.id === id && preview.image ? (
                <img
                  src={preview.image}
                  alt={current.name}
                  tabIndex={manual ? 0 : -1}
                  draggable={false}
                  onKeyDown={keydown}
                  onPaste={(e) => {
                    if (!manual || offline || busy) return;
                    e.preventDefault();
                    const text = e.clipboardData.getData("text/plain");
                    if (text.length > 4000) warn(gt`Paste up to 4,000 characters at once.`);
                    else if (text) send({ kind: "paste", id, text });
                  }}
                  onClick={(e) => mouse(e, 1)}
                  onContextMenu={(e) => mouse(e, 3)}
                  onWheel={(e) => {
                    if (manual && Math.abs(e.deltaY) > 3) mouse(e, e.deltaY < 0 ? 4 : 5);
                  }}
                  className="h-full w-full object-contain outline-none focus-visible:ring-2 focus-visible:ring-inset"
                />
              ) : (
                <div className="grid h-full place-items-center text-muted-foreground">{gt`Connecting…`}</div>
              )}
            </div>
            {manual ? (
              <form
                className="flex items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!draft || busy) return;
                  send({ kind: "paste", id, text: draft });
                  type("");
                }}
              >
                <Input
                  value={draft}
                  onChange={(e) => type(e.target.value)}
                  placeholder={gt`Click a field on the desktop, then enter text here`}
                  maxLength={4000}
                />
                <Button
                  type="submit"
                  size="sm"
                  variant="outline"
                  disabled={!draft || busy || offline}
                >
                  <SendIcon />
                  {gt`Insert text`}
                </Button>
              </form>
            ) : (
              <p className="text-xs text-muted-foreground">{gt`Use this agent’s chat with built-in Computer Use. Approvals still apply. Shell commands and other chats do not use this display.`}</p>
            )}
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
