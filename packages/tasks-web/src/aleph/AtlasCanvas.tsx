import { alephLens } from "../../../../apps/web/src/alephOptics.ts";
import { useCallback, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { useGT } from "gt-react";
import { MinusIcon, PlusIcon, ScanIcon } from "lucide-react";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { useWorkChoice, useWorkScroll } from "./WorkPosition.tsx";

export type EntryPoint = { x: number; y: number; keyboard: boolean; key: string };
const resting = { x: 0, y: 0, zoom: 100 };
const limit = (n: number, extent: number) => Math.max(-extent, Math.min(n, extent));

export function AtlasCanvas({
  children,
  scene,
  takeEntry,
  back,
}: {
  children: ReactNode;
  scene: string;
  takeEntry: () => EntryPoint | null;
  back?: () => void;
}) {
  const gt = useGT();
  const plane = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const begin = useRef<{ id: number; x: number; y: number }>(null);
  const wheel = useRef<{ frame: number; delta: number; x: number; y: number } | null>(null);
  const [{ x, y, zoom }, set] = useWorkChoice("atlas:camera:" + scene, resting);
  const keep = useWorkScroll("atlas:" + scene);
  const attach = useCallback(
    (el: HTMLDivElement | null) => {
      viewport.current = el;
      return keep(el);
    },
    [keep],
  );
  const dimensions = useCallback(() => {
    const v = viewport.current;
    const page = plane.current;
    if (!v || !page) return null;
    const box = v.getBoundingClientRect();
    return {
      cx: box.left + v.clientWidth / 2,
      cy: box.top + v.clientHeight / 2,
      x: box.left + page.offsetLeft + page.offsetWidth / 2 - v.scrollLeft,
      y: box.top + page.offsetTop + page.offsetHeight / 2 - v.scrollTop,
      mx: Math.max(1, (page.offsetWidth + v.clientWidth) / 2 - 92),
      my: Math.max(1, (page.offsetHeight + v.clientHeight) / 2 - 92),
    };
  }, []);
  const pan = useCallback(
    (x: number, y: number) => {
      const m = dimensions();
      if (m) set((old) => ({ ...old, x: limit(x, m.mx), y: limit(y, m.my) }));
    },
    [dimensions, set],
  );
  const zoomBy = useCallback(
    (delta: number, cx?: number, cy?: number) => {
      const m = dimensions();
      if (!m) return;
      set((old) => {
        const zoom = Math.max(60, Math.min(190, Math.round(old.zoom + delta)));
        if (old.zoom === zoom) return old;
        // Preserve the actual point under the pointer, not the plane centre.
        const k = 1 - zoom / old.zoom;
        return {
          zoom,
          x: limit(old.x + ((cx ?? m.cx) - m.x - old.x) * k, m.mx),
          y: limit(old.y + ((cy ?? m.cy) - m.y - old.y) * k, m.my),
        };
      });
    },
    [dimensions, set],
  );
  function reset() {
    viewport.current?.scrollTo(0, 0);
    set(resting);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep a native pinch in this plane, coalescing trackpad events to a frame.
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const turn = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey) || !e.deltaY) return;
      e.preventDefault();
      const delta = -Math.sign(e.deltaY) * Math.min(12, Math.max(1.5, Math.abs(e.deltaY) * 0.45));
      if (wheel.current) {
        wheel.current.delta += delta;
        wheel.current.x = e.clientX;
        wheel.current.y = e.clientY;
      } else {
        const frame = requestAnimationFrame(() => {
          const pending = wheel.current;
          wheel.current = null;
          if (pending) zoomBy(limit(pending.delta, 24), pending.x, pending.y);
        });
        wheel.current = { delta, frame, x: e.clientX, y: e.clientY };
      }
    };
    el.addEventListener("wheel", turn, { passive: false });
    return () => {
      el.removeEventListener("wheel", turn);
      if (wheel.current) cancelAnimationFrame(wheel.current.frame);
      wheel.current = null;
    };
  }, [zoomBy]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- carry the chosen node to its new location once on navigation, never on a background refresh.
  useLayoutEffect(() => {
    const from = takeEntry();
    if (!from || !plane.current) return;
    const focus = plane.current.querySelector<HTMLElement>(
      '[data-atlas-key="' + CSS.escape(from.key) + '"]',
    );
    if (!focus) return;
    if (from.keyboard) {
      focus.focus({ preventScroll: true });
      focus.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const to = focus.getBoundingClientRect();
    const anim = focus.animate(
      [
        {
          translate: `${limit(from.x - to.left - to.width / 2, 380)}px ${limit(from.y - to.top - to.height / 2, 300)}px`,
          scale: 0.82,
          opacity: 0.2,
        },
        { translate: "0px 0px", scale: 1, opacity: 1 },
      ],
      { duration: 285, easing: "cubic-bezier(.15,.82,.22,1)" },
    );
    return () => anim.cancel();
  }, [takeEntry]);
  return (
    <div className="relative isolate flex min-h-0 flex-1 flex-col">
      <div
        ref={attach}
        role="group"
        aria-label={gt`Work map`}
        tabIndex={0}
        className="aleph-scroll scrollbar-gutter-both @container group/map relative flex min-h-0 flex-1 cursor-grab flex-col overflow-auto rounded-2xl bg-foreground/[.018] ring-1 ring-border/55 data-moving:cursor-grabbing"
        style={{
          backgroundImage:
            "radial-gradient(circle, color-mix(in srgb, currentColor 11%, transparent) 0.7px, transparent .85px)",
          backgroundSize: (19 * zoom) / 100 + "px " + (19 * zoom) / 100 + "px",
          backgroundPosition: x + "px " + y + "px",
        }}
        onKeyDown={(e) => {
          if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || e.nativeEvent.isComposing)
            return;
          if (e.key === "Escape" && back) {
            e.preventDefault();
            e.stopPropagation();
            back();
            return;
          }
          if (
            e.target !== e.currentTarget &&
            (e.target as HTMLElement).closest("input,textarea,select,[role=menuitem]")
          )
            return;
          if (e.key === "+" || e.key === "=") zoomBy(10);
          else if (e.key === "-") zoomBy(-10);
          else if (e.key === "0") reset();
          else if (e.target === e.currentTarget && e.key.startsWith("Arrow")) {
            pan(
              x + (e.key === "ArrowLeft" ? 32 : e.key === "ArrowRight" ? -32 : 0),
              y + (e.key === "ArrowUp" ? 32 : e.key === "ArrowDown" ? -32 : 0),
            );
          } else return;
          e.preventDefault();
        }}
        onPointerDown={(e) => {
          if (
            e.pointerType !== "mouse" ||
            e.button !== 0 ||
            (e.target as HTMLElement).closest("button,select,input,a,[draggable=true]")
          )
            return;
          begin.current = { id: e.pointerId, x: e.clientX - x, y: e.clientY - y };
          e.currentTarget.dataset.moving = "";
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const start = begin.current;
          if (start?.id === e.pointerId) pan(e.clientX - start.x, e.clientY - start.y);
        }}
        onLostPointerCapture={(e) => {
          delete e.currentTarget.dataset.moving;
          begin.current = null;
        }}
      >
        <div
          ref={plane}
          className="m-auto w-full max-w-[1210px] px-4 pt-6 pb-16 motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-out group-data-moving/map:transition-none @min-[680px]:px-6"
          style={{ transform: `translate3d(${x}px,${y}px,0) scale(${zoom / 100})` }}
        >
          {children}
        </div>
      </div>
      <div
        ref={alephLens}
        data-aleph-lens=""
        className="absolute bottom-3 start-1/2 flex -translate-x-1/2 items-center gap-0.5 rounded-full bg-background/90 p-1 text-[11px] tabular-nums shadow-sm ring-1 ring-border backdrop-blur-md"
      >
        <Button
          variant="ghost"
          size="icon-xs"
          className="rounded-full"
          aria-label={gt`Zoom out`}
          onClick={() => zoomBy(-10)}
          disabled={zoom <= 60}
        >
          <MinusIcon />
        </Button>
        <button
          className="h-6 w-12 rounded-lg hover:bg-muted"
          aria-label={gt`Reset zoom` + " · " + zoom + "%"}
          onClick={reset}
        >
          {zoom}%
        </button>
        <Button
          variant="ghost"
          size="icon-xs"
          className="rounded-full"
          aria-label={gt`Zoom in`}
          onClick={() => zoomBy(10)}
          disabled={zoom >= 190}
        >
          <PlusIcon />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          className="rounded-full"
          title={gt`Recenter`}
          aria-label={gt`Recenter`}
          onClick={reset}
        >
          <ScanIcon />
        </Button>
      </div>
    </div>
  );
}
