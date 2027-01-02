import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** One lead for the owner's Up environment, shared by its connected clients.
 * An empty choice is intentional. Restoring a bot must not restore its appointment. */
export const AlephLeadMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE aleph_lead (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    agent_id TEXT REFERENCES bots(agent_id) ON DELETE SET NULL,
    revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0)
  )`;
  yield* sql`INSERT INTO aleph_lead (singleton) VALUES (1)`;
  yield* sql`CREATE TRIGGER aleph_lead_removed BEFORE DELETE ON bots
    BEGIN
      UPDATE aleph_lead SET agent_id = NULL, revision = revision + 1
      WHERE agent_id = OLD.agent_id;
    END`;
  yield* sql`CREATE TRIGGER aleph_lead_unavailable AFTER UPDATE OF archived_at, enabled ON task_agents
    WHEN NEW.archived_at IS NOT NULL OR NEW.enabled = 0
    BEGIN
      UPDATE aleph_lead SET agent_id = NULL, revision = revision + 1
      WHERE agent_id = NEW.id;
    END`;
});
