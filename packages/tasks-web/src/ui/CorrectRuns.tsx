import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { TasksWebRpcClient } from "@t3tools/tasks-client/rpc";
import type { ScopedTaskListItem } from "@t3tools/tasks-client/state/taskPages";
import {
  TaskAgentRunId,
  type CorrectRunResult,
  type CorrectionPreview,
} from "@t3tools/tasks-contracts/v1";
import { msg, useGT, useMessages } from "gt-react";
import { MessageSquarePlusIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Checkbox } from "../../../../apps/web/src/components/ui/checkbox.tsx";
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
import { usePrimaryEnvironmentId } from "../../../../apps/web/src/state/environments.ts";
import type { ScopedTaskAgent } from "../state/index.ts";
import { CorrectionRule } from "./CorrectionRule.tsx";
import { useFloatingActions } from "./FloatingActions.tsx";

interface Props {
  readonly tasks: readonly ScopedTaskListItem[];
  readonly agents: readonly ScopedTaskAgent[];
  readonly getClient: (id: EnvironmentId) => TasksWebRpcClient | null;
  readonly canMutateEnvironment: (id: EnvironmentId) => boolean;
  readonly labelled?: boolean;
}

interface Recipient {
  readonly title: string;
  readonly project: string | null;
  readonly worker: string;
  readonly address: Omit<CorrectionPreview, "step" | "text">;
  readonly selected: boolean;
  readonly result?: CorrectRunResult | { status: "unavailable" | "excluded" };
}

const RESULTS = {
  ready: msg("Ready"),
  waiting: msg("Waiting for your input. Open the chat first."),
  changed: msg("The task, worker or current run changed."),
  unsupported: msg("This model cannot take an update without interrupting work."),
  expired: msg("Preview expired. Review again before sending."),
  unavailable: msg("Unavailable. Nothing sent."),
  accepted: msg("Accepted for this run"),
  excluded: msg("Excluded"),
  unknown: msg("Delivery uncertain. Check the chat before sending again."),
} satisfies Record<NonNullable<Recipient["result"]>["status"], string>;

// Freeze both identity and visible labels when opening the picker. A refresh must never
// substitute a new assignee or retry for the one the person actually selected.
function recipients(props: Props, local: EnvironmentId | null): Recipient[] {
  if (!local || !props.canMutateEnvironment(local)) return [];
  const workers = new Map(
    props.agents
      .filter(
        (agent) =>
          agent.environmentId === local &&
          agent.enabled &&
          !agent.archivedAt &&
          agent.runOn === null,
      )
      .map((agent) => [String(agent.id), agent]),
  );
  const rows: Recipient[] = [];
  const seen = new Set<string>();
  for (const task of props.tasks) {
    if (
      task.environmentId !== local ||
      !task.activeAgentId ||
      !task.assigneeAgentRunId ||
      task.archivedAt ||
      task.audience !== "agent" ||
      seen.has(task.id) ||
      (task.notBefore && Date.parse(task.notBefore) > Date.now())
    )
      continue;
    const worker = workers.get(task.activeAgentId);
    if (!worker) continue;
    seen.add(task.id);
    rows.push({
      title: task.title,
      project: task.projectName,
      worker: worker.name,
      selected: false,
      address: {
        taskId: task.id,
        projectId: task.projectId,
        taskUpdatedAt: task.updatedAt,
        triggerChangedAt: task.triggerChangedAt,
        runId: TaskAgentRunId.make(task.assigneeAgentRunId),
        agentId: worker.id,
        agentUpdatedAt: worker.updatedAt,
      },
    });
  }
  return rows;
}

export function CorrectRuns(props: Props) {
  const gt = useGT();
  const m = useMessages();
  const floating = useFloatingActions();
  const local = usePrimaryEnvironmentId();
  const [dialog, setDialog] = useState<{ environmentId: EnvironmentId; rows: Recipient[] } | null>(
    null,
  );
  const [text, setText] = useState("");
  const [phase, setPhase] = useState<"edit" | "review" | "results">("edit");
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  const available =
    !dialog && props.tasks.some((task) => task.activeAgentId) ? recipients(props, local) : [];
  if (!dialog && !available.length) return null;
  const rows = dialog?.rows ?? [];
  const editing = phase === "edit";
  const reviewing = phase === "review";
  const listed = editing ? rows : rows.filter((row) => row.result);
  const count = listed.filter(
    (row) => row.selected && (editing || row.result?.status === "ready"),
  ).length;
  const update = text.trim();
  const label = gt`Update workers`;

  async function submit() {
    if (pending.current || !dialog || !count || !update || !(editing || reviewing)) return;
    const work = new AbortController();
    pending.current = work;
    setBusy(true);
    const { environmentId } = dialog;
    const next = [...rows];

    async function check(row: Recipient): Promise<Recipient> {
      if (!row.selected) {
        return row.result?.status === "ready" ? { ...row, result: { status: "excluded" } } : row;
      }
      if (!editing && row.result?.status !== "ready") return row;
      const unavailable = { ...row, result: { status: "unavailable" } } as const;
      try {
        const client =
          local === environmentId && props.canMutateEnvironment(environmentId)
            ? props.getClient(environmentId)
            : null;
        if (!client) return unavailable;
        const result = await client.agents.correctRun(
          row.result?.status === "ready" && reviewing
            ? { step: "confirm", ticket: row.result.ticket }
            : { ...row.address, step: "preview", text: update },
        );
        return { ...row, result };
      } catch {
        return editing ? unavailable : { ...row, result: { status: "unknown" } };
      }
    }

    try {
      // Keep pressure on the existing tasks transport bounded. A failure is never retried.
      for (let first = 0; first < rows.length; first += 4) {
        if (work.signal.aborted) return;
        const batch = await Promise.all(rows.slice(first, first + 4).map(check));
        next.splice(first, batch.length, ...batch);
      }
      if (!work.signal.aborted) {
        setDialog({ environmentId, rows: next });
        setPhase(editing ? "review" : "results");
      }
    } finally {
      pending.current = null;
      if (!work.signal.aborted) setBusy(false);
    }
  }

  return (
    <>
      <Button
        aria-label={label}
        variant={floating ? "floating" : "outline"}
        size={floating ? "icon-floating" : props.labelled ? "sm" : "icon-sm"}
        onClick={() => {
          if (!local || pending.current || dialog) return;
          setText("");
          setPhase("edit");
          setDialog({ environmentId: local, rows: available });
        }}
      >
        <MessageSquarePlusIcon />
        {props.labelled && !floating ? label : null}
      </Button>
      <Dialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open && !pending.current) setDialog(null);
        }}
      >
        <DialogPopup bottomStickOnMobile showCloseButton={!busy}>
          <DialogHeader>
            <DialogTitle>
              {editing ? label : reviewing ? gt`Review recipients` : gt`Update results`}
            </DialogTitle>
            <DialogDescription>
              {editing
                ? gt`Choose running tasks on this computer. Your message will not reorder the queue or edit the tasks.`
                : reviewing
                  ? gt`Uncheck anyone you want to leave out. Only current runs can receive this message.`
                  : gt`Acceptance does not confirm the worker read the message. No new runs were started.`}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel key={phase}>
            {editing ? (
              <Textarea
                aria-label={gt`Update for selected workers`}
                placeholder={gt`What should take priority now?`}
                maxLength={2000}
                rows={3}
                disabled={busy}
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
            ) : (
              <p
                dir="auto"
                className="whitespace-pre-wrap wrap-anywhere rounded-xl bg-muted px-3 py-2 text-sm"
              >
                {update}
              </p>
            )}
            {editing && update.startsWith("/") ? (
              <p
                role="alert"
                className="text-sm text-destructive"
              >{gt`Use a message instead of a slash command.`}</p>
            ) : null}
            <div className="divide-y">
              {listed.map((row) => {
                const selectable = editing || (reviewing && row.result?.status === "ready");
                return (
                  <label
                    key={row.address.taskId}
                    className={`flex items-start gap-3 py-2.5 ${selectable ? "cursor-pointer" : ""}`}
                  >
                    {selectable ? (
                      <Checkbox
                        className="mt-0.5"
                        disabled={busy}
                        checked={row.selected}
                        onCheckedChange={(selected) => {
                          if (pending.current) return;
                          setDialog(
                            (current) =>
                              current && {
                                ...current,
                                rows: current.rows.map((item) =>
                                  item === row ? { ...item, selected } : item,
                                ),
                              },
                          );
                        }}
                      />
                    ) : null}
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-sm wrap-anywhere">
                      <span className="font-medium">{row.title}</span>
                      <span className="text-xs text-muted-foreground">
                        {row.worker}
                        {row.project && ` · ${row.project}`}
                      </span>
                      {!selectable && row.result ? (
                        <span
                          className={
                            row.result.status === "accepted"
                              ? "text-xs font-medium"
                              : "text-xs text-muted-foreground"
                          }
                        >
                          {m(RESULTS[row.result.status])}
                        </span>
                      ) : null}
                    </span>
                  </label>
                );
              })}
            </div>
            {phase === "results" && dialog && (
              <CorrectionRule
                environmentId={dialog.environmentId}
                text={update}
                candidates={rows.filter((row) => row.result?.status === "accepted")}
              />
            )}
          </DialogPanel>
          <DialogFooter>
            {reviewing ? (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  if (!dialog || pending.current) return;
                  setDialog({ ...dialog, rows: rows.map(({ result: _, ...row }) => row) });
                  setPhase("edit");
                }}
              >{gt`Edit selection`}</Button>
            ) : null}
            {phase === "results" ? (
              <Button onClick={() => setDialog(null)}>{gt`Done`}</Button>
            ) : (
              <Button
                disabled={busy || !count || !update || update.startsWith("/")}
                onClick={(event) => {
                  if (event.detail <= 1) void submit();
                }}
              >
                {busy ? (editing ? gt`Checking…` : gt`Sending…`) : editing ? gt`Preview` : gt`Send`}
                {!busy && count > 0 ? <span className="tabular-nums">({count})</span> : null}
              </Button>
            )}
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
}
