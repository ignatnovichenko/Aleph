import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** One owner answer may be addressed to several open tasks. The reservation
 * and its continuation are inserted together. Only the original question,
 * never an entire task chat or credentials, is kept as decision context. */
export const AlephDecisionsMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE aleph_owner_answers (
    question_run TEXT PRIMARY KEY REFERENCES task_agent_runs(id) ON DELETE CASCADE,
    continuation TEXT NOT NULL UNIQUE REFERENCES task_agent_runs(id) ON DELETE CASCADE,
    task_id TEXT NOT NULL REFERENCES aleph_team_work(task_id) ON DELETE CASCADE,
    batch_id TEXT NOT NULL,
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    created_at TEXT NOT NULL,
    delivered_at TEXT
  )`;
  yield* sql`CREATE INDEX aleph_owner_task ON aleph_owner_answers(task_id, created_at)`;
});
