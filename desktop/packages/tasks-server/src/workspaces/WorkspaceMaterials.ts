import * as Schema from "effect/Schema";
import { encodeKeys } from "../persistence/AlephFields.ts";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  TaskError,
  type WorkspaceSave,
  type WorkspaceCase,
  WorkspaceFile,
  type WorkspaceMethod,
  type TaskId,
} from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

const encodeFile = Schema.encodeEffect(Schema.fromJsonString(WorkspaceFile));
const encodeSlots = Schema.encodeEffect(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({ attachment: Schema.String, method: Schema.String, stage: Schema.Int }),
    ),
  ),
);
export const inputChanged = () =>
  new TaskError({
    code: "workspace_inputs_changed",
    message: "A source changed. Review the inputs for this case.",
  });
export const inputBusy = () =>
  new TaskError({
    code: "workspace_inputs_busy",
    message: "Wait for the current agent or resolve the pending operation before restarting.",
  });

const templates = (m: WorkspaceMethod) =>
  m.steps.flatMap((step) => (step.kind === "stage" ? step.templates : []));

// A replacement must be explicitly paired with a file in the same library
// entry. Name, ordinal position and agent are never used as identity.
export const saveMaterials = Effect.fn("WorkspaceMaterials.save")(function* (
  sql: SqlClient.SqlClient,
  projectId: ProjectId,
  previous: WorkspaceMethod | undefined,
  saved: WorkspaceMethod,
  replacements: WorkspaceSave["replacements"],
  claims: ReadonlyMap<string, WorkspaceFile>,
) {
  const before = new Set((previous ? templates(previous) : []).map((file) => file.id));
  const after = new Map(templates(saved).map((f) => [f.id, f]));
  const paired = new Map<string, WorkspaceFile>();
  const used = new Set<string>();
  for (const pair of replacements ?? []) {
    const next = claims.get(pair.upload);
    if (
      !next ||
      !before.has(pair.previous) ||
      after.has(pair.previous) ||
      !after.has(next.id) ||
      paired.has(pair.previous) ||
      used.has(next.id)
    )
      return yield* inputChanged();
    paired.set(pair.previous, next);
    used.add(next.id);
  }
  for (const id of before) {
    if (after.has(id)) continue;
    const next = paired.get(id);
    const rows = yield* sql`UPDATE aleph_shared_materials SET version=version+1,
      attachment_id=${next?.id ?? null},file_json=${next ? yield* encodeFile(next) : null}
      WHERE project_id=${projectId} AND method_id=${saved.id} AND attachment_id=${id} RETURNING root`;
    if (rows.length !== 1) return yield* inputChanged();
  }
  for (const file of after.values()) {
    if (before.has(file.id) || used.has(file.id)) continue;
    yield* sql`INSERT INTO aleph_shared_materials(project_id,method_id,root,version,attachment_id,file_json)
      VALUES(${projectId},${saved.id},${file.id},1,${file.id},${yield* encodeFile(file)})`;
  }
});

// One indexed insert, including a leaf imported more than once.
export const bindMaterials = Effect.fn("WorkspaceMaterials.bind")(function* (
  sql: SqlClient.SqlClient,
  projectId: ProjectId,
  record: WorkspaceCase,
) {
  const slots = new Map<string, { attachment: string; method: string; stage: number }>();
  for (const [i, stage] of record.stages.entries())
    for (const file of stage.templates)
      if (!slots.has(file.id))
        slots.set(file.id, { attachment: file.id, method: stage.path.at(-1)!.id, stage: i });
  if (!slots.size) return;
  const rows = yield* sql`INSERT INTO aleph_input_watch(
    case_id,project_id,slot,stage,kind,source,version,seen,attachment_id)
    SELECT ${record.id},m.project_id,'t:'||m.root,json_extract(s.value,'$.stage'),
      'template',m.root,m.version,m.version,m.attachment_id
    FROM json_each(${yield* encodeSlots([...slots.values()])}) s JOIN aleph_shared_materials m
      ON m.project_id=${projectId} AND m.attachment_id=json_extract(s.value,'$.attachment')
      AND m.method_id=json_extract(s.value,'$.method') RETURNING slot`;
  if (rows.length !== slots.size) return yield* inputChanged();
});

export const bindReceipts = Effect.fn("WorkspaceMaterials.receipts")(function* (
  sql: SqlClient.SqlClient,
  projectId: ProjectId,
  record: WorkspaceCase,
  tasks: readonly TaskId[],
) {
  if (!tasks.length) return;
  const ids = yield* encodeKeys(tasks);
  yield* sql`INSERT OR IGNORE INTO aleph_workspace_receipts(project_id,task_id)
    SELECT ${projectId},w.task_id FROM aleph_case_tasks w
    WHERE w.case_id=${record.id} AND w.task_id IN (SELECT value FROM json_each(${ids}))`;
  const rows = yield* sql`INSERT INTO aleph_input_watch(
    case_id,project_id,slot,stage,kind,source,version,seen)
    SELECT ${record.id},r.project_id,${"r:" + record.current},${record.current},
      'receipt',r.task_id,r.version,r.version
    FROM aleph_workspace_receipts r WHERE r.project_id=${projectId}
      AND r.task_id IN (SELECT value FROM json_each(${ids})) RETURNING source`;
  if (rows.length !== tasks.length) return yield* inputChanged();
});

export const firstChangedInput = (sql: SqlClient.SqlClient, id: string) =>
  sql<{ first: number }>`SELECT stage AS first FROM aleph_input_changes WHERE case_id=${id}
    ORDER BY stage LIMIT 1`.pipe(Effect.map((rows) => rows[0]?.first ?? Infinity));

export const requireCurrentInputs = Effect.fn("WorkspaceMaterials.requireCurrent")(function* (
  sql: SqlClient.SqlClient,
  record: Pick<WorkspaceCase, "id" | "current">,
  through = record.current,
) {
  const first = yield* firstChangedInput(sql, record.id);
  if (Number.isFinite(first) && first <= through) return yield* inputChanged();
});
