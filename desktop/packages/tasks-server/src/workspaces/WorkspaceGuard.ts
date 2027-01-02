import type * as SqlClient from "effect/sql/SqlClient";
import * as Effect from "effect/Effect";

export const isWorkspaceQuestion = (id: string) =>
  id.startsWith("aleph-case:") && id.split(":")[2] === "chat";

/** Check again inside the same transaction that inserts the native run.
 * A normal Up trigger must not reactivate an old stage, deliver its files to
 * a reassigned worker or bypass a pending decision. */
export function workspaceRunAllowed(
  sql: SqlClient.SqlClient,
  taskId: string,
  agentId: string,
  continuation: boolean,
) {
  if (isWorkspaceQuestion(taskId)) {
    return sql`SELECT 1 FROM aleph_current_respondents a
      JOIN aleph_respondents w ON w.task_id=a.task_id AND w.sent=1
      JOIN tasks t ON t.id=a.task_id AND t.project_id=a.project_id
      WHERE a.task_id=${taskId} AND a.agent_id=${agentId} AND t.archived_at IS NULL
      AND t.description=w.description AND t.audience='agent' AND t.kind='task'
      AND json_extract(t.metadata_json,'$.botId')=w.agent_id
      AND (${continuation ? 1 : 0}=1 OR (
        lower(trim(t.status))='to do' AND NOT EXISTS (SELECT 1 FROM task_agent_runs WHERE task_id=t.id)
      ))`.pipe(Effect.map((rows) => rows.length === 1));
  }
  return sql`SELECT 1 FROM aleph_case_tasks w
 JOIN aleph_cases c ON c.id=w.case_id
   AND (c.task_id=w.task_id OR EXISTS(
     SELECT 1 FROM json_each(c.snapshot_json,'$.parallel') p
     WHERE json_extract(p.value,'$.taskId')=w.task_id AND json_extract(p.value,'$.agentId')=w.agent_id
   ))
 JOIN tasks t ON t.id=w.task_id AND t.project_id=c.project_id
 JOIN bots b ON b.agent_id=w.agent_id AND b.project_id=c.project_id
 JOIN task_agents a ON a.id=w.agent_id AND a.updated_at=w.agent_updated_at
 WHERE w.task_id=${taskId} AND w.agent_id=${agentId} AND t.archived_at IS NULL
 AND t.description=w.description AND t.audience='agent' AND t.kind='task'
 AND json_extract(t.metadata_json,'$.botId')=w.agent_id
 AND EXISTS(SELECT 1 FROM json_each(b.allowed_projects_json) WHERE value=c.project_id)
 AND a.enabled=1 AND a.archived_at IS NULL AND a.run_on IS NULL AND c.phase='running'
    AND NOT EXISTS(SELECT 1 FROM aleph_task_input_changes x WHERE x.task_id=w.task_id)
 AND (${continuation ? 1 : 0}=1 OR (
    lower(trim(t.status))='to do' AND NOT EXISTS (SELECT 1 FROM task_agent_runs WHERE task_id=t.id)
 ))`.pipe(Effect.map((rows) => rows.length === 1));
}
