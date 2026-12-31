import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export const AlephStaffMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE aleph_staff_proposals(
    id TEXT PRIMARY KEY,project_id TEXT NOT NULL, lead_revision INTEGER NOT NULL,
    request TEXT NOT NULL, design TEXT NOT NULL, pending INTEGER NOT NULL DEFAULT 1
  )`;
  yield* sql`CREATE INDEX staff_proposals_project ON aleph_staff_proposals(project_id,pending)`;
  yield* sql`CREATE TABLE aleph_rosters(
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, revision INTEGER NOT NULL,
    roster TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0, updated TEXT NOT NULL
  )`;
  yield* sql`CREATE INDEX roster_project ON aleph_rosters(project_id,archived)`;
  // Each attempt has one ordinary Up task. These are admission and recovery
  // records, not a second task store. At most one successor can own a desktop.
  yield* sql`CREATE TABLE aleph_duty(
    seq INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL UNIQUE, project_id TEXT NOT NULL,
    request_key TEXT NOT NULL, worker TEXT NOT NULL, worker_version TEXT NOT NULL, assignment TEXT NOT NULL,
    goal TEXT NOT NULL, priority INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
    phase TEXT NOT NULL, thread TEXT UNIQUE, run_id TEXT UNIQUE,
    previous TEXT UNIQUE REFERENCES aleph_duty(task_id), previous_thread TEXT,
    reason TEXT NOT NULL DEFAULT '', note TEXT, plan TEXT NOT NULL DEFAULT '', output TEXT NOT NULL DEFAULT '',
    risk INTEGER NOT NULL DEFAULT 0, workspace INTEGER NOT NULL DEFAULT 0,
    updated TEXT NOT NULL, task_version TEXT NOT NULL, recovery TEXT NOT NULL DEFAULT ''
  )`;
  yield* sql`CREATE INDEX aleph_duty_project ON aleph_duty(project_id,seq)`;
  yield* sql`CREATE INDEX aleph_duty_active ON aleph_duty(phase,priority DESC,seq) WHERE phase IN ('queued','active','stopping')`;
  yield* sql`CREATE INDEX aleph_duty_live_project ON aleph_duty(project_id,phase) WHERE phase IN ('active','queued','held','stopping')`;
  yield* sql`CREATE INDEX aleph_duty_idempotency ON aleph_duty(project_id,request_key)`;
});
