import { useState } from "react";
import { useGT } from "gt-react";
import { PlusIcon } from "lucide-react";
import {
  availableWorkspaceSkills,
  type Bot,
  type WorkspaceSkill,
} from "@t3tools/tasks-contracts/v1";
import { fileContentRevision } from "@t3tools/shared/fileContentRevision";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { useProviderWorkspaceSnapshotRefresh } from "../../../../apps/web/src/components/chat/useProviderWorkspaceSnapshotRefresh.ts";
import { useEnvironmentProvidersIgnoringCheckedAt } from "../../../../apps/web/src/state/environments.ts";
import { searchProviderSkills } from "../../../../apps/web/src/providerSkillSearch.ts";
import type { TasksWebProject } from "../ui/shared.ts";
import { Field } from "./Fields.tsx";

interface Selection {
  readonly bot: Bot;
  readonly project: TasksWebProject;
  readonly onPick: (value: WorkspaceSkill | undefined) => void;
}

export function WorkspaceSkillPicker({
  current,
  ...props
}: Selection & { current: WorkspaceSkill | undefined }) {
  const gt = useGT();
  const [choosing, choose] = useState(false);
  if (current)
    return (
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2 text-sm">
          <bdi className="truncate">
            {gt`Connected skill`} · {current.name}
          </bdi>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => props.onPick(undefined)}
          >{gt`Disconnect`}</Button>
        </div>
        {current.instanceId !== props.bot.agent.config.modelSelection.instanceId ? (
          <p className="text-xs text-destructive">{gt`The bot changed providers. Reconnect its skill.`}</p>
        ) : null}
      </div>
    );
  return choosing ? (
    <SkillMenu {...props} close={() => choose(false)} />
  ) : (
    <Button size="sm" variant="outline" onClick={() => choose(true)}>
      <PlusIcon />
      {gt`Connect skill`}
    </Button>
  );
}

function SkillMenu({ project, bot, onPick, close }: Selection & { close: () => void }) {
  const gt = useGT();
  const [query, filter] = useState("");
  const { environmentId, workspaceRoot } = project;
  const instanceId = bot.agent.config.modelSelection.instanceId;
  const provider = useEnvironmentProvidersIgnoringCheckedAt()
    .get(environmentId)
    ?.find((p) => p.instanceId === instanceId);
  const supported = provider?.driver === "codex" || provider?.driver === "claudeAgent";
  const { scanning } = useProviderWorkspaceSnapshotRefresh({
    environmentId,
    instanceId: supported ? instanceId : undefined,
    gitCwd: workspaceRoot,
  });
  const enabled = availableWorkspaceSkills(provider, workspaceRoot, bot.agent);
  const choices = searchProviderSkills(enabled, query, 8).slice(0, 8);
  return (
    <section className="space-y-1 rounded-lg border p-2 text-xs">
      <div className="flex items-center justify-between gap-1">
        <span className="font-medium">{gt`Available to this bot`}</span>
        <Button size="xs" variant="ghost" onClick={close}>{gt`Close`}</Button>
      </div>
      {!supported ? (
        <p>{gt`Choose a bot using Codex or Claude Code to connect a skill.`}</p>
      ) : !enabled.length ? (
        <p>
          {scanning
            ? gt`Looking for skills…`
            : gt`No eligible skills in this project. Check the provider and bot settings.`}
        </p>
      ) : (
        <>
          <p className="text-muted-foreground">{gt`One skill can be invoked at the start of this stage. The bot keeps its permissions. Only skills available for automatic use are shown.`}</p>
          {enabled.length > 8 ? (
            <Field label={gt`Find a skill`} rows={1} value={query} onChange={filter} limit={120} />
          ) : null}
          <ul className="divide-y">
            {choices.map((skill) => (
              <li key={skill.name}>
                <button
                  type="button"
                  className="block w-full cursor-pointer rounded-md p-1.5 text-start hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => {
                    onPick({
                      instanceId,
                      name: skill.name,
                      driver: provider?.driver === "codex" ? "codex" : "claudeAgent",
                      source: fileContentRevision(skill.path),
                    });
                    close();
                  }}
                >
                  <span className="font-medium">
                    <bdi>{skill.name}</bdi>
                    {skill.scope ? " · " + skill.scope : ""}
                  </span>
                  <span className="line-clamp-2 text-muted-foreground" dir="auto">
                    {skill.shortDescription ?? skill.description}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {!choices.length ? <p>{gt`No matching skills.`}</p> : null}
        </>
      )}
    </section>
  );
}
