import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Owner-selected guidance. It neither grants capabilities nor modifies bot
 * memory, which in Up otherwise stays with a bot when it changes projects. */
export const AlephPreferencesMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE aleph_work_preferences (
    agent_id TEXT NOT NULL REFERENCES bots(agent_id) ON DELETE CASCADE,
    project_id TEXT NOT NULL,
    version INTEGER NOT NULL CHECK (version>0),
    settings_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY(agent_id,project_id)
  )`;
});
