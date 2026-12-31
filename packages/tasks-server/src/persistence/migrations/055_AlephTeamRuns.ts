import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Only launch receipts belong here. The work, permissions, history, retries,
 * and outputs remain ordinary Up tasks. A second device cannot dispatch a
 * second copy of the same version, including after a lost response. */
export const AlephTeamRunsMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE aleph_team_runs (
    id TEXT PRIMARY KEY,
    direction_id TEXT NOT NULL REFERENCES aleph_directions(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    phase TEXT NOT NULL CHECK(phase IN ('specialists','coordinator','stale')),
    receipt_json TEXT NOT NULL,
    UNIQUE (direction_id, version)
  )`;
  yield* sql`CREATE INDEX aleph_team_pending ON aleph_team_runs(id) WHERE phase='specialists'`;
  yield* sql`CREATE TABLE aleph_team_work (
    task_id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES aleph_team_runs(id) ON DELETE CASCADE,
    agent_id TEXT NOT NULL,
    agent_updated_at TEXT NOT NULL,
    UNIQUE(run_id, agent_id)
  )`;
});
