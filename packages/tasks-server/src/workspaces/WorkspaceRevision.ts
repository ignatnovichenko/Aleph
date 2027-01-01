import { encodeKeys, encodeSteps } from "../persistence/AlephFields.ts";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import { getProviderAttachmentLimitError } from "@t3tools/contracts/chatAttachment";
import {
  type WorkspaceFile,
  type WorkspaceCase,
  type WorkspaceDecision,
  type WorkspaceInputDecision,
  type InputChange,
  type WorkspaceInput,
  type TaskAgentId,
  affectedWorkspaceStages,
  sameTaskStatus,
} from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type { TaskRepositoryShape } from "../persistence/TaskRepository.ts";
import type { makeWorkspaceFiles } from "./WorkspaceFiles.ts";
import { workspaceNow, type makeWorkspaceLibrary } from "./WorkspaceLibrary.ts";
import { caseTaskIds, type WorkspaceLineage } from "./WorkspaceLineage.ts";
import { bindReceipts, inputBusy, inputChanged } from "./WorkspaceMaterials.ts";

type State = Effect.Success<ReturnType<WorkspaceLineage["inspect"]>>;
type Source = Effect.Success<ReturnType<WorkspaceLineage["source"]>>;
type Choice = WorkspaceInputDecision["choices"][number];
type Revision = { item: WorkspaceInput; action: Choice["action"] };
type Prepared = {
  captures: ReadonlyMap<string, { file: WorkspaceFile; ref: Source }>;
  paths: readonly string[];
};

const changes = Effect.fn("WorkspaceRevision.changes")(function* (
  input: WorkspaceDecision,
  record: WorkspaceCase,
  state: State,
) {
  const request = input.inputs;
  if (
    !request ||
    input.action !== "revise" ||
    input.partial ||
    input.shareQuote ||
    record.revision !== input.revision ||
    record.taskId !== input.taskId ||
    record.phase === "cancelled" ||
    record.phase === "changed" ||
    request.proof !== state.inputs.proof
  )
    return yield* inputChanged();
  const byKey = new Map(state.inputs.items.map((item) => [item.key, item]));
  const edits: Revision[] = [];
  let uploads = 0;
  for (const { key, action } of request.choices) {
    const item = byKey.get(key);
    if (
      !item ||
      (action === "replace"
        ? item.kind !== "file" || !!item.blocked
        : action === "keep"
          ? !item.changed || item.mustRepeat
          : !!item.blocked || (!item.changed && !item.retained))
    )
      return yield* inputChanged();
    if (action === "replace") uploads++;
    byKey.delete(key);
    edits.push({ item, action });
  }
  if (!edits.length || uploads !== input.files.length || [...byKey.values()].some((i) => i.changed))
    return yield* inputChanged();
  const affected = affectedWorkspaceStages(
    record.stages,
    edits.flatMap(({ item, action }) => (action === "keep" ? [] : item.stages)),
  );
  const first = affected.keys().next().value;
  const restart = first !== undefined && first <= record.current;
  if (
    restart &&
    (state.inputs.active ||
      state.inputs.unresolved ||
      state.tasks.length !== caseTaskIds(record).length)
  )
    return yield* inputBusy();
  return { edits, affected, restart, first };
});

// All mutation effects below are called inside the same repository transaction
// as the revision check, retirement of old tasks, and admission of successors.
export function makeWorkspaceRevision(
  sql: SqlClient.SqlClient,
  repository: TaskRepositoryShape,
  library: ReturnType<typeof makeWorkspaceLibrary>,
  lineage: WorkspaceLineage,
  files: Effect.Success<typeof makeWorkspaceFiles>,
  uuid: Effect.Effect<string>,
) {
  const prepare = Effect.fn("WorkspaceRevision.prepare")(function* (
    input: WorkspaceDecision,
    record: WorkspaceCase,
  ): Effect.fn.Return<Prepared, import("@t3tools/tasks-contracts/v1").TaskError> {
    const state = yield* lineage
      .inspect(input.projectId, record)
      .pipe(Effect.mapError(inputChanged));
    const { edits } = yield* changes(input, record, state);
    const refs = new Map<string, Source>();
    for (const { item, action } of edits) {
      const link = state.linkKeys.get(item.key);
      if (action !== "update" || !link) continue;
      const ref = yield* lineage.source(input.projectId, link).pipe(Effect.mapError(inputChanged));
      refs.set(item.key, ref);
    }
    const grant = yield* files.capture("case-" + (yield* uuid), [...refs.values()]);
    const captures = new Map(
      [...refs].map(([key, ref], i) => [key, { file: grant.files[i]!, ref }]),
    );
    return { captures, paths: grant.paths };
  });

  // A new document must not leak to a removed worker or to an additional
  // specialist. The case retains its old role grants, even after template edits.
  const recipients = Effect.fn("WorkspaceRevision.recipients")(function* (
    projectId: ProjectId,
    record: WorkspaceCase,
    affected: ReadonlyMap<number, string>,
    edits: readonly Revision[],
    state: State,
  ) {
    const checked = new Map<TaskAgentId, string>();
    const shared = edits.filter((e) => e.item.kind === "template" && e.action === "update");
    const methods = shared.length ? yield* library.methods(projectId) : [];
    for (const i of affected.keys()) {
      const stage = record.stages[i]!;
      const staff = [stage, ...(stage.specialists ?? [])];
      for (const role of staff) {
        if (checked.get(role.agentId) === role.agentUpdatedAt) continue;
        const bot = yield* library.localAgent(projectId, role.agentId);
        if (!bot || bot.updatedAt !== role.agentUpdatedAt || bot.name !== role.agentName)
          return yield* inputChanged();
        checked.set(bot.id, bot.updatedAt);
      }
      for (const { item } of shared) {
        if (!item.stages.includes(i)) continue;
        const current = state.offers.get(item.key);
        const method = methods.find((m) => m.id === stage.path.at(-1)?.id);
        if (
          !current ||
          !method?.steps.some((s) => {
            if (s.kind !== "stage" || !s.templates.some((f) => f.id === current.id)) return false;
            const allowed = new Set([s.agentId, ...(s.specialists ?? []).map((p) => p.agentId)]);
            return staff.every((member) => allowed.has(member.agentId));
          })
        )
          return yield* inputChanged();
      }
    }
  });

  const apply = Effect.fn("WorkspaceRevision.apply")(function* (
    input: WorkspaceDecision,
    record: WorkspaceCase,
    uploads: readonly WorkspaceFile[],
    prepared: Prepared,
  ) {
    const { projectId } = input;
    const state = yield* lineage.inspect(projectId, record);
    const { edits, affected, first, restart } = yield* changes(input, record, state);
    yield* recipients(projectId, record, affected, edits, state);
    const at = yield* workspaceNow;
    const entries: InputChange[] = [];
    const templates = new Map<string, WorkspaceFile>();
    const fresh = [...record.files];
    let cursor = 0;
    for (const { item, action } of edits) {
      const { key, version, kind, stages, name } = item;
      const slot = state.groups.get(key)?.[0];
      const capture = prepared.captures.get(key);
      const next =
        action === "replace" ? uploads[cursor++] : (capture?.file ?? state.offers.get(key));
      entries.push({
        key,
        version,
        stages,
        kind,
        name,
        action,
        latest: action === "replace" ? version + 1 : item.latest,
        ...(next ? { offered: next.name } : item.offered ? { offered: item.offered } : {}),
      });
      if (action === "keep") {
        // Keep only the versions the owner saw. A subsequent edit to any
        // upstream source reopens the decision, including for a pinned copy.
        yield* sql`UPDATE aleph_input_watch AS w SET seen=(
          SELECT h.actual FROM aleph_input_heads h WHERE h.case_id=w.case_id
            AND h.slot=w.slot AND h.kind=w.kind AND h.source=w.source AND h.inherited=w.inherited)
          WHERE case_id=${record.id} AND slot=${key}`;
        continue;
      }
      if (kind === "receipt") continue;
      if (!next) return yield* inputChanged();
      if (kind === "template") {
        if (!slot?.attachment_id || !item.latest) return yield* inputChanged();
        templates.set(slot.attachment_id, next);
        yield* sql`UPDATE aleph_input_watch SET version=${item.latest},seen=${item.latest},attachment_id=${next.id}
          WHERE case_id=${record.id} AND slot=${key} AND inherited=0`;
      } else {
        const index = Number(key.slice(2));
        if (!fresh[index]) return yield* inputChanged();
        fresh[index] = next;
        if (kind !== "file") {
          if (
            !capture ||
            capture.ref.link.kind !== kind ||
            capture.ref.link.id !== slot?.source ||
            capture.ref.link.version !== item.latest
          )
            return yield* inputChanged();
          yield* sql`DELETE FROM aleph_input_watch WHERE case_id=${record.id} AND slot=${key}`;
          yield* lineage.bindLink(projectId, { ...record, files: fresh }, index, capture.ref);
        }
      }
    }
    if (cursor !== uploads.length) return yield* inputChanged();
    const stages = record.stages.map((s) =>
      templates.size ? { ...s, templates: s.templates.map((t) => templates.get(t.id) ?? t) } : s,
    );
    for (const i of affected.keys()) {
      const stage = stages[i]!;
      const list = [...stage.templates, ...stage.files.map((index) => fresh[index]!)];
      if (
        getProviderAttachmentLimitError(list) ||
        new Set(list.map((f) => f.name)).size !== list.length
      )
        return yield* inputChanged();
    }

    const boundary = first ?? record.stages.length;
    const independent = !affected.has(record.current);
    const park =
      restart && independent && (record.phase === "review" || record.phase === "running");
    // A second rewind may happen before we reach an earlier review again.
    // Save each independent review, including the owner's edits, by stage.
    const parked = (record.parked ?? []).filter((p) => !affected.has(p.stage));
    const replaced = (record.parked ?? []).filter((p) => affected.has(p.stage));
    if (park) {
      parked.push({
        stage: record.current,
        taskId: record.taskId,
        pending: record.pending,
        parallel: record.parallel,
        ownerReview: record.ownerReview,
        reports: record.reports,
        check: record.check,
      });
      const parkedIds = caseTaskIds(record);
      yield* bindReceipts(sql, projectId, record, parkedIds);
      yield* sql`INSERT INTO aleph_parked_work(task_id,case_id)
        SELECT value,${record.id} FROM json_each(${yield* encodeKeys(parkedIds)})`;
    }
    const displaced = [
      ...record.history.filter((event) => event.stage >= boundary),
      ...(record.preserved ?? []),
    ];
    const retired = displaced.filter((event) => affected.has(event.stage));
    const preserved = displaced.filter((event) => !affected.has(event.stage));
    if (affected.size) {
      const indices = [...affected.keys()];
      yield* sql`DELETE FROM aleph_input_watch WHERE case_id=${record.id}
        AND kind='receipt' AND inherited=0 AND stage IN (SELECT value FROM json_each(${yield* encodeSteps(indices)}))`;
    }
    const superseded = restart && !park && record.phase !== "done";
    const discarded = retired.flatMap((review) => [
      review.taskId,
      ...(review.reports ?? []).map((r) => r.taskId),
    ]);
    for (const review of replaced)
      discarded.push(...caseTaskIds(review), ...(review.reports ?? []).map((r) => r.taskId));
    if (superseded)
      discarded.push(...caseTaskIds(record), ...(record.reports ?? []).map((r) => r.taskId));
    if (discarded.length)
      yield* sql`INSERT OR IGNORE INTO aleph_retired_work(task_id,case_id)
      SELECT value,${record.id} FROM json_each(${yield* encodeKeys(discarded)})`;
    if (replaced.length) {
      const dropped = yield* encodeKeys(replaced.flatMap(caseTaskIds));
      yield* sql`DELETE FROM aleph_parked_work WHERE case_id=${record.id} AND task_id IN (SELECT value FROM json_each(${dropped}))`;
      for (const row of yield* sql<{ id: WorkspaceCase["taskId"] }>`SELECT id FROM tasks
        WHERE id IN (SELECT value FROM json_each(${dropped})) AND project_id=${projectId}
        AND lower(trim(status)) IN ('to do','to verify') AND assignee_worker_id IS NULL`)
        yield* repository.update({ id: row.id, status: "Cancelled", actor: { type: "server" } });
    }
    if (superseded) {
      for (const task of state.tasks) {
        if (
          !sameTaskStatus(task.state, "Done") &&
          !sameTaskStatus(task.state, "Cancelled") &&
          !sameTaskStatus(task.state, "Canceled")
        )
          yield* repository.update({ id: task.id, status: "Cancelled", actor: { type: "server" } });
      }
    }
    const updated: WorkspaceCase = {
      ...record,
      files: fresh,
      stages,
      parked: parked.length ? parked : undefined,
      preserved: preserved.length ? preserved : undefined,
      history: record.history.filter((event) => event.stage < boundary),
      inputHistory: [
        ...(record.inputHistory ?? []),
        {
          at,
          note: input.note.trim(),
          revision: record.revision,
          taskId: record.taskId,
          changes: entries,
          retired,
          ...(restart ? { restarted: boundary } : {}),
          ...(replaced.length ? { superseded: replaced } : {}),
          ...(superseded
            ? {
                tasks: caseTaskIds(record),
                previous: record.pending ?? undefined,
                reviewed: record.ownerReview,
                reports: record.reports,
              }
            : {}),
        },
      ],
      ...(restart
        ? {
            current: boundary,
            pending: null,
            ownerReview: undefined,
            check: undefined,
            reports: undefined,
            parallel: undefined,
            progress: undefined,
            latest: undefined,
          }
        : {}),
    };
    return { updated, restart };
  });
  return { prepare, apply };
}
