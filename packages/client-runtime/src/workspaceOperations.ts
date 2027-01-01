import { parseDelimitedPreview } from "@t3tools/shared/delimitedPreview";
import {
  MAX_WORKSPACE_BATCH,
  type BatchPlan,
  type BatchRow,
  type Bot,
  type ExpandedStage,
  type TaskAgentId,
} from "@t3tools/tasks-contracts/v1";

export type BatchFormat = "lines" | "csv" | "tsv";
export type BatchGrid = {
  rows: readonly (readonly string[])[];
  columns: number;
  error: "size" | "format" | null;
};

export function readBatchGrid(text: string, format: BatchFormat): BatchGrid {
  const invalid = (error: BatchGrid["error"]): BatchGrid => ({ error, rows: [], columns: 0 });
  if (text.length > 1_000_000) return invalid("size");
  if (text.includes("\u0000") || text.includes("\uFFFD")) return invalid("format");
  if (!text.trim()) return invalid(null);
  const input = text.replace(/^\uFEFF/u, "").replace(/\r\n?/gu, "\n");
  const parsed =
    format === "lines"
      ? { rows: input.split("\n", MAX_WORKSPACE_BATCH + 3).map((s) => [s]), truncated: false }
      : parseDelimitedPreview(input, format === "csv" ? "," : "\t", {
          maxRows: MAX_WORKSPACE_BATCH + 2,
          maxColumns: 32,
          maxCellLength: 4000,
        });
  if (parsed.truncated || parsed.rows.length > MAX_WORKSPACE_BATCH + 2) return invalid("size");
  const rows = parsed.rows.filter((row) => row.some((cell) => cell.trim().length > 0));
  const columns = rows[0]?.length ?? 0;
  if (rows.some((row) => row.length !== columns)) return invalid("format");
  return { rows, columns, error: null };
}

export function prepareBatchRows(
  grid: BatchGrid,
  header: boolean,
  title: number,
  brief: number,
  shared: string,
) {
  const rows: BatchRow[] = [];
  const errors: number[] = [];
  for (const [i, row] of grid.rows.entries()) {
    if (i === 0 && header) continue;
    const name = row[title]?.trim() ?? "";
    const instructions = [shared.trim(), row[brief]?.trim()].filter(Boolean).join("\n\n");
    if (!name || name.length > 160 || /[\u0000-\u001f]/u.test(name) || instructions.length > 4000)
      errors.push(i + 1);
    rows.push({ name, instructions });
  }
  return {
    rows,
    errors,
    tooLarge: rows.length > MAX_WORKSPACE_BATCH || JSON.stringify(rows).length > 1_000_000,
  };
}

export function batchRecipients(
  stages: readonly ExpandedStage[],
  roster: ReadonlyMap<TaskAgentId, Bot>,
  previous: ReadonlySet<number>,
): BatchPlan | null {
  const root = stages[0]?.path[0];
  if (!root) return null;
  const versions = new Map<string, number>();
  const assignments: BatchPlan["assignments"][number][] = [];
  for (const [i, stage] of stages.entries()) {
    const agent = roster.get(stage.agentId)?.agent;
    if (
      !agent ||
      stage.specialists?.some((p) => roster.get(p.agentId)?.agent.updatedAt !== p.agentUpdatedAt)
    )
      return null;
    if (stage.skill && stage.skill.instanceId !== agent.config.modelSelection.instanceId)
      return null;
    for (const part of stage.path) versions.set(part.id, part.version);
    assignments.push({
      agentId: agent.id,
      agentUpdatedAt: agent.updatedAt,
      receivePrevious: i > 0 && previous.has(i),
    });
  }
  return {
    methodId: root.id,
    versions: Array.from(versions, ([id, version]) => ({ id, version })),
    assignments,
  };
}

export function reviewPassages(text: string) {
  const ranges: { start: number; text: string }[] = [];
  let covered = 0;
  // Offsets always refer to the unmodified task output. A selected clause
  // can include identical words elsewhere without making edits ambiguous.
  for (const sentence of text.matchAll(/[^\r\n]+?(?:[.!?](?=\s|$)|(?=[\r\n]|$))/gu)) {
    const raw = sentence[0];
    const value = raw.trim();
    const start = sentence.index + raw.length - raw.trimStart().length;
    if (!value) continue;
    let offset = 0;
    while (offset < value.length) {
      let end = Math.min(value.length, offset + 1500);
      if (end < value.length) {
        const space = value.lastIndexOf(" ", end);
        if (space > offset + 500) end = space;
        if (/[\uD800-\uDBFF]/u.test(value[end - 1]!)) end--;
      }
      const chunk = value.slice(offset, end);
      const content = chunk.trim();
      if (content) {
        ranges.push({
          start: start + offset + chunk.length - chunk.trimStart().length,
          text: content,
        });
        covered += content.length;
      }
      offset = end;
      if (ranges.length >= 12 || covered + 1500 > 12000) return ranges;
    }
  }
  return ranges;
}

export function exactSelection(text: string, from: number, to: number) {
  if (from < 0 || to <= from) return null;
  let start = 0,
    end = 0,
    display = 0;
  while (end < text.length && display < to) {
    if (display === from) start = end;
    if (text[end] === "\r" && text[end + 1] === "\n") end++;
    end++;
    display++;
  }
  if (display !== to) return null;
  const raw = text.slice(start, end);
  if (!raw.trim()) return null;
  return { start: start + raw.length - raw.trimStart().length, text: raw.trim() };
}
