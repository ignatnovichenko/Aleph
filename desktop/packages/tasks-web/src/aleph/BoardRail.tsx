import { SharedTooltipTrigger } from "../../../../apps/web/src/components/ui/shared-tooltip.tsx";
import { alephLens } from "../../../../apps/web/src/alephOptics.ts";
import { observeResize } from "../../../../apps/web/src/lib/observeResize.ts";
import { useCallback, useState, type ReactNode, type KeyboardEvent } from "react";
import { useGT } from "gt-react";
import { useWorkScroll } from "./WorkPosition.tsx";
import type { Lane } from "./workCenterModel.ts";

type Rail = { lane: Lane; label: string; dot: string; count: number };
const selector = "[data-work-preview]";
const behavior = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
const reach = (el: HTMLElement) => {
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: behavior() });
};

function navigate(event: KeyboardEvent<HTMLDivElement>, list: boolean) {
  if (
    event.altKey ||
    event.metaKey ||
    event.ctrlKey ||
    event.nativeEvent.isComposing ||
    event.defaultPrevented
  )
    return;
  const from = event.target;
  if (!(from instanceof HTMLElement) || !from.matches(selector)) return;
  if (event.shiftKey && event.key === "F10") {
    const menu = from.closest("article")?.querySelector<HTMLButtonElement>("[data-card-tools]");
    if (menu) {
      event.preventDefault();
      menu.click();
    }
    return;
  }
  if (
    event.shiftKey ||
    !["j", "k", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(
      event.key,
    )
  )
    return;
  const section = from.closest<HTMLElement>("[data-board-lane]");
  if (!section) return;
  const sideways = event.key === "ArrowLeft" || event.key === "ArrowRight";
  const set = [
    ...(list && !sideways ? event.currentTarget : section).querySelectorAll<HTMLElement>(selector),
  ];
  const index = set.indexOf(from);
  const forward = ["j", "ArrowDown", "ArrowRight", "End"].includes(event.key);
  let next: HTMLElement | undefined;
  if (section.dataset.workSole && event.key.startsWith("Arrow")) {
    const grid = from.closest("article")?.parentElement;
    const stride = grid ? getComputedStyle(grid).gridTemplateColumns.split(" ").length : 1;
    const amount = sideways ? (getComputedStyle(section).direction === "rtl" ? -1 : 1) : stride;
    const target = index + (forward ? amount : -amount);
    if (!sideways || Math.floor(target / stride) === Math.floor(index / stride)) next = set[target];
    if (
      !next &&
      !sideways &&
      forward &&
      Math.floor(index / stride) < Math.floor((set.length - 1) / stride)
    )
      next = set.at(-1);
  } else if (sideways) {
    const lanes = [
      ...event.currentTarget.querySelectorAll<HTMLElement>("[data-board-lane]"),
    ].filter((n) => n.querySelector(selector));
    const direction = (getComputedStyle(section).direction === "rtl" ? -1 : 1) * (forward ? 1 : -1);
    const adjacent = lanes[lanes.indexOf(section) + direction];
    if (adjacent) {
      const other = adjacent.querySelectorAll<HTMLElement>(selector);
      next = other[Math.min(index, other.length - 1)];
    }
  } else
    next =
      event.key === "Home"
        ? set[0]
        : event.key === "End"
          ? set.at(-1)
          : set[index + (forward ? 1 : -1)];
  event.preventDefault();
  if (next) reach(next);
}

// Only when the board is wider than its viewport. The miniature track follows
// the actual scroll offset, including a partial final column. Measurements are
// independent of task count and never trigger a React render on a scroll.
export function BoardRail({
  children,
  list,
  columns,
  place,
}: {
  place: string;
  children: ReactNode;
  list: boolean;
  columns: Rail[];
}) {
  const gt = useGT();
  const [overflow, setOverflow] = useState(false);
  const signature = columns.map(({ lane }) => lane).join("/");
  const keep = useWorkScroll((list ? "board:list:" : "board:swimlanes:") + place);
  const attach = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el) return;
      const cleanup = keep(el);
      if (list) return cleanup;
      const rail = el.parentElement;
      const layout = () => {
        const width = el.scrollWidth;
        const view = el.clientWidth;
        setOverflow(width > view + 2);
        rail?.style.setProperty("--board-window", (100 * view) / Math.max(1, width) + "%");
        scroll();
      };
      const scroll = () =>
        rail?.style.setProperty(
          "--board-position",
          (100 * Math.abs(el.scrollLeft)) / Math.max(1, el.scrollWidth) + "%",
        );
      const lanes = signature
        .split("/")
        .flatMap((lane) => el.querySelector('[data-board-lane="' + lane + '"]') ?? []);
      const stop = observeResize([el, ...lanes], layout);
      layout();
      el.addEventListener("scroll", scroll, { passive: true });
      return () => {
        el.removeEventListener("scroll", scroll);
        stop();
        cleanup?.();
      };
    },
    [keep, list, signature],
  );
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={attach}
        onKeyDown={(e) => navigate(e, list)}
        data-board-scroll=""
        className={
          list
            ? "aleph-scroll flex-1 overflow-y-auto px-4 pb-8 @3xl:px-6 [scroll-padding-top:46px]"
            : "aleph-scroll flex min-h-0 flex-1 snap-x gap-3 overflow-x-auto px-4 pt-1.5 pb-2 [scroll-padding-inline:1rem]"
        }
      >
        {children}
      </div>
      {!list && overflow && (
        <nav
          aria-label={gt`Jump to a column`}
          className="aleph-reveal mx-5 mb-2 flex shrink-0 justify-center"
        >
          <div
            ref={alephLens}
            data-aleph-lens=""
            className="relative flex min-w-0 max-w-full items-center gap-0.5 rounded-xl bg-foreground/[.035] p-0.5"
          >
            <span
              aria-hidden
              className="pointer-events-none absolute inset-y-0 start-[var(--board-position)] w-[var(--board-window)] rounded-[10px] bg-foreground/[.075] ring-1 ring-inset ring-foreground/5"
            />
            {columns.map(({ lane, label, dot, count }) => (
              <SharedTooltipTrigger
                key={lane}
                label={label}
                render={
                  <button
                    type="button"
                    className="relative flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
                    aria-label={label + " · " + count}

                    onClick={(event) => {
                      const section = event.currentTarget
                        .closest("nav")
                        ?.previousElementSibling?.querySelector<HTMLElement>(
                          '[data-board-lane="' + lane + '"]',
                        );
                      if (!section) return;
                      section.scrollIntoView({
                        behavior: behavior(),
                        block: "nearest",
                        inline: "center",
                      });
                      if (event.detail === 0)
                        section
                          .querySelector<HTMLElement>(selector)
                          ?.focus({ preventScroll: true });
                    }}
                  >
                    <span className={"size-1.5 shrink-0 rounded-full " + dot} />
                    <span className="hidden truncate @lg:block">{label}</span>
                    <span className="tabular-nums">{count}</span>
                  </button>
                }
              />
            ))}
          </div>
        </nav>
      )}
    </div>
  );
}
export function ColumnItems({
  spread,
  lane,
  list,
  children,
  place,
}: {
  place: string;
  lane: Lane;
  spread: boolean;
  list: boolean;
  children: ReactNode;
}) {
  const keep = useWorkScroll("lane:" + lane + ":" + place);
  return (
    <div
      ref={list ? undefined : keep}
      className={
        list
          ? "divide-y divide-border/60"
          : spread
            ? "aleph-scroll grid min-h-0 flex-1 auto-rows-max grid-cols-[repeat(auto-fit,minmax(min(100%,310px),1fr))] content-start gap-3 overflow-y-auto px-2 pt-0.5 pb-3"
            : "aleph-scroll min-h-0 flex-1 space-y-2.5 overflow-y-auto px-2 pt-0.5 pb-3"
      }
    >
      {children}
    </div>
  );
}
