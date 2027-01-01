// oxlint-disable-next-line effecttsgo/node-builtin-import -- content receipts bind a local preview to the reviewed inputs.
import * as NodeCrypto from "node:crypto";
import type { ProjectId, IsoDateTime } from "@t3tools/contracts/baseSchemas";
import {
  WorkspaceCase,
  WorkspaceMethod,
  type WorkspaceStage,
  type LabRequest,
  type LabResponse,
  type LabPreview,
  type LabVariant,
  type TaskAgent,
  type TaskAgentId,
  resolveWorkspace,
} from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type { TaskRepositoryShape } from "../persistence/TaskRepository.ts";
import {
  changed,
  workspaceError,
  workspaceNow,
  type makeWorkspaceLibrary,
} from "./WorkspaceLibrary.ts";
import {
  workTraces,
  sameRestoredPlan,
  studyMethod,
  scoreSamples,
  type WorkSample,
  type StageStudy,
  type StageTrace,
} from "./WorkspaceReplay.ts";

import { makeTrials, trialActors } from "./WorkspaceTrial.ts";
const isMethod = Schema.is(WorkspaceMethod);
const json = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const decodeCase = Schema.decodeUnknownEffect(Schema.fromJsonString(WorkspaceCase));
const decodeMethod = Schema.decodeUnknownEffect(Schema.fromJsonString(WorkspaceMethod));
const fingerprint = (data: unknown) =>
  NodeCrypto.createHash("sha256").update(JSON.stringify(data)).digest("hex");

const readEvidence = Effect.fn("WorkspaceLab.readEvidence")(function* (
  sql: SqlClient.SqlClient,
  projectId: ProjectId,
  methodId: string,
) {
  // Bound both the number of cases and aggregate memory. No remote turns, unrelated
  // threads or archived tasks. Only physical measurements leave the server.
  const source = yield* sql<{ snapshot: string }>`WITH candidates AS (
    SELECT id,updated_at,length(CAST(snapshot_json AS BLOB)) AS bytes
    FROM aleph_cases WHERE project_id=${projectId} AND json_extract(header_json,'$.method.id')=${methodId}
    AND phase IN ('done','cancelled','changed')
    ORDER BY updated_at DESC,id LIMIT 48
  ), sized AS (
    SELECT id,SUM(bytes) OVER (ORDER BY updated_at DESC,id) AS budget FROM candidates
  )
  SELECT a.snapshot_json AS snapshot FROM sized s JOIN aleph_cases a ON a.id=s.id
  WHERE s.budget<=25165824 ORDER BY a.updated_at DESC,a.id`;
  const cases = yield* Effect.forEach(source, (r) => decodeCase(r.snapshot));
  if (!cases.length) return { cases, traces: [] as StageTrace[] };
  const rows = yield* sql<WorkSample>`WITH chosen AS (
    SELECT w.case_id AS caseId, json_extract(t.metadata_json,'$.stage') AS step,
           t.id AS task, w.agent_id AS agent,t.created_at AS created,r.started_at AS started,r.id AS run,
           r.completed_at AS ended,r.status,r.thread_id AS thread,r.environment_id AS remote
    FROM aleph_case_tasks w JOIN tasks t ON t.id=w.task_id
    LEFT JOIN task_agent_runs r ON r.task_id=w.task_id AND w.agent_id=r.agent_id
    WHERE w.case_id IN (SELECT value FROM json_each(${yield* json(cases.map((c) => c.id))}))
      AND t.archived_at IS NULL AND t.project_id=${projectId}
  ), billable AS (
    SELECT p.thread_id, json_extract(p.payload_json,'$.turnTokenUsage') AS u
      FROM orchestration_v2_projection_provider_turns p
      WHERE p.thread_id IN (SELECT thread FROM chosen WHERE remote IS NULL)
        AND IFNULL(json_extract(p.payload_json,'$.turnTokenUsage.localCommand'),0)=0
  ), totals AS (
    SELECT thread_id, CASE WHEN MIN((json_extract(u,'$.usageStatus')='complete'
      AND (json_extract(u,'$.hasSubagents')=0 OR json_type(u,'$.otherUsage')='object')
      AND json_type(u,'$.inputTokens')='integer' AND json_type(u,'$.outputTokens')='integer') IS TRUE)
      THEN SUM(json_extract(u,'$.inputTokens')+json_extract(u,'$.outputTokens')+
        IFNULL(json_extract(u,'$.otherUsage.inputTokens'),0)+IFNULL(json_extract(u,'$.otherUsage.outputTokens'),0)) END AS used
    FROM billable GROUP BY thread_id
  )
  SELECT c.caseId,c.step,c.task,c.agent,c.created,c.started,c.run,c.ended,c.status,
    CASE WHEN c.remote IS NULL AND NOT EXISTS(SELECT 1 FROM task_agent_runs x WHERE x.thread_id=c.thread AND x.id!=c.run)
       THEN totals.used END AS tokens
    FROM chosen c LEFT JOIN totals ON totals.thread_id=c.thread ORDER BY c.task,c.run`;
  return { cases, traces: cases.flatMap((record) => workTraces(record, rows)) };
});

function proposed(
  method: WorkspaceMethod,
  stage: WorkspaceStage,
  v: LabVariant,
  worker: TaskAgent | null,
  study: StageStudy,
): WorkspaceMethod | null {
  const steps = [...method.steps];
  if (v.kind === "earlier") {
    if (!study.step.reorder || v.agent || v.instruction || v.step < 1) return null;
    steps[v.step] = steps[v.step - 1]!;
    steps[v.step - 1] = stage;
  } else {
    if (
      !worker ||
      worker.id === stage.agentId ||
      stage.specialists?.some((p) => p.agentId === worker.id)
    )
      return null;
    if (v.kind === "swap") {
      if (
        v.instruction ||
        (stage.skill && stage.skill.instanceId !== worker.config.modelSelection.instanceId)
      )
        return null;
      steps[v.step] = { ...stage, agentId: worker.id };
    } else {
      if (!v.instruction || (stage.specialists?.length ?? 0) >= 48 || worker.name.length > 160)
        return null;
      steps[v.step] = {
        ...stage,
        specialists: [
          ...(stage.specialists ?? []),
          {
            agentId: worker.id,
            agentName: worker.name,
            agentUpdatedAt: worker.updatedAt,
            instruction: v.instruction,
          },
        ],
      };
    }
  }
  const copy = { ...method, steps };
  return isMethod(copy) ? copy : null;
}

export function previewChange(
  v: LabVariant,
  study: StageStudy,
  all: readonly StageStudy[],
  worker: TaskAgent | null,
  receipt: string,
): LabPreview {
  const candidates = v.agent ? (study.alternatives.get(v.agent) ?? []) : [];
  let gain = 0,
    matched = 0;
  const comparable = new Map<string, StageTrace>();
  const samples = study.current.map((t) => {
    let after = null;
    if (v.kind === "earlier") {
      const prior = all.find((p) => p.step.step === v.step - 1)?.current.find((r) => r.id === t.id);
      if (prior?.score.elapsed != null && t.score.finished) {
        gain += prior.score.elapsed;
        matched++;
        comparable.set(t.id, t);
        after = t.score;
      }
    } else if (v.kind === "swap") {
      const records = candidates.filter((r) => r.receives === t.receives && r.id !== t.id);
      if (records.some((r) => r.score.finished)) {
        after = scoreSamples(records);
        for (const row of records) comparable.set(row.id, row);
      }
    }
    return {
      id: t.id,
      name: t.name,
      version: t.version,
      position: t.position,
      before: t.score,
      after,
      changes: v.kind === "review" ? 1 : 0,
    };
  });
  return {
    receipt,
    actors: [],
    samples,
    agent: worker?.name ?? null,
    after: comparable.size ? scoreSamples([...comparable.values()]) : null,
    savedUntilStep: matched ? Math.round(gain / matched) : null,
  };
}

export function makeWorkspaceLab(
  sql: SqlClient.SqlClient,
  repository: TaskRepositoryShape,
  library: ReturnType<typeof makeWorkspaceLibrary>,
  host?: Parameters<typeof makeTrials>[1],
) {
  const trials = host ? makeTrials(library, host) : undefined;
  const analyze = Effect.fn("WorkspaceLab.analyze")(function* (input: LabRequest) {
    const { projectId, methodId, version, action, variant } = input;
    if ((action === "trial") !== !!input.trial) return yield* changed();
    const methods = yield* library.methods(projectId);
    const method = methods.find((m) => m.id === methodId);
    if (!method || method.version !== version) return yield* changed();
    const ancestors = new Set([methodId]);
    for (const id of ancestors)
      for (const m of methods)
        if (m.steps.some((s) => s.kind === "include" && s.id === id)) ancestors.add(m.id);
    const affected = methods
      .filter((m) => ancestors.has(m.id) && m.id !== methodId)
      .sort((a, b) => a.id.localeCompare(b.id));
    const parents = affected.map((p) => p.name);
    const plan = resolveWorkspace(methods, methodId);
    if (!plan.ok) return yield* changed();
    const roster = yield* sql<{
      id: TaskAgentId;
      updated: string;
    }>`SELECT b.agent_id AS id,a.updated_at AS updated FROM bots b
       JOIN task_agents a ON a.id=b.agent_id WHERE b.project_id=${projectId} AND a.enabled=1 AND a.archived_at IS NULL
       AND a.run_on IS NULL AND EXISTS (SELECT 1 FROM json_each(b.allowed_projects_json) WHERE value=${projectId})
       ORDER BY b.agent_id`;
    const versions = new Map(roster.map((a) => [a.id, a.updated]));
    const shared = [
      projectId,
      methodId,
      method.version,
      affected.map((m) => [m.id, m.version]),
      plan.stages.map((s) => s.path),
    ];
    const [last] = yield* sql<{
      previous: string;
      at: IsoDateTime;
    }>`SELECT previous_json AS previous,applied_at AS at
      FROM aleph_experiments WHERE project_id=${projectId} AND method_id=${methodId}
      AND version=${version} AND restored_at IS NULL`;
    const undo = last
      ? { receipt: fingerprint(["undo", shared, last, roster]), version: version - 1, at: last.at }
      : null;
    const saved: LabResponse = { version: version + 1, cases: 0, steps: [], parents, undo: null };
    if (action === "undo") {
      if (!last || !undo || input.receipt !== undo.receipt || variant) return yield* changed();
      const prior = yield* decodeMethod(last.previous);
      if (prior.id !== methodId || prior.version !== version - 1) return yield* changed();
      yield* library.persist({ projectId, method: { ...prior, version } }, []);
      yield* sql`UPDATE aleph_experiments SET restored_at=${yield* workspaceNow}
        WHERE project_id=${projectId} AND method_id=${methodId} AND version=${version}`;
      return saved;
    }
    const { cases, traces } = yield* readEvidence(sql, projectId, methodId);
    const restored = new Set(
      cases.filter((c) => sameRestoredPlan(method, plan.stages, c)).map((c) => c.id),
    );
    const studied = studyMethod(method, traces, versions, cases, restored);
    const priorVersions = [
      ...new Set(
        studied.flatMap((s) => s.current.filter((t) => restored.has(t.id)).map((t) => t.version)),
      ),
    ].sort((a, b) => b - a);
    const result: LabResponse = {
      version,
      priorVersions,
      cases: cases.filter((c) => c.method.version === version).length,
      parents,
      steps: studied.map((s) => s.step),
      undo,
    };
    if (action === "inspect") return result;
    if (!variant) return yield* changed();
    const study = studied.find((s) => s.step.step === variant.step),
      stage = method.steps[variant.step];
    if (!study || !study.current.length || stage?.kind !== "stage") return yield* changed();
    const worker = variant.agent ? yield* library.localAgent(projectId, variant.agent) : null;
    const next = proposed(method, stage, variant, worker, study);
    if (
      !next ||
      !resolveWorkspace([next, ...methods.filter((m) => m.id !== methodId)], methodId).ok
    )
      return yield* changed();
    // Pin what the owner saw, including nested versions, both identities, runs and the proposal.
    // Recompute on commit, inside the same transaction as the versioned library write.
    const actors = trials ? yield* trialActors(library, projectId, stage, variant, worker) : [];
    const receipt = fingerprint([
      actors,
      "apply",
      shared,
      next,
      versions.get(stage.agentId),
      stage.specialists?.map((p) => [p.agentId, versions.get(p.agentId)]),
      variant.kind === "earlier"
        ? studied.find((s) => s.step.step === variant.step - 1)?.current
        : null,
      worker?.updatedAt,
      study.current,
      variant.agent ? study.alternatives.get(variant.agent) : null,
    ]);
    const preview = previewChange(variant, study, studied, worker, receipt);
    if (action === "compare" || action === "trial")
      return { ...result, preview: { ...preview, actors } };
    if (action !== "apply" || !input.receipt || receipt !== input.receipt) return yield* changed();
    yield* library.persist({ projectId, method: next }, []);
    yield* sql`INSERT INTO aleph_experiments(project_id,method_id,version,previous_json,change_json,
      before_json,comparison_json,applied_at) VALUES(${projectId},${methodId},${version + 1},${yield* json(method)},
      ${yield* json(variant)},${yield* json(study.step.score)},${yield* json(preview.after)},${yield* workspaceNow})`;
    return saved;
  });
  return Effect.fn("WorkspaceLab.handle")(function* (input: LabRequest) {
    const write = input.action === "apply" || input.action === "undo";
    const execute = Effect.gen(function* () {
      const value: LabResponse = yield* sql.withTransaction(analyze(input));
      if (write) yield* repository.announceAgentsChanged;
      return value;
    });
    const value = yield* write ? Effect.uninterruptible(execute) : execute;
    if (input.action === "trial") {
      if (!trials || !value.preview) return yield* changed();
      return { ...value, trial: yield* trials.run(input, value.preview) };
    }
    if (input.action === "compare" && trials && value.preview)
      return { ...value, preview: yield* trials.issue(value.preview, input.projectId) };
    return value;
  }, Effect.mapError(workspaceError));
}
