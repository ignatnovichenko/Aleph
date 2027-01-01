import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export const AlephVariantsMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE aleph_variants(
    project_id TEXT NOT NULL, request_key TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1, winner TEXT, merged TEXT, inputs TEXT NOT NULL DEFAULT '[]',
    PRIMARY KEY(project_id,request_key)
  )`;
});
