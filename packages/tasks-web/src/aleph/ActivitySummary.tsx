import { useId } from "react";
import { ArrowUpRightIcon } from "lucide-react";

type Gauge = { count: number; label: string; ink: "work" | "ready" | "input" };
const tint = {
  work: "text-teal-600 dark:text-teal-300",
  ready: "text-blue-600 dark:text-blue-300",
  input: "text-orange-600 dark:text-orange-300",
};

// Tick marks stay a fixed number of SVG nodes even with thousands of workers.
// The figure is the entire directory. Grey means neither active nor blocked.
function Arc({ total, first, second }: { total: number; first: Gauge; second: Gauge }) {
  const ticks = useId();
  const part = (g: Gauge, start: number) =>
    g.count > 0 && total > 0 ? (
      <circle
        key={g.ink}
        cx="30"
        cy="30"
        r="25"
        strokeWidth="4"
        stroke="currentColor"
        pathLength={100}
        strokeDasharray={`${(g.count * 100) / total} 100`}
        strokeDashoffset={(-start * 100) / total}
        className={
          tint[g.ink] +
          " motion-safe:transition-[stroke-dasharray,stroke-dashoffset] motion-safe:duration-300"
        }
      />
    ) : null;
  return (
    <span className="relative grid size-12 shrink-0 place-items-center @min-[900px]/signals:size-14">
      <svg
        viewBox="0 0 60 60"
        aria-hidden
        fill="none"
        className="absolute inset-0 size-full -rotate-90"
      >
        <defs>
          <mask id={ticks}>
            <circle
              cx="30"
              cy="30"
              r="25"
              stroke="white"
              strokeWidth="8"
              pathLength={72}
              strokeDasharray="1.18 .82"
            />
          </mask>
        </defs>
        <g mask={`url(#${ticks})`}>
          <circle
            cx="30"
            cy="30"
            r="25"
            stroke="currentColor"
            strokeWidth="4"
            className="text-foreground/[.18]"
          />
          {part(first, 0)}
          {part(second, first.count)}
        </g>
      </svg>
      <span
        className={
          "font-semibold tracking-tight tabular-nums " +
          (total > 9999
            ? "text-[10px]"
            : total > 999
              ? "text-xs"
              : total > 99
                ? "text-sm"
                : "text-lg")
        }
      >
        {total}
      </span>
    </span>
  );
}

export function ActivitySummary({
  name,
  selected,
  total,
  first,
  second,
  open,
}: {
  name: string;
  selected?: boolean;
  total: number;
  first: Gauge;
  second: Gauge;
  open: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={open}
      data-summary={selected ? "active" : "idle"}
      className={
        "aleph-row group relative flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-2xl p-3 text-start @min-[960px]/signals:px-4 " +
        (selected ? "bg-foreground/[.045] dark:bg-white/[.075]" : "hover:bg-foreground/5")
      }
    >
      <Arc total={total} first={first} second={second} />
      <span className="flex min-w-0 flex-1 basis-20 flex-col gap-0.5">
        <span className="mb-1 flex items-center gap-1 text-[13px] leading-4 font-medium tracking-tight wrap-anywhere">
          {name}
          {selected === undefined && (
            <ArrowUpRightIcon className="size-3.5 shrink-0 text-muted-foreground group-hover:text-foreground" />
          )}
        </span>
        {[first, second].map((g) => (
          <span
            key={g.ink}
            className="flex items-start gap-1.5 text-xs leading-4 text-muted-foreground"
          >
            <span
              aria-hidden
              className={
                "mt-[5px] size-1.5 shrink-0 rounded-full bg-current " +
                (g.count ? tint[g.ink] : "text-foreground/20")
              }
            />
            <span className={"font-medium tabular-nums " + (g.count ? "text-foreground" : "")}>
              {g.count}
            </span>
            <span className="min-w-0 wrap-anywhere">{g.label}</span>
          </span>
        ))}
      </span>
    </button>
  );
}
