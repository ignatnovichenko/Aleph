import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Library changes cannot edit an active case. Its snapshot, file grants,
 * results and signed decisions stay together, separate from the shared method. */
export const AlephWorkspacesMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE aleph_workspaces (
    project_id TEXT NOT NULL, id TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0),
    method_json TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(project_id,id)
  )`;
  yield* sql`CREATE TABLE aleph_cases (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
    phase TEXT NOT NULL, task_id TEXT NOT NULL UNIQUE, updated_at TEXT NOT NULL,
    header_json TEXT NOT NULL, snapshot_json TEXT NOT NULL
  )`;
  yield* sql`CREATE INDEX aleph_cases_recent ON aleph_cases(project_id,updated_at DESC)`;
  yield* sql`CREATE INDEX aleph_cases_open ON aleph_cases(phase,task_id)`;
  yield* sql`CREATE TABLE aleph_case_tasks (
    task_id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES aleph_cases(id),
    agent_id TEXT NOT NULL, agent_updated_at TEXT NOT NULL,
    description TEXT NOT NULL, brief TEXT NOT NULL, files_json TEXT NOT NULL,
    handoff_name TEXT, handoff_body TEXT
  )`;
});
