import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export const AlephConsultationsMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // A proposal belongs to one owner turn. Keep a durable link after the
  // approved draft is consumed, without duplicating questions or answers.
  yield* sql`ALTER TABLE aleph_workspace_offers ADD COLUMN question_id TEXT`;
  yield* sql`CREATE UNIQUE INDEX aleph_offer_question ON aleph_workspace_offers(question_id) WHERE question_id IS NOT NULL`;
  yield* sql`CREATE INDEX aleph_thread_questions ON aleph_workspace_offers(agent_id,thread_id,lead_revision)
   WHERE question_id IS NOT NULL`;
});
