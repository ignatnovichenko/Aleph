import { CommandId } from "@t3tools/contracts/baseSchemas";
import {
  type TeamPermit,
  PermitPlan,
  DirectionBrief,
  DirectionRun,
  type DispatchTeam,
  type RevokeTeam,
  type GrantTeam,
  type StartDirection,
  type LeadScope,
  type TeamTicket,
  TaskError,
  teamPhases,
} from "@t3tools/tasks-contracts/v1";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type { TaskRepositoryShape } from "../persistence/TaskRepository.ts";
import { requireLeadTurn, type ActiveLead } from "./LeadInvocation.ts";
import type { makeLeadDirections } from "./LeadDirections.ts";
import type { ThreadManagementService } from "../../../../apps/server/src/extensionApi.ts";

type Access = Pick<ReturnType<typeof makeLeadDirections>, "checkScope" | "checkTeam">;
type Use = DispatchTeam | { lead: ActiveLead; id: string };
type Start = { start: StartDirection; ticket: TeamTicket } | { ticket: TeamTicket };
const readPlan = Schema.decodeUnknownEffect(Schema.fromJsonString(PermitPlan));
const readBrief = Schema.decodeUnknownEffect(Schema.fromJsonString(DirectionBrief));
const readRun = Schema.decodeUnknownEffect(Schema.fromJsonString(DirectionRun));
const now = Effect.map(DateTime.now, DateTime.formatIso);
const denied = () =>
  new TaskError({
    code: "team_unavailable",
    message:
      "No current authorization for this team and request. Review it with the owner. Never start substitute tasks.",
  });
const identify = (lead: ActiveLead): LeadScope => ({
  agentId: lead.agentId,
  projectId: lead.projectId,
  leadRevision: lead.revision,
});
const usePlan = (g: GrantTeam): PermitPlan => ({
  purpose: g.purpose,
  askBefore: g.askBefore,
  team: g.team,
  assignments: g.assignments,
  ...(g.tokenBudget ? { tokenBudget: g.tokenBudget } : {}),
});

export function makeTeamPermits(
  sql: SqlClient.SqlClient,
  repo: TaskRepositoryShape,
  uuid: Effect.Effect<string>,
  guards: Access,
  threads: Pick<ThreadManagementService["Service"], "hasReceipt">,
) {
  const read = Effect.fn("TeamPermits.read")(function* (
    scope: LeadScope,
    key?: string,
    includeInactive = false,
  ) {
    yield* guards.checkScope(scope);
    const at = yield* now;
    const rows = yield* sql<{
      id: string;
      origin: string;
      version: number;
      issuedAt: string;
      until: string;
      plan: string;
      allowance: number;
      used: number;
      lastDirection: string | null;
      status: TeamPermit["status"];
    }>`SELECT p.id,p.origin,p.original_version AS version,p.issued_at AS issuedAt,p.until_at AS until,
       p.plan_json AS plan,p.max_uses AS allowance,p.uses AS used,p.last_direction AS lastDirection,
       CASE WHEN p.revoked_at IS NOT NULL THEN 'revoked'
         WHEN p.uses>=p.max_uses THEN 'spent' WHEN p.until_at<=${at} THEN 'expired'
         WHEN d.id IS NULL OR owner.updated_at IS NOT p.lead_updated_at OR EXISTS(
           SELECT 1 FROM json_each(p.plan_json,'$.assignments') j
           LEFT JOIN task_agents a ON a.id=json_extract(j.value,'$.agentId')
           LEFT JOIN bots b ON b.agent_id=a.id AND b.project_id=p.project_id
           WHERE b.agent_id IS NULL OR a.enabled IS NOT 1 OR a.archived_at IS NOT NULL
             OR a.updated_at IS NOT json_extract(j.value,'$.agentUpdatedAt'))
           THEN 'changed' ELSE 'active' END AS status
       FROM aleph_team_permits p
       LEFT JOIN aleph_directions d ON d.id=p.origin AND d.project_id=p.project_id
         AND d.archived=0 AND d.version=p.original_version AND d.lead_revision=p.lead_revision
       LEFT JOIN task_agents owner ON owner.id=p.agent_id
       WHERE p.project_id=${scope.projectId} AND p.agent_id=${scope.agentId}
         AND p.lead_revision=${scope.leadRevision}
         AND (${key ?? null} IS NULL OR p.id=${key ?? null})
         AND (${includeInactive ? 1 : 0}=1 OR (p.revoked_at IS NULL AND p.uses<p.max_uses AND p.until_at>${at}))
       ORDER BY p.issued_at DESC,p.id`;
    return yield* Effect.forEach(rows, ({ plan, allowance, ...row }) =>
      Effect.gen(function* () {
        return { ...row, limit: allowance, ...(yield* readPlan(plan)) } satisfies TeamPermit;
      }),
    );
  });
  const list = (scope: LeadScope) => read(scope, undefined, true).pipe(Effect.mapError(denied));
  const grant = (g: GrantTeam) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          yield* guards.checkScope(g);
          yield* guards.checkTeam(g, g.team);
          const [source] = yield* sql<{ brief: string; receipt: string | null; leadAt: string }>`
     SELECT d.brief_json AS brief,r.receipt_json AS receipt,a.updated_at AS leadAt
     FROM aleph_directions d JOIN task_agents a ON a.id=${g.agentId}
     LEFT JOIN aleph_team_runs r ON r.direction_id=d.id AND r.version=d.version
     WHERE d.id=${g.origin} AND d.project_id=${g.projectId} AND d.archived=0
       AND d.lead_revision=${g.leadRevision} AND d.version=${g.version}`;
          if (
            !source ||
            !teamPhases(g.team.leadId, g.assignments) ||
            g.assignments.length !== g.team.members.length
          )
            return yield* denied();
          const brief = yield* readBrief(source.brief);
          const run = source.receipt ? yield* readRun(source.receipt) : undefined;
          if (
            !brief.team ||
            brief.team.leadId !== g.team.leadId ||
            brief.team.members.length !== g.team.members.length ||
            (brief.preparation?.conflicts.length && !brief.preparation.resolution) ||
            run?.phase === "stale"
          )
            return yield* denied();
          // Only the named roles and approved dependencies carry over. No preceding
          // client, task IDs, reports, attachments, chat history or permissions.
          const byAgent = new Map(g.assignments.map((a) => [a.agentId, a]));
          const roster = new Set(brief.team.members.map((m) => m.agentId));
          const previous = new Map(run?.assignments.map((a) => [a.agentId, a]));
          for (const member of g.team.members) {
            const next = byAgent.get(member.agentId);
            const original = previous.get(member.agentId);
            if (
              !next ||
              !roster.has(member.agentId) ||
              !!original?.review !== next.review ||
              JSON.stringify(original?.after ?? []) !== JSON.stringify(next.after)
            )
              return yield* denied();
            const agent = yield* repo.getAgentById({ id: member.agentId });
            if (
              agent._tag === "None" ||
              agent.value.updatedAt !== next.agentUpdatedAt ||
              agent.value.runOn !== null ||
              agent.value.config.runtimeMode !== "approval-required"
            )
              return yield* denied();
          }
          const at = yield* now;
          const until = new Date(Date.parse(at) + 86400000 * g.days).toISOString();
          const plan = JSON.stringify(usePlan(g));
          const already =
            yield* sql`SELECT 1 FROM aleph_team_permits WHERE id=${g.id} AND project_id=${g.projectId}
       AND agent_id=${g.agentId} AND origin=${g.origin} AND lead_revision=${g.leadRevision}
       AND plan_json=${plan} AND revoked_at IS NULL`;
          if (already.length) return true;
          yield* sql`UPDATE aleph_team_permits SET revoked_at=${at} WHERE origin=${g.origin} AND revoked_at IS NULL
      AND lead_revision=${g.leadRevision} AND project_id=${g.projectId} AND agent_id=${g.agentId}`;
          yield* sql`INSERT INTO aleph_team_permits
     (id,project_id,agent_id,lead_revision,lead_updated_at,origin,original_version,plan_json,issued_at,until_at,max_uses)
     VALUES(${g.id},${g.projectId},${g.agentId},${g.leadRevision},${source.leadAt},${g.origin},${g.version},${plan},${at},${until},${g.limit})`;
          return true;
        }),
      )
      .pipe(
        Effect.mapError(denied),
        Effect.tap(() => repo.announceAgentsChanged),
      );
  const revoke = (input: RevokeTeam) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          yield* guards.checkScope(input);
          const rows =
            yield* sql`UPDATE aleph_team_permits SET revoked_at=coalesce(revoked_at,${yield* now})
     WHERE id=${input.id} AND agent_id=${input.agentId} AND project_id=${input.projectId}
       AND lead_revision=${input.leadRevision} RETURNING id`;
          if (!rows.length) return yield* denied();
          return true;
        }),
      )
      .pipe(
        Effect.mapError(denied),
        Effect.tap(() => repo.announceAgentsChanged),
      );
  const options = (lead: ActiveLead, teamName?: string) =>
    Effect.gen(function* () {
      yield* requireLeadTurn(sql, lead);
      const permits = yield* read(identify(lead));
      return permits
        .filter(
          (g) => g.status === "active" && (teamName === undefined || g.team.name === teamName),
        )
        .map((g) => ({
          id: g.id,
          name: g.team.name,
          useFor: g.purpose,
          askBefore: g.askBefore,
          remaining: g.limit - g.used,
          until: g.until,
          roles: g.team.members.map((m) => m.role),
          tokenBudget: g.tokenBudget,
        }));
    }).pipe(Effect.mapError(denied));
  // Called inside the same repository transaction as TeamRuns.prepare().
  // Spending the permit, recording the receipt and issuing all initial tasks
  // either commit together or leave the request untouched.
  const consume = Effect.fn("TeamPermits.consume")(function* (input: Use) {
    const scope = "lead" in input ? identify(input.lead) : input;
    const [g] = yield* read(scope, input.id, true);
    if (!g) return yield* denied();
    let request: string;
    let key: string;
    if ("lead" in input) {
      const msg = yield* requireLeadTurn(sql, input.lead);
      const [message] = yield* sql<{ stamp: string; attachments: number }>`
       SELECT json_extract(payload_json,'$.createdAt') AS stamp,
         coalesce(json_array_length(payload_json,'$.attachments'),0) AS attachments
       FROM orchestration_v2_projection_messages WHERE message_id=${msg.messageId}
         AND thread_id=${input.lead.threadId} AND run_id=${msg.id} AND role='user'`;
      if (
        !message ||
        message.attachments ||
        !message.stamp ||
        message.stamp <= g.issuedAt ||
        (yield* threads.hasReceipt(CommandId.make("desktop:" + msg.messageId)))
      )
        return yield* denied();
      key = JSON.stringify(["owner", input.lead.threadId, msg.messageId]);
      request = msg.request.trim();
    } else {
      key = JSON.stringify(["manual", input.projectId, input.agentId, input.requestId]);
      request = input.request.trim();
    }
    if (!request || request.length > 1800 || request.startsWith("/")) return yield* denied();
    const [existing] = yield* sql<{ id: string; permit: string; request: string }>`
     SELECT x.direction_id AS id,x.permit_id AS permit,json_extract(d.brief_json,'$.outcome') AS request
     FROM aleph_team_dispatches x JOIN aleph_directions d ON d.id=x.direction_id
     WHERE x.request_key=${key} AND d.project_id=${scope.projectId}`;
    const receipt = (id: string, used: number): TeamTicket => ({
      direction: id,
      team: g.team.name,
      remaining: Math.max(g.limit - used, 0),
    });
    if (existing) {
      if (existing.permit !== g.id || existing.request !== request) return yield* denied();
      return { ticket: receipt(existing.id, g.used) } satisfies Start;
    }
    if (g.status !== "active") return yield* denied();
    const at = yield* now;
    // One owner message cannot be silently turned into a second team proposal.
    if ("lead" in input) {
      const turn = yield* requireLeadTurn(sql, input.lead);
      if (key !== JSON.stringify(["owner", input.lead.threadId, turn.messageId]))
        return yield* denied();
      const dup = yield* sql`SELECT 1 FROM aleph_directions WHERE project_id=${scope.projectId}
       AND json_extract(brief_json,'$.preparation.messageId')=${turn.messageId} LIMIT 1`;
      if (dup.length) return yield* denied();
    }
    const id = yield* uuid;
    const updated = yield* sql`UPDATE aleph_team_permits SET uses=uses+1,last_direction=${id}
     WHERE id=${g.id} AND revoked_at IS NULL AND uses=${g.used} AND uses<max_uses AND until_at>${at} RETURNING id`;
    if (updated.length !== 1) return yield* denied();
    const brief: DirectionBrief = {
      goal: request.replace(/\s+/g, " ").slice(0, 125).trim(),
      outcome: request,
      askBefore: g.askBefore,
      tasks: [],
      team: g.team,
      ...(g.tokenBudget ? { tokenBudget: g.tokenBudget } : {}),
    };
    yield* sql`INSERT INTO aleph_directions(id,project_id,version,lead_revision,brief_json,updated_at)
       VALUES(${id},${scope.projectId},1,${scope.leadRevision},${JSON.stringify(brief)},${at})`;
    yield* sql`INSERT INTO aleph_team_dispatches(request_key,permit_id,direction_id,started_at)
        VALUES(${key},${g.id},${id},${at})`;
    const roles = new Map(g.team.members.map((m) => [m.agentId, m.role]));
    const start: StartDirection = {
      id,
      expectedVersion: 1,
      projectId: scope.projectId,
      agentId: scope.agentId,
      leadRevision: scope.leadRevision,
      assignments: g.assignments.map((a) => ({
        ...a,
        sourceIds: [],
        instruction: roles.get(a.agentId)!,
      })),
    };
    return { ticket: receipt(id, g.used + 1), start } satisfies Start;
  });
  return { grant, revoke, list, options, consume };
}
