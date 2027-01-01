import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// One canonical address per bot stays stable for schedules, mentions and old clients.
// A conversation owns a native thread, not another agent or a copy of the transcript.
export const AlephConversationsMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE aleph_conversations (
    thread_id TEXT PRIMARY KEY NOT NULL,
    agent_id TEXT NOT NULL REFERENCES bots(agent_id) ON DELETE CASCADE,
    project_id TEXT NOT NULL,
    request_id TEXT NOT NULL,
    mode TEXT NOT NULL CHECK(mode IN ('shared','isolated')),
    parent_id TEXT,
    anchor_id TEXT,
    CHECK((anchor_id IS NULL) = (parent_id IS NULL)),
    UNIQUE(agent_id,request_id)
  )`;
  yield* sql`CREATE VIEW aleph_shared_chats AS
    SELECT agent_id, project_id, thread_id FROM bots
    UNION ALL SELECT c.agent_id, c.project_id, c.thread_id
    FROM aleph_conversations c JOIN bots b ON b.agent_id=c.agent_id AND b.project_id=c.project_id
    WHERE c.mode='shared'`;
});
