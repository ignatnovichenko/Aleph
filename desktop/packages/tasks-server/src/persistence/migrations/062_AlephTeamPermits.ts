import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A permit is tied to one reviewed roster and its author's active project.
// Keep a small idempotency ledger separate from the work and its contents.
export const AlephTeamPermitsMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE aleph_team_permits (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, agent_id TEXT NOT NULL,
    lead_revision INTEGER NOT NULL, lead_updated_at TEXT NOT NULL,
    origin TEXT NOT NULL, original_version INTEGER NOT NULL,
    plan_json TEXT NOT NULL, issued_at TEXT NOT NULL, until_at TEXT NOT NULL,
    max_uses INTEGER NOT NULL CHECK(max_uses>0), uses INTEGER NOT NULL DEFAULT 0,
    revoked_at TEXT, last_direction TEXT,
    CHECK(uses>=0 AND uses<=max_uses)
  )`;
  yield* sql`CREATE INDEX aleph_permits_list
    ON aleph_team_permits(project_id, lead_revision, agent_id, revoked_at, until_at)`;
  yield* sql`CREATE TABLE aleph_team_dispatches (
    request_key TEXT PRIMARY KEY, permit_id TEXT NOT NULL REFERENCES aleph_team_permits(id),
    direction_id TEXT NOT NULL UNIQUE, started_at TEXT NOT NULL
  )`;
  yield* sql`CREATE INDEX aleph_dispatches_by_team ON aleph_team_dispatches(permit_id, started_at)`;
});
