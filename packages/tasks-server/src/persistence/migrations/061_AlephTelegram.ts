import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A single explicit local appointment. No token, provider envelopes, model
// outputs or outgoing drafts. Dismissed messages retain only replay guards.
export const AlephTelegramMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE aleph_telegram (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1),
    id TEXT NOT NULL UNIQUE,
    agent_id TEXT NOT NULL REFERENCES bots(agent_id) ON DELETE CASCADE,
    project_id TEXT NOT NULL, thread_id TEXT NOT NULL, lead_revision INTEGER NOT NULL,
    credential TEXT NOT NULL, bot TEXT NOT NULL,
    since INTEGER NOT NULL, checked_at INTEGER, next_offset INTEGER, advanced_at INTEGER
  )`;
  yield* sql`CREATE TABLE aleph_telegram_items (
    id TEXT PRIMARY KEY, binding TEXT NOT NULL REFERENCES aleph_telegram(id) ON DELETE CASCADE,
    update_id INTEGER NOT NULL, message_id INTEGER NOT NULL,
    state TEXT NOT NULL, body TEXT, sent_at INTEGER NOT NULL,
    UNIQUE(binding,update_id), UNIQUE(binding,message_id)
  )`;
  yield* sql`CREATE INDEX aleph_telegram_mail ON aleph_telegram_items(binding,sent_at)
    WHERE body IS NOT NULL`;
  yield* sql`CREATE TRIGGER aleph_telegram_lead AFTER UPDATE OF revision ON aleph_lead
    BEGIN DELETE FROM aleph_telegram; END`;
  yield* sql`CREATE TRIGGER aleph_telegram_moved AFTER UPDATE OF thread_id,project_id ON bots
    WHEN OLD.thread_id!=NEW.thread_id OR OLD.project_id!=NEW.project_id BEGIN
      DELETE FROM aleph_telegram WHERE agent_id=OLD.agent_id;
    END`;
});
