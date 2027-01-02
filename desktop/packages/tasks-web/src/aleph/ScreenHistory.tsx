import { useEffect, useSyncExternalStore } from "react";
import { useGT } from "gt-react";
import { CircleStopIcon } from "lucide-react";
import { useNavigate, useLocation } from "@tanstack/react-router";
import { appendFrame, historyMs, type Frame } from "@t3tools/client-runtime/desktop-timeline";
import type { Screens } from "../../../computer-use-contracts/src/screens.ts";
import { createComputerUseWebRpcClient } from "../../../computer-use-web/src/rpc/computerUseRpcClient.ts";
import { useEnvironmentSessionId } from "../../../../apps/web/src/state/session.ts";
import { randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { useTasksWebAccess } from "../environmentApi.ts";
import type { Place } from "./Station.tsx";
import type { Display } from "./DesktopWatch.tsx";

export type Mark = NonNullable<Screens["events"]>[number];
export type Sample = Frame<Mark>;
export type Binding = Place & { display: Display; session: string | null };
export function holds(d: Display, old: Display) {
  return (
    d.id === old.id &&
    d.thread === old.thread &&
    d.worker?.taskId === old.worker?.taskId &&
    d.privacy?.revision === old.privacy?.revision
  );
}
export function matchesScreen(a: Binding, b: Binding) {
  return (
    a.session === b.session &&
    a.projectId === b.projectId &&
    a.environmentId === b.environmentId &&
    holds(a.display, b.display)
  );
}

type Recording = Binding & { token: string };
let recording: Recording | null = null;
let frames: readonly Sample[] = [];
let cursor = 0;
let received = 0;
const observers = new Set<() => void>();
function subscribe(notify: () => void) {
  observers.add(notify);
  return () => {
    observers.delete(notify);
  };
}
const tell = () => {
  for (const fn of observers) fn();
};
const current = () => recording;
const getFrames = () => frames;
export const useRecording = () => useSyncExternalStore(subscribe, current, current);
export const useFrames = () => useSyncExternalStore(subscribe, getFrames, getFrames);
export function recordScreen(binding: Binding | null) {
  recording = binding ? { ...binding, token: randomUUID() } : null;
  frames = [];
  cursor = 0;
  received = 0;
  tell();
}
export function addFrame(token: string, response: Screens, stamp: number) {
  const active = recording;
  if (!active || active.token !== token || stamp <= received) return;
  if (!response.items.some((d) => holds(d, active.display))) {
    recordScreen(null);
    return;
  }
  if (!response.frame) return;
  received = stamp;
  const events = response.events?.filter((e) => e.seq > cursor) ?? [];
  const previous = frames.at(-1);
  if (previous && stamp - previous.at < 1450 && !events.length) return;
  cursor = events.at(-1)?.seq ?? cursor;
  frames = appendFrame(frames, {
    at: stamp,
    image: "data:image/jpeg;base64," + response.frame,
    events,
  });
  tell();
}
export function HistoryHost() {
  const active = useRecording();
  return active ? <HistoryPump key={active.token} active={active} /> : null;
}
function HistoryPump({ active }: { active: Recording }) {
  const { environmentId, display, token } = active;
  const access = useTasksWebAccess(environmentId);
  const session = useEnvironmentSessionId(environmentId);
  const allowed = session === active.session && access.canReadTasks && access.canReadAgents;
  const gallery = useLocation({
    select: (l) =>
      l.pathname === "/work" && (l.search as Record<string, unknown>).view === "screens",
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep a recording bound to one live session. The foreground viewer donates its frames.
  useEffect(() => {
    if (!allowed) {
      if (recording === active) recordScreen(null);
      return;
    }
    const api = createComputerUseWebRpcClient(environmentId);
    let live = true,
      timer: ReturnType<typeof setTimeout>;
    const clear = () => {
      if (recording === active) recordScreen(null);
    };
    const tick = async () => {
      if (!live || recording !== active) return;
      const at = Date.now();
      if (frames[0] && at - frames[0].at > historyMs) {
        frames = frames.filter((f) => at - f.at <= historyMs);
        tell();
      }
      if (!document.hidden && at - received >= 1500) {
        try {
          const response = await api.screen({
            kind: "frame",
            id: display.id,
            expectedThread: display.thread,
            trace: token,
          });
          if (live && !document.hidden) addFrame(token, response, at);
        } catch {
          if (live) clear();
          return;
        }
      }
      if (live)
        timer = setTimeout(
          () => void tick(),
          document.hidden ? 3000 : Math.min(1900, Math.max(500, 1800 - (Date.now() - received))),
        );
    };
    window.addEventListener("pagehide", clear);
    void tick();
    return () => {
      live = false;
      clearTimeout(timer);
      window.removeEventListener("pagehide", clear);
    };
  }, [active, allowed, display, environmentId, token]);
  if (!allowed || gallery) return null;
  return <RecordingNotice active={active} floating />;
}

export function RecordingNotice({
  active,
  floating = false,
  focus,
}: {
  active: Recording;
  floating?: boolean;
  focus?: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { display, environmentId, projectId } = active;
  return (
    <div
      className={
        "no-drag flex w-fit max-w-[48vw] items-center gap-2 rounded-full border bg-popover px-3 py-1 text-xs shadow-sm " +
        (floating ? "fixed start-1/2 top-2 z-40 -translate-x-1/2" : "")
      }
    >
      <button
        className="inline-flex min-w-0 items-center gap-1.5"
        onClick={
          focus ??
          (() =>
            void navigate({
              to: "/work",
              search: {
                environment: environmentId,
                view: "screens",
                desktop: display.id,
                deskProject: projectId,
              },
            } as never))
        }
      >
        <span className="size-2 shrink-0 rounded-full bg-red-500" />
        <span className="truncate">
          {gt`Screen history`} · {display.name}
        </span>
      </button>
      <button aria-label={gt`Stop and clear history`} onClick={() => recordScreen(null)}>
        <CircleStopIcon className="size-4" />
      </button>
    </div>
  );
}
