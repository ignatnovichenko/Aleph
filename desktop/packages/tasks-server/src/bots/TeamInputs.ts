import { encodeKeys } from "../persistence/AlephFields.ts";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { IsoDateTime } from "@t3tools/contracts/baseSchemas";
import type { DirectionReplacement, LeadDirection, TaskId } from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { workspaceProof } from "../workspaces/WorkspaceProof.ts";

type Hold = NonNullable<LeadDirection["inputHold"]>;
type Cause = {
  root: TaskId;
  project: string;
  task: string;
  room: string | null;
  kind: string;
  source: string;
  actual: number | string | null;
  permanent: number;
};

// Walk only the requested tasks, following real grants and handoffs. UNION
// bounds fan-in by unique (root, task) pairs and terminates on repeated ids.
// Root ids are already part of the caller's own scope. No other task ids,
// prompts, file names or outputs leave this module.
export const teamInputHolds = Effect.fn("TeamInputs.holds")(function* (
  sql: SqlClient.SqlClient,
  project: ProjectId | null,
  ids: readonly string[],
) {
  const found = new Map<TaskId, Cause[]>();
  const roots = [
    ...new Set(ids.filter((id) => id.startsWith("aleph-case:") || id.startsWith("aleph-work:"))),
  ];
  if (!roots.length) return found;
  const rows = yield* sql<Cause>`
  WITH RECURSIVE tree(root,project,id) AS (
    SELECT t.id,t.project_id,t.id FROM json_each(${yield* encodeKeys(roots)}) i
      JOIN tasks t ON t.id=i.value WHERE (${project} IS NULL OR t.project_id=${project})
    UNION
    SELECT t.root,t.project,e.source_id FROM tree t JOIN aleph_team_inputs e
      ON t.id=e.task_id AND t.project=e.project_id
      WHERE e.source_id LIKE 'aleph-case:%' OR e.source_id LIKE 'aleph-work:%'
  )
  SELECT n.root,n.project,n.id AS task,c.id AS room,
    'case' AS kind,c.id AS source,c.revision AS actual,1 AS permanent
    FROM tree n JOIN aleph_case_tasks w ON w.task_id=n.id
      JOIN aleph_cases c ON c.id=w.case_id AND c.project_id=n.project
    WHERE c.phase IN ('changed','cancelled') OR EXISTS(
      SELECT 1 FROM aleph_retired_work x WHERE x.task_id=n.id)
      OR EXISTS(SELECT 1 FROM aleph_input_heads x WHERE x.kind='receipt' AND x.inherited=0
        AND x.source=n.id AND x.actual!=x.version)
  UNION ALL
  SELECT n.root,n.project,n.id,x.case_id,x.kind,x.source,x.actual,0
    FROM tree n JOIN aleph_task_input_changes x ON x.task_id=n.id AND x.project_id=n.project
  UNION ALL
  SELECT n.root,n.project,n.id,q.case_id,'discussion',q.id,coalesce(c.revision,q.seq),1
    FROM tree n JOIN aleph_respondents a ON a.task_id=n.id
      JOIN aleph_questions q ON q.id=a.question_id AND q.project_id=n.project
      LEFT JOIN aleph_cases c ON c.id=q.case_id AND c.project_id=n.project
    WHERE NOT EXISTS(SELECT 1 FROM aleph_current_respondents x WHERE x.task_id=n.id)
  UNION ALL
  SELECT n.root,n.project,n.id,NULL,'task',e.source_id,r.version,1
    FROM tree n JOIN aleph_team_inputs e ON n.id=e.task_id AND n.project=e.project_id
      LEFT JOIN tasks t ON t.id=e.source_id AND t.project_id=n.project
      LEFT JOIN aleph_workspace_receipts r ON r.task_id=e.source_id AND r.project_id=n.project
    WHERE t.id IS NULL OR t.archived_at IS NOT NULL OR t.kind!='task' OR t.audience!='agent'
      OR t.updated_at IS NOT e.version OR r.version IS NOT e.generation
      OR (e.received=0 AND t.assignee_worker_id IS NOT e.run_id)
      OR (e.received=1 AND (t.assignee_worker_id IS NOT NULL OR length(trim(coalesce(t.output,'')))=0
        OR lower(trim(t.status)) NOT IN ('done','to verify') OR
        (SELECT x.id FROM task_agent_runs x WHERE x.task_id=t.id ORDER BY x.started_at DESC,x.id DESC LIMIT 1) IS NOT e.run_id))
    ORDER BY 1,3,5,6,7`;
  for (const row of rows) {
    const group = found.get(row.root) ?? [];
    group.push(row);
    found.set(row.root, group);
  }
  return found;
});

// Match an old approved task to the latest *approved* result of the same
// case and stage. Never swap in a draft, a specialist report, or the raw
// task when the owner actually approved a different edited text.
export const replacementOptions = Effect.fn("TeamInputs.replacements")(function* (
  sql: SqlClient.SqlClient,
  project: ProjectId,
  ids: readonly TaskId[],
) {
  const result = new Map<TaskId, DirectionReplacement>();
  if (!ids.length) return result;
  const rows = yield* sql<{
    previous: TaskId;
    next: TaskId;
    room: string;
    revision: number;
    stage: number;
    label: string;
    stamp: IsoDateTime;
  }>`WITH past AS (
    SELECT r.task_id,c.id,c.revision,c.snapshot_json AS data,old.value->>'stage' AS stage
    FROM json_each(${yield* encodeKeys(ids)}) affected
      JOIN aleph_retired_work r ON r.task_id=affected.value
      JOIN aleph_cases c ON c.id=r.case_id AND c.project_id=${project},
      json_each(c.snapshot_json,'$.inputHistory') h,json_each(h.value,'$.retired') old
    WHERE c.phase='done' AND old.value->>'taskId'=r.task_id AND old.value->>'decision' IN ('approved','passed')
      AND NOT EXISTS(SELECT 1 FROM aleph_input_changes x WHERE x.case_id=c.id)
  )
  SELECT p.task_id AS previous,t.id AS next,p.id AS room,p.revision,p.stage,t.updated_at AS stamp,
    json_extract(p.data,'$.stages['||p.stage||'].name') AS label
  FROM past p, json_each(p.data,'$.history') a
    JOIN aleph_case_tasks w ON w.task_id=a.value->>'taskId' AND w.case_id=p.id
    JOIN tasks t ON t.id=w.task_id AND t.project_id=${project}
    JOIN task_agent_runs x ON x.id=a.value->>'runId' AND x.task_id=t.id AND x.agent_id=w.agent_id
  WHERE a.value->>'stage'=p.stage AND a.value->>'decision' IN ('approved','passed')
    AND t.output=a.value->>'result' AND t.kind='task' AND t.audience='agent'
    AND t.archived_at IS NULL AND t.assignee_worker_id IS NULL AND lower(trim(t.status))='done'
    AND t.description=w.description AND x.status='completed' AND x.completed_at IS NOT NULL AND x.remote_stop IS NULL
    AND x.id=(SELECT l.id FROM task_agent_runs l WHERE l.task_id=t.id ORDER BY l.started_at DESC,l.id DESC LIMIT 1)`;
  for (const row of rows)
    result.set(row.previous, {
      previous: row.previous,
      caseId: row.room,
      revision: row.revision,
      step: row.stage,
      label: row.label,
      source: {
        id: row.next,
        updatedAt: row.stamp,
        runId: null,
        runStatus: "completed",
        stopId: null,
      },
    });
  return result;
});

const directionTasks = (item: LeadDirection) => [
  ...item.brief.tasks.map((t) => t.id),
  ...(item.run?.assignments.flatMap((a) => (a.taskId ? [a.taskId] : [])) ?? []),
];

export const projectTeamHolds = Effect.fn("TeamInputs.project")(function* (
  sql: SqlClient.SqlClient,
  project: ProjectId,
  items: readonly LeadDirection[],
) {
  const holds = yield* teamInputHolds(
    sql,
    project,
    items.filter((x) => x.assigned).flatMap(directionTasks),
  );
  if (!holds.size) return items;
  const options = yield* replacementOptions(sql, project, [
    ...new Set(
      items.flatMap((item) =>
        item.assigned && item.run?.accepted
          ? item.brief.tasks.flatMap((t) => (holds.has(t.id) ? [t.id] : []))
          : [],
      ),
    ),
  ]);
  return items.map((item) => {
    if (!item.assigned) return item;
    const tasks = [...new Set(directionTasks(item).filter((task) => holds.has(task)))];
    if (!tasks.length) return item;
    const reasons = tasks.flatMap((id) => holds.get(id) ?? []);
    const replacements = item.run?.accepted
      ? item.brief.tasks.flatMap((t) => options.get(t.id) ?? [])
      : [];
    const inputHold: Hold = {
      ...(replacements.length ? { replacements } : {}),
      tasks,
      reason: reasons.some((r) => r.permanent) ? "changed" : "review",
      cases: [...new Set(reasons.flatMap((r) => (r.room ? [r.room] : [])))],
      causes: [
        ...new Set(reasons.map((r) => workspaceProof([project, r.kind, r.source, r.actual]))),
      ],
      token: workspaceProof([reasons, replacements]),
    };
    return { ...item, inputHold };
  });
});
