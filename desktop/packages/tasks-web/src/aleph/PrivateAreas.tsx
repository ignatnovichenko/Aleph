import { useState, useRef, type PointerEvent } from "react";
import { useGT } from "gt-react";
import { ShieldCheckIcon, Undo2Icon } from "lucide-react";
import type { PrivateRegion } from "../../../computer-use-contracts/src/screens.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { readFileAsDataUrl } from "../../../../apps/web/src/lib/imageCompression.ts";

type Point = { x: number; y: number };
function position(e: PointerEvent<HTMLDivElement>): Point {
  const box = e.currentTarget.getBoundingClientRect();
  return {
    x: Math.min(1280, Math.max(0, (1280 * (e.clientX - box.x)) / box.width)),
    y: Math.min(800, Math.max(0, (800 * (e.clientY - box.y)) / box.height)),
  };
}
function region(a: Point, b: Point): PrivateRegion {
  const x = Math.floor(Math.min(a.x, b.x)),
    y = Math.floor(Math.min(a.y, b.y));
  return {
    x,
    y,
    width: Math.ceil(Math.max(a.x, b.x)) - x,
    height: Math.ceil(Math.max(a.y, b.y)) - y,
  };
}
// No layers or original file references survive in the attachment. Both
// the chat preview and the upload must use these newly encoded bytes.
export async function redact(file: File, regions: readonly PrivateRegion[]) {
  const bitmap = await createImageBitmap(file);
  try {
    if (!regions.length || bitmap.width * 800 !== bitmap.height * 1280) throw new Error();
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error();
    context.drawImage(bitmap, 0, 0);
    context.fillStyle = "#171719";
    const scale = canvas.width / 1280;
    for (const box of regions) {
      const x = Math.floor(box.x * scale),
        y = Math.floor(box.y * scale);
      context.fillRect(
        x,
        y,
        Math.ceil((box.x + box.width) * scale) - x,
        Math.ceil((box.y + box.height) * scale) - y,
      );
    }
    const blob = await new Promise<Blob>((ok, fail) =>
      canvas.toBlob((data) => (data ? ok(data) : fail(new Error())), "image/png"),
    );
    const masked = new File([blob], "aleph-private.png", { type: "image/png" });
    return { file: masked, src: await readFileAsDataUrl(masked) };
  } finally {
    bitmap.close();
  }
}
export function PrivateAreas({
  image,
  initial = [],
  apply,
  cancel,
  live = false,
}: {
  image: string;
  initial?: readonly PrivateRegion[] | undefined;
  apply: (regions: readonly PrivateRegion[]) => Promise<boolean>;
  cancel: () => void;
  live?: boolean;
}) {
  const gt = useGT();
  const [areas, paint] = useState(initial);
  const start = useRef<{ point: Point; id: number } | undefined>(undefined);
  const [drawing, draw] = useState<PrivateRegion>();
  const [pending, wait] = useState(false);
  const [failed, fail] = useState(false);
  const changed = JSON.stringify(areas) !== JSON.stringify(initial);
  const submit = async () => {
    if (!changed || drawing || pending) return;
    wait(true);
    fail(false);
    try {
      if (!(await apply(areas))) fail(true);
    } catch {
      fail(true);
    } finally {
      wait(false);
    }
  };
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">
        {gt`Drag over anything private`} · {areas.length}/12
      </p>
      <p className="max-w-[85ch] text-xs leading-relaxed text-muted-foreground">
        {live
          ? gt`Aleph hides these coordinates on new frames and clears the history. Personal desktops keep them for this chat after restart. You keep control because apps may also expose text. Check the areas after moving a window.`
          : gt`Black areas are flattened into this attachment. They do not change the live desktop or earlier images.`}
      </p>
      <div
        className="relative mx-auto aspect-[8/5] max-w-[max(390px,calc(155dvh-580px))] cursor-crosshair touch-none select-none overflow-hidden rounded-lg ring-1 ring-border"
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0 || pending || areas.length >= 12 || start.current)
            return;
          e.currentTarget.setPointerCapture(e.pointerId);
          start.current = { id: e.pointerId, point: position(e) };
        }}
        onPointerMove={(e) => {
          if (start.current?.id === e.pointerId) draw(region(start.current.point, position(e)));
        }}
        onLostPointerCapture={(e) => {
          if (start.current?.id === e.pointerId) {
            start.current = undefined;
            draw(undefined);
          }
        }}
        onPointerUp={(e) => {
          if (start.current?.id !== e.pointerId) return;
          const r = region(start.current.point, position(e));
          if (
            r.width >= 2 &&
            r.height >= 2 &&
            !areas.some(
              (a) => a.x === r.x && a.y === r.y && a.width === r.width && a.height === r.height,
            )
          )
            paint([...areas, r]);
          start.current = undefined;
          draw(undefined);
        }}
      >
        <img
          alt={gt`Desktop snapshot`}
          className="pointer-events-none size-full object-contain"
          src={image}
          draggable={false}
        />
        {(drawing ? [...areas, drawing] : areas).map((r, i) => (
          <div
            key={i === areas.length ? "drawing" : JSON.stringify(r)}
            className="pointer-events-none absolute bg-[#171719] ring-1 ring-white/40"
            style={{
              left: r.x / 12.8 + "%",
              top: r.y / 8 + "%",
              width: r.width / 12.8 + "%",
              height: r.height / 8 + "%",
            }}
          >
            {i < areas.length && (
              <span className="absolute start-0 top-0 rounded-sm bg-black/70 px-1 text-[10px] tabular-nums text-white">
                {i + 1}
              </span>
            )}
          </div>
        ))}
      </div>
      {areas.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {areas.map((box, i) => (
            <Button
              key={JSON.stringify(box)}
              type="button"
              className="tabular-nums"
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() => paint(areas.filter((r) => r !== box))}
            >
              {gt`Remove area`} {i + 1} ×
            </Button>
          ))}
        </div>
      )}
      {failed && (
        <p
          role="alert"
          className="text-xs text-destructive"
        >{gt`Could not hide these areas. Nothing was shared.`}</p>
      )}
      <div className="flex flex-wrap items-center gap-1">
        <Button
          size="sm"
          variant="ghost"
          disabled={pending || !areas.length}
          onClick={() => paint(areas.slice(0, -1))}
        >
          <Undo2Icon />
          {gt`Undo`}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={pending || !areas.length}
          onClick={() => paint([])}
        >{gt`Clear all`}</Button>
        <div className="flex-1" />
        <Button size="sm" variant="ghost" disabled={pending} onClick={cancel}>{gt`Cancel`}</Button>
        <Button size="sm" disabled={pending || !changed || !!drawing} onClick={() => void submit()}>
          <ShieldCheckIcon />
          {areas.length || !initial.length ? gt`Apply private areas` : gt`Remove private areas`}
        </Button>
      </div>
    </div>
  );
}
