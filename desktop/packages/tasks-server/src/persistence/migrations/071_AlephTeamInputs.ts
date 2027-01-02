import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Store only the input ids carried by a confirmed assignment. This is
 * an index of the existing run receipt, not another queue or task log.
 * An empty sourceIds array is a deliberate grant of zero source tasks.
 */
export const AlephTeamInputsMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE aleph_team_inputs (
    task_id TEXT NOT NULL REFERENCES aleph_team_work(task_id) ON DELETE CASCADE,
    project_id TEXT NOT NULL, source_id TEXT NOT NULL, received INTEGER NOT NULL,
    version TEXT NOT NULL, run_id TEXT, generation INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY(task_id,source_id,received)
  ) WITHOUT ROWID`;
  yield* sql`CREATE INDEX aleph_team_dependents ON aleph_team_inputs(source_id,project_id)`;
  yield* sql`CREATE TABLE aleph_team_waiters(
    run_id TEXT PRIMARY KEY REFERENCES aleph_team_runs(id) ON DELETE CASCADE
  ) WITHOUT ROWID`;
  yield* sql`CREATE TABLE aleph_team_deferred(
    task_id TEXT PRIMARY KEY REFERENCES aleph_team_work(task_id) ON DELETE CASCADE,
    stamp TEXT NOT NULL
  ) WITHOUT ROWID`;
  // The receiving team never sees the private provenance or contents
  // of another team's brief. Read it here only to recover explicit links.
  yield* sql`CREATE VIEW aleph_team_assignments AS
    SELECT w.task_id,d.project_id,w.agent_id,a.value AS part,
      CASE WHEN r.version=d.version THEN d.brief_json ELSE (
        SELECT h.brief_json FROM aleph_direction_history h
        WHERE h.id=d.id AND h.version=r.version
      ) END AS brief
    FROM aleph_team_work w JOIN aleph_team_runs r ON r.id=w.run_id
    JOIN aleph_directions d ON d.id=r.direction_id,
      json_each(r.receipt_json,'$.assignments') a WHERE a.value->>'taskId'=w.task_id`;
  yield* sql`CREATE VIEW aleph_team_bindings AS
    SELECT s.task_id,s.project_id,b.value->>'id' AS source_id,0 AS received,
      b.value->>'updatedAt' AS version,b.value->>'runId' AS run_id
    FROM aleph_team_assignments s,json_each(s.brief,'$.tasks') b
    WHERE s.agent_id=json_extract(s.brief,'$.team.leadId')
      OR json_type(s.part,'$.sourceIds') IS NULL OR EXISTS(
        SELECT 1 FROM json_each(s.part,'$.sourceIds') i WHERE i.value=b.value->>'id')
    UNION ALL
    SELECT s.task_id,s.project_id,x.value->>'taskId',1,x.value->>'version',x.value->>'runId'
    FROM aleph_team_assignments s,json_each(s.part,'$.received') x`;

  yield* sql`CREATE TRIGGER aleph_team_pin AFTER INSERT ON aleph_team_inputs BEGIN
    INSERT OR IGNORE INTO aleph_workspace_receipts(project_id,task_id) VALUES(new.project_id,new.source_id);
    UPDATE aleph_team_inputs SET generation=(
      SELECT version FROM aleph_workspace_receipts WHERE task_id=new.source_id)
    WHERE task_id=new.task_id AND source_id=new.source_id AND received=new.received;
  END`;
  yield* sql`INSERT INTO aleph_team_inputs(task_id,project_id,source_id,received,version,run_id)
    SELECT task_id,project_id,source_id,received,version,run_id FROM aleph_team_bindings`;
  yield* sql`CREATE TRIGGER aleph_team_issued AFTER INSERT ON aleph_team_work BEGIN
    INSERT INTO aleph_team_inputs(task_id,project_id,source_id,received,version,run_id)
      SELECT task_id,project_id,source_id,received,version,run_id FROM aleph_team_bindings WHERE task_id=new.task_id;
  END`;
});
