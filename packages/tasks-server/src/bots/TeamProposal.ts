import { createHash } from "node:crypto";
import {
  TaskError,
  canReceiveTeamTask,
  captureDirectionTask,
  teamPhases,
  type TaskAgentId,
  type TaskId,
  type ProposeTeam,
  type DirectionBrief,
  type TaskAgent,
} from "@t3tools/tasks-contracts/v1";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type { TaskRepositoryShape } from "../persistence/TaskRepository.ts";
import { requireLeadTurn, type ActiveLead } from "./LeadInvocation.ts";
import type { makeLeadDirections } from "./LeadDirections.ts";

const problem = (message: string) => new TaskError({ code: "team_proposal", message });
const scope = (lead: ActiveLead) => ({
  projectId: lead.projectId,
  agentId: lead.agentId,
  leadRevision: lead.revision,
});
const hasSource = (input: ProposeTeam) => new Set(input.assignments.flatMap((a) => a.sourceIds));

function structure(input: ProposeTeam) {
  const workers = input.assignments.filter((a) => a.agentId !== input.leadId);
  const review = workers.some((w) => w.review && w.after.length);
  if (!teamPhases(input.leadId, input.assignments))
    return "Choose distinct team members, one named coordinator and valid dependencies. Only specialists can depend on other specialists.";
  if (input.method === "single" && workers.length)
    return "A single assignment needs only one specialist as coordinator.";
  if (input.method === "check" && !review)
    return "Select a separate verifier after the author, then the coordinator.";
  if (input.method === "compare" && workers.filter((w) => !w.after.length).length < 2)
    return "A comparison needs two independent specialists before consolidation.";
  if (input.method === "parallel" && workers.filter((w) => !w.after.length).length < 2)
    return "Choose at least two parallel specialists, or use sequence or single.";
  if (input.method === "sequence" && !workers.length)
    return "Choose at least one specialist before consolidation.";
  for (const a of input.assignments) {
    if (new Set(a.sourceIds).size !== a.sourceIds.length)
      return "Include each source at most once in an assignment.";
  }
  return null;
}

export function makeTeamProposal(
  sql: SqlClient.SqlClient,
  repo: TaskRepositoryShape,
  guards: Pick<ReturnType<typeof makeLeadDirections>, "checkTasks" | "checkTeam">,
) {
  // Paginate the available roster. Return identities, roles and declared
  // capabilities, never system prompts, credentials, tool configuration or chats.
  const roster = Effect.fn("TeamProposal.roster")(function* (lead: ActiveLead, offset: number) {
    yield* requireLeadTurn(sql, lead);
    const rows = yield* sql<{
      id: TaskAgentId;
    }>`SELECT b.agent_id AS id FROM bots b JOIN task_agents a ON a.id=b.agent_id
      WHERE b.project_id=${lead.projectId} AND a.enabled=1 AND a.archived_at IS NULL AND a.id<>${lead.agentId}
        AND EXISTS(SELECT 1 FROM json_each(b.allowed_projects_json) WHERE value=b.project_id)
      ORDER BY a.name,b.agent_id LIMIT 41 OFFSET ${offset}`;
    const eligible: TaskAgent[] = [];
    for (const { id } of rows.slice(0, 40)) {
      const bot = yield* repo.getAgentById({ id });
      if (bot._tag === "Some" && canReceiveTeamTask(bot.value, lead.projectId))
        eligible.push(bot.value);
    }
    return {
      specialists: eligible.map((a) => ({
        agentId: a.id,
        name: a.name,
        role: a.config.role.slice(0, 280),
        model: a.config.modelSelection.model,
        remote: a.runOn !== null,
      })),
      next: rows.length > 40 ? offset + 40 : null,
    };
  });
  const prepare = (lead: ActiveLead, input: ProposeTeam) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          const turn = yield* requireLeadTurn(sql, lead);
          if (!turn.request?.trim() || turn.request.length > 32000)
            return yield* problem(
              "Choose a direct, concise written or transcribed request before preparing team work.",
            );
          const invalid = structure(input);
          if (invalid) return yield* problem(invalid);
          const id =
            "proposed-" +
            createHash("sha256")
              .update(JSON.stringify([lead.projectId, lead.threadId, turn.messageId]))
              .digest("hex");
          const team = {
            name: input.teamName,
            leadId: input.leadId,
            members: input.assignments.map(({ agentId, role }) => ({ agentId, role })),
          };
          yield* guards.checkTeam(scope(lead), team);
          const ids: TaskId[] = [...hasSource(input)];
          const refs: DirectionBrief["tasks"][number][] = [];
          for (let i = 0; i < ids.length; i += 400) {
            const page = yield* repo.items({ ids: ids.slice(i, i + 400), omitText: true });
            refs.push(...page.tasks.map(captureDirectionTask));
          }
          if (refs.length !== ids.length)
            return yield* problem("A requested source is not available in this project.");
          const brief: DirectionBrief = {
            goal: input.goal,
            outcome: input.outcome,
            askBefore: input.askBefore,
            team,
            tasks: refs,
            preparation: {
              messageId: turn.messageId,
              request: turn.request.trim(),
              revision: lead.revision,
              method: input.method,
              rationale: input.rationale,
              assumptions: input.assumptions,
              conflicts: input.conflicts,
              assignments: input.assignments,
            },
          };
          yield* guards.checkTasks(lead.projectId, brief);
          const at = DateTime.formatIso(yield* DateTime.now);
          // No lead_revision until the owner actually accepts. The brief cannot
          // enter any agent's context and no task or run is created by this tool.
          const rows =
            yield* sql`INSERT INTO aleph_directions(id,project_id,version,lead_revision,brief_json,updated_at)
      VALUES (${id},${lead.projectId},1,NULL,${JSON.stringify(brief)},${at})
      ON CONFLICT(id) DO NOTHING RETURNING id`;
          if (!rows.length)
            return yield* problem(
              "The original proposal already exists for this message. Do not retry or create work by another route.",
            );
          return {
            id,
            status: "awaiting_owner",
            started: false,
            needsReview: input.conflicts.length > 0,
          };
        }),
      )
      .pipe(Effect.tap(() => repo.announceAgentsChanged));
  return { roster, prepare };
}
