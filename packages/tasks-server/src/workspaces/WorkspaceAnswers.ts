import { encodeKeys } from "../persistence/AlephFields.ts";
import type { IsoDateTime } from "@t3tools/contracts/baseSchemas";
import {
  sameTaskStatus,
  type WorkspaceAnswer,
  type WorkspaceChatRequest,
  type WorkspaceExchange,
  type WorkspaceRoom,
} from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { changed } from "./WorkspaceLibrary.ts";

type Row = Pick<WorkspaceAnswer, "taskId" | "agentId" | "name" | "runId" | "version"> & {
  question: string;
  final: number;
  phase: WorkspaceExchange["phase"];
  sent: number;
  permitted: number;
  intact: number;
  status: string | null;
  ended: IsoDateTime | null;
  runStatus: string | null;
  held: string | null;
  result: string | null;
};

function answer(row: Row): WorkspaceAnswer {
  const view = (state: WorkspaceAnswer["state"], text: string | null = null): WorkspaceAnswer => ({
    taskId: row.taskId,
    agentId: row.agentId,
    name: row.name,
    runId: row.runId,
    version: row.version,
    final: row.final === 1,
    state,
    text,
  });
  const halted = row.phase === "stopped";
  if (!row.sent) return view(halted ? "stopped" : row.permitted ? "waiting" : "changed");
  if (!row.intact) return view("changed");
  // Keep the original task available, but don't render an old summary as the
  // current answer after one of its exact source versions was replaced.
  if (row.final && !row.permitted && !halted) return view("changed");
  if (row.runId && !row.ended) return view("running");
  if (halted && !row.runId) return view("stopped");
  if (!row.status) return view("changed");
  if (["Cancelled", "Canceled"].some((s) => sameTaskStatus(row.status!, s))) return view("stopped");
  if (!row.runId)
    return view(row.permitted && sameTaskStatus(row.status, "To Do") ? "queued" : "changed");
  if (row.runStatus === "failed" || row.runStatus === "interrupted")
    return view(halted ? "stopped" : "failed");
  // An edited output, a placed checkmark or the release boilerplate is
  // never accepted as a specialist answer and cannot wake the lead.
  if (
    row.ended !== row.version ||
    row.held ||
    (row.runStatus !== "completed" && row.runStatus !== "blocked")
  )
    return view("changed");
  const body = row.result?.trim();
  const result =
    body && body !== "Task agent completed." && !/^Task agent reported status ".*"\.$/.test(body)
      ? body
      : null;
  if (row.runStatus === "completed" && sameTaskStatus(row.status, "Done") && result)
    return view("answered", result);
  return view("attention", result);
}

export const questionAnswers = Effect.fn("WorkspaceAnswers.list")(function* (
  sql: SqlClient.SqlClient,
  ids: readonly string[],
) {
  const rows = yield* sql<Row>`SELECT w.task_id AS "taskId",w.question_id AS question,
      w.agent_id AS "agentId",w.agent_name AS name,w.final,w.sent,q.phase,
      a.task_id IS NOT NULL AS permitted,
      coalesce(NOT EXISTS(SELECT 1 FROM aleph_stale_questions s WHERE s.id=w.question_id)
        AND t.id IS NOT NULL AND t.archived_at IS NULL AND t.description=w.description
        AND t.audience='agent' AND t.kind='task' AND (r.id IS NULL OR r.agent_id=w.agent_id),0) AS intact,
      t.status,t.updated_at AS version,t.assignee_worker_id AS held,t.output AS result,
      r.id AS "runId",r.completed_at AS ended,r.status AS "runStatus"
    FROM aleph_respondents w JOIN aleph_questions q ON q.id=w.question_id
    LEFT JOIN aleph_current_respondents a ON a.task_id=w.task_id
    LEFT JOIN tasks t ON t.id=w.task_id AND t.project_id=q.project_id
    LEFT JOIN task_agent_runs r ON r.id=(
      SELECT id FROM task_agent_runs WHERE task_id=w.task_id ORDER BY started_at DESC,id ASC LIMIT 1
    )
    WHERE w.question_id IN (SELECT value FROM json_each(${yield* encodeKeys(ids)}))
    ORDER BY w.final DESC,w.rowid`;
  const answers = new Map<string, WorkspaceAnswer[]>();
  for (const row of rows) {
    const group = answers.get(row.question) ?? [];
    group.push(answer(row));
    answers.set(row.question, group);
  }
  return answers;
});

type Saved = Pick<WorkspaceExchange, "id" | "seq" | "text" | "at" | "phase"> & {
  quote: string | null;
  files: string;
};
export const discussionHistory = Effect.fn("WorkspaceAnswers.history")(function* (
  sql: SqlClient.SqlClient,
  room: WorkspaceChatRequest,
) {
  const before = room.action.kind === "read" ? (room.action.before ?? null) : null;
  const only =
    room.action.kind === "approve"
      ? room.action.id
      : room.action.kind === "read"
        ? (room.action.only ?? null)
        : null;
  const summaryOnly = only && room.action.kind === "read" && room.action.summaryOnly;
  const rows = yield* sql<Saved>`SELECT id,seq,text,created_at AS at,quote_json AS quote,
      file_names_json AS files,phase FROM aleph_questions
      WHERE project_id=${room.projectId} AND method_id=${room.methodId} AND case_id IS ${room.caseId}
        ${only ? sql`AND id=${only}` : sql``}
        AND (${before} IS NULL OR seq<${before})
      ORDER BY seq DESC LIMIT 16`;
  const page = rows.slice(0, 15);
  const responses = yield* questionAnswers(
    sql,
    page.map((item) => item.id),
  );
  // A busy room can have hundreds of replies. Keep the task itself as the
  // full source and bound only the list preview, never the synthesis input.
  const count = [...responses.values()].reduce((n, answers) => n + answers.length, 0);
  const preview = summaryOnly ? 481 : Math.min(8000, Math.floor(600000 / Math.max(1, count)));
  const history = page.map(({ quote, files, ...item }): WorkspaceExchange => ({
    ...item,
    quote: !summaryOnly && quote ? JSON.parse(quote) : null,
    files: summaryOnly ? [] : JSON.parse(files),
    answers: (responses.get(item.id) ?? []).map((a) =>
      summaryOnly && !a.final
        ? { ...a, text: null }
        : a.text && a.text.length > preview
          ? { ...a, text: a.text.slice(0, preview), shortened: true }
          : a,
    ),
  }));
  return { history, more: rows.length > page.length };
});

export const verifyQuote = Effect.fn("WorkspaceAnswers.verifyQuote")(function* (
  sql: SqlClient.SqlClient,
  room: WorkspaceRoom,
  quote: NonNullable<WorkspaceExchange["quote"]>,
) {
  const [item] = yield* sql<{ id: string }>`SELECT q.id FROM aleph_questions q
    JOIN aleph_respondents w ON q.id=w.question_id
    WHERE w.task_id=${quote.taskId} AND q.project_id=${room.projectId}
      AND q.method_id=${room.methodId} AND q.case_id IS ${room.caseId}`;
  if (!item) return yield* changed();
  const previous = (yield* questionAnswers(sql, [item.id]))
    .get(item.id)
    ?.find((s) => s.taskId === quote.taskId);
  if (
    !previous?.text ||
    previous.runId !== quote.runId ||
    previous.version !== quote.version ||
    !previous.text.includes(quote.text)
  )
    return yield* changed();
});
