import { useState } from "react";
import { useGT } from "gt-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  DEFAULT_RUNTIME_MODE,
  DEFAULT_PROVIDER_INTERACTION_MODE,
} from "@t3tools/contracts/providerPolicy";
import {
  canReceiveTeamTask,
  teamPhases,
  type LeadDirection,
  type LeadScope,
  type StartDirection,
  type TaskAgentId,
} from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { DialogFooter, DialogPanel } from "../../../../apps/web/src/components/ui/dialog.tsx";
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";
import { useEnvironments } from "../../../../apps/web/src/state/environments.ts";
import { BriefDetails } from "./DirectionBoard.tsx";
import { Member, type Specialists } from "./DirectionTeam.tsx";
import { HandoverOptions, ParallelPlan, useAssignmentOptions } from "./TeamPlan.tsx";
import { reviewDirection, type DirectionSnapshot } from "./directionState.ts";

interface Props {
  readonly environmentId: EnvironmentId;
  readonly scope: LeadScope;
  readonly original: LeadDirection;
  readonly current: LeadDirection | undefined;
  readonly snapshot: DirectionSnapshot;
  readonly specialists: Specialists;
  readonly canLaunch: boolean;
  readonly busy: boolean;
  readonly onBack: () => void;
  readonly onLaunch: (request: StartDirection) => Promise<boolean>;
}

export function DirectionLaunch(props: Props) {
  const gt = useGT();
  const { original, current, specialists, busy } = props;
  const { team } = original.brief;
  const { environments } = useEnvironments();
  const [reviewed, setReviewed] = useState(specialists);
  const [uncertain, setUncertain] = useState(false);
  const proposal = original.brief.preparation;
  const [readAssumptions, setReadAssumptions] = useState(false);
  const [instructions, setInstructions] = useState(
    () =>
      new Map(
        team?.members.map(
          ({ agentId, role }) =>
            [
              agentId,
              proposal?.assignments.find((a) => a.agentId === agentId)?.instruction ?? role,
            ] as const,
        ),
      ),
  );
  const options = useAssignmentOptions(proposal, team);
  if (!team) return null;
  const source = reviewDirection(original.brief, props.snapshot.tasks);
  const versionChanged =
    (!current?.assigned && !current?.proposed) || current.version !== original.version;
  const started = !versionChanged && !!current?.run;
  const settings = {
    "approval-required": gt`Supervised`,
    "auto-accept-edits": gt`Auto-accept edits`,
    auto: gt`Auto`,
    "full-access": gt`Full access`,
  };
  const botChanged = (id: TaskAgentId) =>
    specialists.available.get(id)?.agent.updatedAt !== reviewed.available.get(id)?.agent.updatedAt;
  const changed = team.members.some(({ agentId }) => botChanged(agentId));
  const missing = team.members.some(({ agentId }) => !specialists.available.has(agentId));
  const unsupported = (id: TaskAgentId) => {
    const agent = reviewed.available.get(id)?.agent;
    return !!agent && !canReceiveTeamTask(agent, props.scope.projectId);
  };
  const blockReason = () => {
    if (started) return gt`This version has already started.`;
    if (uncertain)
      return gt`The launch could not be confirmed. Check this direction before trying again.`;
    if (versionChanged) return gt`The direction changed. Go back to review the current version.`;
    if (!props.canLaunch || !specialists.ready)
      return gt`Access or team availability could not be confirmed.`;
    if (source.changed)
      return gt`Linked tasks changed. Edit this direction and review the current work before starting.`;
    if (proposal?.conflicts.length && !proposal.resolution)
      return gt`Resolve the conflicts in the brief first.`;
    if (proposal?.assumptions.length && !readAssumptions)
      return gt`Check the assumptions before starting.`;
    if (missing) return gt`Edit this team to remove or replace unavailable bots.`;
    if (changed)
      return gt`Bot settings changed. Load the latest settings and review them before starting.`;
    if (team.members.some(({ agentId }) => unsupported(agentId)))
      return gt`Some bots cannot take these tasks. Check their start rules or choose other bots.`;
    return null;
  };
  const issue = blockReason();
  // Freeze the exact settings behind every displayed row, including the later
  // coordinator assignment. Live updates invalidate this view but never rewrite text.
  const assignments = team.members.flatMap(({ agentId }) => {
    const agent = reviewed.available.get(agentId)?.agent;
    const instruction = instructions.get(agentId)?.trim();
    return agent && instruction && instruction.length <= 1200
      ? [{ agentId, agentUpdatedAt: agent.updatedAt, instruction, ...options.options(agentId) }]
      : [];
  });
  const groups = teamPhases(
    team.leadId,
    team.members.map(({ agentId }) => ({ agentId, ...options.options(agentId) })),
  );
  const ready = !busy && !!groups && !issue && assignments.length === team.members.length;
  const rows = team.members.toSorted(
    (a, b) => Number(a.agentId === team.leadId) - Number(b.agentId === team.leadId),
  );

  return (
    <>
      <DialogPanel className="space-y-4">
        <div>
          <p className="text-xs text-muted-foreground">
            <bdi>{team.name}</bdi> · {gt`Version`} {original.version}
          </p>
          <h3 className="font-medium wrap-anywhere" dir="auto">
            {original.brief.goal}
          </h3>
        </div>
        <BriefDetails direction={original.brief} />
        {proposal?.assumptions.length ? (
          <label className="flex items-start gap-2 text-xs">
            <input
              type="checkbox"
              className="accent-foreground"
              checked={readAssumptions}
              disabled={busy || started}
              onChange={(e) => setReadAssumptions(e.target.checked)}
            />
            {gt`I reviewed the assumptions and the instructions for each specialist.`}
          </label>
        ) : null}
        {source.rows.length ? (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">
              {gt`Available sources for this assignment`} · {source.rows.length}
            </summary>
            <ul className="max-h-44 divide-y divide-border/60 overflow-auto">
              {source.rows.map(({ reference, task, changed }) => (
                <li key={reference.id} className="py-1">
                  <p dir="auto" className="wrap-anywhere">
                    {task?.title ?? gt`Unavailable task`}
                  </p>
                  <code className="text-xs wrap-anywhere text-muted-foreground" dir="ltr">
                    {reference.id}
                  </code>
                  {changed ? (
                    <span className="text-xs text-destructive"> · {gt`Changed`}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        <div className="space-y-1.5 text-sm">
          <p>
            {team.members.length === 1
              ? gt`The team lead gets the task directly. You can follow the result in your lead agent’s chat.`
              : gt`Specialists get separate tasks. Once their work is ready, the team lead gets a task to check the sources and combine the results for your lead agent’s chat.`}
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">{gt`Choose which task links go into each set of instructions. This does not change project permissions or copy private chats.`}</p>
          <p className="text-xs leading-relaxed text-muted-foreground">{gt`Approval requests in this brief are instructions. Each bot keeps its own access settings.`}</p>
        </div>
        <ParallelPlan groups={groups} assignments={assignments} specialists={reviewed} />
        <ol className="divide-y divide-border/60">
          {rows.map(({ agentId, role }) => {
            const agent = reviewed.available.get(agentId)?.agent;
            const config = agent?.config;
            const destination = agent?.runOn ?? props.environmentId;
            const runtime = config?.runtimeMode ?? DEFAULT_RUNTIME_MODE;
            const mode = config?.interactionMode ?? DEFAULT_PROVIDER_INTERACTION_MODE;
            const leader = agentId === team.leadId;
            return (
              <li key={agentId} className="space-y-1.5 py-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Member specialists={reviewed} id={agentId} />
                  {leader ? <span className="text-xs font-medium">{gt`Team lead`}</span> : null}
                  {botChanged(agentId) && specialists.ready ? (
                    <span className="text-xs text-destructive">
                      {specialists.available.has(agentId) ? gt`Settings changed` : gt`Unavailable`}
                    </span>
                  ) : unsupported(agentId) ? (
                    <span className="text-xs text-destructive">{gt`Incompatible start rules`}</span>
                  ) : null}
                </div>
                {config ? (
                  <div className="space-y-0.5 text-xs wrap-anywhere text-muted-foreground">
                    <p>
                      <bdi>{config.modelSelection.model}</bdi> ·{" "}
                      <bdi>{config.modelSelection.instanceId}</bdi> ·{" "}
                      <bdi>
                        {environments.find((item) => item.environmentId === destination)?.label ??
                          destination}
                      </bdi>
                    </p>
                    <p>
                      <span
                        className={
                          runtime === "full-access" ? "font-medium text-foreground" : undefined
                        }
                      >
                        {settings[runtime]}
                      </span>{" "}
                      · {mode === "plan" ? gt`Plan mode` : gt`Default mode`}
                    </p>
                  </div>
                ) : null}
                <label className="block space-y-1">
                  <span className="sr-only">
                    <bdi>{reviewed.names.get(agentId)}</bdi> · {gt`Instructions for this run`}
                  </span>
                  <Textarea
                    rows={2}
                    maxLength={1200}
                    required
                    disabled={busy || started}
                    value={instructions.get(agentId) ?? ""}
                    onChange={(event) => {
                      const value = event.target.value;
                      setInstructions((previous) => new Map(previous).set(agentId, value));
                    }}
                  />
                </label>
                <HandoverOptions
                  state={options}
                  team={team}
                  agent={agentId}
                  sources={source.rows}
                  specialists={reviewed}
                  disabled={busy || started}
                />
                {instructions.get(agentId) !== role ? (
                  <div className="flex flex-wrap items-start gap-1">
                    <p className="min-w-0 flex-1 text-xs wrap-anywhere text-muted-foreground">
                      {gt`Saved role`} · <bdi>{role}</bdi>
                    </p>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy || started}
                      onClick={() =>
                        setInstructions((previous) => new Map(previous).set(agentId, role))
                      }
                    >{gt`Reset instructions`}</Button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
      </DialogPanel>
      <DialogFooter className="flex-wrap">
        <p role="status" className="basis-full text-xs leading-relaxed text-muted-foreground">
          {issue ??
            (assignments.length === rows.length
              ? gt`This starts real tasks once for this saved version. Changes here apply to this run only.`
              : gt`Enter instructions for every bot.`)}
        </p>
        <Button variant="outline" disabled={busy} onClick={props.onBack}>
          {started ? gt`View progress` : gt`Back`}
        </Button>
        {changed &&
        !missing &&
        !source.changed &&
        !uncertain &&
        props.canLaunch &&
        !versionChanged &&
        !started ? (
          <Button
            disabled={busy}
            onClick={() => setReviewed(specialists)}
          >{gt`Load current settings`}</Button>
        ) : !started && !uncertain ? (
          <Button
            disabled={!ready}
            onClick={async () => {
              if (!ready) return;
              const confirmed = await props.onLaunch({
                ...props.scope,
                id: original.id,
                expectedVersion: original.version,
                ...(original.proposed ? { acceptProposal: true } : {}),
                assignments,
              });
              if (!confirmed) setUncertain(true);
            }}
          >
            {busy ? gt`Starting team…` : gt`Start team`}
          </Button>
        ) : null}
      </DialogFooter>
    </>
  );
}
