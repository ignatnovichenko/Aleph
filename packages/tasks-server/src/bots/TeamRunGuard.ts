import type { Task, TaskAgent } from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

/** Check the durable assignment, not editable task metadata. A queued task
 * cannot silently switch bot, owner, project or runtime after confirmation. */
export const teamTaskCurrent = (
  sql: SqlClient.SqlClient,
  task: Pick<Task, "id" | "projectId">,
  agent: Pick<TaskAgent, "id" | "updatedAt">,
) => {
  if (!task.id.startsWith("aleph-work:")) return Effect.succeed(true);
  return sql`SELECT 1 FROM aleph_team_work w
    JOIN aleph_team_runs r ON r.id = w.run_id AND r.phase != 'stale'
    JOIN aleph_directions d ON d.id = r.direction_id AND d.version = r.version
    JOIN aleph_lead l ON l.revision = d.lead_revision
    JOIN bots b ON b.agent_id = w.agent_id AND b.project_id = d.project_id
    JOIN bots owner ON owner.agent_id = l.agent_id AND owner.project_id = d.project_id
    JOIN task_agents a ON a.id = w.agent_id AND a.enabled = 1 AND a.archived_at IS NULL
    WHERE w.task_id = ${task.id} AND d.archived = 0 AND d.project_id = ${task.projectId}
    AND w.agent_id = ${agent.id} AND w.agent_updated_at = ${agent.updatedAt}
    AND a.updated_at = w.agent_updated_at
    AND NOT EXISTS (
      SELECT 1 FROM json_each(r.receipt_json, '$.assignments') self
      JOIN json_each(self.value, '$.received') src
      LEFT JOIN tasks prev ON prev.id=json_extract(src.value,'$.taskId')
      WHERE json_extract(self.value,'$.taskId')=w.task_id AND
        (prev.id IS NULL OR prev.archived_at IS NOT NULL OR prev.project_id!=d.project_id
          OR prev.updated_at IS NOT json_extract(src.value,'$.version')
          OR prev.assignee_worker_id IS NOT NULL
          OR length(trim(coalesce(prev.output,'')))=0
          OR lower(trim(prev.status)) NOT IN ('to verify','done')
          OR (SELECT x.id FROM task_agent_runs x WHERE x.task_id=prev.id
            ORDER BY x.started_at DESC,x.id DESC LIMIT 1) IS NOT json_extract(src.value,'$.runId')
        )
    )`.pipe(Effect.map((rows) => rows.length === 1));
};
