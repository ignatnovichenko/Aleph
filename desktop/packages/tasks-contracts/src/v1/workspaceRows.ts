import { IsoDateTime, NonNegativeInt, PositiveInt } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import { TaskId } from "./tasks.ts";

// An attachment is an owner's observation about a *pair of cells at read
// time*. There is intentionally no workbook handle, formula, full row,
// write command, "verified by Excel" flag or general clipboard payload.
const Source = Schema.Struct({
  kind: Schema.Literals(["paste", "excel"]),
  name: Schema.String.check(Schema.isMaxLength(320)),
  keyHeading: Schema.String.check(Schema.isMaxLength(200)),
  valueHeading: Schema.String.check(Schema.isMaxLength(200)),
  keyColumn: PositiveInt,
  valueColumn: PositiveInt,
  headerRow: PositiveInt,
});
export type RowSource = typeof Source.Type;

export const MAX_ROW_PAIRS = 100;
export const MAX_ROW_SOURCES = 8;
const Cell = Schema.String.check(Schema.isMaxLength(1000));
export const WorkspaceRows = Schema.Struct({
  sources: Schema.Array(Source).check(Schema.isMinLength(2), Schema.isMaxLength(MAX_ROW_SOURCES)),
  pairs: Schema.Array(
    Schema.Struct({
      key: Cell,
      referenceRow: PositiveInt,
      referenceValue: Cell,
      source: PositiveInt,
      row: PositiveInt,
      value: Cell,
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(MAX_ROW_PAIRS)),
});
export type WorkspaceRows = typeof WorkspaceRows.Type;
export const SavedWorkspaceRows = Schema.Struct({
  stage: NonNegativeInt,
  taskId: TaskId,
  revision: PositiveInt,
  at: IsoDateTime,
  rows: WorkspaceRows,
});
export type SavedWorkspaceRows = typeof SavedWorkspaceRows.Type;

// A literal negative amount is useful. Treat any other formula-like cell,
// invisible direction change or control character as manual review only.
export const safeRowText = (value: string, limit = 1000) => {
  if (value.length > limit || /[\p{Cc}\p{Cf}]/u.test(value)) return false;
  const text = value.normalize("NFKC").trim();
  return !!text && (!/^[=+@'"-]/.test(text) || /^-\d+(?:[.,]\d+)?$/.test(text));
};
export const rowIdentity = (value: string) => value.normalize("NFKC").trim().toLowerCase();
export function validWorkspaceRows({ sources, pairs }: WorkspaceRows) {
  if (JSON.stringify({ sources, pairs }).length > 64000) return false;
  const names = new Set<string>();
  for (const s of sources) {
    if (
      !safeRowText(s.name, 320) ||
      !safeRowText(s.keyHeading, 200) ||
      !safeRowText(s.valueHeading, 200) ||
      s.keyColumn === s.valueColumn ||
      s.keyColumn > 16384 ||
      s.valueColumn > 16384 ||
      s.headerRow >= 1048576 ||
      names.has(rowIdentity(s.name))
    )
      return false;
    names.add(rowIdentity(s.name));
  }
  const ref = sources[0]!;
  const linked = new Map<string, (typeof pairs)[number]>();
  const keys = new Map<number, string>();
  const seen = new Set<string>();
  const used = new Set<number>();
  for (const pair of pairs) {
    const target = sources[pair.source];
    if (
      !target ||
      pair.row <= target.headerRow ||
      pair.referenceRow <= ref.headerRow ||
      pair.row > 1048576 ||
      pair.referenceRow > 1048576 ||
      !safeRowText(pair.key) ||
      pair.key.trim() !== pair.key ||
      !safeRowText(pair.value) ||
      !safeRowText(pair.referenceValue)
    )
      return false;
    const normalized = rowIdentity(pair.key);
    const known = linked.get(normalized);
    if (
      known &&
      (known.key !== pair.key ||
        known.referenceRow !== pair.referenceRow ||
        known.referenceValue !== pair.referenceValue)
    )
      return false;
    if (keys.has(pair.referenceRow) && keys.get(pair.referenceRow) !== pair.key) return false;
    const id = pair.source + ":" + pair.row;
    const duplicate = pair.source + "#" + normalized;
    if (seen.has(id) || seen.has(duplicate)) return false;
    linked.set(normalized, pair);
    keys.set(pair.referenceRow, pair.key);
    seen.add(id);
    seen.add(duplicate);
    used.add(pair.source);
  }
  return used.size === sources.length - 1;
}
