import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import { requireLeadTurn, requireWorkspaceTurn, type ActiveLead } from "../bots/LeadInvocation.ts";
import type { makeWorkspaceAccess } from "./WorkspaceAccess.ts";
import {
  WorkspaceProposal,
  TaskError,
  isPortableWorkspaceText,
  resolveWorkspace,
  type WorkspaceDesign,
  type LeadMandate,
  type WorkspaceSave,
  type WorkspaceOfferInput,
  type WorkspaceStart,
} from "@t3tools/tasks-contracts/v1";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type { TaskRepositoryShape } from "../persistence/TaskRepository.ts";
import {
  changed,
  workspaceError,
  workspaceNow,
  type makeWorkspaceLibrary,
} from "./WorkspaceLibrary.ts";

const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(WorkspaceProposal));
const encodeOffer = Schema.encodeEffect(Schema.fromJsonString(WorkspaceProposal));
const json = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
type Lead = ActiveLead & { readonly specialist?: boolean };

// A model may suggest a method, never launch it. Revalidate the live caller,
// not an agent, project or chat id supplied by a tool argument.
export function makeWorkspaceOffers(
  sql: SqlClient.SqlClient,
  repo: TaskRepositoryShape,
  uuid: Effect.Effect<string>,
  library: ReturnType<typeof makeWorkspaceLibrary>,
  access: ReturnType<typeof makeWorkspaceAccess>,
) {
  const requireTurn = (lead: Lead) =>
    Effect.map(
      lead.specialist ? requireWorkspaceTurn(sql, lead) : requireLeadTurn(sql, lead),
      (turn) => turn.id,
    );
  const catalog = Effect.fn("WorkspaceOffers.catalog")(
    function* (lead: Lead, offset: number) {
      yield* requireTurn(lead);
      const visible = lead.specialist
        ? (yield* access.list(lead.projectId, lead.agentId))
            .filter((g) => g.current)
            .map((g) => g.methodId)
        : null;
      const methods = yield* sql<{ id: string; name: string; version: number }>`SELECT id,version,
    json_extract(method_json,'$.name') AS name FROM aleph_workspaces WHERE project_id=${lead.projectId}
    ${visible ? sql`AND id IN (SELECT value FROM json_each(${json(visible)}))` : sql``}
    ORDER BY updated_at DESC,id LIMIT 31 OFFSET ${offset}`;
      const cases =
        offset === 0 && !lead.specialist
          ? yield* sql<{
              phase: string;
              name: string;
              stage: number;
              total: number;
            }>`SELECT c.phase,
    json_extract(c.header_json,'$.name') AS name, json_extract(c.header_json,'$.current')+1 AS stage,
    json_extract(c.header_json,'$.count') AS total FROM aleph_workspace_offers o
    JOIN aleph_cases c ON c.id=o.case_id AND c.project_id=o.project_id
    WHERE o.project_id=${lead.projectId} AND o.agent_id=${lead.agentId} AND o.thread_id=${lead.threadId}
    AND o.lead_revision=${lead.revision} ORDER BY c.phase='review' DESC,c.updated_at DESC LIMIT 10`
          : [];
      return {
        methods: methods.slice(0, 30),
        nextOffset: methods.length > 30 ? offset + 30 : null,
        recentCases: cases,
      };
    },
    (effect) => sql.withTransaction(effect),
    Effect.mapError(workspaceError),
  );
  const prepare = Effect.fn("WorkspaceOffers.prepare")(function* (
    lead: Lead,
    input:
      | { methodId: string; version: number; name: string; brief: string }
      | { design: WorkspaceDesign }
      | { mandate: LeadMandate },
  ) {
    const prepared = yield* sql.withTransaction(
      Effect.gen(function* () {
        const runId = yield* requireTurn(lead);
        const grant =
          lead.specialist && "methodId" in input
            ? (yield* access.list(lead.projectId, lead.agentId)).find(
                (g) => g.current && g.methodId === input.methodId,
              )
            : null;
        if (lead.specialist && !grant) return yield* changed();
        const [prior] = yield* sql<{
          id: string;
          value: string | null;
        }>`SELECT id,offer_json AS value FROM aleph_workspace_offers WHERE run_id=${runId}`;
        if (prior) {
          if (!prior.value) return yield* changed();
          yield* access.requireCurrent(lead.projectId, prior.id);
          const previous = yield* decode(prior.value);
          if (
            "mandate" in input
              ? !("mandate" in previous) || json(previous.mandate) !== json(input.mandate)
              : "design" in input
                ? !("design" in previous) || json(previous.design) !== json(input.design)
                : !("methodId" in previous) || previous.methodId !== input.methodId
          )
            return yield* changed();
          return prior.id;
        }
        const id = yield* uuid;
        const createdAt = yield* workspaceNow;
        let offer: WorkspaceProposal;
        if ("mandate" in input) {
          if (lead.specialist) return yield* changed();
          offer = { id, createdAt, mandate: input.mandate };
        } else if ("design" in input) {
          const { design } = input;
          if (
            ![design.name, ...design.stages.flatMap((stage) => Object.values(stage))].every(
              isPortableWorkspaceText,
            )
          )
            return yield* new TaskError({
              message:
                "Use plain role names, outcomes and checks only. Omit links, paths, commands and identifiers.",
            });
          offer = { id, createdAt, design };
        } else {
          const methods = yield* library.methods(lead.projectId);
          const plan = resolveWorkspace(methods, input.methodId);
          if (
            !plan.ok ||
            !input.name.trim() ||
            !methods.some((m) => m.id === input.methodId && m.version === input.version)
          )
            return yield* changed();
          offer = {
            id,
            name: input.name.trim(),
            instructions: input.brief.trim(),
            createdAt,
            methodId: input.methodId,
            versions: [
              ...new Map(
                plan.stages.flatMap((stage) =>
                  stage.path.map((p) => [p.id, { id: p.id, version: p.version }] as const),
                ),
              ).values(),
            ],
          };
        }
        // Don't replace a pending decision silently on another turn.
        const rows =
          yield* sql`INSERT INTO aleph_workspace_offers(run_id,id,agent_id,thread_id,project_id,lead_revision,offer_json)
    VALUES(${runId},${id},${lead.agentId},${lead.threadId},${lead.projectId},${lead.revision},${yield* encodeOffer(offer)})
    ON CONFLICT DO NOTHING RETURNING id`;
        if (!rows.length)
          return yield* new TaskError({
            message:
              "A draft is already awaiting review. Ask the owner to open or dismiss it before preparing another.",
          });
        if (grant) yield* access.link(id, grant.id);
        return id;
      }),
    );
    yield* repo.announceAgentsChanged;
    return { offerId: prepared, state: "awaiting owner review", started: false };
  }, Effect.mapError(workspaceError));

  const get = Effect.fn("WorkspaceOffers.get")(function* (project: ProjectId, id: string) {
    const [row] = yield* sql<{
      value: string;
      threadId: string;
    }>`SELECT o.offer_json AS value,o.thread_id AS "threadId"
    FROM aleph_workspace_offers o JOIN aleph_shared_chats b ON b.agent_id=o.agent_id AND b.thread_id=o.thread_id AND b.project_id=o.project_id
    JOIN aleph_lead l ON l.revision=o.lead_revision AND (l.agent_id=o.agent_id
      OR EXISTS(SELECT 1 FROM aleph_access_offers p WHERE p.offer_id=o.id))
    JOIN task_agents a ON a.id=o.agent_id AND a.enabled=1 AND a.archived_at IS NULL
    WHERE o.id=${id} AND o.project_id=${project} AND o.offer_json IS NOT NULL`;
    if (!row) return yield* changed();
    yield* access.requireCurrent(project, id);
    return { offer: yield* decode(row.value), threadId: row.threadId };
  });
  const handle = Effect.fn("WorkspaceOffers.handle")(function* (input: WorkspaceOfferInput) {
    const result = yield* sql.withTransaction(
      Effect.gen(function* () {
        if (input.action === "open" || input.action === "draft") {
          const { offer, threadId } = yield* get(input.projectId, input.id);
          if (threadId !== input.threadId) return yield* changed();
          if (input.action === "draft") {
            if (
              !("question" in offer) ||
              offer.workspace ||
              !offer.directThreadId ||
              offer.directThreadId === threadId ||
              offer.recipients.length !== 1
            )
              return yield* changed();
            const target = offer.recipients[0]!;
            const agent = yield* library.localAgent(input.projectId, target.agentId);
            if (!agent || agent.updatedAt !== target.agentUpdatedAt) return yield* changed();
            // A personal handoff reserves a single empty composer, not a task
            // or a message send. The client also rechecks its local draft.
            const rows = yield* sql`UPDATE aleph_workspace_offers SET offer_json=NULL
              WHERE id=${input.id} AND offer_json IS NOT NULL AND EXISTS (
              SELECT 1 FROM bots b WHERE b.agent_id=${target.agentId}
                AND b.thread_id=${offer.directThreadId} AND b.project_id=${input.projectId}
              ) RETURNING id`;
            if (!rows.length) return yield* changed();
          }
          return offer;
        }
        // The owner can discard a stale proposal even when its grant expired.
        yield* sql`UPDATE aleph_workspace_offers SET offer_json=NULL WHERE id=${input.id}
          AND project_id=${input.projectId} AND thread_id=${input.threadId}`;
        return null;
      }),
    );
    if (input.action !== "open") yield* repo.announceAgentsChanged;
    return result;
  }, Effect.mapError(workspaceError));
  // Called inside the same transaction that checked every binding and
  // created the initial task. Two confirmation clicks cannot start two cases.
  const consume = Effect.fn("WorkspaceOffers.consume")(function* (
    input: WorkspaceStart,
    id: string,
  ) {
    const { offer } = yield* get(input.projectId, id);
    const versions = new Map(input.versions.map((v) => [v.id, v.version]));
    if (
      !("methodId" in offer) ||
      input.methodId !== offer.methodId ||
      versions.size !== offer.versions.length ||
      offer.versions.some((v) => versions.get(v.id) !== v.version)
    )
      return yield* changed();
    const rows = yield* sql`UPDATE aleph_workspace_offers SET offer_json=NULL,case_id=${input.id}
     WHERE id=${id} AND offer_json IS NOT NULL RETURNING id`;
    if (!rows.length) return yield* changed();
  });
  // Only a human save can consume a design. The offer and the full local
  // method tree commit together, including after a retry or a lead change.
  const save = Effect.fn("WorkspaceOffers.save")(
    function* (input: WorkspaceSave) {
      const { projectId, portable } = input;
      if (!portable) return yield* library.save(input);
      yield* sql.withTransaction(
        Effect.gen(function* () {
          const draft = portable.proposal;
          if (draft) {
            const { offer, threadId } = yield* get(projectId, draft.id);
            if (!("design" in offer) || threadId !== draft.threadId) return yield* changed();
            const consumed = yield* sql`UPDATE aleph_workspace_offers SET offer_json=NULL
              WHERE id=${draft.id} AND offer_json IS NOT NULL RETURNING id`;
            if (!consumed.length) return yield* changed();
          }
          yield* library.importReviewed(projectId, input.method, portable);
        }),
      );
      yield* repo.announceAgentsChanged;
    },
    Effect.mapError(workspaceError),
    Effect.uninterruptible,
  );
  return { catalog, prepare, consume, handle, save, get };
}
