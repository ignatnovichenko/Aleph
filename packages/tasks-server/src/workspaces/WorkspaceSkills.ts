import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import { isProviderWorkspaceSnapshotCurrent } from "@t3tools/contracts/server";
import { SKILL_MENTION_PATTERN } from "@t3tools/shared/composerInlineTokens";
import { fileContentRevision } from "@t3tools/shared/fileContentRevision";
import {
  TaskError,
  availableWorkspaceSkills,
  type TaskAgent,
  type WorkspaceSkill,
} from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { ProviderRegistry, ProjectStoreV2 } from "../../../../apps/server/src/extensionApi.ts";

const missing = () =>
  new TaskError({
    code: "workspace_skill",
    message:
      "The chosen skill is unavailable to this bot in this project. Check the stage and current provider.",
  });

// No path supplied by a caller can cause a file read. At handoff the
// provider's own catalog is resolved again in this project's actual root.
// Refreshing may open a provider, so never do it inside a SQL transaction.
export const makeWorkspaceSkills = Effect.gen(function* () {
  const providers = yield* Effect.serviceOption(ProviderRegistry);
  const projects = yield* Effect.serviceOption(ProjectStoreV2);
  return Effect.fn("WorkspaceSkills.lookup")(function* (
    projectId: ProjectId,
    agent: TaskAgent,
    skill: WorkspaceSkill,
    refresh: boolean,
  ) {
    if (
      Option.isNone(providers) ||
      Option.isNone(projects) ||
      agent.config.modelSelection.instanceId !== skill.instanceId
    )
      return yield* missing();
    const project = yield* projects.value.getShell(projectId);
    if (Option.isNone(project)) return yield* missing();
    const cwd = project.value.workspaceRoot;
    const catalog = yield* refresh
      ? providers.value.refreshWorkspaceSnapshot({ instanceId: skill.instanceId, cwd })
      : providers.value.getProviders;
    const provider = catalog.find((p) => p.instanceId === skill.instanceId);
    // Failed refreshes preserve the old catalog. Don't hand a new case to
    // a skill solely because a stale snapshot still contains it.
    if (refresh) {
      const snapshot = provider?.workspaceSnapshots?.find((s) => s.cwd === cwd);
      if (
        !snapshot ||
        !isProviderWorkspaceSnapshotCurrent(snapshot, DateTime.toEpochMillis(yield* DateTime.now))
      )
        return yield* missing();
    }
    const entry = availableWorkspaceSkills(provider, cwd, agent).find((s) => s.name === skill.name);
    if (
      !provider ||
      provider.driver !== skill.driver ||
      !entry ||
      fileContentRevision(entry.path) !== skill.source
    )
      return yield* missing();
    return entry.name;
  });
});

// Match the composer's native skill syntax. A previous report, file name
// or free-form field must not accidentally activate the provider's command
// parser. JSON-escape mention sigils in the body before adding the one
// reviewed reference, keeping normal currency amounts intact.
export function workspacePrompt(text: string, skill?: string) {
  const plain = text.replace(
    SKILL_MENTION_PATTERN,
    (match: string, prefix: string, name: string) => {
      const sigil = match.codePointAt(prefix.length)!;
      const escaped =
        sigil > 65535
          ? "\\u{" + sigil.toString(16) + "}"
          : "\\u" + sigil.toString(16).padStart(4, "0");
      return prefix + escaped + name;
    },
  );
  return skill ? "$" + skill + "\n" + plain : plain;
}
