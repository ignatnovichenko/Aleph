import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A preference follows one bot, never another project. Run receipts
// belong to the originating conversation and outlive edits to the roster.
export const AlephSwarmsMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE aleph_swarm_defaults (
    agent_id TEXT NOT NULL REFERENCES bots(agent_id) ON DELETE CASCADE,
    project_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    plan TEXT,
    PRIMARY KEY (agent_id, project_id)
  )`;
  yield* sql`CREATE TABLE aleph_swarm_runs (
    seq INTEGER PRIMARY KEY,
    origin TEXT NOT NULL,
    request_key TEXT NOT NULL,
    project_id TEXT NOT NULL,
    owner TEXT,
    revision INTEGER NOT NULL DEFAULT 0,
    announced INTEGER NOT NULL DEFAULT 0,
    running INTEGER NOT NULL DEFAULT 1,
    inputs TEXT NOT NULL,
    result TEXT NOT NULL,
    UNIQUE (origin, request_key)
  )`;
  yield* sql`CREATE INDEX aleph_swarm_history ON aleph_swarm_runs(origin, seq DESC)`;
  yield* sql`CREATE INDEX aleph_swarm_active ON aleph_swarm_runs(running) WHERE running=1`;
});
