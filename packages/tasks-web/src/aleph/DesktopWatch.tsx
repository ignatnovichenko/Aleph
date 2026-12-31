import { useState, useRef, useMemo, useSyncExternalStore, useEffect, useEffectEvent } from "react";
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
import { useTasksWebAccess } from "../environmentApi.ts";
import type { Place } from "./Station.tsx";
export type Display = Screens["items"][number];
type Watch = Place & { display: Display; session: string | null };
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
  a.id === b.id && a.thread === b.thread && a.worker?.taskId === b.worker?.taskId;
export function PinButton({ environmentId, projectId, display }: Place & { display: Display }) {
  const gt = useGT();
  const current = useSyncExternalStore(subscribe, snapshot, snapshot);
  const session = useEnvironmentSessionId(environmentId);
  const active =
    current?.environmentId === environmentId &&
    current.projectId === projectId &&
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

// Preview, gallery and floating panel share the same read-only frame loop.
// A reassigned screen is a different viewer subscription even if its display ID survives.
export function DesktopFeed({
  display,
  environmentId,
  large = false,
  onEnd,
}: {
  display: Display;
  environmentId: Place["environmentId"];
  large?: boolean;
  onEnd?: () => void;
}) {
  const gt = useGT();
  const [image, paint] = useState<string | null>();
  const host = useRef<HTMLSpanElement>(null);
  const api = useMemo(() => createComputerUseWebRpcClient(environmentId), [environmentId]);
  const ended = useEffectEvent(() => onEnd?.());
  const { id, thread, worker } = display;
  const task = worker?.taskId;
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
        const data = await api.screen({ kind: large ? "frame" : "preview", id });
        if (!active) return;
        const match = data.items.find((d) => d.id === id);
        if (!match || match.thread !== thread || match.worker?.taskId !== task) {
          active = false;
          paint(null);
          ended();
          return;
        }
        if (!data.frame) throw new Error();
        misses = 0;
        paint("data:image/jpeg;base64," + data.frame);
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
  }, [api, id, thread, task, large]);
  return (
    <span ref={host} className="grid size-full place-items-center overflow-hidden bg-muted">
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
export default function DesktopWatch() {
  const watch = useSyncExternalStore(subscribe, snapshot, snapshot);
  return watch ? (
    <Floating
      key={JSON.stringify([watch.environmentId, watch.display.thread, watch.display.id])}
      watch={watch}
    />
  ) : null;
}
function Floating({ watch }: { watch: Watch }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { display, environmentId, projectId } = watch;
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
  if (!access.canReadAgents || !access.canReadTasks || session !== watch.session || onScreens)
    return null;
  const title = compact ? gt`Expand desktop` : gt`Minimize desktop`;
  const open = () =>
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
      aria-label={gt`Pinned desktop`}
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
            move({
              left: e.clientX < window.innerWidth / 2,
              bottom: e.clientY > window.innerHeight / 2,
            });
          }}
        >
          <GripVerticalIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate text-[13px] font-medium">{display.name}</span>
        </div>
        <Button size="icon-xs" variant="ghost" aria-label={title} onClick={() => fold(!compact)}>
          {compact ? <Maximize2Icon /> : <MinusIcon />}
        </Button>
        <Button size="icon-xs" variant="ghost" aria-label={gt`Unpin desktop`} onClick={stop}>
          <XIcon />
        </Button>
      </div>
      {!compact && (
        <button
          className="group relative block aspect-[8/5] w-full outline-offset-[-3px]"
          aria-label={gt`Open desktop` + " · " + display.name}
          onClick={open}
        >
          <DesktopFeed environmentId={environmentId} display={display} onEnd={stop} />
          <span className="absolute bottom-2 end-2 rounded-md bg-background/90 p-1.5 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100">
            <Maximize2Icon className="size-4" />
          </span>
        </button>
      )}
    </aside>,
    document.body,
  );
}
