import { useState, useEffect } from "react";
import { useGT } from "gt-react";
import { ArrowUpRightIcon } from "lucide-react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { WorkspaceExchange } from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { readTasksWebClient } from "../environmentApi.ts";

// For the current direct lead thread only. No draft insertion, synthetic
// chat messages, background prompts or room-wide reads on every change.
export function ConsultationReply({
  environmentId,
  projectId,
  methodId,
  questionId,
  open,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  methodId: string;
  questionId: string;
  open: () => void;
}) {
  const gt = useGT();
  const [item, setItem] = useState<WorkspaceExchange | null>(null);
  const [failed, setFailed] = useState(false);
  const [workspace, setWorkspace] = useState("");
  useEffect(() => {
    let live = true,
      busy = false,
      dirty = false;
    const client = readTasksWebClient(environmentId);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      if (!live) return;
      if (busy) {
        dirty = true;
        return;
      }
      busy = true;
      try {
        const data = await client.bots.workspaceChat({
          projectId,
          methodId,
          caseId: null,
          action: { kind: "read", only: questionId, summaryOnly: true },
        });
        if (!live) return;
        const current = data.history.find((q) => q.id === questionId);
        setItem(current ?? null);
        setWorkspace(data.name);
        setFailed(!current);
      } catch {
        if (live) setFailed(true);
      } finally {
        busy = false;
        if (live && dirty) {
          dirty = false;
          void load();
        }
      }
    };
    const prefix = "aleph-case::chat:" + methodId + ":" + questionId + ":";
    const off = client.tasks.subscribe(
      (event) => {
        if (
          event.kind !== "sync" &&
          !event.agentsChanged &&
          !event.taskIds.some((id) => id.startsWith(prefix))
        )
          return;
        if (timer === undefined)
          timer = setTimeout(() => {
            timer = undefined;
            void load();
          }, 250);
      },
      () => {
        if (live) setFailed(true);
      },
    );
    void load();
    return () => {
      live = false;
      clearTimeout(timer);
      off();
    };
  }, [environmentId, projectId, methodId, questionId]);
  const final = item?.answers.find((a) => a.final);
  const team = item?.answers.filter((a) => !a.final) ?? [];
  const done = team.filter((a) => a.state === "answered").length;
  const problem = item?.answers.some((a) =>
    ["attention", "changed", "stopped", "failed"].includes(a.state),
  );
  const summary =
    !failed && item?.phase === "posted" && final?.state === "answered" ? final.text : null;
  const heading =
    failed || !item
      ? gt`Open discussion`
      : item.phase === "stopped"
        ? gt`Stopped`
        : item.phase === "changed" || problem
          ? gt`Review the replies`
          : summary
            ? gt`Summary ready`
            : done === team.length
              ? gt`Specialist replies ready`
              : gt`Replies ${{ done }} of ${{ total: team.length }}`;
  return (
    <div className="order-last w-full min-w-0 border-s-2 ps-2 text-xs">
      <div className="flex items-center gap-1">
        <Button size="xs-pill" variant="ghost" onClick={open} className="max-w-full shrink-0">
          {heading}
          <ArrowUpRightIcon />
        </Button>
        {!failed && item ? (
          <span dir="auto" className="truncate text-muted-foreground">
            <bdi>{workspace}</bdi> · {item.text}
          </span>
        ) : null}
      </div>
      {summary ? (
        <p dir="auto" className="line-clamp-2 whitespace-pre-wrap wrap-anywhere">
          {summary.slice(0, 480)}
          {summary.length > 480 ? "…" : ""}
        </p>
      ) : null}
    </div>
  );
}
