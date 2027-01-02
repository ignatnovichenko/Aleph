import { useState, useSyncExternalStore, useEffect } from "react";
import { useGT } from "gt-react";
import { MousePointer2Icon, MousePointer2OffIcon } from "lucide-react";
import type { Screens } from "../../../computer-use-contracts/src/screens.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";

const key = "aleph.desktop.cursor";
let visible: boolean | undefined;
const listeners = new Set<() => void>();
function read() {
  if (visible === undefined) {
    try {
      visible = localStorage.getItem(key) !== "off";
    } catch {
      visible = true;
    }
  }
  return visible;
}
function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
export function useCursor() {
  return useSyncExternalStore(subscribe, read, () => false);
}
export function PointerSwitch() {
  const gt = useGT(),
    enabled = useCursor();
  const label = enabled ? gt`Hide action markers` : gt`Show action markers`;
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      aria-pressed={enabled}
      title={label}
      onClick={() => {
        visible = !enabled;
        try {
          localStorage.setItem(key, visible ? "on" : "off");
        } catch {
          /* Session only. */
        }
        for (const cb of listeners) cb();
      }}
    >
      {enabled ? <MousePointer2Icon /> : <MousePointer2OffIcon />}
    </Button>
  );
}
type Action = NonNullable<Screens["cursor"]>;
const inks = ["#315dab", "#04725d", "#975022", "#8148ac", "#b44258", "#226989"];
export function agentInk(id: string) {
  let index = 7;
  for (const c of id) index = (index * 31 + c.charCodeAt(0)) >>> 0;
  return inks[index % inks.length]!;
}
// The marker describes the last observed operation, never a predicted trajectory.
// Using percentages in the *frame* not the viewport keeps it aligned after resize.
export function ActivityPointer({
  cursor,
  name,
  identity,
  open,
  small = false,
}: {
  cursor: Action;
  name: string;
  identity: string;
  open?: (() => void) | undefined;
  small?: boolean;
}) {
  const gt = useGT();
  const [gone, hide] = useState(false);
  const { actor, kind, point, box, remaining } = cursor;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- expire even if the frame loop loses connectivity.
  useEffect(() => {
    const timer = setTimeout(() => hide(true), Math.min(4500, remaining));
    return () => clearTimeout(timer);
  }, [remaining]);
  if (gone) return null;
  const me = actor === "person";
  const label = me ? gt`You` : name;
  const text = {
    click: gt`Mouse click`,
    input: gt`Input`,
    drag: gt`Drag`,
    scroll: gt`Scroll`,
    action: gt`App action`,
    switch: gt`Window switch`,
    launch: gt`App launch`,
  }[kind];
  const color = me ? "#454b58" : agentInk(identity);
  const x = point?.x ?? (box ? box.x + box.width / 2 : 10);
  const y = point?.y ?? box?.y ?? 8;
  const alignRight = x > 768,
    above = y > 610;
  const title = label + " · " + text + (open ? " · " + gt`Open agent chat` : "");
  const content = (
    <>
      <b className="truncate font-medium">{label}</b>
      {!small && <span className="shrink-0 opacity-80">{text}</span>}
    </>
  );
  const style =
    "inline-flex max-w-full items-center gap-1.5 rounded-md px-2 py-1 text-[11px] leading-4 text-white shadow-sm ring-1 ring-white/40";
  return (
    <span
      className="pointer-events-none absolute inset-0 z-[2] block select-none overflow-hidden motion-safe:animate-in motion-safe:fade-in"
      aria-hidden={me || !open ? true : undefined}
    >
      {box && (
        <span
          style={{
            left: box.x / 12.8 + "%",
            top: box.y / 8 + "%",
            width: box.width / 12.8 + "%",
            height: box.height / 8 + "%",
            borderColor: color,
          }}
          className="absolute rounded-[4px] border-2 shadow-[inset_0_0_0_1px_#fff9]"
        />
      )}
      {point && (
        <span className="absolute" style={{ left: x / 12.8 + "%", top: y / 8 + "%" }}>
          <svg
            viewBox="0 0 22 26"
            width={small ? 14 : 20}
            height={small ? 17 : 24}
            className="drop-shadow-sm"
            aria-hidden="true"
          >
            <path
              d="M1 1L20 15L11 16L7 24Z"
              stroke="white"
              fill={color}
              strokeLinejoin="round"
              strokeWidth="1.6"
            />
          </svg>
        </span>
      )}
      <span
        className="absolute max-w-[46%] whitespace-nowrap"
        style={{
          ...(alignRight ? { right: (1280 - x) / 12.8 + "%" } : { left: x / 12.8 + "%" }),
          ...(above ? { bottom: (800 - y) / 8 + "%" } : { top: y / 8 + "%" }),
          transform:
            "translate(" +
            (point ? (alignRight ? -6 : 10) : 0) +
            "px," +
            (above ? -6 : point ? 12 : 4) +
            "px)",
        }}
      >
        {open && !me ? (
          <button
            type="button"
            className={style + " pointer-events-auto cursor-pointer hover:brightness-110"}
            style={{ backgroundColor: color }}
            aria-label={title}
            onClick={open}
          >
            {content}
          </button>
        ) : (
          <span aria-label={title} style={{ backgroundColor: color }} className={style}>
            {content}
          </span>
        )}
      </span>
    </span>
  );
}
