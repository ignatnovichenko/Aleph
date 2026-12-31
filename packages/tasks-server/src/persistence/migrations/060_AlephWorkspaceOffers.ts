import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Pending preview only. The chat can neither run it nor grant attachments.
 * A handled request keeps just the run key against a delayed MCP retry. */
export const AlephWorkspaceOffersMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE aleph_workspace_offers (
   run_id TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE,
   agent_id TEXT NOT NULL REFERENCES task_agents(id) ON DELETE CASCADE,
   thread_id TEXT NOT NULL, project_id TEXT NOT NULL, lead_revision INTEGER NOT NULL,
   offer_json TEXT, case_id TEXT REFERENCES aleph_cases(id) ON DELETE SET NULL
 )`;
  yield* sql`CREATE UNIQUE INDEX aleph_open_offer ON aleph_workspace_offers(agent_id)
   WHERE offer_json IS NOT NULL`;
  yield* sql`CREATE INDEX aleph_offer_cases ON aleph_workspace_offers(agent_id,lead_revision,case_id) WHERE case_id IS NOT NULL`;
  yield* sql`CREATE TRIGGER aleph_clear_offers AFTER UPDATE OF revision ON aleph_lead BEGIN
  UPDATE aleph_workspace_offers SET offer_json=NULL WHERE offer_json IS NOT NULL;
 END`;
  yield* sql`CREATE TRIGGER aleph_clear_moved_offers AFTER UPDATE OF thread_id,project_id ON bots
  WHEN OLD.thread_id!=NEW.thread_id OR OLD.project_id!=NEW.project_id BEGIN
  UPDATE aleph_workspace_offers SET offer_json=NULL WHERE agent_id=OLD.agent_id AND offer_json IS NOT NULL;
 END`;
});
