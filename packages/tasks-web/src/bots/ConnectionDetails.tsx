import { useMemo, useState } from "react";
import { useGT, useMessages } from "gt-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  getProviderInstanceSummary,
  getProviderStatusKey,
} from "@t3tools/client-runtime/provider-status";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { DEFAULT_RUNTIME_MODE, type RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { isProviderWorkspaceSnapshotCurrent } from "@t3tools/contracts/server";
import {
  availableWorkspaceSkills,
  BOTS_RPC_METHODS,
  type Bot,
  type WorkspaceSkill,
} from "@t3tools/tasks-contracts/v1";
import { fileContentRevision } from "@t3tools/shared/fileContentRevision";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  resolveCompatibleRuntimeMode,
  resolveRuntimeModeOptions,
} from "../../../../apps/web/src/components/chat/runtimeModeConfig.ts";
import {
  deriveProviderInstanceEntries,
  providerInstanceEntriesFor,
  type ProviderInstanceEntry,
} from "../../../../apps/web/src/providerInstances.ts";
import {
  useEnvironmentProvidersIgnoringCheckedAt,
  usePrimaryEnvironmentId,
} from "../../../../apps/web/src/state/environments.ts";
import { useServerConfigs, useThreadShell } from "../../../../apps/web/src/state/entities.ts";
import { useEnvironmentScope } from "../../../../apps/web/src/state/session.ts";
import { useManagedPolicy } from "../../../../apps/web/src/state/managedPolicy.ts";
import {
  runtimeModeLimitsTarget,
  useProviderRuntimeModeLimits,
} from "../../../../apps/web/src/state/runtimeModeLimits.ts";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { openDesktopControl } from "../../../../apps/web/src/lib/alephDesktop.ts";
import type { TasksWebProject } from "../ui/shared.ts";
import type { Roster } from "../workspaces/Fields.tsx";

type Entry = ProviderInstanceEntry | undefined;
type Translate = ReturnType<typeof useGT>;

// Scope to this project's effective switches. Do not borrow the same instance
// ID from the primary machine, or start provider probes to fill missing data.
export function useProjectConnections(project: TasksWebProject | null) {
  const environments = useEnvironmentProvidersIgnoringCheckedAt();
  const configs = useServerConfigs();
  const providers = project ? environments.get(project.environmentId) : undefined;
  const settings = project ? configs.get(project.environmentId)?.settings : undefined;
  return useMemo(() => {
    const entries =
      settings && project
        ? providerInstanceEntriesFor(providers ?? [], settings, project.id)
        : deriveProviderInstanceEntries(providers ?? []);
    return new Map(entries.map((entry) => [entry.instanceId, entry]));
  }, [project, providers, settings]);
}

export function canConnectSkill(entry: Entry) {
  return entry?.driverKind === "codex" || entry?.driverKind === "claudeAgent";
}

function checkedSkills(entry: Entry, project: TasksWebProject, bot: Bot) {
  if (
    !entry ||
    bot.projectId !== project.id ||
    !canConnectSkill(entry) ||
    !entry.enabled ||
    !entry.installed
  )
    return undefined;
  const snapshot = entry.snapshot.workspaceSnapshots?.find((s) => s.cwd === project.workspaceRoot);
  if (
    !snapshot ||
    snapshot.fallbackCwd ||
    snapshot.slashCommandsPending ||
    !isProviderWorkspaceSnapshotCurrent(snapshot, Date.now())
  )
    return undefined;
  return availableWorkspaceSkills(entry.snapshot, project.workspaceRoot, bot.agent);
}

export function connectionWarning(gt: Translate, entry: Entry, mode: RuntimeMode, model: string) {
  if (!entry) return gt`Connection not reported`;
  const p = entry.snapshot;
  if (!entry.enabled) return gt`Off for this project`;
  if (!entry.isAvailable) return gt`Connection unavailable`;
  if (p.statusPending) return gt`Checking connection…`;
  if (!entry.installed) return gt`Check provider setup`;
  if (p.auth.status === "unauthenticated") return gt`Sign in first`;
  if (!resolveCompatibleRuntimeMode(mode, p.supportedRuntimeModes).modes.includes(mode))
    return gt`Permission mode not supported`;
  if (p.updateRequiredModels?.some((m) => m.slug === model))
    return gt`Update the provider to use this model`;
  const status = getProviderStatusKey(p, entry.enabled);
  if (status === "disabled" || status === "error") return gt`Connection unavailable`;
  if (status === "warning" || p.modelsRetained) return gt`Check connection`;
  return null;
}

export function stageWarning(
  gt: Translate,
  entry: Entry,
  project: TasksWebProject,
  bot: Bot,
  skill?: WorkspaceSkill,
) {
  const cfg = bot.agent.config;
  const issue = connectionWarning(
    gt,
    entry,
    cfg.runtimeMode ?? DEFAULT_RUNTIME_MODE,
    cfg.modelSelection.model,
  );
  if (issue || !entry || !skill) return issue;
  if (entry.instanceId !== skill.instanceId || entry.driverKind !== skill.driver)
    return gt`The bot changed providers. Reconnect its skill.`;
  const skills = checkedSkills(entry, project, bot);
  if (!skills) return gt`Skill availability will be checked at handoff.`;
  if (!skills.some((s) => s.name === skill.name && fileContentRevision(s.path) === skill.source))
    return gt`Recheck this skill in the workspace editor.`;
  return null;
}

export function useBotOptions(
  project: TasksWebProject | null,
  roster: Roster,
  skill?: WorkspaceSkill,
) {
  const gt = useGT();
  const entries = useProjectConnections(project);
  const options = Array.from(roster, ([id, bot]) => {
    const { modelSelection, runtimeMode } = bot.agent.config;
    const entry = entries.get(modelSelection.instanceId);
    if (!project) return { id, name: bot.agent.name, exactSkill: false };
    const issue = connectionWarning(
      gt,
      entry,
      runtimeMode ?? DEFAULT_RUNTIME_MODE,
      modelSelection.model,
    );
    // Keep a previous binding only for the same provider instance and catalog
    // reference, never for a similarly named skill from a different agent.
    const exactSkill =
      !!skill &&
      entry?.instanceId === skill.instanceId &&
      entry.driverKind === skill.driver &&
      !issue &&
      checkedSkills(entry, project, bot)?.some(
        (s) => s.name === skill.name && fileContentRevision(s.path) === skill.source,
      ) === true;
    const feature =
      issue ?? (exactSkill ? gt`Same skill` : canConnectSkill(entry) ? gt`Skill support` : null);
    const label = entry?.snapshot.acpProbe?.hermes ? "Hermes · ACP" : entry?.displayName;
    return { id, name: [bot.agent.name, label, feature].filter(Boolean).join(" · "), exactSkill };
  });
  return { options, entries };
}

// Only selected bots need the composer's folder-specific permission check.
// In particular, never issue this once per candidate or per stage in a case.
export function useBotModes(
  project: TasksWebProject | undefined | null,
  entry: Entry,
  mode: RuntimeMode,
) {
  const m = useMessages();
  const { modes } = resolveCompatibleRuntimeMode(mode, entry?.snapshot.supportedRuntimeModes);
  const policy = useManagedPolicy(project?.environmentId ?? null);
  const limits = useProviderRuntimeModeLimits(
    runtimeModeLimitsTarget(
      project?.environmentId ?? null,
      entry?.instanceId,
      project?.workspaceRoot ?? null,
    ),
  );
  return resolveRuntimeModeOptions(modes, policy, m, limits);
}

type Details = {
  readonly entry: Entry;
  readonly project: TasksWebProject;
  readonly mode: RuntimeMode;
  readonly model: ModelSelection;
  readonly bot: Bot | undefined;
  readonly openDesktop?: boolean;
  readonly openSettings?: (() => void) | undefined;
  readonly restriction?: string | undefined;
};

export function ConnectionDetails(props: Details) {
  const gt = useGT();
  const m = useMessages();
  const { entry, project, bot, mode, model, restriction } = props;
  const [expanded, setExpanded] = useState(false);
  const warning = restriction ?? connectionWarning(gt, entry, mode, model.model);
  if (!entry) return <p className="text-xs text-muted-foreground">{warning}</p>;
  const p = entry.snapshot;
  const acp = p.driver === "acpRegistry";
  const skills = expanded && bot ? checkedSkills(entry, project, bot) : undefined;
  const name = p.acpProbe?.hermes ? "Hermes · ACP" : acp ? "ACP" : entry.displayName;
  return (
    <details
      onToggle={(e) => setExpanded(e.currentTarget.open)}
      className="text-xs text-muted-foreground"
    >
      <summary className="cursor-pointer py-1 wrap-anywhere">
        <bdi>{name}</bdi> ·{" "}
        {warning ? (
          <span className="font-medium text-foreground">{warning}</span>
        ) : (
          gt`Connection capabilities`
        )}
      </summary>
      {expanded ? (
        <div className="space-y-2 border-s ps-3 py-1 wrap-anywhere">
          <p>
            <bdi>{entry.displayName}</bdi> ·{" "}
            {getProviderInstanceSummary(p, entry.enabled, m).headline}
            {p.auth.status === "unknown" ? " · " + gt`Sign-in not reported` : null}
          </p>
          {p.mcpStartupFailures?.length ? (
            <p>{gt`Some tool servers failed to start. Check this connection before assigning work.`}</p>
          ) : null}
          {props.openSettings && (warning || p.mcpStartupFailures?.length) ? (
            <Button
              size="xs"
              variant="outline"
              onClick={props.openSettings}
            >{gt`Open provider settings`}</Button>
          ) : null}
          {p.acpProbe ? (
            <>
              {p.acpProbe.hermes ? (
                <p>{gt`Hermes identified itself. Up also listens for late replies from background work.`}</p>
              ) : null}
              <p>
                {gt`The agent reports these inputs. Model support may vary.`}
                {" · "}
                {p.acpProbe.image ? gt`Image input` : gt`No direct image input reported`}
                {" · "}
                {p.acpProbe.audio ? gt`Audio input` : gt`No direct audio input reported`}
              </p>
              <p>{gt`Case attachments are sent as files, even when chat accepts images.`}</p>
            </>
          ) : acp ? (
            <p>{gt`No capability report from this ACP agent.`}</p>
          ) : null}
          {p.nativeSessions ? (
            <p>
              {p.nativeSessions.canResume
                ? gt`Can resume a provider session.`
                : p.nativeSessions.canLoad
                  ? gt`Can load a saved session. Direct resume is not reported.`
                  : gt`Session loading and resume are not reported.`}
            </p>
          ) : null}
          {canConnectSkill(entry) ? (
            <p>
              {skills === undefined
                ? gt`Check available skills in the stage editor.`
                : skills.length
                  ? gt`Eligible project skills` + " · " + skills.length
                  : gt`No eligible skills in this project. Check the provider and bot settings.`}
            </p>
          ) : (
            <p>{gt`To attach a skill to a stage, choose a bot using Codex or Claude Code. Written guidance alone does not invoke a skill.`}</p>
          )}
          {entry.driverKind === "codex-cloud" ? null : <DesktopReadiness {...props} />}
        </div>
      ) : null}
    </details>
  );
}

function DesktopReadiness({ project, bot, model, mode, openDesktop }: Details) {
  const gt = useGT();
  const { environmentId } = project;
  const primary = usePrimaryEnvironmentId();
  const control = useExperimentalFeatureRpcPermission(
    environmentId,
    "upcomputer.computer-use.v1.desktopDecide",
  );
  const check = useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.workspaceCheck);
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const chat = useThreadShell(bot ? scopeThreadRef(environmentId, bot.threadId) : null);
  if (
    environmentId !== primary ||
    !control ||
    !operate ||
    (!openDesktop && !check) ||
    bot?.agent.runOn != null
  )
    return (
      <p>{gt`App checks are unavailable here. Use the connected computer with desktop access.`}</p>
    );
  if (mode === "approval-required")
    return (
      <p>{gt`Supervised chat cannot control an app. A permitted lead can check separately.`}</p>
    );
  if (
    !bot ||
    !chat ||
    chat.projectId !== project.id ||
    chat.providerInstanceId !== model.instanceId ||
    chat.runtimeMode !== mode ||
    chat.modelSelection.model !== model.model
  )
    return <p>{gt`Desktop access must be checked in the saved bot chat.`}</p>;
  if (
    chat.delegatedFrom ||
    chat.workflowRun ||
    chat.archivedAt ||
    chat.linkOrigin ||
    chat.deletedAt ||
    chat.hasPendingApprovals ||
    chat.hasPendingUserInput ||
    chat.runtime?.activeRunId ||
    chat.runningSubagentCount
  )
    return <p>{gt`An app check needs an idle local chat. You can also use the lead chat.`}</p>;
  return (
    <div className="space-y-1">
      <p>
        {chat.interactionMode === "plan"
          ? gt`This chat can request a read-only app check.`
          : gt`App access is separate. Check the program, tool availability and permissions before starting.`}
      </p>
      {openDesktop ? (
        <Button
          size="xs"
          variant="outline"
          onClick={() =>
            openDesktopControl({ environmentId, threadId: bot.threadId, mode: "guide" })
          }
        >{gt`Open desktop controls`}</Button>
      ) : null}
    </div>
  );
}
