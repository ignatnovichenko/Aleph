import { SharedTooltipTrigger } from "../../../../apps/web/src/components/ui/shared-tooltip.tsx";
import { useState, type ReactNode } from "react";
import { useGT } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon, ArrowRightIcon, GitForkIcon } from "lucide-react";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  Menu,
  MenuTrigger,
  MenuPopup,
  MenuCheckboxItem,
} from "../../../../apps/web/src/components/ui/menu.tsx";
import {
  documentTrail,
  linkVersions,
  traceLinks,
  type AtlasNode,
  type Level,
  type Edge,
  type MapLink,
} from "./atlasModel.ts";
import { useWorkChoice } from "./WorkPosition.tsx";
type Side = "left" | "right";
type Render = (n: AtlasNode, relation: Edge, description?: string) => ReactNode;
type Hover = { side: Side; key: string };
const pageSize = 5;
interface BranchProps {
  centre: AtlasNode;
  links: MapLink[];
  side: Side;
  material: boolean;
  render: Render;
  caption: string;
  empty: string;
  levels: Record<Level, string>;
  active: ReadonlySet<string> | undefined;
  point: (key: Hover | undefined) => void;
  focus: (key: Hover | undefined) => void;
}
function Branch({
  links,
  side,
  render,
  caption,
  empty,
  levels,
  active,
  point,
  focus,
  centre,
  material,
}: BranchProps) {
  const gt = useGT();
  const key = "atlas:branch:" + JSON.stringify([centre.id, side, material]);
  const [start, skip] = useWorkChoice(key + ":offset", 0);
  const [type, filter] = useWorkChoice<Level | null>(key + ":filter", null);
  const kinds = new Set(links.map((l) => l.item.kind));
  const applied = type && kinds.has(type) ? type : null;
  const available = applied ? links.filter((l) => l.item.kind === applied) : links;
  const offset = Math.min(
    start,
    Math.max(0, Math.floor((available.length - 1) / pageSize) * pageSize),
  );
  const slice = available.slice(offset, offset + pageSize);
  const clear = () => {
    point(undefined);
    focus(undefined);
  };
  if (!links.length)
    return (
      <p className="hidden self-center text-center text-xs text-muted-foreground @min-[680px]:block">
        {empty}
      </p>
    );
  return (
    <div className="relative flex w-full min-w-0 flex-col gap-1">
      <div className="flex h-7 shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
        <SharedTooltipTrigger
          label={caption}
          render={
            <span className="me-auto truncate">
              {caption} · {available.length}
            </span>
          }
        />
        {kinds.size > 1 && (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  size="xs"
                  variant="ghost-muted"
                  className="min-w-0 shrink"
                  aria-label={caption}
                />
              }
            >
              <span className="truncate">{applied ? levels[applied] : gt`All`}</span>
              <ChevronDownIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuCheckboxItem
                checked={!applied}
                onCheckedChange={() => {
                  clear();
                  filter(null);
                  skip(0);
                }}
              >{gt`All`}</MenuCheckboxItem>
              {[...kinds].map((k) => (
                <MenuCheckboxItem
                  key={k}
                  checked={k === applied}
                  onCheckedChange={(v) => {
                    clear();
                    filter(v ? k : null);
                    skip(0);
                  }}
                >
                  {levels[k]}
                </MenuCheckboxItem>
              ))}
            </MenuPopup>
          </Menu>
        )}
      </div>
      <div className="relative flex flex-col gap-2.5">
        <div
          className={
            "pointer-events-none absolute top-0 bottom-0 hidden w-[26%] @min-[680px]:block " +
            (side === "left" ? "left-full" : "right-full -scale-x-100")
          }
        >
          <svg
            aria-hidden
            className="absolute inset-0 size-full overflow-visible"
            preserveAspectRatio="none"
            viewBox="0 0 100 100"
          >
            {slice.map(({ item, relation, via }, idx) => {
              const y = ((idx * 78 + 34) * 100) / (slice.length * 78 - 10);
              const lit = active?.has(item.id);
              const indirect = !!via || relation === "related";
              const d = `M-1 ${y} C 48 ${y} 52 50 101 50`;
              return (
                <g key={item.id}>
                  <path
                    d={d}
                    vectorEffect="non-scaling-stroke"
                    fill="none"
                    stroke="currentColor"
                    strokeDasharray={indirect ? "3 4" : undefined}
                    strokeWidth={lit ? 1.9 : 1.2}
                    className={
                      "motion-safe:transition-colors " +
                      (lit
                        ? "text-primary/75"
                        : active
                          ? "text-foreground/[.075]"
                          : relation === "input"
                            ? "text-primary/40"
                            : "text-foreground/20")
                    }
                  />
                  {lit && !indirect && (
                    <path
                      d={d}
                      vectorEffect="non-scaling-stroke"
                      fill="none"
                      stroke="currentColor"
                      strokeLinecap="round"
                      strokeWidth={2.25}
                      pathLength={100}
                      strokeDasharray="12 100"
                      className="aleph-follow text-primary"
                      data-side={side}
                    />
                  )}
                </g>
              );
            })}
          </svg>
        </div>
        {slice.map(({ item, relation, via }) => {
          const versions =
            relation === "input"
              ? side === "left"
                ? linkVersions(item, via ?? centre)
                : linkVersions(via ?? centre, item)
              : [];
          const description = via
            ? gt`Via` + " " + via.name
            : versions.length
              ? gt`Source material` + " · " + versions.map((v) => "v" + v).join(", ")
              : undefined;
          return (
            <div
              key={item.id}
              className={
                "motion-safe:transition-opacity " +
                (active && !active.has(item.id) ? "opacity-[.46]" : "")
              }
              onPointerEnter={(e) => {
                if (e.pointerType !== "touch") point({ side, key: item.id });
              }}
              onPointerLeave={() => point(undefined)}
              onFocus={(e) => {
                if (e.target.matches(":focus-visible")) focus({ side, key: item.id });
              }}
              onBlur={() => focus(undefined)}
            >
              {render(item, relation, description)}
            </div>
          );
        })}
      </div>
      <div className="flex h-7 items-center justify-center gap-1 text-[11px] tabular-nums text-muted-foreground">
        {available.length > pageSize && (
          <>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={gt`Previous` + " · " + caption}
              disabled={!offset}
              onClick={() => {
                clear();
                skip(offset - pageSize);
              }}
            >
              <ChevronUpIcon />
            </Button>
            {offset + 1}–{offset + slice.length} / {available.length}
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={gt`Next` + " · " + caption}
              disabled={offset + pageSize >= available.length}
              onClick={() => {
                clear();
                skip(offset + pageSize);
              }}
            >
              <ChevronDownIcon />
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

export function AtlasConnections({
  centre,
  nearby,
  render,
  levels,
  captions,
  labels,
  children,
  nodes,
}: {
  centre: AtlasNode;
  nearby: { left: MapLink[]; right: MapLink[] };
  render: Render;
  levels: Record<Level, string>;
  captions: Record<Edge, string>;
  labels: readonly [string, string];
  children: ReactNode;
  nodes: ReadonlyMap<string, AtlasNode>;
}) {
  const gt = useGT();
  const [hover, point] = useState<Hover>();
  const [key, focus] = useState<Hover>();
  const [linksOnly, toggle] = useWorkChoice("atlas:lineage", false);
  const linked =
    nearby.left.some((i) => i.relation === "input") ||
    nearby.right.some((i) => i.relation === "input");
  const material = linked && linksOnly;
  const displayed = material
    ? {
        left: documentTrail(nodes, centre, "incoming"),
        right: documentTrail(nodes, centre, "outgoing"),
      }
    : nearby;
  const target = hover ?? key;
  const hot = target && displayed[target.side].find((link) => link.item.id === target.key);
  const active =
    hot && target
      ? traceLinks(centre, hot, target.side, displayed[target.side === "left" ? "right" : "left"])
      : undefined;
  const branch = (side: Side) => (
    <Branch
      key={side + String(material)}
      centre={centre}
      links={displayed[side]}
      render={render}
      side={side}
      material={material}
      caption={
        side === "left"
          ? material
            ? gt`Input chain`
            : labels[0]
          : material
            ? gt`Downstream cases`
            : labels[1]
      }
      levels={levels}
      empty={side === "left" ? gt`No incoming links` : gt`No outgoing links`}
      active={active}
      point={point}
      focus={focus}
    />
  );
  return (
    <div className="relative">
      <div className="grid grid-cols-1 items-center gap-y-3 @min-[680px]:grid-cols-[29%_27%_29%] @min-[680px]:justify-between">
        {branch("left")}
        {children}
        {branch("right")}
      </div>
      <div className="mt-1 flex h-12 items-center justify-center gap-2 text-[12px] leading-4 text-muted-foreground">
        {linked && (
          <Button
            size="xs"
            variant={material ? "secondary" : "ghost"}
            aria-pressed={material}
            onClick={() => {
              point(undefined);
              focus(undefined);
              toggle(!material);
            }}
          >
            <GitForkIcon />
            {gt`Trace materials`}
          </Button>
        )}
        {hot && target ? (
          <span
            className="aleph-reveal flex min-w-0 max-w-[64ch] items-center gap-1.5"
            key={hot.item.id}
          >
            <span className="max-w-[42%] truncate">
              {hot.via ? gt`Via` + " " + hot.via.name : captions[hot.relation]}
            </span>
            <ArrowRightIcon
              className={"size-3 shrink-0 " + (target.side === "left" ? "rotate-180" : "")}
            />
            <bdi className="line-clamp-2 min-w-0 font-medium wrap-anywhere text-foreground">
              {hot.item.name}
            </bdi>
          </span>
        ) : material ? (
          <span>{gt`Dashed paths pass through another case.`}</span>
        ) : null}
      </div>
    </div>
  );
}
