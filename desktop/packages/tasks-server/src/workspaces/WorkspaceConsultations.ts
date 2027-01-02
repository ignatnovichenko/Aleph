import { workspaceProof } from "./WorkspaceProof.ts";
import * as Schema from "effect/Schema";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  TaskError,
  type TaskAgentId,
  type ProposeConsultation,
  WorkspaceConsultation,
  type WorkspaceMember,
  type WorkspaceRoom,
} from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { requireLeadTurn, type ActiveLead } from "../bots/LeadInvocation.ts";
import type { TaskRepositoryShape } from "../persistence/TaskRepository.ts";
import {
  workspaceError,
  workspaceNow,
  changed,
  type makeWorkspaceLibrary,
} from "./WorkspaceLibrary.ts";
import { questionAnswers } from "./WorkspaceAnswers.ts";
import type { makeWorkspaceChat } from "./WorkspaceChat.ts";

const encodeConsultation = Schema.encodeEffect(Schema.fromJsonString(WorkspaceConsultation));
type Target = WorkspaceConsultation["recipients"][number];
const noMatch = () =>
  new TaskError({
    message:
      "Review the current workspace and eligible recipients. A direct chat draft must name exactly one other bot.",
  });

// This surface is available only in the appointed lead's own, live, direct
// owner turn. Membership, eligibility and all grants come from server data.
export function makeWorkspaceConsultations(
  sql: SqlClient.SqlClient,
  repo: TaskRepositoryShape,
  library: ReturnType<typeof makeWorkspaceLibrary>,
  chat: Pick<ReturnType<typeof makeWorkspaceChat>, "scope">,
) {
  const describe = Effect.fn("Consultations.describe")(function* (
    lead: ActiveLead,
    agentId: TaskAgentId,
    member: WorkspaceMember | null,
  ) {
    const agent = yield* library.localAgent(lead.projectId, agentId);
    if (!agent) return null;
    return {
      agentId,
      name: agent.name,
      agentUpdatedAt: agent.updatedAt,
      role: member?.role ?? "",
      grantId: member?.grantId ?? null,
      leadRevision: member?.leadRevision ?? null,
    } satisfies Target;
  });
  const room = (lead: ActiveLead, methodId: string): WorkspaceRoom => ({
    projectId: lead.projectId,
    methodId,
    caseId: null,
  });
  const members = Effect.fn("Consultations.members")(
    function* (lead: ActiveLead, methodId: string, offset: number) {
      yield* requireLeadTurn(sql, lead);
      const current = yield* chat.scope(room(lead, methodId));
      const choices = current.members.filter((m) => m.agentId !== lead.agentId);
      const specialists: Array<{ agentId: TaskAgentId; name: string; role: string }> = [];
      for (const member of choices.slice(offset, offset + 50)) {
        const person = yield* describe(lead, member.agentId, member);
        if (person)
          specialists.push({
            agentId: person.agentId,
            name: person.name,
            role: person.role.slice(0, 160),
          });
      }
      return {
        workspace: current.name,
        specialists,
        nextOffset: choices.length > offset + 50 ? offset + 50 : null,
      };
    },
    (effect) => sql.withTransaction(effect),
    Effect.mapError(workspaceError),
  );
  const prepare = Effect.fn("Consultations.prepare")(function* (
    lead: ActiveLead,
    input: ProposeConsultation,
  ) {
    const proposal = yield* sql.withTransaction(
      Effect.gen(function* () {
        const turn = yield* requireLeadTurn(sql, lead);
        const { recipientIds, methodId, question, reason } = input;
        if (
          !turn.request?.trim() ||
          (methodId === null && recipientIds.length !== 1) ||
          new Set(recipientIds).size !== recipientIds.length ||
          recipientIds.includes(lead.agentId)
        )
          return yield* noMatch();
        const current = methodId ? yield* chat.scope(room(lead, methodId)) : null;
        const target = Effect.fn("Consultations.target")(function* (id: TaskAgentId) {
          const member = current?.members.find((m) => m.agentId === id);
          if (current && !member) return yield* noMatch();
          const person = yield* describe(lead, id, member ?? null);
          if (!person) return yield* noMatch();
          return person;
        });
        const recipients = yield* Effect.forEach(recipientIds, target);
        const workspace =
          current && methodId
            ? {
                methodId,
                name: current.name,
                snapshot: current.snapshot,
                lead: yield* target(lead.agentId),
              }
            : null;
        if (workspace && workspace.lead.leadRevision !== lead.revision) return yield* changed();
        const [personal] = workspace
          ? []
          : yield* sql<{ id: ThreadId }>`SELECT thread_id AS id FROM bots
        WHERE agent_id=${recipientIds[0]!} AND project_id=${lead.projectId}`;
        if (!workspace && (!personal || personal.id === lead.threadId)) return yield* noMatch();
        // Replaying the same owner message after a provider restart may have
        // a fresh run id. The draft identity remains stable across both.
        const id =
          "ask-" + workspaceProof([lead.projectId, lead.threadId, turn.messageId]).slice(0, 32);
        const directLead = workspace ? null : yield* describe(lead, lead.agentId, null);
        if (!workspace && !directLead) return yield* changed();
        const draft: WorkspaceConsultation = {
          id,
          createdAt: yield* workspaceNow,
          question,
          reason,
          recipients,
          workspace,
          directThreadId: personal?.id ?? null,
          ...(directLead ? { directLead: { ...directLead, leadRevision: lead.revision } } : {}),
        };
        // One pending proposal per lead, and one proposal (including dismissed or
        // already consumed) per turn across case starts, process designs and Q&A.
        const saved =
          yield* sql`INSERT INTO aleph_workspace_offers(run_id,id,agent_id,thread_id,project_id,lead_revision,offer_json)
        VALUES(${turn.id},${draft.id},${lead.agentId},${lead.threadId},${lead.projectId},${lead.revision},${yield* encodeConsultation(draft)})
        ON CONFLICT DO NOTHING RETURNING id`;
        if (!saved.length)
          return yield* new TaskError({
            message:
              "There is already a draft awaiting review, or this request was handled. Do not retry. Ask the owner to check the chat.",
          });
        return {
          id: draft.id,
          recipients: recipients.map((r) => r.name),
          workspace: workspace?.name ?? null,
          started: false,
          state: "awaiting owner review",
        };
      }),
    );
    yield* repo.announceAgentsChanged;
    return proposal;
  }, Effect.mapError(workspaceError));
  // Never look through case answers, personal chats or unrelated room history.
  // Read only the final synthesis commissioned by this owner from this chat.
  const reply = Effect.fn("Consultations.reply")(
    function* (lead: ActiveLead, offerId: string | null) {
      yield* requireLeadTurn(sql, lead);
      const [row] = yield* sql<{
        id: string;
        questionId: string;
        question: string;
        phase: string;
        valid: number;
      }>`SELECT
      o.id,q.id AS "questionId",q.text AS question,q.phase,
      EXISTS(SELECT 1 FROM aleph_respondents w LEFT JOIN aleph_current_respondents v ON v.task_id=w.task_id
        WHERE w.question_id=q.id AND v.task_id IS NULL)=0 AS valid
      FROM aleph_workspace_offers o JOIN aleph_questions q ON q.id=o.question_id AND q.project_id=o.project_id
      JOIN aleph_respondents a ON a.question_id=q.id AND a.final=1 AND a.agent_id=o.agent_id AND a.lead_revision=o.lead_revision
      WHERE o.project_id=${lead.projectId} AND o.thread_id=${lead.threadId} AND o.agent_id=${lead.agentId}
        AND o.lead_revision=${lead.revision} AND (${offerId} IS NULL OR o.id=${offerId})
      ORDER BY q.seq DESC LIMIT 1`;
      if (!row) return { state: "No approved question found in this lead chat." };
      if (!row.valid)
        return {
          state:
            row.phase === "stopped" ? "stopped" : "Source or access changed. Open the discussion.",
        };
      const answers = (yield* questionAnswers(sql, [row.questionId])).get(row.questionId) ?? [];
      const final = answers.find((a) => a.final);
      const body = final?.state === "answered" ? final.text : null;
      return {
        offerId: row.id,
        question: row.question,
        state: final?.state ?? "unavailable",
        specialists: answers.filter((a) => !a.final).map((a) => ({ name: a.name, state: a.state })),
        summary: body?.slice(0, 8000) ?? null,
        shortened: (body?.length ?? 0) > 8000,
      };
    },
    (effect) => sql.withTransaction(effect),
    Effect.mapError(workspaceError),
  );
  return { members, prepare, reply };
}
