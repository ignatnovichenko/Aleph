import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A chat request belongs to one attempt even if its owner later removes
// the reference. Never keep chat text or a screenshot in this index.
export const AlephChecksMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE aleph_case_checks (
    request_id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES aleph_case_tasks(task_id)
  )`;
});
