import { useGT } from "gt-react";
import {
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type MouseEvent,
} from "react";
import { MaximizeIcon, MinimizeIcon, ZoomInIcon } from "lucide-react";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../../../apps/web/src/components/ui/dialog.tsx";

export type ScreenHit = { x: number; y: number; button: 1 | 3 | 4 | 5 };
type CanvasProps = {
  host: Ref<HTMLDivElement>;
  src: string;
  name: string;
  manual: boolean;
  offline: boolean;
  busy: boolean;
  overlay: ReactNode;
  keydown: (ev: KeyboardEvent<HTMLImageElement>) => void;
  paste: (ev: ClipboardEvent<HTMLImageElement>) => void;
  click: (event: ScreenHit) => void;
};
type Point = { x: number; y: number };
// Map object-contain's content, excluding any letterboxing and the border.
function locate(el: HTMLImageElement, point: Point) {
  const r = el.getBoundingClientRect();
  const scale = Math.min(r.width / 1280, r.height / 800);
  if (!scale) return null;
  const dx = point.x - r.left,
    dy = point.y - r.top;
  const x = (dx - (r.width - 1280 * scale) / 2) / scale;
  const y = (dy - (r.height - 800 * scale) / 2) / scale;
  if (x < 0 || x >= 1280 || y < 0 || y >= 800) return null;
  return { x, y, dx, dy, w: r.width, h: r.height, scale };
}

// Screen coordinates never include the lens. It samples only the currently
// visible, already redacted frame. No second feed and no stored image.
function View({ showLens, wide, ...p }: CanvasProps & { showLens: boolean; wide: boolean }) {
  const gt = useGT();
  const lens = useRef<HTMLCanvasElement>(null);
  const position = useRef<Point | null>(null);
  const canAct = p.manual && !p.offline && !p.busy;
  const [broken, remember] = useState(false);
  const [loading, setLoading] = useState(true);
  function paint(el: HTMLImageElement, point: Point | null) {
    const glass = lens.current;
    if (!glass || !showLens) return;
    const at = point && locate(el, point);
    if (!at || el.naturalWidth === 0 || !el.complete) {
      glass.hidden = true;
      return;
    }
    const size = Math.round(Math.min(208, at.w * 0.43, at.h * 0.67));
    const dpi = Math.min(window.devicePixelRatio || 1, 2);
    const pixels = Math.round(size * dpi);
    if (glass.width !== pixels || glass.height !== pixels) {
      glass.width = pixels;
      glass.height = pixels;
      glass.style.width = size + "px";
      glass.style.height = size + "px";
    }
    const context = glass.getContext("2d");
    if (!context) return;
    // Keep the crosshair centred while leaving the underlying target visible.
    const left = at.dx + size + 20 < at.w ? at.dx + 15 : Math.max(3, at.dx - size - 15);
    const top = Math.max(3, Math.min(at.h - size - 3, at.dy - size / 2));
    glass.style.transform = `translate3d(${left}px, ${top}px, 0)`;
    glass.hidden = false;
    const zoom = Math.max(1.2, at.scale * 2.7) * dpi;
    const middle = pixels / 2;
    context.fillStyle = "#151518";
    context.fillRect(0, 0, pixels, pixels);
    context.drawImage(el, middle - at.x * zoom, middle - at.y * zoom, 1280 * zoom, 800 * zoom);
    context.beginPath();
    for (let i = 0; i < 4; i++) {
      const angle = (Math.PI * i) / 2;
      context.moveTo(middle + 5 * dpi * Math.cos(angle), middle + 5 * dpi * Math.sin(angle));
      context.lineTo(middle + 11 * dpi * Math.cos(angle), middle + 11 * dpi * Math.sin(angle));
    }
    context.lineWidth = 3 * dpi;
    context.strokeStyle = "rgba(0,0,0,.62)";
    context.stroke();
    context.lineWidth = 1.3 * dpi;
    context.strokeStyle = "white";
    context.stroke();
  }
  const action = (ev: MouseEvent<HTMLImageElement>, button: 1 | 3) => {
    if (!canAct) return;
    ev.preventDefault();
    const el = ev.currentTarget;
    const point = locate(el, { x: ev.clientX, y: ev.clientY });
    if (!point) return;
    el.focus({ preventScroll: true });
    p.click({ button, x: Math.floor(point.x), y: Math.floor(point.y) });
  };
  return (
    <div
      ref={p.host}
      className={
        "relative mx-auto aspect-[8/5] w-full overflow-hidden rounded-xl bg-muted shadow-sm ring-1 ring-border " +
        (wide ? "max-w-[calc(160dvh-192px)]" : "max-w-[max(460px,calc(160dvh-490px))]")
      }
    >
      {p.src && p.overlay}
      {p.src && (
        <img
          ref={(node) => {
            if (!node || !canAct) return;
            // Don't scroll the Aleph page while intentionally scrolling in a desk.
            const wheel = (event: WheelEvent) => {
              if (
                event.ctrlKey ||
                event.metaKey ||
                !event.deltaY ||
                document.activeElement !== node
              )
                return;
              const point = locate(node, { x: event.clientX, y: event.clientY });
              if (!point) return;
              event.preventDefault();
              if (Math.abs(event.deltaY) > 3 || event.deltaMode !== 0)
                p.click({
                  button: event.deltaY < 0 ? 4 : 5,
                  x: Math.floor(point.x),
                  y: Math.floor(point.y),
                });
            };
            node.addEventListener("wheel", wheel, { passive: false });
            return () => node.removeEventListener("wheel", wheel);
          }}
          src={p.src}
          alt={p.name}
          tabIndex={canAct ? 0 : -1}
          draggable={false}
          onLoad={(event) => {
            setLoading(false);
            remember(false);
            paint(event.currentTarget, position.current);
          }}
          onError={() => {
            setLoading(false);
            remember(true);
            if (lens.current) lens.current.hidden = true;
          }}
          onKeyDown={(event) => {
            if (wide && event.key === "Escape") return;
            if (event.shiftKey && event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.blur();
              return;
            }
            if (canAct) p.keydown(event);
          }}
          onPaste={p.paste}
          onClick={(e) => action(e, 1)}
          onContextMenu={(e) => action(e, 3)}
          onPointerMove={(event) => {
            if (!showLens) return;
            const point = { x: event.clientX, y: event.clientY };
            position.current = point;
            paint(event.currentTarget, point);
          }}
          onPointerLeave={(event) => {
            position.current = null;
            paint(event.currentTarget, null);
          }}
          className={
            "size-full object-contain outline-none focus-visible:ring-2 focus-visible:ring-inset " +
            (showLens ? "cursor-crosshair" : "")
          }
        />
      )}
      {showLens && (
        <canvas
          aria-hidden
          hidden
          ref={lens}
          className="pointer-events-none absolute start-0 top-0 z-[3] rounded-full border-2 border-white/80 shadow-xl ring-1 ring-black/25"
        />
      )}
      {(!p.src || loading || broken) && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-muted-foreground">
          {p.offline || broken ? gt`Display paused` : gt`Connecting…`}
        </div>
      )}
      {p.offline && p.src && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-black/70 p-2 text-center text-xs text-white">{gt`Last frame · disconnected`}</div>
      )}
    </div>
  );
}

export function DeskCanvas(props: CanvasProps) {
  const gt = useGT();
  const [zoom, set] = useState(false);
  const [wide, expand] = useState(false);
  const controls = (
    <div className="flex flex-wrap items-center justify-end gap-1">
      <Button
        size="xs"
        variant={zoom ? "secondary" : "ghost"}
        disabled={!props.src}
        aria-pressed={zoom}
        onClick={() => set(!zoom)}
        title={gt`Move over the screen to magnify details`}
      >
        <ZoomInIcon />
        {gt`Magnifier`}
      </Button>
      <Button size="xs" variant="ghost" aria-pressed={wide} onClick={() => expand(!wide)}>
        {wide ? <MinimizeIcon /> : <MaximizeIcon />}
        {wide ? gt`Fit in page` : gt`Expand desktop`}
      </Button>
    </div>
  );
  const surface = <View {...props} showLens={zoom} wide={wide} />;
  return (
    <div className="space-y-1">
      {wide ? (
        <Dialog open onOpenChange={expand}>
          <DialogPopup className="w-[min(98vw,167dvh)] max-w-[1920px]">
            <DialogHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pe-10">
              <DialogTitle className="min-w-0 flex-1 truncate">{props.name}</DialogTitle>
              {controls}
            </DialogHeader>
            <DialogPanel>{surface}</DialogPanel>
          </DialogPopup>
        </Dialog>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-3">
            <span className="text-xs text-muted-foreground">
              {props.manual ? gt`Shift + Esc releases the keyboard` : ""}
            </span>
            {controls}
          </div>
          {surface}
        </>
      )}
    </div>
  );
}
