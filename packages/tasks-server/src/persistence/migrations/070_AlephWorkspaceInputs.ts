import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** The execution snapshot remains immutable until an owner explicitly revises
 * it. Watches contain references only. Changes are computed against the same
 * transaction as the queue claim, including after an offline restart. */
export const AlephWorkspaceInputsMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE aleph_shared_materials (
    project_id TEXT NOT NULL, method_id TEXT NOT NULL, root TEXT NOT NULL,
    version INTEGER NOT NULL CHECK (version>0), attachment_id TEXT, file_json TEXT,
    PRIMARY KEY (project_id,root), UNIQUE(project_id,attachment_id)
  )`;
  yield* sql`CREATE TABLE aleph_workspace_receipts (
    project_id TEXT NOT NULL, task_id TEXT NOT NULL PRIMARY KEY, version INTEGER NOT NULL DEFAULT 1
  )`;
  // Updates to sort order, priority and tags do not change the evidence.
  // Counters also catch two edits in the same millisecond and edit/undo.
  yield* sql`CREATE TRIGGER aleph_result_changed AFTER UPDATE OF output,description,status,
    assignee_worker_id,project_id,archived_at,kind,audience ON tasks
    WHEN old.output IS NOT new.output OR old.description IS NOT new.description
      OR lower(trim(old.status)) IS NOT lower(trim(new.status))
      OR old.assignee_worker_id IS NOT new.assignee_worker_id OR old.project_id IS NOT new.project_id
      OR old.archived_at IS NOT new.archived_at OR old.kind IS NOT new.kind OR old.audience IS NOT new.audience
    BEGIN UPDATE aleph_workspace_receipts SET version=version+1 WHERE task_id=old.id; END`;
  yield* sql`CREATE TRIGGER aleph_result_deleted AFTER DELETE ON tasks BEGIN
    UPDATE aleph_workspace_receipts SET version=version+1 WHERE task_id=old.id; END`;
  yield* sql`CREATE TRIGGER aleph_result_restarted AFTER INSERT ON task_agent_runs BEGIN
    UPDATE aleph_workspace_receipts SET version=version+1 WHERE task_id=new.task_id; END`;
  yield* sql`CREATE TRIGGER aleph_result_run_changed AFTER UPDATE OF task_id,agent_id,status,started_at,completed_at ON task_agent_runs
    WHEN old.task_id IS NOT new.task_id OR old.agent_id IS NOT new.agent_id
      OR old.status IS NOT new.status OR old.started_at IS NOT new.started_at
      OR old.completed_at IS NOT new.completed_at
    BEGIN UPDATE aleph_workspace_receipts SET version=version+1 WHERE task_id IN (old.task_id,new.task_id); END`;
  yield* sql`CREATE TRIGGER aleph_result_run_deleted AFTER DELETE ON task_agent_runs BEGIN
    UPDATE aleph_workspace_receipts SET version=version+1 WHERE task_id=old.task_id; END`;
  yield* sql`CREATE TABLE aleph_input_watch (
    case_id TEXT NOT NULL REFERENCES aleph_cases(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL, slot TEXT NOT NULL, stage INTEGER NOT NULL CHECK (stage>=0),
    kind TEXT NOT NULL CHECK(kind IN ('template','artifact','case','receipt')),
    source TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0),
    seen INTEGER NOT NULL CHECK(seen>=0), inherited INTEGER NOT NULL DEFAULT 0,
    attachment_id TEXT,
    PRIMARY KEY (case_id,slot,inherited,kind,source)
  ) WITHOUT ROWID`;
  yield* sql`CREATE INDEX aleph_watch_source ON aleph_input_watch(kind,source,project_id,case_id)`;
  yield* sql`CREATE INDEX aleph_watch_project ON aleph_input_watch(project_id,case_id,slot)`;
  // Only ids that are still present in the exact local library can be
  // recovered. A historical copy with the same filename is never linked.
  yield* sql`INSERT OR IGNORE INTO aleph_shared_materials
    SELECT m.project_id,m.id,f.value->>'id',1,f.value->>'id',f.value
    FROM aleph_workspaces m,json_each(m.method_json,'$.steps') s,json_each(s.value,'$.templates') f`;
  yield* sql`INSERT INTO aleph_input_watch(case_id,project_id,slot,stage,kind,source,version,seen,attachment_id)
    SELECT c.id,c.project_id,'t:'||m.root,min(CAST(s.key AS INTEGER)),'template',m.root,1,1,m.attachment_id
    FROM aleph_cases c,json_each(c.snapshot_json,'$.stages') s,json_each(s.value,'$.templates') f
    JOIN aleph_shared_materials m ON m.project_id=c.project_id AND m.attachment_id=f.value->>'id'
      AND m.method_id=json_extract(s.value,'$.path[#-1].id')
    WHERE c.phase!='cancelled' GROUP BY c.id,m.root`;
  // Backfill only evidence that the earlier release explicitly saved.
  // An old approval must not bless a result edited before this migration.
  // A missing or mismatched native run begins one generation ahead.
  yield* sql`CREATE TEMP TABLE aleph_prior_evidence AS
    WITH reviews AS (
      SELECT c.id,c.project_id,h.value AS review
      FROM aleph_cases c,json_each(c.snapshot_json,'$.history') h WHERE c.phase!='cancelled'
    ), receipts AS (
      SELECT id,project_id,review->>'stage' AS stage,review->>'taskId' AS task_id,
        review->>'runId' AS run_id,coalesce(review->>'original',review->>'result') AS answer,0 AS part
        FROM reviews WHERE review->>'decision' IN ('approved','passed')
      UNION ALL
      SELECT r.id,r.project_id,review->>'stage',f.value->>'taskId',f.value->>'runId',f.value->>'text',1
        FROM reviews r,json_each(r.review,'$.reports') f
      UNION ALL
      SELECT c.id,c.project_id,c.snapshot_json->>'current',f.value->>'taskId',f.value->>'runId',f.value->>'text',1
        FROM aleph_cases c,json_each(c.snapshot_json,'$.reports') f WHERE c.phase!='cancelled'
    )
    SELECT x.id,x.project_id,x.stage,x.task_id,CASE WHEN t.kind='task' AND t.audience='agent'
      AND t.archived_at IS NULL AND t.assignee_worker_id IS NULL AND t.description=w.description
      AND t.output=x.answer AND (lower(trim(t.status))='done' OR
        (x.part=1 AND replace(lower(t.status),' ','')='toverify'))
      AND r.id=x.run_id AND r.agent_id=w.agent_id AND r.status='completed' AND r.completed_at IS NOT NULL
      THEN 1 ELSE 2 END AS version
    FROM receipts x
    LEFT JOIN aleph_case_tasks w ON w.task_id=x.task_id AND w.case_id=x.id
    LEFT JOIN tasks t ON t.id=w.task_id AND t.project_id=x.project_id
    LEFT JOIN task_agent_runs r ON r.id=(
      SELECT id FROM task_agent_runs WHERE task_id=t.id ORDER BY started_at DESC,id ASC LIMIT 1)
    WHERE x.task_id IS NOT NULL AND x.stage IS NOT NULL`;
  yield* sql`INSERT INTO aleph_workspace_receipts(project_id,task_id,version)
    SELECT project_id,task_id,max(version) FROM aleph_prior_evidence GROUP BY project_id,task_id`;
  yield* sql`INSERT OR IGNORE INTO aleph_input_watch(case_id,project_id,slot,stage,kind,source,version,seen)
    SELECT id,project_id,'r:'||stage,stage,'receipt',task_id,1,1 FROM aleph_prior_evidence`;
  // A task receives a bounded range, starting after the last break in
  // receivePrevious. Reconstruct only from issued snapshots, never from a
  // task title, editable metadata or the current library.
  yield* sql`CREATE TABLE aleph_task_scope(
    task_id TEXT PRIMARY KEY REFERENCES aleph_case_tasks(task_id) ON DELETE CASCADE,
    first_stage INTEGER NOT NULL, stage INTEGER NOT NULL
  ) WITHOUT ROWID`;
  yield* sql`INSERT OR IGNORE INTO aleph_task_scope
    WITH issued AS(
      SELECT task_id,id,stage FROM aleph_prior_evidence
      UNION ALL SELECT task_id,id,header_json->>'current' FROM aleph_cases
      UNION ALL SELECT p.value->>'taskId',c.id,c.header_json->>'current'
        FROM aleph_cases c,json_each(c.snapshot_json,'$.parallel') p
    )
    SELECT w.task_id,coalesce(max(CAST(s.key AS INTEGER)),0),i.stage
    FROM issued i JOIN aleph_case_tasks w ON i.task_id=w.task_id AND w.case_id=i.id
      JOIN aleph_cases c ON c.id=w.case_id
      LEFT JOIN json_each(c.snapshot_json,'$.stages') s ON CAST(s.key AS INTEGER)<=i.stage
        AND coalesce(s.value->>'receivePrevious',0)=0
    GROUP BY w.task_id,i.stage`;
  yield* sql`DROP TABLE temp.aleph_prior_evidence`;
  // A dependent case carries its upstream watch set, deduplicated per slot.
  // No recursive query, model call, background fan-out or document payload
  // is needed at dispatch time, even across a long chain of workspaces.
  yield* sql`CREATE VIEW aleph_input_heads AS
    SELECT w.*,
      coalesce(CASE w.kind
        WHEN 'artifact' THEN a.current_version
        WHEN 'case' THEN c.revision
        WHEN 'template' THEN m.version
        WHEN 'receipt' THEN r.version
      END,0) AS actual
    FROM aleph_input_watch w
    LEFT JOIN artifacts a ON w.kind='artifact' AND a.project_id=w.project_id AND a.id=w.source
      AND a.archived_at IS NULL
    LEFT JOIN aleph_cases c ON w.kind='case' AND c.project_id=w.project_id AND c.id=w.source
      AND c.phase='done'
    LEFT JOIN aleph_shared_materials m ON w.kind='template' AND m.project_id=w.project_id
      AND m.root=w.source AND m.attachment_id IS NOT NULL
    LEFT JOIN aleph_workspace_receipts r ON w.kind='receipt' AND r.project_id=w.project_id AND r.task_id=w.source`;
  yield* sql`CREATE VIEW aleph_input_changes AS SELECT * FROM aleph_input_heads WHERE actual!=seen`;
  yield* sql`CREATE TABLE aleph_parked_work (
    task_id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES aleph_cases(id) ON DELETE CASCADE,
    resume INTEGER NOT NULL DEFAULT 0
  )`;
  yield* sql`CREATE INDEX aleph_parked_resume ON aleph_parked_work(case_id) WHERE resume=1`;
  yield* sql`CREATE TABLE aleph_retired_work (
    task_id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES aleph_cases(id) ON DELETE CASCADE
  )`;
  // A template or case file can be assigned more than once. Ordinarily
  // the indexed first stage suffices. Only consult the explicit grant list
  // on an actual change that predates an independent branch.
  yield* sql`CREATE VIEW aleph_task_input_changes AS
    SELECT w.task_id,x.* FROM aleph_case_tasks w
      JOIN aleph_input_changes x ON x.case_id=w.case_id
      LEFT JOIN aleph_task_scope s ON w.task_id=s.task_id
    WHERE s.task_id IS NULL OR x.stage BETWEEN s.first_stage AND s.stage
      OR (x.stage<s.first_stage AND (x.kind!='receipt' OR x.inherited=1) AND EXISTS(
        SELECT 1 FROM aleph_input_watch h JOIN aleph_cases c ON c.id=h.case_id,
          json_each(c.snapshot_json,'$.stages') step
        WHERE h.case_id=x.case_id AND h.slot=x.slot AND h.inherited=0
          AND CAST(step.key AS INTEGER) BETWEEN s.first_stage AND s.stage AND (
            (h.kind='template' AND EXISTS(SELECT 1 FROM json_each(step.value,'$.templates') f
              WHERE f.value->>'id'=h.attachment_id))
            OR (h.kind IN('case','artifact') AND EXISTS(SELECT 1 FROM json_each(step.value,'$.files') f
              WHERE 'f:'||f.value=h.slot))
          )
      ))`;
  yield* sql`CREATE VIEW aleph_unavailable_work AS
    SELECT w.task_id FROM aleph_case_tasks w
    JOIN aleph_cases c ON c.id=w.case_id
    WHERE c.phase IN ('changed','cancelled') OR EXISTS(
      SELECT 1 FROM aleph_task_input_changes p WHERE p.task_id=w.task_id
    ) OR EXISTS(SELECT 1 FROM aleph_retired_work x WHERE x.task_id=w.task_id)
      OR EXISTS(SELECT 1 FROM aleph_input_heads x WHERE x.kind='receipt' AND x.inherited=0
        AND x.source=w.task_id AND x.actual!=x.version)`;
  // Discussion threads may grant just one file, or quote another reply.
  // Never invalidate a conversation merely because it shares a room.
  yield* sql`CREATE TABLE aleph_question_inputs (
    question_id TEXT NOT NULL REFERENCES aleph_questions(id) ON DELETE CASCADE,
    position INTEGER NOT NULL, attachment_id TEXT NOT NULL,
    PRIMARY KEY(question_id,position)
  ) WITHOUT ROWID`;
  yield* sql`INSERT OR IGNORE INTO aleph_question_inputs
    SELECT q.id,f.key,json_extract(f.value,'$.id')
    FROM aleph_questions q JOIN aleph_cases c ON c.id=q.case_id AND c.project_id=q.project_id
    JOIN aleph_respondents w ON w.question_id=q.id,
    json_each(c.snapshot_json,'$.files') f,json_each(w.files_json) granted
    WHERE json_extract(f.value,'$.id')=json_extract(granted.value,'$.id')`;
  // A quoted reply can itself refer to another reply. Track exactly
  // the source task, its attempt and its generation, even without files.
  // Compute transitive scope on demand to avoid duplicating a whole long
  // conversation on every new message.
  yield* sql`CREATE TABLE aleph_quote_sources(
    question_id TEXT PRIMARY KEY REFERENCES aleph_questions(id) ON DELETE CASCADE,
    source_id TEXT NOT NULL, stamp TEXT NOT NULL, run_id TEXT NOT NULL, generation INTEGER NOT NULL
  ) WITHOUT ROWID`;
  yield* sql`INSERT OR IGNORE INTO aleph_workspace_receipts(project_id,task_id)
    SELECT project_id,quote_json->>'taskId' FROM aleph_questions WHERE quote_json IS NOT NULL`;
  yield* sql`INSERT INTO aleph_quote_sources
    SELECT q.id,r.task_id,q.quote_json->>'version',q.quote_json->>'runId',r.version
    FROM aleph_questions q JOIN aleph_workspace_receipts r ON r.task_id=q.quote_json->>'taskId'
    WHERE q.quote_json IS NOT NULL`;
  yield* sql`CREATE TRIGGER aleph_quoted AFTER INSERT ON aleph_questions
    WHEN new.quote_json IS NOT NULL BEGIN
      INSERT OR IGNORE INTO aleph_workspace_receipts(project_id,task_id)
        VALUES(new.project_id,new.quote_json->>'taskId');
      INSERT INTO aleph_quote_sources
        SELECT new.id,task_id,new.quote_json->>'version',new.quote_json->>'runId',version
        FROM aleph_workspace_receipts WHERE task_id=new.quote_json->>'taskId';
    END`;
  yield* sql`CREATE VIEW aleph_stale_questions AS
    SELECT q.id FROM aleph_questions q WHERE EXISTS(
      WITH RECURSIVE chain(id) AS (
        SELECT q.id
        UNION SELECT a.question_id FROM chain p JOIN aleph_quote_sources s ON s.question_id=p.id
          JOIN aleph_respondents a ON a.task_id=s.source_id
          JOIN aleph_questions orig ON orig.id=a.question_id AND orig.project_id=q.project_id
            AND orig.case_id IS q.case_id AND orig.method_id=q.method_id
      )
      SELECT 1 FROM chain p JOIN aleph_question_inputs i ON i.question_id=p.id
        JOIN aleph_cases c ON c.id=q.case_id AND c.project_id=q.project_id
      WHERE json_extract(c.snapshot_json,'$.files['||i.position||'].id') IS NOT i.attachment_id
          OR EXISTS(SELECT 1 FROM aleph_input_changes x WHERE x.case_id=c.id AND x.slot='f:'||i.position)
      UNION ALL
      SELECT 1 FROM chain p JOIN aleph_quote_sources s ON s.question_id=p.id
        LEFT JOIN tasks t ON t.id=s.source_id AND t.project_id=q.project_id
        LEFT JOIN aleph_workspace_receipts r ON r.task_id=s.source_id AND r.project_id=q.project_id
      WHERE t.id IS NULL OR t.archived_at IS NOT NULL OR t.updated_at IS NOT s.stamp OR r.version IS NOT s.generation
        OR NOT EXISTS(SELECT 1 FROM aleph_live_respondents a WHERE a.task_id=s.source_id)
        OR (SELECT x.id FROM task_agent_runs x WHERE x.task_id=s.source_id
          ORDER BY x.started_at DESC,x.id ASC LIMIT 1) IS NOT s.run_id
    )`;
  yield* sql`CREATE VIEW aleph_current_respondents AS
    SELECT a.* FROM aleph_live_respondents a
    WHERE NOT EXISTS(SELECT 1 FROM aleph_stale_questions s WHERE s.id=a.question_id)`;
});
