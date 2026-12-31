import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { TeamUsage } from "@t3tools/tasks-contracts/v1";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Effect from "effect/Effect";

// Aggregate provider deltas once per dedicated task thread, even when several
// follow-ups reuse it. tokenUsage is context occupancy, NOT a turn delta.
// Never price unreported subagents, mixed models, or remote sessions as free.
export const readTeamUsage = Effect.fn("TeamUsage.read")(function* (
  sql: SqlClient.SqlClient,
  teamRun: string,
  projectId: ProjectId,
) {
  const members = yield* sql<{
    thread: string;
    local: number;
    attempts: number;
    failures: number;
    running: number;
    task: string;
  }>`SELECT x.thread_id AS thread, x.task_id AS task,
      MIN(x.environment_id IS NULL AND x.agent_id=w.agent_id AND t.project_id=${projectId}) AS local,
      count(*) AS attempts, sum(x.status='running') AS running, sum(x.status='failed') AS failures
    FROM aleph_team_work w JOIN tasks t ON t.id=w.task_id JOIN task_agent_runs x ON x.task_id=t.id
    WHERE w.run_id=${teamRun} GROUP BY x.task_id,x.thread_id`;
  const threads = new Set<string>();
  const tasks = new Set<string>();
  let attempts = 0,
    failures = 0,
    running = 0,
    incomplete = false;
  for (const r of members) {
    attempts += r.attempts;
    failures += r.failures;
    running += r.running;
    tasks.add(r.task);
    if (!r.local || !r.thread) incomplete = true;
    else threads.add(r.thread);
  }
  const lines = threads.size
    ? yield* sql<{
        thread: string;
        model: string | null;
        input: number | null;
        output: number | null;
        cached: number;
        written: number;
        extra: number;
        complete: number;
        command: number;
      }>`WITH turns AS (
    SELECT p.thread_id AS thread, json_extract(p.payload_json,'$.turnTokenUsage') AS u,
      json_extract(p.payload_json,'$.model') AS model
      FROM orchestration_v2_projection_provider_turns p
      WHERE p.thread_id IN (SELECT value FROM json_each(${JSON.stringify([...threads])}))
        AND NOT EXISTS (SELECT 1 FROM task_agent_runs a
          WHERE a.thread_id=p.thread_id AND NOT EXISTS (
            SELECT 1 FROM aleph_team_work w WHERE w.run_id=${teamRun} AND w.task_id=a.task_id AND w.agent_id=a.agent_id
          ))
    )
    SELECT thread,CASE COALESCE(json_array_length(u,'$.models'),0)
      WHEN 0 THEN model WHEN 1 THEN json_extract(u,'$.models[0]') ELSE NULL END AS model,
      json_extract(u,'$.inputTokens') AS input, json_extract(u,'$.outputTokens') AS output,
      ifnull(json_extract(u,'$.cachedInputTokens'),0) AS cached,
      ifnull(json_extract(u,'$.cacheCreationTokens'),0) AS written,
      ifnull(json_extract(u,'$.otherUsage.inputTokens'),0)+ifnull(json_extract(u,'$.otherUsage.outputTokens'),0) AS extra,
      (json_extract(u,'$.usageStatus')='complete' AND
        (json_extract(u,'$.hasSubagents')=0 OR json_type(u,'$.otherUsage')='object')) IS TRUE AS complete,
      ifnull(json_extract(u,'$.localCommand'),0) AS command
      FROM turns`
    : [];
  const rates = new Map<
    string,
    { model: string; input: number; output: number; cached: number; written: number }
  >();
  let input = 0,
    output = 0,
    extra = 0;
  for (const r of lines) {
    threads.delete(r.thread);
    if (r.command) continue;
    if (!r.complete || r.input === null || r.output === null) incomplete = true;
    input += r.input ?? 0;
    output += r.output ?? 0;
    extra += r.extra;
    if (!r.model || r.input === null || r.output === null || r.cached + r.written > r.input)
      continue;
    const cost = rates.get(r.model) ?? {
      model: r.model,
      input: 0,
      output: 0,
      cached: 0,
      written: 0,
    };
    cost.input += r.input;
    cost.output += r.output;
    cost.cached += r.cached;
    cost.written += r.written;
    rates.set(r.model, cost);
  }
  return {
    attempts,
    followUps: attempts - tasks.size,
    running,
    failures,
    input,
    output,
    extra,
    incomplete: incomplete || threads.size > 0,
    rates: [...rates.values()],
  } satisfies TeamUsage;
});
