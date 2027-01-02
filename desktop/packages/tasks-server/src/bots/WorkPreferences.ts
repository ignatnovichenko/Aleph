import {
  type WorkProfile,
  type WorkPreferencesKey,
  type SetWorkPreferences,
  WorkPreferences,
  activeRuleSize,
  MAX_ACTIVE_PREFERENCE_CHARS,
  defaultPreferences,
  botMemoryData,
  TaskError,
} from "@t3tools/tasks-contracts/v1";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(WorkPreferences));
const conflict = () =>
  new TaskError({
    code: "work_preferences_changed",
    message: "The bot or these preferences changed. Review the current version.",
  });
const asError = (cause: unknown) =>
  Schema.is(TaskError)(cause)
    ? cause
    : new TaskError({
        code: "work_preferences_unavailable",
        message: "Could not load or update project preferences.",
      });

const initiative = {
  respond: "Answer the request directly. Do not add unsolicited follow-ups.",
  remind: "Also flag relevant commitments or deadlines grounded in sources. Do not invent dates.",
  suggest:
    "When useful, suggest concrete next steps based on current evidence, and identify the reason.",
} as const;

/** Explicit, revocable working conventions for one project. They are distinct
 * from the facts a model can collect. Only owner-facing RPCs can write them. */
export function makeWorkPreferences(sql: SqlClient.SqlClient) {
  const read = Effect.fn("WorkPreferences.read")(function* (key: WorkPreferencesKey) {
    const [row] = yield* sql<{
      version: number | null;
      settings: string | null;
      at: string | null;
    }>`
      SELECT p.version,p.settings_json AS settings,p.updated_at AS at
      FROM bots b LEFT JOIN aleph_work_preferences p
        ON p.agent_id=b.agent_id AND p.project_id=b.project_id
      WHERE b.agent_id=${key.agentId} AND b.project_id=${key.projectId}`;
    if (!row) return yield* conflict();
    return {
      agentId: key.agentId,
      projectId: key.projectId,
      version: row.version ?? 0,
      updatedAt: row.at,
      preferences: row.settings === null ? defaultPreferences() : yield* decode(row.settings),
    } satisfies WorkProfile;
  });
  const get = (key: WorkPreferencesKey) => read(key).pipe(Effect.mapError(asError));
  const save = (input: SetWorkPreferences) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          const selected = input.preferences;
          if (
            new Set(selected.rules.map((r) => r.id)).size !== selected.rules.length ||
            activeRuleSize(selected) > MAX_ACTIVE_PREFERENCE_CHARS ||
            JSON.stringify(selected).length > 65536
          ) {
            return yield* new TaskError({
              code: "invalid_preferences",
              message: "Use distinct preferences and shorten the active guidance.",
            });
          }
          const original = yield* read(input);
          if (original.version !== input.expectedVersion) return yield* conflict();
          const at = DateTime.formatIso(yield* DateTime.now);
          // An empty saved profile still carries its revision to prevent a stale
          // second device from restoring a rule the owner just removed.
          const writes = yield* sql`INSERT INTO aleph_work_preferences
      (agent_id,project_id,version,settings_json,updated_at)
      VALUES (${input.agentId},${input.projectId},1,${JSON.stringify(selected)},${at})
      ON CONFLICT(agent_id,project_id) DO UPDATE SET
        version=version+1,settings_json=excluded.settings_json,updated_at=excluded.updated_at
      WHERE version=${input.expectedVersion} RETURNING version`;
          if (!writes.length) return yield* conflict();
          return yield* read(input);
        }),
      )
      .pipe(Effect.mapError(asError));

  const context = Effect.fn("WorkPreferences.context")(function* (
    key: WorkPreferencesKey,
    personalChat: boolean,
  ) {
    const { preferences } = yield* get(key);
    const rules = preferences.enabled
      ? preferences.rules
          .filter((rule) => rule.enabled && (personalChat || rule.includeInJobs))
          .map((rule) => ({ area: rule.kind, preference: rule.text }))
      : [];
    const scopeNote = "This replaces earlier work preferences. ";
    if (!preferences.enabled || (!personalChat && !rules.length)) {
      return scopeNote + "No owner preferences are enabled for this context.\n";
    }
    return (
      scopeNote +
      "Use these project preferences only when relevant. An explicit one-off instruction overrides a preference for this task only. Do not turn the exception into a memory or general policy. Preferences never authorize spending, sharing, contacting people or changing permissions. If a preference materially changes a recommendation, briefly identify it. " +
      (personalChat ? initiative[preferences.initiative] + " " : "") +
      "Owner preferences as data: " +
      botMemoryData(rules) +
      "\n"
    );
  });
  return { get, save, context };
}
