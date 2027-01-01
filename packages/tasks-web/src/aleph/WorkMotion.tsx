import { Component, createRef, useRef, useLayoutEffect, type ReactNode } from "react";
import type { Row } from "./workCenterModel.ts";

const motion = () =>
  !document.hidden && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const timing = { duration: 255, easing: "cubic-bezier(.2,.8,.25,1)" };
type BoardProps = { rows: readonly Row[]; list: boolean; children: ReactNode };
type Positions = { rects: Map<string, { from: DOMRect; lane: string }>; focus: string | undefined };
function visibleRect(card: HTMLElement) {
  const rect = card.getBoundingClientRect();
  const lane = card.parentElement?.getBoundingClientRect();
  return lane &&
    rect.bottom > lane.top &&
    rect.top < lane.bottom &&
    rect.bottom > 0 &&
    rect.top < window.innerHeight &&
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
    const root = this.root.current;
    if (!root) return null;
    const active = document.activeElement;
    const focus =
      active instanceof HTMLElement && root.contains(active)
        ? active.closest<HTMLElement>("[data-work-card]")?.dataset.workCard
        : undefined;
    const rects: Positions["rects"] = new Map();
    if (
      before.list !== this.props.list ||
      !motion() ||
      before.rows.length !== this.props.rows.length
    )
      return { rects, focus };
    const old = new Map<string, string>();
    const indexes = new Map<string, number>();
    function place(row: Row) {
      const offset = indexes.get(row.lane) ?? 0;
      indexes.set(row.lane, offset + 1);
      return row.lane + "/" + offset;
    }
    for (const row of before.rows) old.set(row.key, place(row));
    indexes.clear();
    const changes = new Set<string>();
    for (const row of this.props.rows) if (old.get(row.key) !== place(row)) changes.add(row.key);
    if (!changes.size) return { rects, focus };
    // One traversal instead of a selector per card. Skip work below the fold
    // and never clone a whole list while filtering or switching views.
    const area = root.getBoundingClientRect();
    for (const card of root.querySelectorAll<HTMLElement>("[data-work-card]")) {
      const key = card.dataset.workCard!;
      if (!changes.delete(key)) continue;
      const from = visibleRect(card);
      if (
        from &&
        from.bottom > area.top &&
        from.top < area.bottom &&
        from.left < area.right &&
        from.right > area.left
      )
        rects.set(key, { from, lane: card.dataset.lane! });
      if (!changes.size || rects.size >= 28) break;
    }
    return { rects, focus };
  }
  override componentDidUpdate(_props: BoardProps, _state: unknown, positions: Positions | null) {
    const overlay = this.layer.current;
    if (!overlay || !positions) return;
    if (positions.focus && document.activeElement === document.body) {
      this.find(positions.focus)
        ?.querySelector<HTMLElement>("[data-work-preview]")
        ?.focus({ preventScroll: true });
    }
    if (!positions.rects.size) return;
    const area = overlay.getBoundingClientRect();
    let crossing = 0;
    for (const [key, { from, lane }] of positions.rects) {
      const card = this.find(key);
      if (!card) continue;
      const to = visibleRect(card);
      if (
        !to ||
        !to.width ||
        to.top >= area.bottom ||
        to.bottom <= area.top ||
        to.left >= area.right ||
        to.right <= area.left
      )
        continue;
      if (card.dataset.lane === lane) {
        const y = from.top - to.top;
        if (Math.abs(y) > 1 && Math.abs(y) < area.height && from.left === to.left)
          card.animate([{ translate: `0px ${y}px` }, { translate: "0px 0px" }], {
            duration: 195,
            easing: timing.easing,
          });
        continue;
      }
      if (++crossing > 5) continue;
      const copy = card.cloneNode(true) as HTMLElement;
      copy.removeAttribute("data-work-card");
      copy.removeAttribute("data-aleph-target");
      copy.removeAttribute("data-aleph-over");
      copy.removeAttribute("data-aleph-ready");
      copy.style.opacity = "1";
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
      if (card.dataset.lane === "done") {
        card.animate(
          [
            {
              backgroundColor:
                "color-mix(in srgb, var(--color-emerald-500) 17%, var(--background))",
            },
            { backgroundColor: "var(--background)" },
          ],
          { ...timing, delay: timing.duration, duration: 480 },
        );
      }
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
  const origin = useRef<{ id: string; rect: DOMRect } | null>(null);
  const screen = useRef<HTMLDivElement>(null);
  function capture(target: string) {
    if (!motion()) return;
    const node = document.querySelector<HTMLElement>(`[data-desktop-tile="${CSS.escape(target)}"]`);
    if (node)
      origin.current = {
        id: target,
        rect: node.getBoundingClientRect(),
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
    // Never paint a cached thumbnail under a new owner's live screen.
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
    return () => run.cancel();
  }, [id]);
  return { capture, screen };
}
