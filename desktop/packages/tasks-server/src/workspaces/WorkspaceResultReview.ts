import type { AuthSessionId, IsoDateTime, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  workspaceResult,
  type WorkspaceCase,
  type ReviewFinding,
  type ReviewPassage,
  type ReviewSource,
  type ReviewVerdict,
  type WorkspaceReviewCopy,
  type WorkspacePeer,
  type WorkspaceResultsRequest,
} from "@t3tools/tasks-contracts/v1";
import { literalPhrase } from "./DecisionGraph.ts";
import { workspaceProof } from "./WorkspaceProof.ts";

type Command = WorkspaceResultsRequest["command"];
type Group = Extract<Command, { kind: "compare" | "apply" }>;
export type Audit = Extract<Command, { kind: "prepare" | "verify" | "record" }>;
export const validPassages = (text: string, items: readonly ReviewPassage[]) => {
  let end = 0;
  let length = 0;
  for (const item of items) {
    if (item.start < end || !text.startsWith(item.text, item.start) || !item.text.trim())
      return false;
    end = item.start + item.text.length;
    length += item.text.length;
  }
  return items.length > 0 && items.length <= 12 && length <= 12000;
};

const empty: ReviewVerdict = {
  status: "unverified",
  source: null,
  quote: "",
  reason: "",
  suggestion: "",
};

export function groundedFindings(
  items: readonly ReviewPassage[],
  sources: readonly ReviewSource[],
  verdicts: readonly ReviewVerdict[],
): ReviewFinding[] {
  return items.map((item, index) => {
    const verdict = verdicts[index];
    if (!verdict || !verdict.reason.trim()) return { ...item, ...empty };
    if (verdict.status === "unverified")
      return { ...item, ...empty, reason: verdict.reason.trim() };
    const source = verdict.source === null ? null : sources[verdict.source];
    const quote = verdict.quote.trim();
    if (!source || !quote || !source.text.includes(quote)) return { ...item, ...empty };
    return {
      ...item,
      ...verdict,
      quote,
      reason: verdict.reason.trim(),
      suggestion: verdict.status === "disputed" ? verdict.suggestion.trim() : "",
    };
  });
}

// The isolated text runner returns a string. Never infer support from prose,
// a repeated answer, a missing item, or a quotation absent from the source.
export function parseReviewAnswer(answer: string, count: number): ReviewVerdict[] {
  const values: ReviewVerdict[] = Array.from({ length: count }, () => empty);
  let rows: unknown;
  try {
    rows = JSON.parse(
      answer
        .trim()
        .replace(/^```(?:json)?\s*/iu, "")
        .replace(/\s*```$/u, ""),
    );
  } catch {
    return values;
  }
  if (!Array.isArray(rows)) return values;
  const seen = new Set<number>();
  for (const raw of rows) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const id = row.item;
    if (typeof id !== "number" || !Number.isInteger(id) || id < 1 || id > count) continue;
    const index = id - 1;
    if (seen.has(id)) {
      values[index] = empty;
      continue;
    }
    seen.add(id);
    const { status, reason, quote, source, suggestion } = row;
    if (typeof reason !== "string" || reason.length > 1200) continue;
    if (status === "unverified") {
      values[index] = { ...empty, reason };
      continue;
    }
    if (
      (status !== "supported" && status !== "disputed") ||
      typeof quote !== "string" ||
      quote.length > 1000 ||
      typeof source !== "number" ||
      !Number.isInteger(source) ||
      source < 1
    )
      continue;
    values[index] = {
      status,
      reason,
      quote,
      source: source - 1,
      suggestion: typeof suggestion === "string" && suggestion.length <= 1600 ? suggestion : "",
    };
  }
  return values;
}

const reviewOf = (record: WorkspaceCase) =>
  record.ownerReview?.assessment ??
  (record.phase === "done" ? record.history.at(-1)?.ownerReview?.assessment : undefined);

function protectedRange(record: WorkspaceCase, start: number, end: number) {
  const review = reviewOf(record);
  if (
    review?.items.some((item) => {
      const right = item.start + item.text.length;
      return (
        start < right &&
        end > item.start &&
        (item.status === "supported" || start < item.start || end > right)
      );
    })
  )
    return true;
  const text = workspaceResult(record) ?? "";
  for (const entry of record.history) {
    if (entry.stage !== record.current || !entry.partial) continue;
    const accepted = entry.partial.accepted;
    const offset = text.indexOf(accepted, Math.max(0, start - accepted.length + 1));
    if (offset !== -1 && offset < end) return true;
  }
  return false;
}
type Patch = { start: number; previous: string; next: string };
const permitted = (source: string, edits: number, patch: Patch) =>
  edits < 100 &&
  source.length - patch.previous.length + patch.next.length <= 200_000 &&
  !!patch.previous.trim() &&
  !!patch.next.trim() &&
  patch.previous !== patch.next &&
  !patch.next.includes("\0") &&
  !/[\p{Cs}]/u.test(patch.next) &&
  patch.start >= 0 &&
  source.startsWith(patch.previous, patch.start);

export function applyResultPatch(
  record: WorkspaceCase,
  patch: Patch,
  at: IsoDateTime,
  group: boolean,
): WorkspaceReviewCopy | null {
  const text = workspaceResult(record);
  const review = reviewOf(record);
  const edits = record.ownerReview?.edits ?? [];
  const { start, previous, next } = patch;
  const end = start + previous.length;
  if (!text || !permitted(text, edits.length, patch) || protectedRange(record, start, end))
    return null;
  const delta = next.length - previous.length;
  const adjusted = review?.items.map((item): ReviewFinding => {
    if (item.start >= end) return { ...item, start: item.start + delta };
    if (item.start + item.text.length <= start) return item;
    return {
      ...item,
      status: "revised",
      suggestion: "",
      text: item.text.slice(0, start - item.start) + next + item.text.slice(end - item.start),
    };
  });
  const result = text.slice(0, start) + next + text.slice(end);
  if (
    adjusted?.some((item) => item.text.length > 1600 || !result.startsWith(item.text, item.start))
  )
    return null;
  return {
    text: result,
    edits: [...edits, { ...patch, at, group }],
    ...(review && adjusted ? { assessment: { ...review, items: adjusted } } : {}),
  };
}

export function previewPeer(
  record: WorkspaceCase,
  command: Group,
  projectId: ProjectId,
  session: AuthSessionId,
) {
  const text = workspaceResult(record);
  const stage = record.stages[record.current];
  if (
    !stage ||
    !text?.trim() ||
    record.method.id !== command.methodId ||
    (record.phase !== "done" && (record.phase !== "review" || !record.pending?.canApprove))
  )
    return null;
  const previous = command.previous.trim();
  const next = command.next.trim();
  const group = workspaceProof([
    record.phase,
    record.current,
    stage.path,
    stage.name,
    stage.checks,
  ]);
  let start = -1;
  let repeated = false;
  if (previous) {
    for (const found of text.matchAll(literalPhrase(previous))) {
      if (found[0] !== previous) continue;
      if (start !== -1) {
        repeated = true;
        break;
      }
      start = found.index;
    }
  }
  const patch = { start, previous, next };
  const match = start === -1 ? "" : previous;
  const offset = Math.max(0, start);
  const end = offset + match.length;
  const left = Math.max(0, offset - 160),
    right = Math.min(text.length, end + (match ? 180 : 340));
  const proof = workspaceProof([
    session,
    projectId,
    command.batchId ?? null,
    record.id,
    record.revision,
    record.taskId,
    group,
    text,
    patch,
  ]);
  const peer: WorkspacePeer = {
    id: record.id,
    taskId: record.taskId,
    revision: record.revision,
    phase: record.phase,
    proof,
    group,
    name: record.name,
    step: stage.name,
    version: record.method.version,
    before: (left ? "…" : "") + text.slice(left, offset),
    match,
    after: text.slice(end, right) + (right < text.length ? "…" : ""),
    state:
      start < 0
        ? "missing"
        : repeated
          ? "ambiguous"
          : protectedRange(record, start, end)
            ? "locked"
            : !next || next === previous
              ? "unchanged"
              : !applyResultPatch(record, patch, record.updatedAt, true)
                ? "limit"
                : "match",
  };
  return { peer, patch };
}

export function commonPassages(records: readonly WorkspaceCase[]) {
  const counts = new Map<string, number>();
  for (const record of records) {
    const text = workspaceResult(record)?.slice(0, 8000) ?? "";
    const seen = new Set<string>();
    for (const part of text.split(/(?:\n+|(?<=[.!?])\s+)/u, 80)) {
      const phrase = part.trim();
      if (phrase.length >= 3 && phrase.length <= 180) seen.add(phrase);
      const words = phrase.split(/\s+/u, 24);
      if (words.length > 3) {
        for (let i = 0; i < words.length - 1; i += 2) {
          const value = words.slice(i, i + 3).join(" ");
          if (value.length >= 6 && value.length <= 80 && phrase.includes(value)) seen.add(value);
        }
      }
      if (seen.size >= 100) break;
    }
    for (const value of seen) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  const result: { text: string; count: number }[] = [];
  for (const [text, count] of Array.from(counts)
    .filter(([, n]) => n > 1)
    .sort(([x, a], [y, b]) => b - a || y.length - x.length)) {
    if (result.some((entry) => entry.text.includes(text))) continue;
    result.push({ text, count });
    if (result.length >= 8) break;
  }
  return result;
}
