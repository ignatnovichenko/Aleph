import { useEffect, useRef, useState } from "react";
import { useGT } from "gt-react";
import { Rows3Icon } from "lucide-react";
import {
  BOTS_RPC_METHODS,
  MAX_ROW_SOURCES,
  rowIdentity,
  validWorkspaceRows,
  type WorkspaceCase,
} from "@t3tools/tasks-contracts/v1";
import {
  compareRows,
  selectedRows,
  canWriteLiteral,
  type Reconciliation,
  type RowPair,
  type RowRange,
} from "@t3tools/client-runtime/workspace-rows";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import {
  applyExcel,
  excelHere,
  readExcel,
  releaseExcel,
  type ExcelSelection,
} from "../../../../apps/web/src/lib/alephExcel.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogFooter,
} from "../../../../apps/web/src/components/ui/dialog.tsx";
import type { TasksWebProject } from "../ui/shared.ts";
import { readTasksWebClient } from "../environmentApi.ts";
import {
  RowInput,
  blankRange,
  excelCapture,
  overlaps,
  readyRange,
  type Capture,
} from "./WorkspaceRowInputs.tsx";
import { PairList, RowResults, AttachedRows } from "./WorkspaceRowResults.tsx";

type Props = {
  project: TasksWebProject;
  record: WorkspaceCase;
  canWrite: boolean;
  refresh: () => void;
};
export function CaseRows(props: Props) {
  const gt = useGT();
  const { record, project } = props;
  const allowed = useExperimentalFeatureRpcPermission(
    project.environmentId,
    BOTS_RPC_METHODS.workspaceCheck,
  );
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState("");
  const active =
    allowed &&
    props.canWrite &&
    !removing &&
    (record.phase === "running" || record.phase === "review");
  const remove = async (revision: number) => {
    setRemoving(true);
    setError("");
    try {
      await readTasksWebClient(project.environmentId).bots.workspaceCheck({
        projectId: project.id,
        id: record.id,
        revision: record.revision,
        taskId: record.taskId,
        command: { kind: "removeComparison", revision },
      });
    } catch {
      setError(gt`Could not confirm removal. Check the case history.`);
    } finally {
      setRemoving(false);
      props.refresh();
    }
  };
  return (
    <>
      {record.rowChecks?.map((item) => (
        <div key={item.revision} className="space-y-1">
          <p className="text-xs text-muted-foreground">
            <bdi>{record.stages[item.stage]?.name}</bdi>
          </p>
          <AttachedRows
            check={item}
            remove={
              active && item.taskId === record.taskId ? () => void remove(item.revision) : undefined
            }
          />
        </div>
      ))}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
      {active ? (
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
          <Rows3Icon />
          {gt`Compare rows`}
        </Button>
      ) : null}
      {open ? <CompareDialog {...props} canWrite={active} close={() => setOpen(false)} /> : null}
    </>
  );
}

function CompareDialog({
  record,
  project,
  refresh,
  close,
  canWrite,
}: Props & { close: () => void }) {
  const gt = useGT();
  const { environmentId } = project;
  const [snapshot] = useState(record);
  const stale =
    !canWrite || record.revision !== snapshot.revision || record.taskId !== snapshot.taskId;
  const [ranges, setRanges] = useState(() => [blankRange(1), blankRange(2)]);
  const next = useRef(3);
  const [available, setAvailable] = useState(false);
  const [result, display] = useState<{ data: Reconciliation; inputs: RowRange[] } | null>(null);
  const [selected, select] = useState<ReadonlySet<RowPair>>(new Set());
  const [review, preview] = useState<"apply" | "attach" | null>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [written, setWritten] = useState(false);
  const locked = useRef(false);
  const alive = useRef(false);
  const held = useRef(new Set<ExcelSelection>());
  useEffect(() => {
    alive.current = true;
    void excelHere(environmentId).then((ok) => {
      if (alive.current) setAvailable(ok);
    });
    return () => {
      alive.current = false;
      // React may immediately reattach effects in development.
      queueMicrotask(() => {
        if (!alive.current) {
          held.current.forEach(releaseExcel);
          held.current.clear();
        }
      });
    };
  }, [environmentId]);
  const replace = (old: Capture, value?: Capture) => {
    if (old.excel && old.excel !== value?.excel && held.current.delete(old.excel))
      releaseExcel(old.excel);
    setRanges((items) =>
      items.flatMap((item) => (item.id !== old.id ? [item] : value ? [value] : [])),
    );
    setError("");
  };
  const once = async (action: () => Promise<void>) => {
    if (locked.current || !alive.current || stale) return;
    locked.current = true;
    setPending(true);
    setError("");
    try {
      await action();
    } catch (e) {
      if (alive.current)
        setError(e instanceof Error ? e.message : gt`Could not complete the request.`);
    } finally {
      locked.current = false;
      if (alive.current) setPending(false);
    }
  };
  const read = (item: Capture) =>
    once(async () => {
      const selection = await readExcel(environmentId);
      if (!alive.current) {
        releaseExcel(selection);
        return;
      }
      held.current.add(selection);
      replace(item, excelCapture(item.id, selection));
    });
  const ready = ranges.map(readyRange).filter((entry): entry is RowRange => entry !== null);
  const invalid = ready.length !== ranges.length;
  const issue = invalid
    ? ""
    : new Set(ready.map((i) => rowIdentity(i.source.name))).size !== ready.length
      ? gt`Use a distinct name for each range.`
      : overlaps(ranges)
        ? gt`Choose ranges that do not overlap.`
        : "";
  const sources = result?.inputs.map((i) => i.source) ?? [];
  const pairs = [...selected];
  const batch = selectedRows(sources, pairs);
  const valid = pairs.length > 0 && validWorkspaceRows(batch);
  const writeable = (pair: RowPair) => {
    const item = ranges[pair.source]!;
    return (
      !written &&
      pair.value !== pair.referenceValue &&
      item.value !== null &&
      !!item.excel &&
      item.excel.writable[pair.row - item.excel.firstRow]?.[item.value] === true &&
      canWriteLiteral(pair.referenceValue)
    );
  };
  const target = pairs.length ? ranges[pairs[0]!.source] : null;
  const writable =
    target?.excel &&
    pairs.length <= 50 &&
    pairs.every((pair) => ranges[pair.source] === target && writeable(pair));
  const apply = () =>
    once(async () => {
      const selection = target?.excel;
      const column = target?.value;
      if (!selection || column == null || !writable || !held.current.has(selection)) return;
      const changes = pairs.map((pair) => ({
        row: pair.row - selection.firstRow,
        column,
        after: pair.referenceValue,
      }));
      try {
        const receipt = await applyExcel(environmentId, selection, changes);
        if (!alive.current) return;
        const label =
          receipt.state === "verified" && receipt.applied === changes.length
            ? gt`Checked changes in the open workbook. Save it yourself.`
            : receipt.state === "declined"
              ? gt`Change cancelled.`
              : receipt.state === "changed"
                ? gt`The range changed. Read the cells again.`
                : gt`Result uncertain. Inspect the workbook before reading it again.`;
        setNotice(label);
      } finally {
        // One use, including a lost reply. Remaining observations describe
        // the original capture only. A second write needs a fresh read.
        held.current.forEach(releaseExcel);
        held.current.clear();
        setWritten(true);
        preview(null);
      }
    });
  const attach = () =>
    once(async () => {
      if (!valid) return;
      try {
        await readTasksWebClient(environmentId).bots.workspaceCheck({
          projectId: project.id,
          id: snapshot.id,
          revision: snapshot.revision,
          taskId: snapshot.taskId,
          command: { kind: "compare", rows: batch },
        });
        if (alive.current) close();
      } catch (e) {
        setError(
          e && typeof e === "object" && "code" in e && e.code === "workspace_comparison_full"
            ? gt`There is not enough room in this case. Select fewer pairs.`
            : gt`Could not confirm attachment. Review the current case before retrying.`,
        );
      } finally {
        if (alive.current) refresh();
      }
    });
  const back = () => {
    setError("");
    setNotice("");
    if (review) {
      preview(null);
      return;
    }
    if (!result) {
      close();
      return;
    }
    if (written) {
      setRanges(ranges.map((i) => (i.excel ? blankRange(i.id) : i)));
      setWritten(false);
    }
    display(null);
    select(new Set());
  };
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !locked.current) close();
      }}
    >
      <DialogPopup className="sm:max-w-2xl" showCloseButton={!pending}>
        <DialogHeader>
          <DialogTitle>
            {review === "apply"
              ? gt`Review Excel changes`
              : review === "attach"
                ? gt`Confirm observations`
                : gt`Compare rows`}
          </DialogTitle>
          <DialogDescription className="truncate">
            <bdi>{snapshot.name}</bdi> · <bdi>{snapshot.stages[snapshot.current]?.name}</bdi>
          </DialogDescription>
          {stale ? (
            <p
              role="alert"
              className="text-xs text-destructive"
            >{gt`This case changed. Reopen the comparison from the current stage.`}</p>
          ) : null}
          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          ) : null}
          {notice ? (
            <p role="status" className="text-xs">
              {notice}
            </p>
          ) : null}
        </DialogHeader>
        <DialogPanel className="space-y-2 text-sm" key={review ?? (result ? "rows" : "ranges")}>
          {review ? (
            <>
              <p>
                {review === "attach"
                  ? gt`Save only these pairs, headings and locations in this case. No bot will receive them.`
                  : gt`Replace the second value in each pair with its reference value. Excel will ask for confirmation. The reference is a snapshot.`}
              </p>
              <PairList rows={batch} />
            </>
          ) : result ? (
            <>
              {written ? (
                <p className="text-xs text-muted-foreground">{gt`These are the original values. Read the ranges again for another change.`}</p>
              ) : null}
              <RowResults
                result={result.data}
                sources={sources}
                selected={selected}
                set={select}
                writeable={writeable}
              />
            </>
          ) : (
            <>
              <p className="text-sm">{gt`Copy two or more ranges including their headers. Match rows by a unique key and compare one column in each range.`}</p>
              <p className="text-xs text-muted-foreground">{gt`Exact text comparison on this device. Nothing is attached automatically. For pasted cells, set the source name and first cell to keep the original addresses.`}</p>
              <fieldset disabled={pending || stale} className="min-w-0 divide-y">
                {ranges.map((item, i) => (
                  <RowInput
                    key={item.id}
                    number={item.id}
                    reference={i === 0}
                    data={item}
                    makeReference={() =>
                      setRanges([item, ...ranges.filter((r) => r.id !== item.id)])
                    }
                    set={(v) => replace(item, v)}
                    remove={ranges.length > 2 ? () => replace(item) : null}
                    read={available ? () => void read(item) : null}
                  />
                ))}
                {ranges.length < MAX_ROW_SOURCES ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setRanges([...ranges, blankRange(next.current++)])}
                  >{gt`Add range`}</Button>
                ) : null}
              </fieldset>
              {issue ? (
                <p role="alert" className="text-xs text-destructive">
                  {issue}
                </p>
              ) : null}
            </>
          )}
        </DialogPanel>
        <DialogFooter className="sm:flex-wrap">
          {result && !review && selected.size ? (
            <div className="me-auto text-xs">
              <Button
                size="xs"
                variant="ghost"
                disabled={pending}
                onClick={() => select(new Set())}
              >
                {gt`Clear selection`} · {selected.size}
              </Button>
              {!valid ? <p>{gt`Select fewer cells to attach them.`}</p> : null}
              {available && !writable && !written ? (
                <p>{gt`For Excel choose up to 50 writable differences from one range.`}</p>
              ) : null}
            </div>
          ) : null}
          <Button size="sm" variant="outline" disabled={pending} onClick={back}>
            {result ? gt`Back` : gt`Cancel`}
          </Button>
          {review ? (
            <Button
              size="sm"
              disabled={pending || stale || (review === "apply" ? !writable : !valid)}
              onClick={() => void (review === "apply" ? apply() : attach())}
            >
              {review === "apply" ? gt`Continue in Excel` : gt`Attach to case`}
            </Button>
          ) : result ? (
            <>
              {writable ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pending || stale}
                  onClick={() => preview("apply")}
                >{gt`Review Excel changes`}</Button>
              ) : null}
              <Button
                size="sm"
                disabled={pending || stale || !valid}
                onClick={() => preview("attach")}
              >{gt`Review selected pairs`}</Button>
            </>
          ) : (
            <Button
              size="sm"
              disabled={pending || stale || invalid || !!issue}
              onClick={() => display({ inputs: ready, data: compareRows(ready) })}
            >{gt`Compare`}</Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
