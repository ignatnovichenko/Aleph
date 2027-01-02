import { useState, useEffect, useRef, lazy, Suspense, type ReactNode } from "react";
import { PrivateAreas } from "./PrivateAreas.tsx";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogPanel,
} from "../../../../apps/web/src/components/ui/dialog.tsx";
import type { PrivateRegion } from "../../../computer-use-contracts/src/screens.ts";
import { useGT } from "gt-react";
import {
  PencilIcon,
  HistoryIcon,
  PauseIcon,
  PlayIcon,
  CircleStopIcon,
  HandIcon,
  ArrowLeftIcon,
  SkipBackIcon,
  SkipForwardIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { frameAt, actionStops, actionNeighbours } from "@t3tools/client-runtime/desktop-timeline";
import { useEnvironmentSessionId } from "../../../../apps/web/src/state/session.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  RecordingNotice,
  useRecording,
  useFrames,
  recordScreen,
  matchesScreen,
  type Sample,
  type Mark,
} from "./ScreenHistory.tsx";
import type { Place } from "./Station.tsx";
import type { Display } from "./DesktopWatch.tsx";
import type { Moment } from "./FrameInstruction.tsx";

const Editor = lazy(() =>
  import("./FrameInstruction.tsx").then((m) => ({ default: m.FrameInstruction })),
);
const clock = (at: number) =>
  new Date(at).toLocaleTimeString([], {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
const empty: readonly Sample[] = [];
function useEventName() {
  const gt = useGT();
  const labels: Record<Mark["kind"], string> = {
    input: gt`Text or keyboard input`,
    click: gt`Click`,
    switch: gt`Switched window`,
    scroll: gt`Scrolled`,
    drag: gt`Dragged`,
    launch: gt`Opened app`,
    take: gt`Took control`,
    resume: gt`Gave control to agent`,
    action: gt`Desktop action`,
  };
  return (event: Mark) =>
    (event.actor === "agent" ? gt`Agent` : gt`You`) + " · " + labels[event.kind];
}
function Rail({
  rows,
  cursor,
  seek,
}: {
  rows: readonly Sample[];
  cursor: number | null;
  seek: (n: number | null) => void;
}) {
  const gt = useGT();
  const [hover, point] = useState<number>();
  const [playing, play] = useState(false);
  const label = useEventName();
  const first = rows[0]!.at;
  const last = rows.at(-1)!.at;
  const range = Math.max(1, last - first);
  const selected = cursor === null ? last : Math.max(first, Math.min(cursor, last));
  const pos = (n: number) => Math.min(100, Math.max(0, ((n - first) * 100) / range));
  const view = hover !== undefined ? frameAt(rows, hover) : null;
  const now = frameAt(rows, selected);
  const [picked, pick] = useState<number>();
  const stops = actionStops(rows);
  const { previous, next, pos: stopIndex } = actionNeighbours(stops, cursor, picked);
  const event = stops[stopIndex]?.event ?? now?.events.at(-1);
  const replay = useRef({ at: 0, from: 0 });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- playback follows wall time, independent of the frame sampling rate.
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      const next = replay.current.from + performance.now() - replay.current.at;
      if (next >= last) {
        play(false);
        seek(null);
      } else seek(next);
    }, 125);
    return () => clearInterval(timer);
  }, [playing, last, seek]);
  const jump = (n: number | null, seq?: number) => {
    play(false);
    point(undefined);
    pick(seq);
    seek(n);
  };
  const visit = (stop: typeof previous) => {
    if (stop) jump(stop.at, stop.event.seq);
  };
  const seconds = Math.round((last - selected) / 1000);
  return (
    <div className="space-y-1 px-0.5">
      <div className="flex items-center gap-2">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={playing ? gt`Pause replay` : gt`Play history`}
          disabled={rows.length < 2}
          onClick={() => {
            if (!playing) {
              const from = selected >= last ? first : selected;
              pick(undefined);
              replay.current = { at: performance.now(), from };
              seek(from);
            }
            play(!playing);
          }}
        >
          {playing ? <PauseIcon /> : <PlayIcon />}
        </Button>
        <span className="text-[11px] tabular-nums text-muted-foreground">{clock(first)}</span>
        <div
          className="relative mx-1 flex h-7 min-w-0 flex-1 items-center rounded-md has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/60"
          dir="ltr"
        >
          <div className="absolute inset-x-0 h-1 rounded-full bg-muted-foreground/20" />
          <div
            className="absolute h-1 rounded-full bg-primary"
            style={{ width: pos(selected) + "%" }}
          />
          {rows
            .filter((r) => r.events.length)
            .map((r) => (
              <i
                key={r.at}
                className="pointer-events-none absolute h-2.5 w-0.5 rounded-full bg-foreground/70"
                style={{ left: pos(r.at) + "%" }}
              />
            ))}
          <span
            className="pointer-events-none absolute size-3 -translate-x-1/2 rounded-full bg-background shadow-sm ring-2 ring-primary"
            style={{ left: pos(selected) + "%" }}
          />
          <input
            type="range"
            min={first}
            step={1}
            max={Math.max(first + 1, last)}
            aria-label={gt`Screen history`}
            aria-valuetext={clock(selected)}
            value={Math.round(selected)}
            disabled={rows.length < 2}
            onKeyDown={(e) => {
              const at = rows.indexOf(now!);
              if (e.key === "PageUp" || (e.shiftKey && e.key === "ArrowLeft")) visit(previous);
              else if (e.key === "PageDown" || (e.shiftKey && e.key === "ArrowRight")) visit(next);
              else if (e.key === "End") jump(null);
              else if (e.key === "Home") jump(first);
              else if (e.key === "ArrowLeft" || e.key === "ArrowDown")
                jump(rows[Math.max(0, at - 1)]!.at);
              else if (e.key === "ArrowRight" || e.key === "ArrowUp")
                jump(rows[at + 1]?.at ?? null);
              else return;
              e.preventDefault();
              point(undefined);
            }}
            onChange={(e) => jump(e.target.valueAsNumber)}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              const box = e.currentTarget.getBoundingClientRect();
              jump(
                Math.min(last, Math.max(first, first + ((e.clientX - box.x) / box.width) * range)),
              );
            }}
            onPointerMove={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              point(first + ((e.clientX - box.x) / box.width) * range);
            }}
            onPointerLeave={() => point(undefined)}
            className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0"
          />
          {view && (
            <div
              className="pointer-events-none absolute top-full z-20 w-44 overflow-hidden rounded-lg border bg-popover shadow-lg"
              style={{
                left: "clamp(0px, calc(" + pos(hover!) + "% - 88px), max(0px,100% - 176px))",
              }}
            >
              <img alt="" src={view.image} className="aspect-[8/5] w-full" />
              <p className="truncate p-1.5 text-[11px] tabular-nums">
                {clock(view.at)} {view.events.at(-1) && label(view.events.at(-1)!)}
              </p>
            </div>
          )}
        </div>
        <Button
          size="sm"
          variant={cursor === null ? "ghost" : "outline"}
          onClick={() => jump(null)}
        >
          <span className="size-1.5 rounded-full bg-red-500" />
          {gt`Live`}
        </Button>
      </div>
      {(cursor !== null || stops.length > 0) && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {stops.length > 0 && (
            <div className="inline-flex items-center gap-1">
              <Button
                size="icon-xs"
                variant="ghost"
                title={gt`Previous action` + " · ⇧ ←"}
                aria-label={gt`Previous action`}
                disabled={!previous}
                onClick={() => visit(previous)}
              >
                <SkipBackIcon />
              </Button>
              <span className="tabular-nums">
                {stopIndex >= 0
                  ? stopIndex + 1 + " / " + stops.length
                  : gt`Actions` + " · " + stops.length}
              </span>
              <Button
                size="icon-xs"
                variant="ghost"
                title={gt`Next action` + " · ⇧ →"}
                aria-label={gt`Next action`}
                disabled={!next}
                onClick={() => visit(next)}
              >
                <SkipForwardIcon />
              </Button>
            </div>
          )}
          {cursor !== null && (
            <span className="tabular-nums">
              {clock(now!.at)} · −{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
            </span>
          )}
          <span className="ms-auto" role="status">
            {event
              ? label(event)
              : cursor !== null
                ? gt`Replay only. The desktop continues to run.`
                : null}
          </span>
        </div>
      )}
    </div>
  );
}
export function TimeShift({
  display,
  disabled,
  hidden,
  children,
  image,
  interrupt,
  protect,
  environmentId,
  projectId,
}: Place & {
  display: Display;
  disabled: boolean;
  hidden: boolean;
  children: ReactNode;
  image: string;
  interrupt: () => Promise<boolean>;
  protect: (regions: readonly PrivateRegion[]) => Promise<boolean>;
}) {
  const session = useEnvironmentSessionId(environmentId);
  const bind = { environmentId, projectId, display, session };
  const gt = useGT();
  const active = useRecording();
  const all = useFrames();
  const own = active && matchesScreen(active, bind);
  const frames = own ? all : empty;
  const [protecting, mask] = useState("");
  const [info, explain] = useState(false);
  const [cursor, seek] = useState<number | null>(null);
  const [moment, edit] = useState<Moment>();
  const guarding = useRef(false);
  const mark = useEventName();
  const selected = cursor === null ? undefined : frameAt(frames, cursor);
  if (hidden) return children;
  if (protecting && display.manual)
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open && !disabled) mask("");
        }}
      >
        <DialogPopup showCloseButton={false} className="w-[min(94vw,1130px)] max-w-[1130px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheckIcon className="size-4" />
              {gt`Private areas`} · <bdi className="truncate">{display.name}</bdi>
            </DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <PrivateAreas
              live
              image={protecting}
              initial={display.privacy?.regions}
              cancel={() => mask("")}
              apply={async (regions) => {
                if (!(await protect(regions))) return false;
                if (own) recordScreen(null);
                mask("");
                seek(null);
                return true;
              }}
            />
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    );
  if (moment)
    return (
      <Suspense fallback={<p>{gt`Loading…`}</p>}>
        {active && own && <RecordingNotice active={active} />}
        <Editor
          binding={bind}
          moment={moment}
          close={() => {
            seek(null);
            edit(undefined);
          }}
        />
      </Suspense>
    );
  const begin = async (correction: boolean) => {
    const sample = selected ?? { at: Date.now(), image, events: [] };
    if (!sample.image || disabled || guarding.current) return;
    const trail = frames
      .filter((f) => f.at >= sample.at && f.events.length)
      .map((f) => clock(f.at) + "  " + [...new Set(f.events.map(mark))].join(", "))
      .slice(-12)
      .join("\n");
    guarding.current = true;
    try {
      if (correction && !display.manual && !(await interrupt())) return;
      edit({ sample, trail, correction });
    } finally {
      guarding.current = false;
    }
  };
  return (
    <>
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-1">
          <Button size="sm" variant="ghost" onClick={() => explain(!info)} aria-pressed={!!own}>
            {own ? <span className="size-2 rounded-full bg-red-500" /> : <HistoryIcon />}
            {gt`Screen history`}
          </Button>
          {own && (
            <Button
              size="icon-xs"
              variant="ghost"
              title={gt`Stop and clear history`}
              aria-label={gt`Stop and clear history`}
              onClick={() => {
                recordScreen(null);
                seek(null);
                explain(false);
              }}
            >
              <CircleStopIcon />
            </Button>
          )}
          <div className="flex-1" />
          {display.manual && (
            <Button
              size="sm"
              variant={display.privacy?.regions.length ? "secondary" : "ghost"}
              disabled={disabled || !image}
              onClick={() => mask(image)}
            >
              <ShieldCheckIcon />
              {gt`Private areas`}
              {!!display.privacy?.regions.length && " · " + display.privacy.regions.length}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            disabled={disabled || !image}
            onClick={() => void begin(false)}
          >
            <PencilIcon />
            {gt`Mark up frame`}
          </Button>
          {selected && (
            <Button
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => void begin(true)}
            >
              {display.manual ? <ArrowLeftIcon /> : <HandIcon />}
              {display.manual ? gt`Correct from here` : gt`Intervene`}
            </Button>
          )}
        </div>
        {!!display.privacy?.regions.length && (
          <p className="text-xs text-muted-foreground">{gt`Private areas active. You can share a masked frame. Remove the areas to restore live control.`}</p>
        )}
        {info && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/60 p-3 text-xs">
            <p className="min-w-[220px] flex-1 leading-relaxed">
              {gt`Keep the last five minutes of this desktop in memory while Aleph is visible. Frames may contain sensitive data. Replaying a frame cannot undo actions.`}{" "}
              {active && !own && gt`Starting here clears the previous desktop history.`}
            </p>
            {!own && (
              <Button
                size="sm"
                disabled={disabled || !image}
                onClick={() => {
                  recordScreen(bind);
                  seek(null);
                  explain(false);
                }}
              >{gt`Start history`}</Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => explain(false)}>{gt`Close`}</Button>
          </div>
        )}
        {frames.length > 0 && <Rail rows={frames} cursor={cursor} seek={seek} />}
      </div>
      {selected ? (
        <div className="mx-auto aspect-[8/5] max-w-[max(420px,calc(155dvh-570px))] overflow-hidden rounded-lg border">
          <img
            src={selected.image}
            alt={gt`Desktop snapshot`}
            className="size-full object-contain"
          />
        </div>
      ) : (
        children
      )}
    </>
  );
}
