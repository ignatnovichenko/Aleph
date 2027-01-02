import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export const AlephDecisionHistoryMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE INDEX IF NOT EXISTS aleph_case_tasks_case ON aleph_case_tasks(case_id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS aleph_case_experiments
    ON aleph_cases(project_id, json_extract(header_json,'$.method.id'),updated_at DESC)`;
  yield* sql`CREATE TABLE aleph_decision_actions(
    project_id TEXT NOT NULL,receipt TEXT NOT NULL,target TEXT NOT NULL,action TEXT NOT NULL,
    status TEXT NOT NULL,task_id TEXT,created_at TEXT NOT NULL, PRIMARY KEY(project_id,receipt)
  )`;
  yield* sql`CREATE TABLE aleph_experiments(
    project_id TEXT NOT NULL, method_id TEXT NOT NULL, version INTEGER NOT NULL,
    previous_json TEXT NOT NULL, change_json TEXT NOT NULL, before_json TEXT NOT NULL,
    comparison_json TEXT, applied_at TEXT NOT NULL, restored_at TEXT,
    PRIMARY KEY(project_id,method_id,version)
  )`;
});
