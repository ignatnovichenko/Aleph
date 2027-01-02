import * as Schema from "effect/Schema";
import {
  isPortableWorkspaceText,
  resolveWorkspace,
  type WorkspaceSave,
  type WorkspaceStep,
  type WorkspaceMethod,
  type WorkspaceDesign,
} from "@t3tools/tasks-contracts/v1";
import { randomUUID } from "../../../../apps/web/src/lib/utils.ts";

// A by-value, pre-order outline. Depth is presentation order, not an identifier.
// No filenames, agent references, provider options or free-form instructions.
const format = "aleph.workspace/1";
const depth = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 63 }));
const title = Schema.String.check(Schema.isMaxLength(160));
const Outline = Schema.Struct({
  format: Schema.Literal(format),
  name: title,
  rows: Schema.Array(
    Schema.Union([
      Schema.Struct({ kind: Schema.Literal("group"), depth, name: title }),
      Schema.Struct({
        kind: Schema.Literal("stage"),
        depth,
        name: title,
        role: title,
        checks: Schema.String.check(Schema.isMaxLength(6000)),
        stopWhen: Schema.String.check(Schema.isMaxLength(4000)),
      }),
    ]),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(1024)),
});
const decode = Schema.decodeUnknownSync(Outline, { onExcessProperty: "error" });
const maxBytes = 2_000_000;
type Entry = (typeof Outline.Type)["rows"][number];
type Transfer = NonNullable<WorkspaceSave["portable"]>;
export type EntryDraft = Entry & {
  readonly localId: string;
  readonly instruction: string;
  readonly assignment: Transfer["assignments"][number] | null;
};
export type TemplateDraft = {
  readonly name: string;
  readonly localId: string;
  readonly rows: readonly EntryDraft[];
};
export type TemplateOrigin =
  | { kind: "export"; method: WorkspaceMethod; methods: readonly WorkspaceMethod[] }
  | { kind: "file"; draft: TemplateDraft }
  | { kind: "design"; design: WorkspaceDesign; proposal: NonNullable<Transfer["proposal"]> };

function local(row: Entry, instruction = ""): EntryDraft {
  return { ...row, instruction, localId: randomUUID(), assignment: null };
}
export function validTitle(value: string) {
  return !!value.trim() && !/[\n\r\u2028\u2029]/u.test(value) && isPortableWorkspaceText(value);
}
export function validEntry(row: Entry) {
  return (
    validTitle(row.name) &&
    (row.kind === "group" ||
      (validTitle(row.role) &&
        !!row.checks.trim() &&
        isPortableWorkspaceText(row.checks) &&
        isPortableWorkspaceText(row.stopWhen)))
  );
}

export async function readTemplate(file: File): Promise<TemplateDraft | null> {
  if (file.size > maxBytes || !file.size) return null;
  try {
    const data = decode(JSON.parse(await file.text()));
    if (!validTitle(data.name)) return null;
    let level = 0,
      groups = 0,
      stages = 0;
    for (const [i, row] of data.rows.entries()) {
      if (!validEntry(row) || row.depth > level) return null;
      level = row.depth;
      if (row.kind === "group") {
        // Every group must contain at least one child. No skipped parents.
        if (++groups > 512 || data.rows[i + 1]?.depth !== ++level) return null;
      } else if (++stages > 512) return null;
    }
    return { name: data.name, localId: randomUUID(), rows: data.rows.map((row) => local(row)) };
  } catch {
    return null;
  }
}

export function prepareTemplate(origin: TemplateOrigin, roleLabel: string): TemplateDraft {
  if (origin.kind === "file") return origin.draft;
  const localId = randomUUID();
  if (origin.kind === "design")
    return {
      localId,
      name: origin.design.name,
      rows: origin.design.stages.map(({ name, role, checks, stopWhen, outcome }) =>
        local({ kind: "stage", depth: 0, name, role, checks, stopWhen }, outcome),
      ),
    };
  // Called only for a library entry which passed resolveWorkspace. Still bound
  // the traversal and never touch case data, even when nested methods repeat.
  const methods = new Map(origin.methods.map((m) => [m.id, m]));
  const roles = new Map<string, string>();
  const rows: EntryDraft[] = [];
  const scrub = (s: string) => (isPortableWorkspaceText(s) ? s : "");
  const nameOf = (name: string) => (validTitle(name) ? name : "");
  const visit = (m: WorkspaceMethod, level: number): boolean => {
    if (level > 63) return false;
    for (const step of m.steps) {
      if (rows.length >= 1024) return false;
      if (step.kind === "include") {
        const child = methods.get(step.id);
        if (!child) return false;
        rows.push(local({ kind: "group", depth: level, name: nameOf(child.name) }));
        if (!visit(child, level + 1)) return false;
      } else {
        const generic = roles.get(step.agentId) ?? roleLabel + " " + (roles.size + 1);
        roles.set(step.agentId, generic);
        rows.push(
          local({
            kind: "stage",
            depth: level,
            name: nameOf(step.name),
            role: step.role ? nameOf(step.role) : generic,
            checks: scrub(step.checks),
            stopWhen: scrub(step.stopWhen),
          }),
        );
      }
    }
    return true;
  };
  return { localId, name: nameOf(origin.method.name), rows: visit(origin.method, 0) ? rows : [] };
}

export function downloadTemplate(draft: TemplateDraft) {
  // Construct a fresh allowlist. Do not spread an editor row into the file.
  const rows = draft.rows.map((entry): Entry =>
    entry.kind === "group"
      ? { kind: "group", depth: entry.depth, name: entry.name.trim() }
      : {
          kind: "stage",
          depth: entry.depth,
          name: entry.name.trim(),
          role: entry.role.trim(),
          checks: entry.checks.trim(),
          stopWhen: entry.stopWhen.trim(),
        },
  );
  const name = draft.name.trim();
  if (
    !validTitle(name) ||
    !rows.every(validEntry) ||
    rows.filter((r) => r.kind === "group").length > 512
  )
    return false;
  const data = new Blob(
    [JSON.stringify({ format, name, rows } satisfies typeof Outline.Type, null, 2)],
    { type: "application/json" },
  );
  if (data.size > maxBytes) return false;
  const url = URL.createObjectURL(data);
  const a = document.createElement("a");
  a.href = url;
  a.download = "aleph.workspace.json";
  try {
    a.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
  return true;
}

export function localMethods(
  draft: TemplateDraft,
  proposal: Transfer["proposal"],
): Omit<WorkspaceSave, "projectId"> | null {
  const root = {
    name: draft.name.trim(),
    id: draft.localId,
    version: 0,
    steps: [] as WorkspaceStep[],
  };
  const parents = [root],
    nested: WorkspaceMethod[] = [],
    assignments: Transfer["assignments"][number][] = [];
  for (const entry of draft.rows) {
    const parent = parents[entry.depth];
    if (!parent) return null;
    parents.length = entry.depth + 1;
    if (entry.kind === "group") {
      const group = {
        name: entry.name.trim(),
        id: entry.localId,
        version: 0,
        steps: [] as WorkspaceStep[],
      };
      parent.steps.push({ kind: "include", id: group.id });
      nested.push(group);
      parents.push(group);
    } else {
      if (!entry.assignment) return null;
      assignments.push(entry.assignment);
      parent.steps.push({
        kind: "stage",
        name: entry.name.trim(),
        agentId: entry.assignment.agentId,
        role: entry.role.trim(),
        instruction: entry.instruction.trim(),
        checks: entry.checks.trim(),
        stopWhen: entry.stopWhen.trim(),
        review: true,
        templates: [],
        tools: "",
        skills: "",
        example: "",
      });
    }
  }
  if (!resolveWorkspace([root, ...nested], root.id).ok) return null;
  return { method: root, portable: { nested, assignments, ...(proposal ? { proposal } : {}) } };
}
