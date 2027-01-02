import { useState } from "react";
import { useGT } from "gt-react";
import {
  MAX_ROW_PAIRS,
  type RowSource,
  type WorkspaceRows,
  type SavedWorkspaceRows,
} from "@t3tools/tasks-contracts/v1";
import {
  columnName,
  type Reconciliation,
  type RowPair,
  type RowIssue,
} from "@t3tools/client-runtime/workspace-rows";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Checkbox } from "../../../../apps/web/src/components/ui/checkbox.tsx";

export const cell = (s: RowSource, n: number) => columnName(s.valueColumn) + n;
const address = (s: RowSource, n: number) => columnName(s.keyColumn) + n + " · " + cell(s, n);
function Reading({ source, row, value }: { source: RowSource; row: number; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-xs wrap-anywhere text-muted-foreground">
        <bdi>{source.name}</bdi> · {address(source, row)}
      </p>
      <p dir="auto" className="whitespace-pre-wrap wrap-anywhere tabular-nums">
        {value}
      </p>
    </div>
  );
}

function Pair({ pair, sources }: { pair: RowPair; sources: readonly RowSource[] }) {
  return (
    <div className="min-w-0 grow space-y-0.5">
      <p className="font-medium wrap-anywhere">
        <bdi>{pair.key}</bdi>
      </p>
      <div className="grid gap-1 sm:grid-cols-2 sm:gap-4">
        <Reading source={sources[0]!} row={pair.referenceRow} value={pair.referenceValue} />
        <Reading source={sources[pair.source]!} row={pair.row} value={pair.value} />
      </div>
    </div>
  );
}
export function PairList({ rows }: { rows: WorkspaceRows }) {
  const gt = useGT();
  return (
    <>
      <div className="space-y-1">
        {rows.sources.map((s, i) => (
          <p key={i} className="text-xs text-muted-foreground wrap-anywhere">
            {!i ? <strong>{gt`Reference`} · </strong> : null}
            <bdi>{s.name}</bdi> · {s.kind === "excel" ? "Excel" : gt`Pasted`} ·{" "}
            {columnName(s.keyColumn) + s.headerRow} <bdi>{s.keyHeading}</bdi> ·{" "}
            {cell(s, s.headerRow)} <bdi>{s.valueHeading}</bdi>
          </p>
        ))}
      </div>
      <ul className="divide-y">
        {rows.pairs.map((pair, i) => (
          <li className="py-2" key={i}>
            <Pair pair={pair} sources={rows.sources} />
          </li>
        ))}
      </ul>
    </>
  );
}

export function AttachedRows({
  check,
  remove,
}: {
  check: SavedWorkspaceRows;
  remove?: (() => void) | undefined;
}) {
  const gt = useGT();
  const [asked, setAsked] = useState(false);
  return (
    <details className="space-y-2 border-s-2 ps-3 text-sm">
      <summary className="cursor-pointer text-xs font-medium">
        {gt`Compared cells`} · {check.rows.pairs.length} · {new Date(check.at).toLocaleString()}
      </summary>
      <p className="text-xs text-muted-foreground">{gt`Values at comparison time. Saved in this case only. No workbook change is implied.`}</p>
      <PairList rows={check.rows} />
      {remove ? (
        <div className="flex items-center gap-2">
          {asked ? (
            <>
              <Button
                size="xs"
                variant="outline"
                onClick={() => setAsked(false)}
              >{gt`Keep`}</Button>
              <Button size="xs" onClick={remove}>{gt`Remove from case`}</Button>
            </>
          ) : (
            <Button
              size="xs"
              variant="ghost-muted"
              onClick={() => setAsked(true)}
            >{gt`Remove comparison`}</Button>
          )}
        </div>
      ) : null}
    </details>
  );
}
function Warning({ problem, sources }: { problem: RowIssue; sources: readonly RowSource[] }) {
  const gt = useGT();
  const [count, setCount] = useState(6);
  const text = {
    missing: gt`Missing key in one or more sources`,
    duplicate: gt`Repeated key`,
    variant: gt`Check spaces, case or alternate spellings`,
    emptyValue: gt`Missing value`,
    emptyKey: gt`Missing key`,
    unsafe: gt`Formula, control character or unsupported value`,
  };
  return (
    <li className="py-2">
      <p className="font-medium wrap-anywhere">
        <bdi>{problem.key.slice(0, 100)}</bdi>
        {problem.key ? " · " : ""}
        {text[problem.reason]}
      </p>
      <p className="text-xs text-muted-foreground wrap-anywhere">
        {problem.locations.slice(0, count).map(({ source, row }, i) => {
          const s = sources[source]!;
          return (
            <span key={i}>
              {i ? ", " : ""}
              <bdi>{s.name}</bdi> · {row === null ? gt`Not found` : address(s, row)}
            </span>
          );
        })}
      </p>
      {problem.locations.length > count ? (
        <Button
          variant="ghost-muted"
          size="xs"
          onClick={() => setCount(count + 24)}
        >{gt`Show more`}</Button>
      ) : null}
    </li>
  );
}

export function RowResults({
  result,
  sources,
  selected,
  set,
  writeable,
}: {
  result: Reconciliation;
  sources: readonly RowSource[];
  selected: ReadonlySet<RowPair>;
  set: (s: Set<RowPair>) => void;
  writeable: (pair: RowPair) => boolean;
}) {
  const gt = useGT();
  const [filter, choose] = useState<keyof Reconciliation>(
    result.different.length ? "different" : result.issues.length ? "issues" : "same",
  );
  const [limit, show] = useState(24);
  const filters = { different: gt`Differences`, issues: gt`Check manually`, same: gt`Matches` };
  return (
    <>
      <div className="flex flex-wrap gap-1">
        {(["different", "issues", "same"] as const).map((f) => (
          <Button
            key={f}
            size="sm"
            variant={filter === f ? "secondary" : "ghost"}
            disabled={!result[f].length}
            aria-pressed={filter === f}
            onClick={() => {
              choose(f);
              show(24);
            }}
          >
            {filters[f]} · {result[f].length}
          </Button>
        ))}
      </div>
      {filter === "issues" ? (
        <>
          <p className="text-xs text-muted-foreground">{gt`These rows cannot be selected. Check the original ranges or replace them.`}</p>
          <ul className="divide-y">
            {result.issues.slice(0, limit).map((issue, i) => (
              <Warning key={i} problem={issue} sources={sources} />
            ))}
          </ul>
        </>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">{gt`The reference is shown first. Select individual pairs to attach them. Excel can only change eligible cells in the second column.`}</p>
          <ul className="divide-y">
            {result[filter].slice(0, limit).map((pair, i) => (
              <li className="flex items-start gap-3 py-2" key={i}>
                <Checkbox
                  className="mt-0.5"
                  checked={selected.has(pair)}
                  disabled={selected.size >= MAX_ROW_PAIRS && !selected.has(pair)}
                  aria-label={
                    gt`Select cell pair` +
                    " · " +
                    pair.key +
                    " · " +
                    sources[pair.source]!.name +
                    " · " +
                    cell(sources[pair.source]!, pair.row)
                  }
                  onCheckedChange={(v) => {
                    const next = new Set(selected);
                    if (v) next.add(pair);
                    else next.delete(pair);
                    set(next);
                  }}
                />
                <div className="min-w-0 grow">
                  <Pair pair={pair} sources={sources} />
                  {filter === "different" &&
                  sources[pair.source]!.kind === "excel" &&
                  !writeable(pair) ? (
                    <p className="text-xs text-muted-foreground">{gt`Read only for this comparison`}</p>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {result[filter].length > limit ? (
        <Button
          size="sm"
          variant="ghost-muted"
          onClick={() => show(limit + 24)}
        >{gt`Show more`}</Button>
      ) : null}
    </>
  );
}
