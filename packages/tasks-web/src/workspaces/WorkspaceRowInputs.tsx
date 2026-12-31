import { useState } from "react";
import { useGT } from "gt-react";
import { Trash2Icon } from "lucide-react";
import { safeRowText, rowIdentity } from "@t3tools/tasks-contracts/v1";
import {
  columnName,
  rowOrigin,
  readPastedRows,
  type Grid,
  type RowRange,
} from "@t3tools/client-runtime/workspace-rows";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";
import type { ExcelSelection } from "../../../../apps/web/src/lib/alephExcel.ts";
import { Choice, Field } from "./Fields.tsx";

export type Capture = {
  readonly id: number;
  readonly name: string;
  readonly origin: string;
  readonly values: Grid;
  readonly key: number | null;
  readonly value: number | null;
  readonly excel?: ExcelSelection;
};
export const blankRange = (id: number): Capture => ({
  id,
  name: "",
  origin: "A1",
  values: [],
  key: null,
  value: null,
});
export const excelCapture = (id: number, excel: ExcelSelection): Capture => {
  const origin = columnName(excel.firstColumn) + excel.firstRow;
  return {
    ...blankRange(id),
    origin,
    values: excel.values,
    excel,
    name: excel.book + " · " + excel.sheet + "!" + origin,
  };
};

function headers(data: Capture) {
  return (data.values[0] ?? []).flatMap((label, i) =>
    safeRowText(label, 200) ? [{ label, i }] : [],
  );
}
export function readyRange(data: Capture): RowRange | null {
  const origin = rowOrigin(data.origin, data.values);
  const { key, value } = data;
  if (
    !origin ||
    key === null ||
    value === null ||
    key === value ||
    !safeRowText(data.name, 320) ||
    data.values.length < 2
  )
    return null;
  const heading = data.values[0]!;
  if (!safeRowText(heading[key] ?? "", 200) || !safeRowText(heading[value] ?? "", 200)) return null;
  return {
    source: {
      kind: data.excel ? "excel" : "paste",
      name: data.name.trim(),
      headerRow: origin.firstRow,
      keyColumn: origin.firstColumn + key,
      valueColumn: origin.firstColumn + value,
      keyHeading: heading[key]!,
      valueHeading: heading[value]!,
    },
    values: data.values,
    firstColumn: origin.firstColumn,
  };
}
// A second view of a live cell isn't independent evidence for changing it.
export function overlaps(selections: readonly Capture[]) {
  return selections.some(
    ({ excel: a }, i) =>
      a &&
      selections
        .slice(i + 1)
        .some(
          ({ excel: b }) =>
            b &&
            rowIdentity(a.book) === rowIdentity(b.book) &&
            rowIdentity(a.sheet) === rowIdentity(b.sheet) &&
            a.firstRow < b.firstRow + b.values.length &&
            b.firstRow < a.firstRow + a.values.length &&
            a.firstColumn < b.firstColumn + b.values[0]!.length &&
            b.firstColumn < a.firstColumn + a.values[0]!.length,
        ),
  );
}

type Props = {
  data: Capture;
  number: number;
  reference: boolean;
  makeReference: () => void;
  set: (v: Capture) => void;
  remove: (() => void) | null;
  read: (() => void) | null;
};
export function RowInput({ data, number, reference, makeReference, set, remove, read }: Props) {
  const gt = useGT();
  const [error, setError] = useState("");
  const choices = headers(data);
  const origin = rowOrigin(data.origin, data.values);
  const label = gt`Range` + " " + number;
  const choose = (field: "key" | "value", title: string, other: number | null) => (
    <div className="min-w-0 space-y-1">
      <p className="text-xs font-medium text-muted-foreground">{title}</p>
      <Choice
        label={title}
        value={data[field] === null ? null : String(data[field])}
        options={choices
          .filter((c) => c.i !== other)
          .map(({ i, label }) => ({
            id: String(i),
            name: columnName((origin?.firstColumn ?? 1) + i) + " · " + label,
          }))}
        onChange={(id) => set({ ...data, [field]: Number(id) })}
      />
      {data[field] !== null ? (
        <p className="truncate text-xs text-muted-foreground" dir="auto">
          {data.values[1]?.[data[field]]?.slice(0, 100)}
        </p>
      ) : null}
    </div>
  );
  const empty = !data.values.length;
  return (
    <section className="space-y-2 py-3" aria-label={label}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="min-w-0 truncate font-medium">
          {label}
          {reference ? " · " + gt`Reference` : ""}
          {!empty ? " · " + (data.values.length - 1) + " " + gt`rows` : ""}
        </h3>
        <div className="flex items-center gap-1">
          {!reference ? (
            <Button
              size="xs"
              variant="ghost"
              onClick={makeReference}
            >{gt`Use as reference`}</Button>
          ) : null}
          {remove ? (
            <Button
              size="icon-sm"
              variant="ghost"
              onClick={remove}
              aria-label={gt`Remove range` + " " + number}
            >
              <Trash2Icon />
            </Button>
          ) : null}
        </div>
      </div>
      {empty ? (
        <>
          <Textarea
            rows={2}
            className="text-sm"
            aria-label={gt`Paste cells with headers` + " · " + label}
            placeholder={gt`Paste cells with headers`}
            value=""
            onChange={() => {}}
            spellCheck={false}
            autoComplete="off"
            onPaste={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const result = readPastedRows(e.clipboardData.getData("text/plain"));
              if ("error" in result) {
                setError(
                  result.error === "size"
                    ? gt`Use at most 100,000 cells, 512 columns and two million characters per range.`
                    : gt`Copy a rectangle with headers and data. Each row needs the same number of tab-separated columns.`,
                );
                return;
              }
              setError("");
              set({ ...blankRange(data.id), name: label, values: result.values });
            }}
          />
          {error ? (
            <p className="text-xs text-destructive" role="alert">
              {error}
            </p>
          ) : null}
          {read ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setError("");
                read();
              }}
            >{gt`Read selection in Excel`}</Button>
          ) : null}
        </>
      ) : (
        <>
          {data.excel ? (
            <p className="text-xs wrap-anywhere">
              <bdi>{data.name}</bdi>
            </p>
          ) : (
            <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
              <Field
                rows={1}
                label={gt`Source name`}
                limit={320}
                value={data.name}
                onChange={(name) => set({ ...data, name })}
              />
              <Field
                rows={1}
                label={gt`First cell`}
                limit={10}
                value={data.origin}
                onChange={(address) => set({ ...data, origin: address })}
              />
            </div>
          )}
          {!origin ? (
            <p className="text-xs text-destructive">{gt`Enter the first header cell, for example B5.`}</p>
          ) : !safeRowText(data.name, 320) ? (
            <p className="text-xs text-destructive">{gt`Give this range a short, plain name.`}</p>
          ) : choices.length < 2 ? (
            <p className="text-xs text-destructive">{gt`Choose a range with two plain column headings.`}</p>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              {choose("key", gt`Match by`, data.value)}
              {choose("value", gt`Compare`, data.key)}
            </div>
          )}
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() => set(blankRange(data.id))}
          >{gt`Replace range`}</Button>
        </>
      )}
    </section>
  );
}
