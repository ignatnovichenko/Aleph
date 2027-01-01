import { encodeKeys } from "../persistence/AlephFields.ts";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  WorkspaceCase,
  StageSpecialist,
  affectedWorkspaceStages,
  TaskError,
  previewWorkspaceText,
  workspaceLinkName,
  workspaceResult,
  WorkspaceFile,
  type WorkspaceLink,
  type WorkspaceInput,
  type WorkspaceInputs,
  type WorkspaceInputPreview,
  type CaseHeader,
  type TaskId,
} from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { inputChanged, requireCurrentInputs } from "./WorkspaceMaterials.ts";
import type { makeWorkspaceFiles } from "./WorkspaceFiles.ts";
import { workspaceProof } from "./WorkspaceProof.ts";

const sourceKey = (kind: string, source: string, version: number | string | undefined) =>
  kind + ":" + source.length + ":" + source + ":" + version;
const decodeMembers = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(StageSpecialist)),
);
const decodeCase = Schema.decodeUnknownEffect(Schema.fromJsonString(WorkspaceCase));
const decodeFile = Schema.decodeUnknownEffect(Schema.fromJsonString(WorkspaceFile));
const MAX_EDGES_PER_LINK = 4096;
type Watch = {
  slot: string;
  kind: Exclude<WorkspaceInput["kind"], "file">;
  source: string;
  stage: number;
  version: number;
  seen: number;
  actual: number;
  inherited: number;
  attachment_id: string | null;
  next: string | null;
  blocked: number;
  label: string | null;
};
type TaskState = {
  id: TaskId;
  active: number;
  unresolved: number;
  run: string | null;
  version: string;
  state: string;
  stamp: number | null;
};
type Reference = {
  name: string;
  text: string;
  link: WorkspaceLink;
  proof: string;
  // Only for a finished case. The receiving agent sees the final answer,
  // not every parallel branch of the original project.
  resultPath?: { first: number; attachments: readonly string[] } | undefined;
};
function resultPath(record: WorkspaceCase) {
  let first = record.current;
  while (first > 0 && record.stages[first]?.receivePrevious) first--;
  const ids = new Set<string>();
  for (const stage of record.stages.slice(first, record.current + 1)) {
    for (const i of stage.files) ids.add(record.files[i]!.id);
    for (const file of stage.templates) ids.add(file.id);
  }
  return { first, attachments: [...ids] };
}

const incompatible = () =>
  new TaskError({
    code: "workspace_input_conflict",
    message:
      "These results use different versions of the same source. Align their versions or assign them to independent steps.",
  });

// The index and the full review must agree even if the case revision
// itself has not changed. Use the same ordered evidence for both.
type Head = Pick<
  Watch,
  "stage" | "slot" | "source" | "version" | "actual" | "seen" | "kind" | "inherited"
>;
function changedNotice(projectId: ProjectId, caseId: string, changes: readonly Head[]) {
  return {
    token: workspaceProof([
      projectId,
      caseId,
      changes.map((c) => [
        c.stage,
        c.slot,
        c.kind,
        c.source,
        c.version,
        c.seen,
        c.actual,
        c.inherited,
      ]),
    ]),
    causes: [
      ...new Set(
        changes.map((item) => workspaceProof([projectId, item.kind, item.source, item.actual])),
      ),
    ],
  };
}

export const inputNotices = Effect.fn("WorkspaceLineage.index")(function* (
  sql: SqlClient.SqlClient,
  projectId: ProjectId,
  cases: readonly CaseHeader[],
  focus?: string,
) {
  if (!cases.length) return cases;
  type Link = { kind: "case" | "artifact"; id: string; version: number };
  type Item = {
    id: string;
    stage: number;
    slot: string;
    source: string;
    version: number;
    actual: number;
    seen: number;
    kind: "case" | "artifact" | "template" | "receipt";
    inherited: number;
  };
  // Only current, project-local references are shown on the map. A stale
  // cross-project or removed input is counted, but not named in the index.
  const rows = yield* sql<Item>`
    SELECT case_id AS id,stage,slot,source,version,actual,seen,kind,inherited
    FROM aleph_input_heads WHERE project_id=${projectId}
      ${focus ? sql`AND case_id=${focus}` : sql``}
      AND (actual!=seen OR (inherited=0 AND kind IN ('case','artifact') AND actual>0))
    ORDER BY case_id,stage,slot,inherited,kind,source`;
  if (!rows.length) return cases;
  const byId = new Map<
    string,
    { first: number; slots: Set<string>; changes: Item[]; links: Map<string, Link> }
  >();
  for (const r of rows) {
    const group = byId.get(r.id) ?? {
      first: Infinity,
      slots: new Set<string>(),
      changes: [] as Item[],
      links: new Map<string, Link>(),
    };
    if (r.actual !== r.seen) {
      group.first = Math.min(group.first, r.stage);
      group.slots.add(r.slot);
      group.changes.push(r);
    }
    if (!r.inherited && r.actual && (r.kind === "case" || r.kind === "artifact"))
      group.links.set(sourceKey(r.kind, r.source, r.version), {
        kind: r.kind,
        id: r.source,
        version: r.version,
      });
    byId.set(r.id, group);
  }
  return cases.map((entry) => {
    const group = byId.get(entry.id);
    if (!group || entry.phase === "cancelled") return entry;
    return {
      ...entry,
      ...(group.slots.size
        ? {
            inputNotice: {
              from: group.first,
              count: group.slots.size,
              ...changedNotice(projectId, entry.id, group.changes),
            },
          }
        : {}),
      ...(group.links.size ? { sourceIds: [...group.links.values()] } : {}),
    };
  });
});

export const caseTaskIds = (record: Pick<WorkspaceCase, "taskId" | "parallel">) =>
  record.parallel?.length ? record.parallel.map((p) => p.taskId) : [record.taskId];

export function makeWorkspaceLineage(
  sql: SqlClient.SqlClient,
  files: Effect.Success<typeof makeWorkspaceFiles>,
) {
  // Read only a published text version in this exact project. Interactive
  // state, messages, credentials, assets and unapproved drafts stay out.
  const source = Effect.fn("WorkspaceLineage.source")(function* (
    projectId: ProjectId,
    link: WorkspaceLink,
  ) {
    let title: string, text: string;
    let path: Reference["resultPath"];
    if (link.kind === "artifact") {
      const [row] = yield* sql<{ title: string; content: string }>`
        SELECT a.title,v.content FROM artifacts a JOIN artifact_versions v
          ON v.artifact_id=a.id AND v.version=a.current_version
        WHERE a.project_id=${projectId} AND a.id=${link.id} AND a.archived_at IS NULL
          AND a.current_version=${link.version} AND length(CAST(v.content AS BLOB))<=2000000`;
      if (!row) return yield* inputChanged();
      title = row.title;
      text = row.content;
    } else {
      const [row] = yield* sql<{ value: string }>`SELECT snapshot_json AS value FROM aleph_cases
        WHERE project_id=${projectId} AND id=${link.id} AND revision=${link.version} AND phase='done'`;
      if (!row) return yield* inputChanged();
      const record = yield* decodeCase(row.value);
      yield* requireCurrentInputs(sql, record);
      const accepted = record.history.at(-1);
      if (
        !accepted ||
        accepted.taskId !== record.taskId ||
        (accepted.decision !== "approved" && accepted.decision !== "passed")
      )
        return yield* inputChanged();
      path = resultPath(record);
      title = record.name;
      text = workspaceResult(record) ?? "";
    }
    if (!text.trim() || text.length > 2000000) return yield* inputChanged();
    const name = workspaceLinkName(title, link.version);
    return {
      name,
      text,
      link,
      resultPath: path,
      proof: workspaceProof([name, text, path]),
    } satisfies Reference;
  });

  // One edge per real input. Carry the watched versions, not a reference
  // to a mutable set. A downstream case can see an A -> B -> C change
  // before B is recalculated, even if B's approved output did not move.
  const bindLink = Effect.fn("WorkspaceLineage.bindLink")(function* (
    projectId: ProjectId,
    record: WorkspaceCase,
    index: number,
    ref: Reference,
  ) {
    const { link } = ref;
    if (link.kind === "case" && link.id === record.id) return yield* inputChanged();
    const stage = record.stages.findIndex((s) => s.files.includes(index));
    const file = record.files[index];
    if (
      stage < 0 ||
      !file ||
      file.name !== ref.name ||
      (yield* source(projectId, link)).proof !== ref.proof
    )
      return yield* inputChanged();
    const slot = "f:" + index;
    yield* sql`INSERT INTO aleph_input_watch(
       project_id,case_id,slot,stage,kind,source,version,seen,attachment_id)
       VALUES(${projectId},${record.id},${slot},${stage},${link.kind},${link.id},
              ${link.version},${link.version},${file.id})`;
    if (link.kind === "case") {
      const path = ref.resultPath;
      if (!path) return yield* inputChanged();
      const rows = yield* sql<{ source: string; kind: string }>`INSERT INTO aleph_input_watch(
        project_id,case_id,slot,stage,kind,source,version,seen,inherited)
        SELECT ${projectId},${record.id},${slot},${stage},kind,source,min(version),min(seen),1
        FROM aleph_input_watch WHERE case_id=${link.id} AND project_id=${projectId}
        AND (stage>=${path.first} OR slot IN (
          SELECT slot FROM aleph_input_watch WHERE case_id=${link.id} AND inherited=0
            AND attachment_id IN (SELECT value FROM json_each(${yield* encodeKeys(path.attachments)}))))
        GROUP BY kind,source LIMIT ${MAX_EDGES_PER_LINK + 1} RETURNING kind,source`;
      if (
        rows.length > MAX_EDGES_PER_LINK ||
        rows.some((r) => r.kind === "case" && r.source === record.id)
      )
        return yield* inputChanged();
    }
  });

  // A frozen answer may still depend on v1 after its owner chose to
  // acknowledge v2. Never silently combine that answer with v2 in the
  // same chain. Different independent steps may intentionally compare
  // snapshots. Share by source identity only, never by name or text.
  const coherent = Effect.fn("WorkspaceLineage.coherent")(function* (
    projectId: ProjectId,
    record: WorkspaceCase,
  ) {
    const rows = yield* sql<
      Pick<Watch, "slot" | "stage" | "kind" | "source" | "version"> & { file: string | null }
    >`
      WITH mixed AS (
        SELECT kind,source FROM aleph_input_watch WHERE project_id=${projectId} AND case_id=${record.id}
          GROUP BY kind,source HAVING min(version)!=max(version)
      )
      SELECT w.slot,w.stage,w.kind,w.source,w.version,h.attachment_id AS file FROM mixed m
        JOIN aleph_input_watch w ON m.kind=w.kind AND m.source=w.source
        LEFT JOIN aleph_input_watch h ON h.case_id=w.case_id AND h.slot=w.slot AND h.inherited=0 AND h.kind!='receipt'
        WHERE w.case_id=${record.id} AND w.project_id=${projectId}`;
    if (!rows.length) return;
    let start = 0;
    const paths = new Map<string, Set<number>>();
    const segments = record.stages.map((s, i) => {
      if (!s.receivePrevious) start = i;
      for (const file of [...s.templates, ...s.files.map((n) => record.files[n]!)]) {
        const assigned = paths.get(file.id) ?? new Set<number>();
        assigned.add(start);
        paths.set(file.id, assigned);
      }
      return start;
    });
    const versions = new Map<string, number>();
    for (const row of rows) {
      const branches = row.file ? paths.get(row.file) : [segments[row.stage]];
      if (!branches) return yield* inputChanged();
      for (const branch of branches) {
        const key = sourceKey(row.kind, row.source, branch);
        if (versions.has(key) && versions.get(key) !== row.version) return yield* incompatible();
        versions.set(key, row.version);
      }
    }
  });
  const heads = Effect.fn("WorkspaceLineage.heads")(function* (projectId: ProjectId, id: string) {
    return yield* sql<Watch>`SELECT h.*,m.file_json AS next,
      CASE WHEN h.kind='case' AND h.inherited=0 THEN EXISTS(
        SELECT 1 FROM aleph_input_changes u WHERE u.case_id=h.source AND u.project_id=h.project_id
      ) ELSE 0 END AS blocked,
      CASE WHEN h.kind='artifact' THEN a.title WHEN h.kind='case' THEN
        json_extract(c.header_json,'$.name') END AS label
      FROM aleph_input_heads h
      LEFT JOIN aleph_shared_materials m ON h.kind='template' AND h.inherited=0
        AND m.project_id=h.project_id AND m.root=h.source
      LEFT JOIN artifacts a ON h.kind='artifact' AND h.inherited=0 AND a.project_id=h.project_id
        AND a.id=h.source AND a.archived_at IS NULL
      LEFT JOIN aleph_cases c ON h.kind='case' AND h.inherited=0 AND c.project_id=h.project_id AND c.id=h.source
      WHERE h.case_id=${id} AND h.project_id=${projectId}
      ORDER BY h.stage,h.slot,h.inherited,h.kind,h.source`;
  });
  const taskState = Effect.fn("WorkspaceLineage.tasks")(function* (
    projectId: ProjectId,
    record: WorkspaceCase,
  ) {
    return yield* sql<TaskState>`SELECT t.id,t.updated_at AS version,t.status AS state,
      r.id AS run,d.revision AS stamp,
      (t.assignee_worker_id IS NOT NULL OR (r.id IS NOT NULL AND r.completed_at IS NULL)
        OR coalesce(d.phase IN ('active','stopping'),0)) AS active,
      (coalesce(json_extract(d.note,'$.effect') IN ('pending','unknown'),0)
        OR coalesce(d.phase='held' AND d.risk=1,0)) AS unresolved
      FROM tasks t LEFT JOIN aleph_duty d ON d.task_id=t.id
      LEFT JOIN task_agent_runs r ON r.id=(
        SELECT id FROM task_agent_runs WHERE task_id=t.id ORDER BY started_at DESC,id ASC LIMIT 1)
      WHERE t.project_id=${projectId} AND t.id IN (SELECT value FROM json_each(${yield* encodeKeys(caseTaskIds(record))}))
      ORDER BY t.id`;
  });

  // Explain a revoked recipient before the owner confirms a relaunch.
  // Never send the new copy to a bot that has since left the stage.
  const grants = Effect.fn("WorkspaceLineage.grants")(function* (
    projectId: ProjectId,
    record: WorkspaceCase,
    items: readonly WorkspaceInput[],
  ) {
    const candidates = items.filter(
      (item) => !item.blocked && (item.changed || item.retained || item.kind === "file"),
    );
    if (!candidates.length) return items;
    const ids = [
      ...new Set(
        record.stages.flatMap((s) => [s.agentId, ...(s.specialists ?? []).map((u) => u.agentId)]),
      ),
    ];
    const bots = yield* sql<{ id: string; version: string }>`SELECT a.id,a.updated_at AS version
      FROM bots b JOIN task_agents a ON a.id=b.agent_id
      WHERE b.project_id=${projectId} AND a.enabled=1 AND a.archived_at IS NULL AND a.run_on IS NULL
        AND EXISTS(SELECT 1 FROM json_each(b.allowed_projects_json) WHERE value=b.project_id)
        AND a.id IN (SELECT value FROM json_each(${yield* encodeKeys(ids)}))`;
    const active = new Map(bots.map((bot) => [bot.id, bot.version]));
    const shared = candidates.filter((i) => i.kind === "template");
    const roles = shared.length
      ? yield* sql<{ slot: string; agent: string; specialists: string | null }>`
      SELECT h.slot,step.value->>'agentId' AS agent,step.value->>'specialists' AS specialists
      FROM aleph_input_watch h
        JOIN aleph_shared_materials m ON m.project_id=h.project_id AND m.root=h.source
        JOIN aleph_workspaces w ON w.project_id=m.project_id AND w.id=m.method_id,
        json_each(w.method_json,'$.steps') step
      WHERE h.case_id=${record.id} AND h.project_id=${projectId} AND h.kind='template' AND h.inherited=0
        AND EXISTS(SELECT 1 FROM json_each(step.value,'$.templates') f WHERE f.value->>'id'=m.attachment_id)`
      : [];
    const allowed: { slot: string; users: Set<string> }[] = [];
    for (const role of roles) {
      const members = role.specialists ? yield* decodeMembers(role.specialists) : [];
      allowed.push({
        slot: role.slot,
        users: new Set([role.agent, ...members.map((r) => r.agentId)]),
      });
    }
    const unavailable = new Set<string>();
    for (const item of candidates) {
      for (const i of affectedWorkspaceStages(record.stages, item.stages).keys()) {
        const stage = record.stages[i]!;
        const recipients = [stage, ...(stage.specialists ?? [])];
        if (
          recipients.some((r) => active.get(r.agentId) !== r.agentUpdatedAt) ||
          (item.kind === "template" &&
            item.stages.includes(i) &&
            !allowed.some(
              (r) => r.slot === item.key && recipients.every((a) => r.users.has(a.agentId)),
            ))
        ) {
          unavailable.add(item.key);
          break;
        }
      }
    }
    return items.map((item) =>
      unavailable.has(item.key) ? { ...item, blocked: "access" as const } : item,
    );
  });
  const inspect = Effect.fn("WorkspaceLineage.inspect")(function* (
    projectId: ProjectId,
    record: WorkspaceCase,
  ) {
    const rows = yield* heads(projectId, record.id);
    const groups = new Map<string, Watch[]>();
    const originals = new Map<string, WorkspaceFile>();
    const offers = new Map<string, WorkspaceFile>();
    const positions = new Map<string, number[]>();
    const linkKeys = new Map<string, WorkspaceLink>();
    const templates = new Map<string, string>();
    for (const row of rows) {
      const group = groups.get(row.slot) ?? [];
      group.push(row);
      groups.set(row.slot, group);
      if (row.inherited) continue;
      if (row.kind === "template" && row.attachment_id) templates.set(row.attachment_id, row.slot);
      if (row.kind === "receipt") positions.set(row.slot, [row.stage]);
      if (row.next) offers.set(row.slot, yield* decodeFile(row.next));
      if ((row.kind === "artifact" || row.kind === "case") && row.actual)
        linkKeys.set(row.slot, { kind: row.kind, id: row.source, version: row.actual });
    }
    const add = (slot: string, file: WorkspaceFile, i: number) => {
      originals.set(slot, file);
      const indices = positions.get(slot) ?? [];
      indices.push(i);
      positions.set(slot, indices);
    };
    for (const [i, stage] of record.stages.entries()) {
      for (const file of stage.templates) {
        const slot = templates.get(file.id);
        if (slot) add(slot, file, i);
      }
      for (const index of stage.files) add("f:" + index, record.files[index]!, i);
    }
    const past = new Map<string, number>();
    for (const entry of record.inputHistory ?? [])
      for (const change of entry.changes)
        if (change.action === "replace") past.set(change.key, change.version + 1);
    const awaiting = new Set<string>(record.parked?.flatMap(caseTaskIds));
    const items: WorkspaceInput[] = [];
    for (const [key, stages] of positions) {
      const group = groups.get(key) ?? [];
      const head =
        group[0]?.kind === "receipt"
          ? (group.find((w) => w.actual !== w.seen) ?? group[0])
          : group[0];
      const file = originals.get(key);
      if (head && head.kind !== "receipt" && file?.id !== head.attachment_id)
        return yield* inputChanged();
      const kind = head?.kind ?? "file";
      const changed = group.some((w) => w.seen !== w.actual);
      const retained = group.some((w) => w.seen !== w.version);
      const via = group.filter((w) => w.inherited && w.seen !== w.actual).length;
      const version = head?.version ?? past.get(key) ?? 1;
      const latest = head ? head.actual || null : version;
      const offered =
        head?.label && latest ? workspaceLinkName(head.label, latest) : offers.get(key)?.name;
      const blocked = head?.blocked
        ? ("dependency" as const)
        : latest === null
          ? ("missing" as const)
          : undefined;
      // Keep ordinary, unmodified receipts out of the owner's material list.
      if (kind === "receipt" && !changed && !retained) continue;
      items.push({
        key,
        kind,
        name: file?.name ?? record.stages[stages[0]!]!.name,
        version,
        latest,
        stages,
        changed,
        retained,
        ...(kind === "receipt" && group.some((w) => w.seen !== w.actual && awaiting.has(w.source))
          ? { mustRepeat: true }
          : {}),
        ...(offered ? { offered } : {}),
        ...(kind === "case" && head ? { upstream: head.source } : {}),
        ...(via ? { via } : {}),
        ...(blocked ? { blocked } : {}),
      });
    }
    items.sort((a, b) => Number(b.changed) - Number(a.changed) || a.stages[0]! - b.stages[0]!);
    const offeredItems = yield* grants(projectId, record, items);
    const tasks = items.length ? yield* taskState(projectId, record) : [];
    const [count] = yield* sql<{ n: number }>`SELECT count(distinct w.case_id) AS n
      FROM aleph_input_watch w JOIN aleph_cases c ON c.id=w.case_id
      WHERE w.project_id=${projectId} AND w.kind='case' AND w.source=${record.id} AND c.phase!='cancelled'`;
    const inputs: WorkspaceInputs = {
      proof: workspaceProof([
        projectId,
        record.id,
        record.revision,
        record.taskId,
        rows,
        tasks,
        count?.n,
        offeredItems.map((item) => item.blocked),
      ]),
      active: tasks.filter((t) => t.active).length,
      unresolved: tasks.filter((t) => t.unresolved).length,
      items: offeredItems,
      dependents: count?.n ?? 0,
    };
    return {
      inputs,
      originals,
      offers,
      linkKeys,
      tasks,
      groups,
      notice: changedNotice(
        projectId,
        record.id,
        rows.filter((item) => item.actual !== item.seen),
      ),
    };
  });

  const preview = Effect.fn("WorkspaceLineage.preview")(function* (
    projectId: ProjectId,
    record: WorkspaceCase,
    key: string,
    proof: string,
  ) {
    const state = yield* inspect(projectId, record);
    const item = state.inputs.items.find((i) => i.key === key);
    const original = state.originals.get(key);
    if (!item || !original || proof !== state.inputs.proof) return yield* inputChanged();
    const read = (file: WorkspaceFile) =>
      files.sourceText(file).pipe(Effect.orElseSucceed(() => null));
    const offer = state.offers.get(key);
    const link = state.linkKeys.get(key);
    const previous = yield* read(original);
    const next = item.blocked
      ? null
      : offer
        ? yield* read(offer)
        : link
          ? (yield* source(projectId, link)).text.replace(/\r\n?/gu, "\n")
          : null;
    // The preview may perform file I/O. Revalidate *after* reading, without
    // holding a transaction while opening attachments.
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const [current] = yield* sql`SELECT id FROM aleph_cases WHERE project_id=${projectId}
        AND id=${record.id} AND revision=${record.revision}`;
        if (!current || (yield* inspect(projectId, record)).inputs.proof !== proof)
          return yield* inputChanged();
      }),
    );
    return { key, proof, ...previewWorkspaceText(previous, next) } satisfies WorkspaceInputPreview;
  });
  return { inspect, source, bindLink, preview, coherent };
}
export type WorkspaceLineage = ReturnType<typeof makeWorkspaceLineage>;
