import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  resolveWorkspace,
  type TaskAgentId,
  type WorkspaceAccess,
  type WorkspaceAccessRequest,
} from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type { TaskRepositoryShape } from "../persistence/TaskRepository.ts";
import {
  changed,
  workspaceError,
  workspaceNow,
  type makeWorkspaceLibrary,
} from "./WorkspaceLibrary.ts";

// This permits proposing one method in a bot's own chat and receiving
// explicitly addressed questions. An assignment is never a general grant.
// Editing the bot or any nested method invalidates the old proposal scope.
export function makeWorkspaceAccess(
  sql: SqlClient.SqlClient,
  repository: TaskRepositoryShape,
  uuid: Effect.Effect<string>,
  library: ReturnType<typeof makeWorkspaceLibrary>,
) {
  const list = Effect.fn("WorkspaceAccess.list")(function* (
    projectId: ProjectId,
    bot?: TaskAgentId,
  ) {
    const rows = yield* sql<Omit<WorkspaceAccess, "current"> & { valid: number }>`
      SELECT g.id,g.method_id AS "methodId",g.agent_id AS "agentId",g.granted_at AS "grantedAt",
        (a.id IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM json_each(g.versions_json) x LEFT JOIN aleph_workspaces m
            ON m.project_id=g.project_id AND m.id=json_extract(x.value,'$.id')
          WHERE m.version IS NOT json_extract(x.value,'$.version')
        )) AS valid
      FROM aleph_workspace_access g
      LEFT JOIN bots b ON b.agent_id=g.agent_id AND b.project_id=g.project_id
        AND EXISTS(SELECT 1 FROM json_each(b.allowed_projects_json) WHERE value=b.project_id)
      LEFT JOIN task_agents a ON a.id=b.agent_id AND a.updated_at=g.agent_updated_at
        AND a.enabled=1 AND a.run_on IS NULL AND a.archived_at IS NULL
      WHERE g.project_id=${projectId} AND g.revoked_at IS NULL
        AND (${bot ?? null} IS NULL OR g.agent_id=${bot ?? null})
      ORDER BY g.granted_at,g.id`;
    return rows.map(({ valid, ...entry }): WorkspaceAccess => ({ ...entry, current: valid === 1 }));
  });
  const update = Effect.fn("WorkspaceAccess.update")(function* ({
    projectId,
    methodId,
    command,
  }: WorkspaceAccessRequest) {
    const at = yield* workspaceNow;
    if (command.kind === "revoke") {
      const rows = yield* sql`UPDATE aleph_workspace_access SET revoked_at=${at}
        WHERE id=${command.grantId} AND project_id=${projectId} AND method_id=${methodId}
          AND revoked_at IS NULL RETURNING id`;
      if (!rows.length) return yield* changed();
      return;
    }
    const agent = yield* library.localAgent(projectId, command.agentId);
    if (!agent || agent.updatedAt !== command.agentUpdatedAt) return yield* changed();
    const plan = resolveWorkspace(yield* library.methods(projectId), methodId);
    if (!plan.ok) return yield* changed();
    const releases = new Map<string, number>();
    for (const step of plan.stages)
      for (const path of step.path) releases.set(path.id, path.version);
    if (command.versions.length !== releases.size) return yield* changed();
    for (const item of command.versions) {
      if (releases.get(item.id) !== item.version) return yield* changed();
      releases.delete(item.id);
    }
    const rows = yield* sql`INSERT INTO aleph_workspace_access
      (id,project_id,method_id,agent_id,agent_updated_at,versions_json,granted_at)
      VALUES (${yield* uuid},${projectId},${methodId},${agent.id},${agent.updatedAt},
        ${JSON.stringify(command.versions)},${at}) ON CONFLICT DO NOTHING RETURNING id`;
    if (!rows.length) return yield* changed();
  });
  const handle = Effect.fn("WorkspaceAccess.handle")(
    function* (input: WorkspaceAccessRequest) {
      yield* sql.withTransaction(update(input));
      yield* repository.announceAgentsChanged;
    },
    Effect.mapError(workspaceError),
    Effect.uninterruptible,
  );
  // A grant remembered in a draft cannot be revived by revoking and
  // regranting the same bot. The new decision has a distinct identity.
  const link = Effect.fn("WorkspaceAccess.link")(function* (offerId: string, grantId: string) {
    yield* sql`INSERT INTO aleph_access_offers(offer_id,grant_id) VALUES(${offerId},${grantId})`;
  });
  const requireCurrent = Effect.fn("WorkspaceAccess.requireCurrent")(function* (
    projectId: ProjectId,
    offerId: string,
  ) {
    const [bound] = yield* sql<{
      id: string;
    }>`SELECT grant_id AS id FROM aleph_access_offers WHERE offer_id=${offerId}`;
    if (bound && !(yield* list(projectId)).some((g) => g.id === bound.id && g.current))
      return yield* changed();
  });
  return { list, handle, link, requireCurrent };
}
