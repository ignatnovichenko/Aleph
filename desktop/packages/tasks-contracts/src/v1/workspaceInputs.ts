import { NonNegativeInt, PositiveInt, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";

const Id = TrimmedNonEmptyString.check(Schema.isMaxLength(512));
const Proof = TrimmedNonEmptyString.check(Schema.isPattern(/^[a-f0-9]{64}$/));
const Title = TrimmedNonEmptyString.check(Schema.isMaxLength(512));
const Kind = Schema.Literals(["artifact", "case", "template", "receipt", "file"]);

// Server-owned snapshots are appended after fresh file grants. A launch never
// accepts a path or a reusable attachment id from the client.
export const WorkspaceLink = Schema.Struct({
  kind: Schema.Literals(["artifact", "case"]),
  id: Id,
  version: PositiveInt,
});
export type WorkspaceLink = typeof WorkspaceLink.Type;
export const MAX_WORKSPACE_LINKS = 16;

export function workspaceLinkName(name: string, version: number) {
  const stem = name
    .normalize("NFC")
    .replace(/[^\p{L}\p{N}_. -]/gu, "_")
    .trim()
    .slice(0, 120);
  return (stem || "source") + "-v" + version + ".txt";
}

export const InputNotice = Schema.Struct({
  // Used to wake a snoozed item if the same source changes again.
  token: Schema.optional(Proof),
  // Project-bound opaque change ids let the Inbox group shared causes without exposing contents.
  causes: Schema.optional(Schema.Array(Proof)),
  from: NonNegativeInt,
  count: PositiveInt,
});
export type InputNotice = typeof InputNotice.Type;

// A slot is stable across revisions, even after renaming an attachment.
// The index carries ids, a count, an opaque revision and a stage number. Names, slots and
// evidence are returned exclusively in the single-case projection.
export const WorkspaceInput = Schema.Struct({
  key: Id,
  kind: Kind,
  name: Title,
  version: PositiveInt,
  latest: Schema.NullOr(PositiveInt),
  offered: Schema.optional(Title),
  stages: Schema.Array(NonNegativeInt),
  changed: Schema.Boolean,
  retained: Schema.Boolean,
  mustRepeat: Schema.optional(Schema.Boolean),
  blocked: Schema.optional(Schema.Literals(["missing", "dependency", "access", "conflict"])),
  upstream: Schema.optional(Id),
  via: Schema.optional(NonNegativeInt),
});
export type WorkspaceInput = typeof WorkspaceInput.Type;
export const WorkspaceInputs = Schema.Struct({
  proof: Proof,
  items: Schema.Array(WorkspaceInput),
  active: NonNegativeInt,
  unresolved: NonNegativeInt,
  dependents: NonNegativeInt,
});
export type WorkspaceInputs = typeof WorkspaceInputs.Type;

export const WorkspaceInputDecision = Schema.Struct({
  proof: Proof,
  choices: Schema.Array(
    Schema.Struct({
      key: Id,
      action: Schema.Literals(["update", "keep", "replace"]),
    }),
  ).check(Schema.isMinLength(1)),
});
export type WorkspaceInputDecision = typeof WorkspaceInputDecision.Type;
export const WorkspaceInputPreview = Schema.Struct({
  key: Id,
  proof: Proof,
  previous: Schema.NullOr(Schema.String),
  next: Schema.NullOr(Schema.String),
  clipped: Schema.Boolean,
  offset: NonNegativeInt,
});
export type WorkspaceInputPreview = typeof WorkspaceInputPreview.Type;

// Keep the changed passage in view even with a long identical preamble.
// Return complete UTF-16 code points at both boundaries.
export function previewWorkspaceText(previous: string | null, next: string | null) {
  let offset = 0;
  if (previous && next) {
    const limit = Math.min(previous.length, next.length);
    while (offset < limit && previous[offset] === next[offset]) offset++;
    if (offset === limit && previous.length === next.length) offset = 0;
    offset = Math.max(0, offset - 450);
  }
  const split = (s: string | null, index: number) =>
    s &&
    index > 0 &&
    index < s.length &&
    s.charCodeAt(index) >= 0xdc00 &&
    s.charCodeAt(index) <= 0xdfff;
  if (split(previous, offset) || split(next, offset)) offset--;
  const end = offset + 3600;
  const slice = (s: string | null) => s?.slice(offset, split(s, end) ? end + 1 : end) ?? null;
  return {
    offset,
    clipped: !!offset || (previous?.length ?? 0) > end || (next?.length ?? 0) > end,
    previous: slice(previous),
    next: slice(next),
  };
}

export const InputChange = Schema.Struct({
  key: Id,
  kind: Kind,
  name: Title,
  version: PositiveInt,
  latest: Schema.NullOr(PositiveInt),
  offered: Schema.optional(Title),
  action: Schema.Literals(["update", "keep", "replace"]),
  stages: Schema.Array(NonNegativeInt),
});
export type InputChange = typeof InputChange.Type;

// The next scheduling boundary can span several already accepted steps.
export function nextWorkspaceBoundary(record: {
  readonly current: number;
  readonly count: number;
  readonly preserved?: readonly { readonly stage: number; readonly decision: string }[] | undefined;
}) {
  const kept = new Set(
    record.preserved
      ?.filter((item) => item.decision === "passed" || item.decision === "approved")
      .map((item) => item.stage),
  );
  let next = record.current + 1;
  while (next < record.count && kept.has(next)) next++;
  return next;
}

/** A stage receives only its explicit files and, optionally, the immediately
 * preceding result. An independent stage breaks the chain. Never infer data
 * flow from the order of steps, common workers or matching file names. */
export function affectedWorkspaceStages(
  stages: readonly { readonly receivePrevious: boolean }[],
  direct: Iterable<number>,
) {
  const sources = new Set(direct);
  const affected = new Map<number, "source" | "previous">();
  for (const [i, stage] of stages.entries()) {
    if (sources.has(i)) affected.set(i, "source");
    else if (stage.receivePrevious && affected.has(i - 1)) affected.set(i, "previous");
  }
  return affected;
}
