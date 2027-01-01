import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A handover retains its request key. Keep the revision selected at dispatch,
// even if the agent changes team later. Legacy dispatches have no reliable
// link to a roster and must never be attributed by matching names or members.
export const AlephRosterReceiptsMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE aleph_roster_receipts (
    project_id TEXT NOT NULL, request_key TEXT NOT NULL,
    roster_id TEXT NOT NULL REFERENCES aleph_rosters(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    PRIMARY KEY (project_id,request_key)
  ) WITHOUT ROWID`;
});
