import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { TasksWebRpcClient } from "@t3tools/tasks-client/rpc";
import type { ScopedTaskListItem } from "@t3tools/tasks-client/state/taskPages";
import { statusGroupKey } from "@t3tools/tasks-client/taskStatusGroups";
import {
  captureReviewedStop,
  type TaskAgentRun,
  type TaskListItemsResult,
} from "@t3tools/tasks-contracts/v1";
import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../../../apps/web/src/components/ui/dialog.tsx";
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";
import {
  useEnvironmentConnectedWithConfig,
  usePrimaryEnvironmentId,
} from "../../../../apps/web/src/state/environments.ts";
import type { ScopedTaskAgent } from "../state/index.ts";

export interface StopSelection {
  readonly task: ScopedTaskListItem;
  readonly stop: NonNullable<ScopedTaskListItem["latestStop"]>;
  readonly agent: ScopedTaskAgent | undefined;
  readonly reason: string;
  readonly client: TasksWebRpcClient;
}

type Item = TaskListItemsResult["tasks"][number];
interface Details {
  readonly task: Item;
  readonly run: TaskAgentRun;
}

function sameStop({ task, stop }: StopSelection, current: Item | undefined) {
  return (
    current?.projectId === task.projectId &&
    current.id === task.id &&
    current.updatedAt === task.updatedAt &&
    current.triggerChangedAt === task.triggerChangedAt &&
    current.latestStop?.runId === stop.runId &&
    current.latestStop.agentId === stop.agentId &&
    current.latestStop.completedAt === stop.completedAt &&
    current.latestRunStatus === task.latestRunStatus &&
    !current.archivedAt
  );
}

// Load output only after the person opens this attempt. Never silently substitute
// a more recent run or show its output as the one that prompted this review.
async function details(selection: StopSelection): Promise<Details | "changed"> {
  const { client, task, stop } = selection;
  const [scope, runs] = await Promise.all([
    client.tasks.items({ ids: [task.id] }),
    client.agents.searchRuns({ taskId: task.id, limit: 1 }),
  ]);
  const item = scope.tasks[0];
  const run = runs.runs[0];
  if (
    !item ||
    !run ||
    !sameStop(selection, item) ||
    run.id !== stop.runId ||
    run.agentId !== stop.agentId ||
    run.taskId !== item.id ||
    run.status !== item.latestRunStatus ||
    run.completedAt !== stop.completedAt
  )
    return "changed";
  return { task: item, run };
}

const DECISION = new Set(["blocked", "needs you", "needs input", "to verify", "needs review"]);

export function ResumeStop(props: {
  readonly selection: StopSelection;
  readonly tasks: readonly ScopedTaskListItem[];
  readonly agents: readonly ScopedTaskAgent[];
  readonly writable: boolean;
  readonly readable: boolean;
  readonly onClose: () => void;
  readonly onOpen: (task: ScopedTaskListItem) => void;
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const { selection } = props;
  const { task, stop, agent } = selection;
  const local = usePrimaryEnvironmentId() === task.environmentId;
  const connected = useEnvironmentConnectedWithConfig(task.environmentId);
  const [read, setRead] = useState<Details | "loading" | "changed" | "error">("loading");
  const [text, setText] = useState("");
  const [state, setState] = useState<"draft" | "sending" | "continued" | "changed" | "unknown">(
    "draft",
  );
  const submitted = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one read for this explicit selection, not for each list row
  useEffect(() => {
    let closed = false;
    void details(selection).then(
      (result) => {
        if (!closed) setRead(result);
      },
      () => {
        if (!closed) setRead("error");
      },
    );
    return () => {
      closed = true;
    };
  }, [selection]);

  const current = props.tasks.find(
    (item) => item.environmentId === task.environmentId && item.id === task.id,
  );
  const worker = props.agents.find(
    (item) => item.environmentId === task.environmentId && item.id === stop.agentId,
  );
  const available = connected && props.readable;
  const changed =
    state === "changed" ||
    read === "changed" ||
    !sameStop(selection, current) ||
    worker?.updatedAt !== agent?.updatedAt;
  const data = available && typeof read !== "string" ? read : null;
  const thread = data && data.run.remoteEnvironmentId === null ? data.run.threadId : null;
  const [openedAt] = useState(() => Date.now());
  const reviewed =
    local && data && agent && !changed && props.writable
      ? captureReviewedStop(data.task, data.run, agent, openedAt)
      : null;
  const busy = state === "sending";
  const update = text.trim();
  const output = data?.task.output?.trim();
  const waiting = DECISION.has(statusGroupKey(task.status)) || data?.run.status === "blocked";

  function send() {
    if (submitted.current || !reviewed || !update || update.startsWith("/")) return;
    submitted.current = true;
    setState("sending");
    void selection.client.agents.resumeRun({ reviewed, text: update }).then(
      (result) => setState(result.status),
      () => setState("unknown"),
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) props.onClose();
      }}
    >
      <DialogPopup bottomStickOnMobile showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{task.title}</DialogTitle>
          <DialogDescription>
            {[agent?.name, task.projectName, data?.run.modelSelection.model]
              .filter(Boolean)
              .join(" · ")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <p className="text-sm font-medium">{selection.reason}</p>
          {data && !changed && state === "draft" ? (
            <div className="space-y-1">
              <h3 className="text-xs text-muted-foreground">{gt`Last result saved on the task`}</h3>
              <p
                dir="auto"
                className="max-h-40 overflow-auto whitespace-pre-wrap text-sm wrap-anywhere"
              >
                {output
                  ? output.length > 1200
                    ? output.slice(0, 1200) + "…"
                    : output
                  : gt`No result saved yet.`}
              </p>
            </div>
          ) : null}
          <p role="status" className="text-sm text-muted-foreground">
            {state === "continued"
              ? gt`A new run started in the same chat.`
              : state === "unknown"
                ? gt`Could not confirm the new run. Check the original chat before trying again.`
                : busy
                  ? gt`Starting a new run…`
                  : !available || read === "error"
                    ? gt`Cannot load this attempt. Open the task when connected.`
                    : changed
                      ? gt`This attempt is no longer current or available. Reopen the task before continuing.`
                      : read === "loading"
                        ? gt`Loading this attempt…`
                        : waiting
                          ? gt`A decision is needed. Review the task and respond in its original chat.`
                          : reviewed
                            ? gt`Describe what to change. Continuing starts one new run with this worker in the same chat and may use your plan allowance.`
                            : gt`Review the original task. This attempt cannot be continued here.`}
          </p>
          {state === "draft" && (reviewed || text.length > 0) ? (
            <Textarea
              aria-label={gt`Instructions for the next attempt`}
              placeholder={gt`What should this worker do differently?`}
              value={text}
              onChange={(event) => setText(event.target.value)}
              maxLength={2000}
              readOnly={!reviewed}
              rows={3}
            />
          ) : null}
          {state === "draft" && update.startsWith("/") ? (
            <p
              role="alert"
              className="text-sm text-destructive"
            >{gt`Use a message instead of a slash command.`}</p>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          {current && available ? (
            <Button
              disabled={busy}
              variant="ghost-muted"
              onClick={() => {
                props.onClose();
                props.onOpen(current);
              }}
            >{gt`Open task`}</Button>
          ) : null}
          {thread ? (
            <Button
              disabled={busy}
              variant="outline"
              onClick={() => {
                props.onClose();
                props.onOpenThread(task.environmentId, thread);
              }}
            >{gt`Original chat`}</Button>
          ) : null}
          {state === "draft" && reviewed ? (
            <Button onClick={send} disabled={!update || update.startsWith("/")}>
              {gt`Start a new run`}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
