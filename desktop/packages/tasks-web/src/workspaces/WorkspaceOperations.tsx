import { useState } from "react";
import { useGT } from "gt-react";
import { ChevronRightIcon, ListPlusIcon, ReplaceIcon } from "lucide-react";
import type {
  BatchReport,
  BatchSummary,
  WorkspaceIndex,
  TaskId,
} from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import type { Roster } from "./Fields.tsx";
import type { TasksWebProject } from "../ui/shared.ts";
import { WorkspaceBatchLaunch, type LaunchProps } from "./WorkspaceBatchLaunch.tsx";
import { WorkspaceBatchQueue, useBatchLabel } from "./WorkspaceBatchQueue.tsx";
import { WorkspacePeerReview } from "./WorkspacePeerReview.tsx";
import { ReviewPages } from "./OperationDialog.tsx";

export type OperationScope = {
  project: TasksWebProject;
  index: WorkspaceIndex;
  busy: boolean;
  open: (id: string, batchId?: string) => void;
  initialQueue?: string | undefined;
  roster?: Roster;
  onAssignment?: ((taskId: TaskId) => void) | undefined;
  refresh: () => void;
};
export function WorkspaceOperations(
  props: OperationScope & LaunchProps & { canBatch: boolean; canReview: boolean },
) {
  const gt = useGT();
  const [dialog, setDialog] = useState<"launch" | "peers" | BatchReport | null>(null);
  const close = () => setDialog(null);
  if (!props.canBatch && !props.canReview) return null;
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {props.canBatch && (
          <Button
            size="sm"
            variant="outline"
            disabled={props.busy}
            onClick={() => setDialog("launch")}
          >
            <ListPlusIcon />
            {gt`Run a list`}
          </Button>
        )}
        {props.canReview && (
          <Button
            size="sm"
            variant="outline"
            disabled={props.busy}
            onClick={() => setDialog("peers")}
          >
            <ReplaceIcon />
            {gt`Compare results`}
          </Button>
        )}
      </div>
      {props.canBatch && <WorkspaceBatchList {...props} methodId={props.method.id} />}
      {props.canBatch && dialog === "launch" && (
        <WorkspaceBatchLaunch
          {...props}
          close={close}
          started={(report) => {
            setDialog(report);
            props.refresh();
          }}
        />
      )}
      {props.canReview && dialog === "peers" && <WorkspacePeerReview {...props} close={close} />}
      {props.canBatch && dialog && typeof dialog === "object" && (
        <WorkspaceBatchQueue
          {...props}
          key={dialog.summary.id}
          initial={dialog}
          id={dialog.summary.id}
          close={close}
          changedBatch={setDialog}
        />
      )}
    </section>
  );
}

export function WorkspaceBatchList(props: OperationScope & { methodId?: string }) {
  const gt = useGT();
  const label = useBatchLabel();
  const [id, select] = useState<string | null>(props.initialQueue ?? null);
  const rows = (props.index.batches ?? []).filter(
    (row) => !props.methodId || row.methodId === props.methodId,
  );
  if (!rows.length) return null;
  const active = rows.filter((b) => b.active || b.waiting);
  const past = rows.filter((b) => !b.active && !b.waiting);
  function entries(items: BatchSummary[]) {
    return (
      <ReviewPages items={items} size={5}>
        {(page) => (
          <ul className="divide-y">
            {page.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  disabled={props.busy}
                  className="flex w-full items-center gap-3 rounded-md p-2 text-start hover:bg-accent focus-visible:outline-ring"
                  onClick={() => select(row.id)}
                >
                  <span className="min-w-0 flex-1">
                    <bdi className="block truncate">{row.name}</bdi>
                    <span className="block truncate text-xs text-muted-foreground">
                      <bdi>{props.index.methods.find((m) => m.id === row.methodId)?.name}</bdi> · v
                      {row.version} · {new Date(row.created).toLocaleString()}
                    </span>
                  </span>
                  <span className="text-end text-xs">
                    <span
                      className={row.state === "confirm" ? "font-medium text-primary" : undefined}
                    >
                      {label(row.state)}
                    </span>
                    <span className="block text-muted-foreground tabular-nums">
                      {row.done}/{row.total - row.skipped}
                      {!!row.review && (
                        <>
                          {" "}
                          · {gt`Your decision`} {row.review}
                        </>
                      )}
                    </span>
                  </span>
                  <ChevronRightIcon className="size-4 text-muted-foreground" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </ReviewPages>
    );
  }
  return (
    <section className="space-y-1">
      <h3 className="font-medium">{gt`Case batches`}</h3>
      {entries(active)}
      {!!past.length && (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">
            {gt`Past batches`} · {past.length}
          </summary>
          {entries(past)}
        </details>
      )}
      {id && (
        <WorkspaceBatchQueue
          {...props}
          key={id}
          id={id}
          close={() => select(null)}
          changedBatch={(report) => select(report.summary.id)}
        />
      )}
    </section>
  );
}
