import {
  rowIdentity,
  safeRowText,
  type WorkspaceRows,
  type RowSource,
} from "@t3tools/tasks-contracts/v1";

export type Grid = readonly (readonly string[])[];
export type ReadRows = { values: Grid } | { error: "size" | "format" };
const CELL_LIMIT = 100000;
export const columnName = (column: number) => {
  let name = "";
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26))
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
};

export function rowOrigin(address: string, values: Grid) {
  const pair = /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(address.trim().toUpperCase());
  if (!pair) return null;
  const firstColumn = Array.from(pair[1]!).reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
  const firstRow = Number(pair[2]);
  if (firstColumn + (values[0]?.length ?? 0) - 1 > 16384 || firstRow + values.length - 1 > 1048576)
    return null;
  return { firstColumn, firstRow };
}

// Plain Excel clipboard text. Honor doubled quotes, embedded line breaks,
// empty trailing fields and CRLF. Never parse HTML, formulas or file paths.
// Refuse a ragged rectangle rather than quietly shifting source addresses.
export function readPastedRows(text: string, separator: "\t" | "," | ";" = "\t"): ReadRows {
  if (text.length > 2000000) return { error: "size" };
  const rows: string[][] = [];
  let row: string[] = [],
    cell = "",
    quoted = false,
    closed = false,
    cells = 0;
  const source = text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/\n$/, "");
  for (let i = 0; i <= source.length; i++) {
    const char = i === source.length ? "\n" : source[i]!;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (source[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
      continue;
    }
    if (char === separator || char === "\n") {
      if (++cells > CELL_LIMIT || row.length >= 512) return { error: "size" };
      row.push(cell);
      cell = "";
      closed = false;
      if (char === "\n") {
        if (row.length < 2 || (rows[0] && rows[0].length !== row.length))
          return { error: "format" };
        rows.push(row);
        row = [];
      }
    } else if (closed) return { error: "format" };
    else if (!cell && char === '"') quoted = true;
    else cell += char;
  }
  return quoted || rows.length < 2 ? { error: "format" } : { values: rows };
}

export type RowRange = {
  readonly source: RowSource;
  readonly values: Grid;
  readonly firstColumn: number;
};
type Issue = "emptyKey" | "duplicate" | "missing" | "emptyValue" | "unsafe" | "variant";
export type RowIssue = {
  reason: Issue;
  // The actual row, or null for a missing key in a particular source.
  locations: ReadonlyArray<{ source: number; row: number | null }>;
  key: string;
};
export type RowPair = WorkspaceRows["pairs"][number];
export type Reconciliation = { different: RowPair[]; same: RowPair[]; issues: RowIssue[] };

// Never select a "winner" among duplicate keys, merge leading zeroes, parse
// dates or round currency. The normalised bucket is only a collision alarm.
// Eligible rows require a unique, exact key in *every* source.
export function compareRows(ranges: readonly RowRange[]): Reconciliation {
  const issues: RowIssue[] = [],
    different: RowPair[] = [],
    same: RowPair[] = [];
  type Seen = { key: string; value: string; source: number; row: number };
  const buckets = new Map<string, Seen[]>();
  ranges.forEach(({ source, values, firstColumn }, index) => {
    for (let i = 1; i < values.length; i++) {
      const line = values[i]!;
      const row = source.headerRow + i;
      const key = line[source.keyColumn - firstColumn] ?? "";
      const value = line[source.valueColumn - firstColumn] ?? "";
      const id = rowIdentity(key);
      if (!id) {
        issues.push({ reason: "emptyKey", key: "", locations: [{ source: index, row }] });
        continue;
      }
      const seen = buckets.get(id);
      const entry = { key, value, source: index, row };
      if (seen) seen.push(entry);
      else buckets.set(id, [entry]);
    }
  });
  for (const group of buckets.values()) {
    const key = group[0]!.key;
    const bySource = new Map(group.map((item) => [item.source, item]));
    const problem: Issue | null =
      group.length !== bySource.size
        ? "duplicate"
        : bySource.size !== ranges.length
          ? "missing"
          : key.trim() !== key || group.some((item) => item.key !== key)
            ? "variant"
            : group.some((item) => !item.value.trim())
              ? "emptyValue"
              : !safeRowText(key) || group.some((item) => !safeRowText(item.value))
                ? "unsafe"
                : null;
    if (problem) {
      const locations: RowIssue["locations"][number][] = group.map(({ source, row }) => ({
        source,
        row,
      }));
      for (let source = 0; source < ranges.length; source++)
        if (!bySource.has(source)) locations.push({ source, row: null });
      issues.push({ reason: problem, key, locations });
      continue;
    }
    const ref = bySource.get(0)!;
    for (const { source, row, value } of group) {
      if (!source) continue;
      (ref.value === value ? same : different).push({
        key,
        referenceRow: ref.row,
        referenceValue: ref.value,
        source,
        row,
        value,
      });
    }
  }
  return { different, same, issues };
}

// Keep even the names of unselected ranges off the wire.
export function selectedRows(
  sources: readonly RowSource[],
  pairs: readonly RowPair[],
): WorkspaceRows {
  const used = [0, ...new Set(pairs.map((p) => p.source))];
  return {
    sources: used.map((i) => sources[i]!),
    pairs: pairs.map((p) => ({ ...p, source: used.indexOf(p.source) })),
  };
}

// The adapter still verifies the workbook, the original range and every
// target. Conservative local restrictions reduce invalid suggestions.
export function canWriteLiteral(value: string) {
  if (value !== value.trim() || !safeRowText(value, 300)) return false;
  if (/^-?[\d.,\s]+$/.test(value))
    return /^-?(?:0|[1-9]\d*)(?:[.,]\d+)?$/.test(value) && value.replace(/\D/g, "").length <= 15;
  return true;
}
