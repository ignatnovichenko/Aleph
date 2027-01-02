import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** A brief is the owner's instruction. Tasks, their outputs and their permissions
 * stay in Up. A new lead must receive an explicit handover, even for the same bot. */
export const AlephDirectionsMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE aleph_directions (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    version INTEGER NOT NULL CHECK (version > 0),
    lead_revision INTEGER,
    brief_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0
  )`;
  yield* sql`CREATE INDEX aleph_directions_active
    ON aleph_directions(project_id, updated_at DESC, id) WHERE archived = 0`;
  yield* sql`CREATE TABLE aleph_direction_history (
    id TEXT NOT NULL REFERENCES aleph_directions(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    lead_revision INTEGER,
    brief_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (id, version)
  )`;
  yield* sql`CREATE TRIGGER aleph_direction_revised BEFORE UPDATE ON aleph_directions
    BEGIN
      INSERT INTO aleph_direction_history(id, version, lead_revision, brief_json, updated_at)
        VALUES (OLD.id, OLD.version, OLD.lead_revision, OLD.brief_json, OLD.updated_at);
    END`;
  yield* sql`CREATE TRIGGER aleph_lead_moved AFTER UPDATE OF project_id ON bots
    WHEN OLD.project_id != NEW.project_id
    BEGIN
      UPDATE aleph_lead SET revision = revision + 1 WHERE agent_id = NEW.agent_id;
    END`;
});
