import { Component, createRef, useRef, useLayoutEffect, type ReactNode } from "react";
import type { Row } from "./workCenterModel.ts";

const motion = () =>
  !document.hidden && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const timing = { duration: 255, easing: "cubic-bezier(.2,.8,.25,1)" };
type BoardProps = { rows: readonly Row[]; list: boolean; children: ReactNode };
type Positions = Map<string, DOMRect>;
function visibleRect(card: HTMLElement) {
  const rect = card.getBoundingClientRect();
  const lane = card.parentElement?.getBoundingClientRect();
  return lane &&
    rect.bottom > lane.top &&
    rect.top < lane.bottom &&
    rect.left < window.innerWidth &&
    rect.right > 0
    ? rect
    : null;
}
// React moves a card between independently scrolling parents by unmounting it.
// Measure only the cards that changed lanes, just before that commit. Animate
// their inert copies above the scroll clips, not the interactive buttons.
export class MovingBoard extends Component<BoardProps, unknown, Positions | null> {
  private readonly root = createRef<HTMLDivElement>();
  private readonly layer = createRef<HTMLDivElement>();
  private find(key: string) {
    return this.root.current?.querySelector<HTMLElement>(`[data-work-card="${CSS.escape(key)}"]`);
  }
  override getSnapshotBeforeUpdate(before: BoardProps) {
    if (before.list || this.props.list || !motion() || !this.root.current) return null;
    const previous = new Map(before.rows.map((r) => [r.key, r.lane]));
    const positions: Positions = new Map();
    for (const row of this.props.rows) {
      const old = previous.get(row.key);
      if (!old || row.lane === old) continue;
      const card = this.find(row.key);
      const rect = card && visibleRect(card);
      if (rect) positions.set(row.key, rect);
      if (positions.size >= 8) break;
    }
    return positions;
  }
  override componentDidUpdate(_props: BoardProps, _state: unknown, positions: Positions | null) {
    const overlay = this.layer.current;
    if (!overlay || !positions?.size) return;
    const area = overlay.getBoundingClientRect();
    for (const [key, from] of positions) {
      const card = this.find(key);
      if (!card) continue;
      const to = visibleRect(card);
      if (
        !to ||
        to.left >= area.right ||
        to.right <= area.left ||
        from.right <= area.left ||
        from.left >= area.right
      )
        continue;
      const copy = card.cloneNode(true) as HTMLElement;
      copy.removeAttribute("data-work-card");
      copy.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
      copy
        .querySelectorAll("[data-work-preview]")
        .forEach((node) => node.removeAttribute("data-work-preview"));
      Object.assign(copy.style, {
        position: "absolute",
        margin: "0",
        left: to.left - area.left + "px",
        top: to.top - area.top + "px",
        width: to.width + "px",
        transformOrigin: "top left",
      });
      overlay.appendChild(copy);
      const run = copy.animate(
        [
          {
            transform: `translate(${from.left - to.left}px,${from.top - to.top}px) scale(${from.width / to.width})`,
          },
          { transform: "none" },
        ],
        timing,
      );
      const base = card.animate([{ opacity: 0 }, { opacity: 0 }], timing);
      const finish = () => {
        copy.remove();
        base.cancel();
      };
      run.onfinish = finish;
      run.oncancel = finish;
    }
  }
  override render() {
    return (
      <div ref={this.root} className="@container relative flex min-h-0 flex-1 flex-col">
        {this.props.children}
        <div
          ref={this.layer}
          inert
          aria-hidden
          className="pointer-events-none absolute inset-0 z-[2] overflow-hidden"
        />
      </div>
    );
  }
}

export function useDesktopEntrance(id: string) {
  const origin = useRef<{ id: string; rect: DOMRect; frame: string | undefined } | null>(null);
  const screen = useRef<HTMLDivElement>(null);
  function capture(target: string) {
    if (!motion()) return;
    const node = document.querySelector<HTMLElement>(`[data-desktop-tile="${CSS.escape(target)}"]`);
    if (node)
      origin.current = {
        id: target,
        rect: node.getBoundingClientRect(),
        frame: node.querySelector("img")?.src,
      };
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- match the new display to the tile's last DOM bounds before the browser paints.
  useLayoutEffect(() => {
    const tile = origin.current;
    const el = screen.current;
    origin.current = null;
    if (!el || !tile || id !== tile.id || !motion()) return;
    const to = el.getBoundingClientRect(),
      from = tile.rect;
    if (!from.width || !to.width) return;
    if (tile.frame) {
      el.style.backgroundImage = `url("${tile.frame}")`;
      el.style.backgroundSize = "cover";
    }
    const run = el.animate(
      [
        {
          transformOrigin: "top left",
          transform: `translate(${from.left - to.left}px,${from.top - to.top}px) scale(${from.width / to.width})`,
        },
        { transformOrigin: "top left", transform: "none" },
      ],
      timing,
    );
    const clear = () => {
      el.style.backgroundImage = "";
      el.style.backgroundSize = "";
    };
    run.onfinish = clear;
    return () => {
      run.cancel();
      clear();
    };
  }, [id]);
  return { capture, screen };
}
