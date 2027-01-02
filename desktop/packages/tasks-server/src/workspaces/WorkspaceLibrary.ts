import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  TaskError,
  type TaskAgent,
  type TaskAgentId,
  type WorkspaceSave,
  type WorkspaceFile,
  WorkspaceMethod,
  type WorkspaceStart,
  type CaseStage,
  resolveWorkspace,
  canRunWorkspaceStage,
  isPortableWorkspaceText,
} from "@t3tools/tasks-contracts/v1";
import { getProviderAttachmentLimitError } from "@t3tools/contracts/chatAttachment";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type { ProjectStoreV2 } from "../../../../apps/server/src/extensionApi.ts";
import { attachmentIsPendingUpload } from "../../../../apps/server/src/orchestration-v2/AttachmentClaims.ts";
import type { TaskRepositoryShape } from "../persistence/TaskRepository.ts";
import { saveMaterials } from "./WorkspaceMaterials.ts";
import type { makeWorkspaceFiles } from "./WorkspaceFiles.ts";

export const workspaceNow = Effect.map(DateTime.now, DateTime.formatIso);
export const changed = () =>
  new TaskError({
    code: "workspace_changed",
    message: "This workspace, bot or case changed. Review the current version.",
  });
const badFiles = () =>
  new TaskError({
    code: "workspace_files",
    message: "Check the files and which stages should receive them.",
  });
const invalid = () =>
  new TaskError({
    code: "workspace_graph",
    message: "Check nested workspaces. This path is missing, recursive or too large.",
  });
const isTaskError = Schema.is(TaskError);
const encodeMethod = Schema.encodeEffect(Schema.fromJsonString(WorkspaceMethod));
export const workspaceError = (error: unknown) =>
  isTaskError(error)
    ? error
    : new TaskError({
        code: "workspace_unavailable",
        message: "Could not read or update this workspace. Refresh it before trying again.",
      });
const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(WorkspaceMethod));
const templates = (m: WorkspaceMethod) =>
  m.steps.flatMap((step) => (step.kind === "stage" ? step.templates : []));

export function makeWorkspaceLibrary(
  sql: SqlClient.SqlClient,
  repository: TaskRepositoryShape,
  uuid: Effect.Effect<string>,
  files: Effect.Success<typeof makeWorkspaceFiles>,
  projects: Pick<ProjectStoreV2["Service"], "getShell">,
) {
  const methods = Effect.fn("WorkspaceLibrary.methods")(function* (projectId: ProjectId) {
    if (Option.isNone(yield* projects.getShell(projectId))) return yield* changed();
    const rows = yield* sql<{
      value: string;
    }>`SELECT method_json AS value FROM aleph_workspaces WHERE project_id=${projectId} ORDER BY updated_at DESC,id`;
    return yield* Effect.forEach(rows, (row) => decode(row.value));
  });
  const localAgent = Effect.fn("WorkspaceLibrary.localAgent")(function* (
    projectId: ProjectId,
    id: TaskAgentId,
  ) {
    const bot = yield* sql`SELECT 1 FROM bots WHERE agent_id=${id} AND project_id=${projectId}
      AND EXISTS(SELECT 1 FROM json_each(allowed_projects_json) WHERE value=${projectId})`;
    if (!bot.length) return null;
    const agent = yield* repository.getAgentById({ id });
    return Option.isSome(agent) && canRunWorkspaceStage(agent.value, projectId)
      ? agent.value
      : null;
  });
  const validateSpecialists = Effect.fn("WorkspaceLibrary.validateSpecialists")(function* (
    projectId: ProjectId,
    stage: import("@t3tools/tasks-contracts/v1").WorkspaceStage,
    local: Map<TaskAgentId, TaskAgent>,
  ) {
    const ids = new Set([stage.agentId]);
    for (const role of stage.specialists ?? []) {
      if (ids.has(role.agentId)) return yield* changed();
      const bot = local.get(role.agentId) ?? (yield* localAgent(projectId, role.agentId));
      if (!bot || bot.updatedAt !== role.agentUpdatedAt || bot.name !== role.agentName)
        return yield* changed();
      ids.add(role.agentId);
      local.set(role.agentId, bot);
    }
  });
  const persist = Effect.fn("WorkspaceLibrary.persist")(function* (
    { projectId, method, replacements }: WorkspaceSave,
    claimed: readonly WorkspaceFile[],
  ) {
    const all = yield* methods(projectId);
    const previous = all.find((m) => m.id === method.id);
    if ((previous?.version ?? 0) !== method.version) return yield* changed();
    const known = new Map((previous ? templates(previous) : []).map((file) => [file.id, file]));
    let index = 0;
    for (const file of templates(method)) {
      if (!attachmentIsPendingUpload(file) && !known.has(file.id)) return yield* badFiles();
    }
    const saved: WorkspaceMethod = {
      ...method,
      version: method.version + 1,
      steps: method.steps.map((step) =>
        step.kind === "include"
          ? step
          : {
              ...step,
              templates: step.templates.map((file) => known.get(file.id) ?? claimed[index++]!),
            },
      ),
    };
    const uploaded = templates(method).filter(attachmentIsPendingUpload);
    if (
      uploaded.length !== claimed.length ||
      index !== claimed.length ||
      new Set(uploaded.map((f) => f.id)).size !== uploaded.length
    )
      return yield* badFiles();
    const library = [saved, ...all.filter((m) => m.id !== saved.id)];
    // A changed leaf may also blow up an existing parent that includes it many times.
    const parents = new Map<string, string[]>();
    for (const m of library)
      for (const entry of m.steps)
        if (entry.kind === "include") {
          const ids = parents.get(entry.id) ?? [];
          ids.push(m.id);
          parents.set(entry.id, ids);
        }
    const affected = new Set([saved.id]);
    for (const id of affected) {
      if (!resolveWorkspace(library, id).ok) return yield* invalid();
      for (const parent of parents.get(id) ?? []) affected.add(parent);
    }
    const stageBots = new Map<TaskAgentId, TaskAgent>();
    for (const step of saved.steps) {
      if (step.kind === "stage") {
        const bot = stageBots.get(step.agentId) ?? (yield* localAgent(projectId, step.agentId));
        if (!bot) return yield* changed();
        stageBots.set(step.agentId, bot);
        yield* validateSpecialists(projectId, step, stageBots);
        if (step.skill) yield* files.lookupSkill(projectId, bot, step.skill, false);
        if (
          getProviderAttachmentLimitError(step.templates) ||
          new Set(step.templates.map((t) => t.id)).size !== step.templates.length
        )
          return yield* badFiles();
      }
    }
    const at = yield* workspaceNow;
    const rows =
      yield* sql`INSERT INTO aleph_workspaces(project_id,id,version,method_json,updated_at)
       VALUES(${projectId},${saved.id},${saved.version},${yield* encodeMethod(saved)},${at})
       ON CONFLICT(project_id,id) DO UPDATE SET version=excluded.version,method_json=excluded.method_json,
         updated_at=excluded.updated_at WHERE aleph_workspaces.version=${method.version} RETURNING id`;
    if (!rows.length) return yield* changed();
    yield* saveMaterials(
      sql,
      projectId,
      previous,
      saved,
      replacements,
      new Map(uploaded.map((f, i) => [f.id, claimed[i]!])),
    );
  });
  const save = Effect.fn("WorkspaceLibrary.save")(
    function* (input: WorkspaceSave) {
      const pending = templates(input.method).filter(attachmentIsPendingUpload);
      const grant = yield* files.claim("template-" + (yield* uuid), pending);
      yield* sql
        .withTransaction(persist(input, grant.files))
        .pipe(Effect.onError(() => files.release(grant.paths)));
      yield* repository.announceAgentsChanged;
    },
    Effect.mapError(workspaceError),
    Effect.uninterruptible,
  );

  // Called in the same transaction as the lead draft, if any. An import is
  // strictly a new closed tree. It cannot bind an existing method, override
  // a local one, reattach a document or activate a skill.
  const importReviewed = Effect.fn("WorkspaceLibrary.importReviewed")(function* (
    projectId: ProjectId,
    root: WorkspaceMethod,
    portable: NonNullable<WorkspaceSave["portable"]>,
  ) {
    if (Option.isNone(yield* projects.getShell(projectId))) return yield* changed();
    const all = [root, ...portable.nested];
    if (
      all.some((m) => m.version !== 0 || !isPortableWorkspaceText(m.name)) ||
      new Set(all.map((m) => m.id)).size !== all.length
    )
      return yield* invalid();
    const plan = resolveWorkspace(all, root.id);
    if (
      !plan.ok ||
      new Set(plan.stages.flatMap((s) => s.path.map((p) => p.id))).size !== all.length ||
      plan.stages.length !== portable.assignments.length
    )
      return yield* invalid();
    const roster = new Map<TaskAgentId, TaskAgent>();
    for (const [i, stage] of plan.stages.entries()) {
      if (
        !stage.review ||
        !stage.role ||
        stage.templates.length ||
        stage.skill ||
        stage.tools ||
        stage.skills ||
        stage.example ||
        ![stage.role, stage.name, stage.checks, stage.stopWhen].every(isPortableWorkspaceText)
      )
        return yield* invalid();
      const current = portable.assignments[i]!;
      if (stage.agentId !== current.agentId) return yield* changed();
      const bot = roster.get(current.agentId) ?? (yield* localAgent(projectId, current.agentId));
      if (!bot || bot.updatedAt !== current.agentUpdatedAt) return yield* changed();
      roster.set(bot.id, bot);
      if (stage.specialists?.length) return yield* invalid();
    }
    const at = yield* workspaceNow;
    for (const method of all) {
      const rows =
        yield* sql`INSERT INTO aleph_workspaces(project_id,id,version,method_json,updated_at)
       VALUES(${projectId},${method.id},1,${yield* encodeMethod({ ...method, version: 1 })},${at})
       ON CONFLICT DO NOTHING RETURNING id`;
      if (!rows.length) return yield* changed();
    }
  });
  const plan = Effect.fn("WorkspaceLibrary.plan")(function* (
    input: WorkspaceStart,
    sources: readonly WorkspaceFile[],
  ) {
    const library = yield* methods(input.projectId);
    const plan = resolveWorkspace(library, input.methodId);
    if (!plan.ok) return yield* invalid();
    const versions = new Map(input.versions.map((v) => [v.id, v.version]));
    const roster = new Map<TaskAgentId, TaskAgent>();
    const stages: CaseStage[] = [];
    const used = new Set<number>();
    if (input.assignments.length !== plan.stages.length) return yield* changed();
    for (const [index, stage] of plan.stages.entries()) {
      const grant = input.assignments[index]!;
      if (
        stage.path.some((ref) => versions.get(ref.id) !== ref.version) ||
        stage.agentId !== grant.agentId
      )
        return yield* changed();
      const bot = roster.get(grant.agentId) ?? (yield* localAgent(input.projectId, grant.agentId));
      if (!bot || bot.updatedAt !== grant.agentUpdatedAt) return yield* changed();
      if (stage.skill && stage.skill.instanceId !== bot.config.modelSelection.instanceId)
        return yield* changed();
      roster.set(bot.id, bot);
      yield* validateSpecialists(input.projectId, stage, roster);
      if (grant.files.some((f) => !sources[f]) || new Set(grant.files).size !== grant.files.length)
        return yield* badFiles();
      const list = [...stage.templates, ...grant.files.map((i) => sources[i]!)];
      if (
        getProviderAttachmentLimitError(list) ||
        new Set(list.map((f) => f.name)).size !== list.length
      )
        return yield* badFiles();
      for (const i of grant.files) used.add(i);
      stages.push({ ...stage, ...grant, agentName: bot.name });
    }
    if (sources.length !== used.size) return yield* badFiles();
    return stages;
  });
  return { methods, plan, save, localAgent, importReviewed, persist };
}
