import { useState, useRef, useMemo } from "react";
import { useGT } from "gt-react";
import { ArrowUpRightIcon, FileUpIcon, Table2Icon, XIcon } from "lucide-react";
import { columnName, readPastedRows, type Grid } from "@t3tools/client-runtime/workspace-rows";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";
import { aggregate, amountInHundredths } from "./dashboardLayout.ts";
import { Choice } from "./Fields.tsx";

function loadRows(text: string) {
  const header = text.split(/\r?\n/, 1)[0] ?? "";
  const choices = ["\t", ";", ","] as const;
  for (const separator of choices) {
    if (!header.includes(separator)) continue;
    const result = readPastedRows(text, separator);
    if ("values" in result) return result.values;
  }
  return;
}
const fmt = (n: number) =>
  (n / 100).toLocaleString(undefined, {
    minimumFractionDigits: n % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  });
export function DashboardSheet({ start }: { start: ((f: File) => void) | undefined }) {
  const gt = useGT();
  const [values, set] = useState<Grid>();
  const [entry, input] = useState("");
  const [group, by] = useState(0),
    [sum, amount] = useState(1);
  // null selects rejected rows. A real category can have any nonempty name.
  const [active, pick] = useState<string | null>();
  const [failed, warn] = useState(false),
    [busy, wait] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const [limit, more] = useState(12);
  const [bars, showBars] = useState(60);
  const header = values?.[0] ?? [];
  const rows = useMemo(() => values?.slice(1) ?? [], [values]);
  const result = useMemo(() => aggregate(rows, group, sum), [rows, group, sum]);
  const choose = (text: string) => {
    const data = loadRows(text);
    if (!data || text.includes("\uFFFD") || text.includes("\0")) {
      warn(true);
      return;
    }
    const score = data[0]!.map((name, i) => {
      const numeric = data.slice(1, 41).filter((r) => amountInHundredths(r[i]!) !== null).length;
      return numeric &&
        /сумм|выручк|стоимост|доход|оборот|прибыл|revenue|amount|total|price|sales|cost|[$€₽£]/i.test(
          name,
        )
        ? numeric + 40
        : numeric;
    });
    const target = score.lastIndexOf(Math.max(...score));
    amount(target);
    showBars(60);
    by(target === 0 ? 1 : 0);
    set(data);
    input("");
    warn(false);
    pick(undefined);
  };
  if (!values)
    return (
      <div className="space-y-2 text-xs">
        <p className="leading-relaxed text-muted-foreground">{gt`Paste a table with column headers or open a CSV or TSV. Group a category and sum amounts in the same unit. Up to two decimal places.`}</p>
        <Textarea
          rows={3}
          value={entry}
          maxLength={2000000}
          className="font-mono text-xs"
          aria-label={gt`Table with headers`}
          placeholder={gt`Paste from your spreadsheet`}
          onChange={(e) => input(e.target.value)}
        />
        <div className="flex flex-wrap gap-2">
          <Button size="xs" disabled={busy || !entry.trim()} onClick={() => choose(entry)}>
            <Table2Icon />
            {gt`Build chart`}
          </Button>
          <input
            hidden
            ref={file}
            type="file"
            accept=".csv,.tsv,.txt"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              if (f.size > 2000000) {
                warn(true);
                return;
              }
              wait(true);
              try {
                choose(new TextDecoder("utf-8", { fatal: true }).decode(await f.arrayBuffer()));
              } catch {
                warn(true);
              } finally {
                wait(false);
              }
            }}
          />
          <Button size="xs" variant="outline" disabled={busy} onClick={() => file.current?.click()}>
            <FileUpIcon />
            {gt`Open file`}
          </Button>
        </div>
        {failed && (
          <p
            role="alert"
            className="text-destructive"
          >{gt`Choose a UTF-8 table up to 2 MB. Include a header and at least two columns with the same width on every row.`}</p>
        )}
        <p className="text-muted-foreground">{gt`The table stays in memory on this device until you leave the view. Saved layouts contain no rows.`}</p>
      </div>
    );
  const options = header.map((name, i) => ({
    id: String(i),
    name: columnName(i + 1) + " · " + (name.trim().slice(0, 40) || "…"),
  }));
  const selected = active ? result?.groups.find(([v]) => v === active) : null;
  const ids =
    active === null && result ? result.omitted : (selected?.[1].rows ?? rows.map((_, i) => i));
  const max = Math.max(1, ...(result?.groups.map(([, r]) => Math.abs(r.value)) ?? []));
  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 text-[11px] font-medium text-muted-foreground">{gt`Group by`}</div>
          <Choice
            label={gt`Group by`}
            value={String(group)}
            options={options}
            onChange={(id) => {
              if (Number(id) === sum) amount(group);
              by(Number(id));
              pick(undefined);
              showBars(60);
              more(12);
            }}
          />
        </div>
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 text-[11px] font-medium text-muted-foreground">{gt`Sum column`}</div>
          <Choice
            label={gt`Sum column`}
            value={String(sum)}
            options={options}
            onChange={(id) => {
              if (Number(id) === group) by(sum);
              amount(Number(id));
              pick(undefined);
              showBars(60);
              more(12);
            }}
          />
        </div>
        <Button
          size="icon-sm"
          variant="ghost"
          title={gt`Remove table`}
          aria-label={gt`Remove table`}
          onClick={() => {
            set(undefined);
            more(12);
          }}
        >
          <XIcon />
        </Button>
      </div>
      {sum === group || !result || !result.groups.length ? (
        <p role="alert">{gt`Choose different columns and check the numeric values.`}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-baseline gap-2">
            <strong className="text-xl font-medium tracking-tight tabular-nums">
              {fmt(selected?.[1].value ?? result.total)}
            </strong>
            <span className="truncate text-muted-foreground">{selected?.[0] ?? gt`Total`}</span>
            {(selected || active === null) && (
              <button
                type="button"
                className="ms-auto underline"
                onClick={() => pick(undefined)}
              >{gt`All rows`}</button>
            )}
          </div>
          {result.missing > 0 && (
            <div className="space-y-1">
              <button
                type="button"
                className="text-amber-700 underline decoration-dotted underline-offset-4 hover:decoration-solid dark:text-amber-300"
                aria-pressed={active === null}
                onClick={() => {
                  pick(active === null ? undefined : null);
                  more(12);
                }}
              >
                {gt`Rows excluded from the total`} · {result.missing}
              </button>
              {active === null && (
                <p className="text-muted-foreground">{gt`Only excluded rows are shown. Check for empty groups or invalid numbers in the highlighted cells.`}</p>
              )}
            </div>
          )}
          <div className="max-h-44 space-y-0.5 overflow-auto">
            {result.groups.slice(0, bars).map(([value, point]) => (
              <button
                type="button"
                key={value}
                aria-pressed={value === active}
                onClick={() => {
                  pick(value === active ? undefined : value);
                  more(12);
                }}
                className="grid w-full grid-cols-[30%_1fr_auto] items-center gap-2 rounded-md p-1.5 text-start hover:bg-muted/70 aria-pressed:bg-muted"
              >
                <span className="truncate">{value}</span>
                <span className="relative h-2 rounded-sm bg-muted">
                  <span
                    className={
                      "absolute inset-y-0 start-0 rounded-sm motion-safe:transition-[width] motion-safe:duration-300 " +
                      (point.value < 0 ? "bg-orange-500/75" : "bg-sky-600/75 dark:bg-sky-400/80")
                    }
                    style={{ width: (100 * Math.abs(point.value)) / max + "%" }}
                  />
                </span>
                <span className="tabular-nums">{fmt(point.value)}</span>
              </button>
            ))}
            {bars < result.groups.length && (
              <Button size="xs" variant="ghost" onClick={() => showBars(bars + 60)}>
                {gt`Show more`} · {result.groups.length - bars}
              </Button>
            )}
          </div>
          <div className="max-h-52 overflow-auto rounded-lg border">
            <table className="w-full text-start text-xs">
              <thead className="sticky top-0 bg-background">
                <tr>
                  <th className="p-2">#</th>
                  {header.map((h, i) => (
                    <th
                      key={columnName(i + 1)}
                      className="max-w-40 truncate p-2 text-start font-medium"
                    >
                      {h || columnName(i + 1)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ids.slice(0, limit).map((id) => (
                  <tr key={id} className="border-t">
                    <td className="p-2 text-muted-foreground">{id + 2}</td>
                    {rows[id]?.map((v, i) => (
                      <td
                        key={columnName(i + 1)}
                        className={
                          "min-w-20 max-w-52 select-text px-2 py-1.5 break-words tabular-nums" +
                          (active === null &&
                          ((i === group && !v.trim()) ||
                            (i === sum && amountInHundredths(v) === null))
                            ? " bg-amber-500/15 text-amber-800 dark:text-amber-200"
                            : "")
                        }
                      >
                        {v}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground">
              {gt`Rows`} · {ids.length}
            </span>
            {ids.length > limit && (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => more(limit + 40)}
              >{gt`Show more`}</Button>
            )}
            {start && selected && (
              <Button
                size="xs"
                variant="outline"
                className="ms-auto"
                onClick={() => {
                  const lines = JSON.stringify(
                    {
                      columns: header,
                      rows: ids.map((i) => ({ sourceRow: i + 2, values: rows[i] })),
                    },
                    null,
                    2,
                  );
                  start(new File([lines], "rows.txt", { type: "text/plain" }));
                }}
              >
                {gt`Prepare a case with these rows`}
                <ArrowUpRightIcon />
              </Button>
            )}
          </div>
          {selected && start && (
            <p className="leading-relaxed text-muted-foreground">{gt`All columns from selected rows will go into a text attachment. You choose recipients before starting. Leaving clears this chart.`}</p>
          )}
        </>
      )}
    </div>
  );
}
