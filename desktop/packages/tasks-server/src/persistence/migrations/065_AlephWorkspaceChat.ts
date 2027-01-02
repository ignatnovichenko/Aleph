import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export const AlephWorkspaceChatMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // A room is (project, method, optional case). No projection from a private bot thread.
  yield* sql`CREATE TABLE aleph_questions (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
    project_id TEXT NOT NULL, method_id TEXT NOT NULL, case_id TEXT,
    versions_json TEXT NOT NULL, created_at TEXT NOT NULL, text TEXT NOT NULL,
    quote_json TEXT, file_names_json TEXT NOT NULL, phase TEXT NOT NULL
  )`;
  yield* sql`CREATE INDEX aleph_questions_room ON aleph_questions(project_id,method_id,case_id,seq)`;
  yield* sql`CREATE INDEX aleph_questions_consulting ON aleph_questions(phase) WHERE phase='consulting'`;
  yield* sql`CREATE TABLE aleph_respondents (
    task_id TEXT PRIMARY KEY, question_id TEXT NOT NULL REFERENCES aleph_questions(id),
    agent_id TEXT NOT NULL, agent_name TEXT NOT NULL, agent_updated_at TEXT NOT NULL,
    grant_id TEXT, lead_revision INTEGER, final INTEGER NOT NULL, sent INTEGER NOT NULL,
    description TEXT NOT NULL, brief TEXT NOT NULL, files_json TEXT NOT NULL, received_json TEXT,
    answer_file TEXT,
    UNIQUE (question_id,agent_id)
  )`;
  // Only metadata is projected here. The same predicate is used during
  // scheduling, native run admission and delivery of the worker's file copies.
  yield* sql`CREATE VIEW aleph_live_respondents AS
    SELECT w.task_id,w.agent_id,q.project_id,w.question_id
    FROM aleph_respondents w JOIN aleph_questions q ON q.id=w.question_id
    JOIN bots b ON b.agent_id=w.agent_id AND b.project_id=q.project_id
    JOIN task_agents a ON a.id=w.agent_id AND a.updated_at=w.agent_updated_at
      AND a.enabled=1 AND a.archived_at IS NULL AND a.run_on IS NULL
    WHERE q.phase IN ('consulting','posted')
      AND EXISTS(SELECT 1 FROM json_each(b.allowed_projects_json) WHERE value=b.project_id)
      AND (w.lead_revision IS NULL OR EXISTS (
        SELECT 1 FROM aleph_lead l WHERE l.agent_id=w.agent_id AND l.revision=w.lead_revision
      ))
      AND (w.grant_id IS NULL OR EXISTS (
        SELECT 1 FROM aleph_workspace_access g
        WHERE g.id=w.grant_id AND g.agent_id=w.agent_id AND g.method_id=q.method_id
          AND g.project_id=q.project_id AND g.agent_updated_at=w.agent_updated_at AND g.revoked_at IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM json_each(g.versions_json) x LEFT JOIN aleph_workspaces m
              ON m.project_id=g.project_id AND m.id=json_extract(x.value,'$.id')
            WHERE m.version IS NOT json_extract(x.value,'$.version')
          )
      ))
      AND (q.case_id IS NULL OR EXISTS (
        SELECT 1 FROM aleph_cases c WHERE c.id=q.case_id AND c.project_id=q.project_id
          AND json_extract(c.header_json,'$.method.id')=q.method_id
          AND c.phase NOT IN ('changed','cancelled')
      ))
      AND (q.case_id IS NOT NULL OR NOT EXISTS (
        SELECT 1 FROM json_each(q.versions_json) x LEFT JOIN aleph_workspaces m
          ON m.project_id=q.project_id AND m.id=json_extract(x.value,'$.id')
        WHERE m.version IS NOT json_extract(x.value,'$.version')
      ))
      AND (w.received_json IS NULL OR NOT EXISTS (
        SELECT 1 FROM json_each(w.received_json) x
        LEFT JOIN tasks t ON t.id=json_extract(x.value,'$.taskId') AND t.project_id=q.project_id
        WHERE t.id IS NULL OR t.archived_at IS NOT NULL OR t.assignee_worker_id IS NOT NULL
          OR t.updated_at IS NOT json_extract(x.value,'$.version')
          OR (SELECT r.id FROM task_agent_runs r WHERE r.task_id=t.id ORDER BY r.started_at DESC,r.id ASC LIMIT 1)
            IS NOT json_extract(x.value,'$.runId')
      ))`;
});
