import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export const AlephCaseBatchesMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE aleph_batches (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, method_id TEXT NOT NULL,
    version INTEGER NOT NULL, name TEXT NOT NULL, created_at TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1, state TEXT NOT NULL DEFAULT 'active',
    pilot INTEGER NOT NULL CHECK(pilot BETWEEN 1 AND 10),
    parallel INTEGER NOT NULL CHECK(parallel BETWEEN 1 AND 10),
    assignments INTEGER NOT NULL, plan_json TEXT NOT NULL, launch_proof TEXT NOT NULL, approved_at TEXT
  )`;
  yield* sql`CREATE INDEX aleph_batch_list ON aleph_batches(project_id,created_at DESC)`;
  // Queued instructions move into the case in the same transaction that
  // creates its first native tasks. A slot never owns two cases.
  yield* sql`CREATE TABLE aleph_batch_entries (
    batch_id TEXT NOT NULL REFERENCES aleph_batches(id),
    line INTEGER NOT NULL CHECK(line BETWEEN 1 AND 500),
    name TEXT NOT NULL, instructions TEXT, fingerprint TEXT NOT NULL,
    pilot INTEGER NOT NULL, status TEXT NOT NULL,
    case_id TEXT UNIQUE REFERENCES aleph_cases(id),
    PRIMARY KEY(batch_id,line)
  )`;
  yield* sql`CREATE INDEX aleph_batch_ready ON aleph_batch_entries(batch_id,pilot,line) WHERE status='waiting'`;
  yield* sql`CREATE INDEX aleph_batch_repeats ON aleph_batch_entries(fingerprint) WHERE status IN ('waiting','started')`;
});
