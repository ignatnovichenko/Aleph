import { useCallback, useState, type ReactNode, type KeyboardEvent } from "react";
import { useGT } from "gt-react";
import { ArrowRightIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { useWorkChoice } from "./WorkPosition.tsx";
import type { AtlasNode, Edge } from "./atlasModel.ts";
import { projectRoutes, routeSelection, type Frame, type Strand } from "./atlasRoutes.ts";

type Side = "before" | "after";
const spacing = 82;
const centre = (count: number, index: number, height: number) =>
  height / 2 + (index - (count - 1) / 2) * spacing;
const ink = (n: AtlasNode) =>
  n.lane === "blocked"
    ? "text-orange-500"
    : n.lane === "review"
      ? "text-blue-500"
      : n.lane === "done"
        ? "text-emerald-500"
        : n.lane === "running"
          ? "text-amber-500"
          : "text-muted-foreground";

function Strands({
  side,
  frame,
  rows,
  height,
  selected,
}: {
  side: Side;
  frame: Frame;
  rows: readonly Strand[];
  height: number;
  selected: ReturnType<typeof routeSelection>;
}) {
  return (
    <svg
      viewBox={"0 0 100 " + height}
      height={height}
      preserveAspectRatio="none"
      aria-hidden
      className="pointer-events-none w-full overflow-visible [direction:ltr] rtl:-scale-x-100"
    >
      {rows.map((entry, i) => {
        const mid = centre(rows.length, i, height);
        const lit = selected?.paths.has(entry.node.id);
        return (
          <g key={entry.node.id} className={ink(entry.node)}>
            {entry[side].map((peer) => {
              const position = frame.indices.get(peer.id);
              if (position === undefined) return null;
              const y = centre(frame.column.length, position, height);
              const [from, to] = side === "before" ? [y, mid] : [mid, y];
              const d = `M0 ${from} C46 ${from} 54 ${to} 100 ${to}`;
              return (
                <g
                  key={peer.id}
                  fill="none"
                  vectorEffect="non-scaling-stroke"
                  stroke="currentColor"
                >
                  <path
                    d={d}
                    strokeWidth={lit ? 1.85 : 1.35}
                    vectorEffect="non-scaling-stroke"
                    opacity={lit ? 0.98 : selected ? 0.14 : 0.51}
                    className="motion-safe:transition-opacity"
                  />
                  {lit && (
                    <path
                      d={d}
                      pathLength={100}
                      strokeWidth="2.6"
                      strokeLinecap="round"
                      strokeDasharray="9 110"
                      className="aleph-follow"
                      vectorEffect="non-scaling-stroke"
                    />
                  )}
                </g>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}

type Deck = "before" | "roots" | "after";
function navigate(event: KeyboardEvent<HTMLDivElement>, paths: readonly Strand[]) {
  if (
    event.defaultPrevented ||
    event.nativeEvent.isComposing ||
    event.altKey ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey
  )
    return;
  if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
  const from = event.target;
  if (!(from instanceof HTMLElement)) return;
  const id = from.closest<HTMLElement>("[data-atlas-key]")?.dataset.atlasKey;
  if (!id) return;
  const zone = from.closest<HTMLElement>("[data-deck]")?.dataset.deck;
  const cards = (k: string) =>
    Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>('[data-deck="' + k + '"] [data-atlas-key]'),
    ).filter((n) => n.getClientRects().length);
  if (!zone) return;
  const items = cards(zone);
  const position = items.findIndex((n) => n.dataset.atlasKey === id);
  if (position < 0) return;
  let next: HTMLElement | undefined;
  if (event.key === "ArrowUp" || event.key === "ArrowDown")
    next = items[position + (event.key === "ArrowDown" ? 1 : -1)];
  else {
    const forward = (getComputedStyle(from).direction === "rtl") !== (event.key === "ArrowRight");
    const deck: Deck[] = ["before", "roots", "after"];
    const to = deck[deck.indexOf(zone as Deck) + (forward ? 1 : -1)];
    if (!to) return;
    const jump = routeSelection(paths, id);
    next = cards(to)
      .filter((n) => jump?.peers.has(n.dataset.atlasKey!))
      .sort(
        (a, b) => Math.abs(a.offsetTop - from.offsetTop) - Math.abs(b.offsetTop - from.offsetTop),
      )[0];
  }
  if (!next) return;
  event.preventDefault();
  next.focus({ preventScroll: true });
  next.scrollIntoView({ block: "nearest", inline: "nearest" });
}

export function AtlasRoutes({
  roots,
  nodes,
  render,
}: {
  roots: readonly AtlasNode[];
  nodes: ReadonlyMap<string, AtlasNode>;
  render: (n: AtlasNode, relation: Edge | "jump", detail?: string) => ReactNode;
}) {
  const gt = useGT();
  const [offset, seek] = useWorkChoice("atlas:routes:offset", 0);
  const [mode, filter] = useWorkChoice<"all" | "live">("atlas:routes:live", "all");
  const [hover, point] = useState<string>();
  const [keyboard, select] = useState<string>();
  const [narrow, set] = useState(false);
  const observe = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const resize = () => set(el.clientWidth < 624);
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();
    return () => ro.disconnect();
  }, []);
  const active = roots.filter((n) => !!n.lane && n.lane !== "done");
  const live = mode === "live" && active.length > 0;
  const list = live ? active : roots;
  const result = projectRoutes(list, nodes, offset);
  const { before, after, strands, batch } = result;
  const hot = hover ?? keyboard;
  const selected = routeSelection(strands, hot);
  const height = Math.max(before.column.length, after.column.length, strands.length) * spacing;
  const columns = [
    before.column.length ? "minmax(0,1fr) min(10%,112px) " : "",
    "minmax(0,1.3fr)",
    after.column.length ? " min(10%,112px) minmax(0,1fr)" : "",
  ].join("");
  const draw = (deck: Deck, node: AtlasNode, index: number, length: number, caption?: string) => {
    const lit = !selected || selected.peers.has(node.id);
    return (
      <div
        key={node.id}
        data-deck={deck}
        className={
          "relative min-w-0 motion-safe:transition-[opacity,transform] motion-safe:duration-200 " +
          (lit ? "opacity-100" : "opacity-45")
        }
        onPointerMove={(event) => {
          if (event.pointerType === "mouse" && hover !== node.id) point(node.id);
        }}
        onPointerLeave={() => point(undefined)}
        onFocus={() => select(node.id)}
        onBlur={() => select(undefined)}
        style={
          narrow
            ? undefined
            : { position: "absolute", insetInline: 0, top: centre(length, index, height) - 34 }
        }
      >
        {render(node, "jump", caption)}
      </div>
    );
  };
  const party = (side: Side, frame: Frame, heading: string) => (
    <div className="relative min-w-0" style={{ height }}>
      <div
        className="absolute inset-x-0 flex items-center justify-between gap-1 text-[11px] leading-5 text-muted-foreground"
        style={{ top: centre(frame.column.length, 0, height) - 60 }}
      >
        <span className="truncate">{heading}</span>
        <span className="tabular-nums">
          {frame.column.length}
          {frame.extra ? " / " + (frame.column.length + frame.extra) : ""}
        </span>
      </div>
      {frame.column.map((item, i) => draw(side, item, i, frame.column.length))}
    </div>
  );
  return (
    <div className="mx-auto w-full max-w-[1120px]" ref={observe}>
      <div className="mb-5 flex min-h-7 flex-wrap items-center justify-center gap-1 text-[12px] text-muted-foreground">
        {!!active.length && active.length < roots.length && (
          <>
            <Button
              size="xs"
              variant={live ? "ghost" : "secondary"}
              aria-pressed={!live}
              onClick={() => {
                seek(0);
                filter("all");
              }}
            >
              {gt`All`} · {roots.length}
            </Button>
            <Button
              size="xs"
              variant={live ? "secondary" : "ghost"}
              aria-pressed={live}
              onClick={() => {
                seek(0);
                filter("live");
              }}
            >
              {gt`Open work`} · {active.length}
            </Button>
          </>
        )}
        {list.length > batch && (
          <div className="ms-2 flex items-center gap-1 tabular-nums">
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Previous`}
              disabled={!result.offset}
              onClick={() => seek(result.offset - batch)}
            >
              <ChevronLeftIcon />
            </Button>
            {result.offset + 1}–{result.offset + strands.length} / {list.length}
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Next`}
              disabled={result.offset + batch >= list.length}
              onClick={() => seek(result.offset + batch)}
            >
              <ChevronRightIcon />
            </Button>
          </div>
        )}
      </div>
      <div
        onKeyDown={(e) => navigate(e, strands)}
        className="relative"
        style={narrow ? undefined : { display: "grid", gridTemplateColumns: columns }}
      >
        {!narrow && before.column.length > 0 && (
          <>
            {party("before", before, gt`Sources and workspace`)}
            <Strands
              side="before"
              rows={strands}
              frame={before}
              height={height}
              selected={selected}
            />
          </>
        )}
        <div
          className={"relative min-w-0 " + (narrow ? "space-y-5" : "")}
          style={narrow ? undefined : { height }}
        >
          {!narrow && (
            <div
              style={{ top: centre(strands.length, 0, height) - 60 }}
              className="absolute inset-x-0 text-[11px] leading-5 text-muted-foreground"
            >{gt`Work`}</div>
          )}
          {strands.map((entry, i) => {
            const n = entry.node;
            const task = draw(
              "roots",
              n,
              i,
              strands.length,
              n.kind === "case" && !n.record.inputNotice
                ? [
                    Math.min(n.record.current + 1, n.record.count) + "/" + n.record.count,
                    n.record.stepLabel,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : undefined,
            );
            if (!narrow) return task;
            return (
              <div key={n.id}>
                <div className="mb-2 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                  <bdi className="max-w-[46%] truncate">
                    {entry.before.map((s) => s.name).join(", ")}
                  </bdi>
                  {!!entry.before.length && !!entry.after.length && (
                    <ArrowRightIcon className="size-3" />
                  )}
                  <bdi className="min-w-0 flex-1 truncate">
                    {entry.after.map((s) => s.name).join(", ")}
                  </bdi>
                </div>
                {task}
              </div>
            );
          })}
        </div>
        {!narrow && after.column.length > 0 && (
          <>
            <Strands
              side="after"
              rows={strands}
              frame={after}
              height={height}
              selected={selected}
            />
            {party("after", after, gt`Agents`)}
          </>
        )}
      </div>
      <div className="mx-auto mt-3 min-h-9 max-w-[82ch] text-center text-xs leading-5 wrap-anywhere text-muted-foreground">
        {hot && selected ? (
          <span className="aleph-reveal">
            <bdi className="font-medium text-foreground">{nodes.get(hot)?.name}</bdi>
            {" · "}
            {gt`Related work`} {selected.paths.size}
          </span>
        ) : before.extra || after.extra ? (
          gt`Open a card to see all its connections.`
        ) : (
          gt`Select an item to see what it connects to. Drag the background to pan.`
        )}
      </div>
    </div>
  );
}
