import { ActivityPointer, useCursor } from "./ActivityPointer.tsx";
import { useState, useRef, useMemo, useSyncExternalStore, useEffect, useEffectEvent } from "react";
import { lazy, Suspense } from "react";
import { requests as transfers } from "./relay.ts";
import { BrowserHost } from "./tabsSession.ts";
import { PulseHost } from "./Pulse.tsx";
import { PauseHost } from "./GlobalPause.tsx";
import { HistoryHost } from "./ScreenHistory.tsx";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  GripVerticalIcon,
  MonitorIcon,
  PinIcon,
  PinOffIcon,
  MinusIcon,
  Maximize2Icon,
  XIcon,
} from "lucide-react";
import type { Screens } from "../../../computer-use-contracts/src/screens.ts";
import { createComputerUseWebRpcClient } from "../../../computer-use-web/src/rpc/computerUseRpcClient.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { useEnvironmentSessionId } from "../../../../apps/web/src/state/session.ts";
import type { CaseHeader } from "@t3tools/tasks-contracts/v1";
import { useCasePhase } from "../workspaces/WorkspaceCaseView.tsx";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";
import type { Place } from "./Station.tsx";
export type Display = Screens["items"][number];
type Watch = Place & { session: string | null } & (
    | { display: Display; process?: never }
    | { process: { id: string; name: string }; display?: never }
  );
let pin: Watch | null = null;
const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
function update(value: Watch | null) {
  pin = value;
  for (const notify of listeners) notify();
}
const snapshot = () => pin;
const same = (a: Display, b: Display) =>
  a.id === b.id &&
  a.thread === b.thread &&
  a.worker?.taskId === b.worker?.taskId &&
  a.privacy?.revision === b.privacy?.revision;
export function PinButton({ environmentId, projectId, display }: Place & { display: Display }) {
  const gt = useGT();
  const current = useSyncExternalStore(subscribe, snapshot, snapshot);
  const session = useEnvironmentSessionId(environmentId);
  const active =
    current?.session === session &&
    current.environmentId === environmentId &&
    current.projectId === projectId &&
    !!current.display &&
    same(current.display, display);
  const label = active ? gt`Unpin desktop` : gt`Pin desktop above other views`;
  return (
    <Button
      type="button"
      size="icon-sm"
      variant={active ? "secondary" : "ghost"}
      title={label}
      aria-label={label + " · " + display.name}
      aria-pressed={active}
      onClick={() => update(active ? null : { environmentId, projectId, display, session })}
    >
      {active ? <PinOffIcon /> : <PinIcon />}
    </Button>
  );
}

export function FollowCase({
  environmentId,
  projectId,
  record,
  compact = false,
}: Place & { record: Pick<CaseHeader, "id" | "name">; compact?: boolean }) {
  const gt = useGT();
  const current = useSyncExternalStore(subscribe, snapshot, snapshot);
  const session = useEnvironmentSessionId(environmentId);
  const active =
    current?.session === session &&
    current?.environmentId === environmentId &&
    current.projectId === projectId &&
    current.process?.id === record.id;
  const title = active ? gt`Unpin case` : gt`Follow this case`;
  return (
    <Button
      type="button"
      aria-pressed={active}
      title={title}
      aria-label={title}
      size={compact ? "icon-sm" : "sm"}
      variant={active ? "secondary" : compact ? "ghost" : "outline"}
      onClick={() =>
        update(
          active
            ? null
            : { environmentId, projectId, session, process: { id: record.id, name: record.name } },
        )
      }
    >
      {active ? <PinOffIcon /> : <PinIcon />}
      {!compact && title}
    </Button>
  );
}
type Following = { record: CaseHeader; displays: Display[] };
function useFollowing(watch: Watch, enabled: boolean) {
  const { environmentId, projectId, process } = watch;
  const [info, show] = useState<Following | null>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follow one case header rather than fetching the workspace library or reading unrelated desktops.
  useEffect(() => {
    if (!process || !enabled) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const api = createComputerUseWebRpcClient(environmentId);
    async function load() {
      if (!live || !process) return;
      let complete = false;
      try {
        if (!document.hidden) {
          const { cases } = await readTasksWebClient(environmentId).bots.workspaces({
            projectId,
            focus: process.id,
          });
          const record = cases.find((c) => c.id === process.id);
          if (!record) throw new Error();
          complete = record.phase === "done" || record.phase === "cancelled";
          const ids = new Set<string>([record.taskId, ...(record.groupTaskIds ?? [])]);
          const open =
            record.phase === "running"
              ? await api.screen({ kind: "list" }).catch(() => null)
              : null;
          const displays = open?.items.filter((d) => d.worker && ids.has(d.worker.taskId)) ?? [];
          if (live) show({ record, displays });
        }
      } catch {
        if (live) show(null);
      }
      if (live && !complete) timer = setTimeout(() => void load(), document.hidden ? 9000 : 3000);
    }
    void load();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [enabled, projectId, environmentId, process]);
  return info;
}

// Preview, gallery and floating panel share the same read-only frame loop.
// A reassigned screen is a different viewer subscription even if its display ID survives.
export function DesktopFeed({
  display,
  environmentId,
  large = false,
  actor,
  onEnd,
}: {
  display: Display;
  environmentId: Place["environmentId"];
  large?: boolean;
  actor?: string | undefined;
  onEnd?: (() => void) | undefined;
}) {
  const gt = useGT();
  const cursor = useCursor();
  const [frame, paint] = useState<{
    key: string;
    image: string;
    marker?: Screens["cursor"];
  } | null>();
  const host = useRef<HTMLSpanElement>(null);
  const api = useMemo(() => createComputerUseWebRpcClient(environmentId), [environmentId]);
  const ended = useEffectEvent(() => onEnd?.());
  const { id, thread, worker } = display;
  const task = worker?.taskId;
  const mask = display.privacy?.revision;
  const key = JSON.stringify([environmentId, id, thread, task, mask]);
  const image = frame?.key === key ? frame.image : frame === null ? null : undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribe to visible frames and drop the subscription on reassignment or navigation.
  useEffect(() => {
    let active = true,
      visible = false,
      pending = false;
    let timer: ReturnType<typeof setTimeout>;
    let misses = 0;
    async function load() {
      if (!active || !visible || document.hidden || pending) return;
      clearTimeout(timer);
      pending = true;
      try {
        const data = await api.screen({
          kind: large ? "frame" : "preview",
          cursor,
          id,
          expectedThread: thread,
        });
        if (!active) return;
        const match = data.items.find((d) => d.id === id);
        if (
          !match ||
          match.thread !== thread ||
          match.worker?.taskId !== task ||
          match.privacy?.revision !== mask
        ) {
          active = false;
          paint(null);
          ended();
          return;
        }
        if (!data.frame) throw new Error();
        misses = 0;
        paint({ key, image: "data:image/jpeg;base64," + data.frame, marker: data.cursor });
      } catch {
        if (active) {
          paint(null);
          if (++misses % 2 === 0) {
            const list = await api.screen({ kind: "list" }).catch(() => null);
            if (
              active &&
              list &&
              !list.items.some(
                (d) => d.id === id && d.thread === thread && d.worker?.taskId === task,
              )
            ) {
              active = false;
              ended();
            }
          }
        }
      } finally {
        pending = false;
        if (active && visible && !document.hidden)
          timer = setTimeout(() => void load(), misses ? 5500 : large ? 950 : 2100);
      }
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = !!entry?.isIntersecting;
      if (visible) void load();
      else clearTimeout(timer);
    });
    if (host.current) observer.observe(host.current);
    const show = () => {
      if (document.hidden) clearTimeout(timer);
      else void load();
    };
    document.addEventListener("visibilitychange", show);
    return () => {
      active = false;
      observer.disconnect();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", show);
    };
  }, [api, id, thread, task, large, key, mask, cursor]);
  return (
    <span
      ref={host}
      className="relative grid size-full place-items-center overflow-hidden bg-muted"
    >
      {cursor && image && frame?.marker && !display.privacy?.regions.length && (
        <ActivityPointer
          key={key + ":" + frame.marker.seq}
          small
          cursor={frame.marker}
          name={actor ?? display.name}
          identity={worker?.agentId ?? thread}
        />
      )}
      {image ? (
        <img
          alt={display.name}
          draggable={false}
          src={image}
          className="h-full w-full object-contain motion-safe:animate-in motion-safe:fade-in"
        />
      ) : (
        <span className="grid justify-items-center gap-1 text-xs text-muted-foreground">
          <MonitorIcon className="size-5 stroke-1" />
          {image === null ? gt`Desktop unavailable` : gt`Connecting…`}
        </span>
      )}
    </span>
  );
}
const TransferDialog = lazy(() => import("./TransferDialog.tsx"));
export default function DesktopWatch() {
  const request = useSyncExternalStore(transfers.subscribe, transfers.current, transfers.current);
  const watch = useSyncExternalStore(subscribe, snapshot, snapshot);
  return (
    <>
      {request && (
        <Suspense fallback={null}>
          <TransferDialog key={request.key} request={request} />
        </Suspense>
      )}
      <PauseHost />
      <PulseHost />
      <BrowserHost />
      <HistoryHost />
      {watch ? (
        <Floating
          key={JSON.stringify([
            watch.environmentId,
            watch.projectId,
            watch.process?.id,
            watch.display?.thread,
            watch.display?.id,
          ])}
          watch={watch}
        />
      ) : null}
    </>
  );
}
function Floating({ watch }: { watch: Watch }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { environmentId, projectId } = watch;
  const [picked, pick] = useState("");
  const phase = useCasePhase();
  const session = useEnvironmentSessionId(environmentId);
  const access = useTasksWebAccess(environmentId);
  const onScreens = useLocation({
    select: (l) =>
      l.pathname === "/work" && (l.search as Record<string, unknown>).view === "screens",
  });
  const [compact, fold] = useState(false);
  const [corner, move] = useState({ left: false, bottom: false });
  const host = useRef<HTMLElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const stop = () => {
    if (pin === watch) update(null);
  };
  const allowed = access.canReadAgents && access.canReadTasks && session === watch.session;
  const followed = useFollowing(watch, allowed && !compact);
  const displays = followed?.displays ?? [];
  const display = watch.display ?? displays.find((d) => d.thread === picked) ?? displays[0];
  const record = followed?.record;
  if (!allowed || (onScreens && !watch.process)) return null;
  const title = watch.process
    ? compact
      ? gt`Expand case`
      : gt`Minimize case`
    : compact
      ? gt`Expand desktop`
      : gt`Minimize desktop`;
  const caseView = () =>
    void navigate({
      to: "/work",
      search: {
        environment: environmentId,
        view: "workspaces",
        followCase: watch.process?.id,
        deskProject: projectId,
      },
    } as never);
  const open = () =>
    display &&
    void navigate({
      to: "/work",
      search: {
        environment: environmentId,
        view: "screens",
        desktop: display.id,
        deskProject: projectId,
      },
    } as never);
  return createPortal(
    <aside
      ref={host}
      aria-label={watch.process ? gt`Pinned case` : gt`Pinned desktop`}
      className={
        "no-drag fixed z-40 overflow-hidden rounded-xl border bg-popover shadow-lg ring-1 ring-black/5 motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-95 " +
        (corner.left ? "start-4 " : "end-4 ") +
        (corner.bottom ? "bottom-4 " : "top-14 ") +
        (compact ? "w-[min(14rem,88vw)]" : "w-[min(20rem,88vw,105vh)]")
      }
    >
      <div className="flex items-center gap-1 px-1.5 py-1">
        <div
          className="flex min-w-0 flex-1 touch-none items-center gap-1.5 select-none cursor-grab active:cursor-grabbing"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { x: e.clientX, y: e.clientY };
          }}
          onPointerMove={(e) => {
            if (!drag.current || !host.current) return;
            host.current.style.transform = `translate(${e.clientX - drag.current.x}px,${e.clientY - drag.current.y}px)`;
          }}
          onLostPointerCapture={() => {
            if (host.current) host.current.style.transform = "";
            drag.current = null;
          }}
          onPointerUp={(e) => {
            if (!drag.current) return;
            if (Math.hypot(e.clientX - drag.current.x, e.clientY - drag.current.y) < 5) {
              if (watch.process) caseView();
              else open();
              return;
            }
            move({
              left: e.clientX < window.innerWidth / 2,
              bottom: e.clientY > window.innerHeight / 2,
            });
          }}
        >
          <GripVerticalIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate text-[13px] font-medium">
            {watch.process?.name ?? display?.name}
          </span>
        </div>
        <Button size="icon-xs" variant="ghost" aria-label={title} onClick={() => fold(!compact)}>
          {compact ? <Maximize2Icon /> : <MinusIcon />}
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={watch.process ? gt`Unpin case` : gt`Unpin desktop`}
          onClick={stop}
        >
          <XIcon />
        </Button>
      </div>
      {watch.process && !compact && (
        <div className="border-t px-3 py-2">
          <button
            className="group flex w-full flex-col items-start gap-1 text-start"
            onClick={caseView}
            aria-label={gt`Open case`}
          >
            <span className="flex w-full items-center gap-2 text-xs text-muted-foreground">
              {record ? (
                <>
                  <span className="shrink-0 tabular-nums">
                    {Math.min(record.count, record.current + 1)}/{record.count}
                  </span>
                  <span className="truncate">{phase(record.phase)}</span>
                </>
              ) : followed === null ? (
                gt`Case unavailable`
              ) : (
                gt`Loading…`
              )}
              <Maximize2Icon className="ms-auto size-3.5" />
            </span>
            {record && (
              <>
                <span className="line-clamp-2 text-[13px] group-hover:underline">
                  {record.stepLabel ?? record.method.name}
                </span>
                <span className="my-1 h-1 w-full overflow-hidden rounded-full bg-muted">
                  <span
                    className="block h-full rounded-full bg-primary motion-safe:transition-[width]"
                    style={{
                      width:
                        Math.min(
                          100,
                          (record.phase === "done"
                            ? 1
                            : record.current / Math.max(1, record.count)) * 100,
                        ) + "%",
                    }}
                  />
                </span>
              </>
            )}
          </button>
          {displays.length === 1 ? (
            <p className="truncate text-xs text-muted-foreground">{display?.name}</p>
          ) : (
            displays.length > 1 && (
              <div className="mt-1 flex gap-1 overflow-x-auto">
                {displays.map((d) => (
                  <Button
                    key={d.thread}
                    variant={display === d ? "secondary" : "ghost"}
                    size="xs"
                    onClick={() => pick(d.thread)}
                  >
                    {d.name}
                  </Button>
                ))}
              </div>
            )
          )}
        </div>
      )}
      {!compact && display && (
        <button
          className="group relative block aspect-[8/5] w-full outline-offset-[-3px]"
          aria-label={gt`Open desktop` + " · " + display.name}
          onClick={open}
        >
          <DesktopFeed
            key={display.thread + display.id}
            environmentId={environmentId}
            display={display}
            onEnd={watch.process ? undefined : stop}
          />
          <span className="absolute bottom-2 end-2 rounded-md bg-background/90 p-1.5 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100">
            <Maximize2Icon className="size-4" />
          </span>
        </button>
      )}
    </aside>,
    document.body,
  );
}
