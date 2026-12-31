import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export const AlephStandingWorkspacesMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE aleph_workspace_access (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, method_id TEXT NOT NULL,
    agent_id TEXT NOT NULL, agent_updated_at TEXT NOT NULL, versions_json TEXT NOT NULL,
    granted_at TEXT NOT NULL, revoked_at TEXT
  )`;
  yield* sql`CREATE UNIQUE INDEX aleph_access_by_agent
    ON aleph_workspace_access(project_id,agent_id,method_id) WHERE revoked_at IS NULL`;
  yield* sql`CREATE TABLE aleph_access_offers (
    offer_id TEXT PRIMARY KEY, grant_id TEXT NOT NULL
  )`;
  yield* sql`CREATE TRIGGER aleph_retire_access AFTER UPDATE OF revoked_at ON aleph_workspace_access
    WHEN NEW.revoked_at IS NOT NULL BEGIN
      UPDATE aleph_workspace_offers SET offer_json=NULL
        WHERE id IN (SELECT offer_id FROM aleph_access_offers WHERE grant_id=NEW.id)
        AND offer_json IS NOT NULL;
    END`;
  yield* sql`CREATE TABLE aleph_standing (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, label TEXT NOT NULL,
    source_case TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
    state TEXT NOT NULL DEFAULT 'active', enabled_at TEXT NOT NULL, expires_at TEXT NOT NULL,
    run_limit INTEGER NOT NULL CHECK(run_limit BETWEEN 1 AND 100),
    parallel INTEGER NOT NULL CHECK(parallel BETWEEN 1 AND 10 AND parallel<=run_limit)
  )`;
  yield* sql`CREATE UNIQUE INDEX aleph_standing_label ON aleph_standing(project_id,label)
      WHERE state IN ('active','paused')`;
  // No request text in the queue. Only the original task and its captured
  // revision can supply data. No old entries are scanned on activation.
  yield* sql`CREATE TABLE aleph_intake (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, rule_id TEXT NOT NULL, task_id TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL, source_version TEXT NOT NULL, case_id TEXT UNIQUE,
    status TEXT NOT NULL DEFAULT 'waiting'
  )`;
  yield* sql`CREATE INDEX aleph_intake_queue ON aleph_intake(rule_id,status,seq)`;
  yield* sql`CREATE INDEX aleph_intake_pending ON aleph_intake(seq) WHERE status='waiting'`;
  // A queued request cannot silently acquire new instructions, even if a
  // title is later restored or both edits happen in the same millisecond.
  yield* sql`CREATE TRIGGER aleph_intake_changed AFTER UPDATE ON tasks
    WHEN OLD.title IS NOT NEW.title OR OLD.description IS NOT NEW.description OR
         OLD.audience IS NOT NEW.audience OR OLD.kind IS NOT NEW.kind OR
         OLD.project_id IS NOT NEW.project_id OR OLD.status IS NOT NEW.status OR
         OLD.archived_at IS NOT NEW.archived_at OR OLD.not_before IS NOT NEW.not_before
    BEGIN
      UPDATE aleph_intake SET status='changed' WHERE task_id=OLD.id AND status='waiting';
    END`;
  yield* sql`CREATE TRIGGER aleph_intake_deleted AFTER DELETE ON tasks
    BEGIN
      UPDATE aleph_intake SET status='changed' WHERE task_id=OLD.id AND status='waiting';
    END`;
});
