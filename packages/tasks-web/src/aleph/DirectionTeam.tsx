import { useId, useState } from "react";
import { useGT } from "gt-react";
import { CheckIcon, CopyIcon, PlusIcon, XIcon } from "lucide-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  Bot,
  DirectionTeam,
  LeadDirection,
  LeadScope,
  TaskAgentId,
} from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "../../../../apps/web/src/components/ui/combobox.tsx";
import { Input } from "../../../../apps/web/src/components/ui/input.tsx";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../../../apps/web/src/components/ui/select.tsx";
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";
import { BotAvatar, useBots } from "../bots/botData.tsx";

export type TeamDraft = Omit<DirectionTeam, "leadId"> & { readonly leadId: TaskAgentId | null };

export interface Specialists {
  readonly ready: boolean;
  readonly failed: boolean;
  readonly available: ReadonlyMap<TaskAgentId, Bot>;
  readonly names: ReadonlyMap<TaskAgentId, string>;
}

/** Share Up's live list. Only bots that belong to this project are candidates.
 * A previous list can still identify a member while offline, but cannot confirm them. */
export function useSpecialists(environmentId: EnvironmentId, scope: LeadScope): Specialists {
  const { bots, enabled, loaded, failed } = useBots(environmentId);
  const ready = enabled && loaded && !failed;
  const project = bots.filter((bot) => bot.projectId === scope.projectId);
  const available = new Map<TaskAgentId, Bot>();
  const counts = new Map<string, number>();
  for (const { agent } of project) counts.set(agent.name, (counts.get(agent.name) ?? 0) + 1);
  const names = new Map<TaskAgentId, string>();
  for (const bot of project) {
    const { agent } = bot;
    names.set(
      agent.id,
      counts.get(agent.name) === 1 ? agent.name : `${agent.name} · ${agent.id.slice(-6)}`,
    );
    if (
      ready &&
      !bot.lead?.selected &&
      agent.id !== scope.agentId &&
      agent.enabled &&
      agent.archivedAt === null
    )
      available.set(agent.id, bot);
  }
  return { ready, failed: !enabled || failed, available, names };
}

export function prepareTeam(
  draft: TeamDraft | undefined,
  specialists: Specialists,
): DirectionTeam | undefined {
  if (!draft || !specialists.ready || !draft.leadId) return;
  const { leadId } = draft;
  const name = draft.name.trim();
  const members = draft.members.map(({ agentId, role }) => ({ agentId, role: role.trim() }));
  const ids = new Set(members.map(({ agentId }) => agentId));
  if (
    !name ||
    name.length > 120 ||
    !ids.has(leadId) ||
    ids.size !== members.length ||
    members.some(
      ({ agentId, role }) => !role || role.length > 500 || !specialists.available.has(agentId),
    )
  )
    return;
  return { name, leadId, members };
}

function RosterState({ specialists }: { readonly specialists: Specialists }) {
  const gt = useGT();
  if (specialists.ready) return null;
  return (
    <p role="status" className="text-xs text-muted-foreground">
      {specialists.failed ? gt`Could not verify the bots in this project.` : gt`Loading bots…`}
    </p>
  );
}

export function Member({
  specialists,
  id,
}: {
  readonly specialists: Specialists;
  readonly id: TaskAgentId;
}) {
  const gt = useGT();
  const bot = specialists.available.get(id);
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      {bot ? <BotAvatar appearance={bot.appearance} state="idle" size={16} id={id} /> : null}
      <bdi className="min-w-0 truncate font-medium" dir="auto">
        {specialists.names.get(id) ?? id.slice(-6)}
      </bdi>
      {specialists.ready && !bot ? (
        <span className="text-xs text-destructive">{gt`Unavailable`}</span>
      ) : null}
    </span>
  );
}

function CopyTeam({
  directions,
  onCopy,
}: {
  readonly directions: readonly LeadDirection[];
  readonly onCopy: (team: DirectionTeam) => void;
}) {
  const gt = useGT();
  const choices = directions.flatMap(({ id, brief }) =>
    brief.team ? [{ id, team: brief.team, goal: brief.goal }] : [],
  );
  if (!choices.length) return null;
  return (
    <Combobox<(typeof choices)[number]>
      items={choices}
      itemToStringLabel={(item) => `${item.team.name} ${item.goal}`}
      itemToStringValue={(item) => item.id}
      value={null}
      onValueChange={(item) => {
        if (item) onCopy(item.team);
      }}
    >
      <ComboboxTrigger render={<Button size="sm" variant="ghost" />}>
        <CopyIcon />
        {gt`Copy a team`}
      </ComboboxTrigger>
      <ComboboxPopup className="w-72">
        <ComboboxSearchInput placeholder={gt`Find a team or direction`} />
        <ComboboxEmpty>{gt`No matching teams.`}</ComboboxEmpty>
        <ComboboxList>
          {(item: (typeof choices)[number]) => (
            <ComboboxItem key={item.id} value={item}>
              <div className="min-w-0 flex-1">
                <div className="truncate" dir="auto">
                  {item.team.name}
                </div>
                <div className="line-clamp-2 text-xs text-muted-foreground" dir="auto">
                  {item.goal}
                </div>
              </div>
              <span className="text-xs tabular-nums text-muted-foreground">
                {item.team.members.length}
              </span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxPopup>
    </Combobox>
  );
}

export function TeamEditor({
  team,
  specialists,
  directions,
  original,
  onChange,
  onDetach,
  restore,
}: {
  readonly team: TeamDraft | undefined;
  readonly specialists: Specialists;
  readonly directions: readonly LeadDirection[];
  readonly original: LeadDirection | null;
  readonly onChange: (draft: TeamDraft) => void;
  readonly onDetach: () => void;
  readonly restore: (() => void) | undefined;
}) {
  const gt = useGT();
  const leadLabel = useId();
  const removeLabel = useId();
  const roleLabel = useId();
  const [unselected, setUnselected] = useState<ReadonlyMap<TaskAgentId, string>>(new Map());
  const { available, names, ready } = specialists;
  const members = team?.members ?? [];
  const selected = members.map(({ agentId }) => agentId);
  const picks = selected.filter((id) => available.has(id));
  const picked = new Set(picks);
  const lead = team?.leadId && picked.has(team.leadId) ? team.leadId : null;

  // Keep the user's text if a checked name is toggled off and back on.
  // Removing the lead never promotes a different bot without a choice.
  const choose = (ids: TaskAgentId[]) => {
    const roles = new Map(team ? unselected : undefined);
    for (const { agentId, role } of members) roles.set(agentId, role);
    setUnselected(roles);
    onChange({
      name: team?.name ?? "",
      leadId: !members.length
        ? (ids[0] ?? null)
        : team?.leadId && ids.includes(team.leadId)
          ? team.leadId
          : null,
      members: ids.map((agentId) => ({ agentId, role: roles.get(agentId) ?? "" })),
    });
  };

  return (
    <section className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h3 className="font-medium">
          {gt`Specialist team`}
          {team ? <> · {members.length}</> : null}
        </h3>
        {team ? (
          <Button variant="ghost" size="sm" onClick={onDetach}>{gt`Remove team`}</Button>
        ) : restore ? (
          <Button variant="ghost" size="sm" onClick={restore}>{gt`Restore team`}</Button>
        ) : null}
      </div>
      <RosterState specialists={specialists} />
      {ready && !available.size ? (
        <p className="text-xs text-muted-foreground">{gt`Add another active bot to this project to build a team. You can hand over a direction without one.`}</p>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        {available.size ? (
          <Combobox<TaskAgentId, true>
            multiple
            items={[...available.keys()]}
            itemToStringLabel={(id) => names.get(id) ?? id}
            value={picks}
            onValueChange={(ids) => {
              // A disappearing candidate must stay visible until explicitly removed.
              const included = new Set(ids);
              choose([
                ...selected.filter((id) => !available.has(id) || included.has(id)),
                ...ids.filter((id) => !picked.has(id) && available.has(id)),
              ]);
            }}
          >
            <ComboboxTrigger render={<Button size="sm" variant="outline" />}>
              <PlusIcon />
              {team ? gt`Choose members` : gt`Choose bots`}
            </ComboboxTrigger>
            <ComboboxPopup className="w-64">
              <ComboboxSearchInput placeholder={gt`Find a project bot`} />
              <ComboboxEmpty>{gt`No matching bots.`}</ComboboxEmpty>
              <ComboboxList>
                {(id: TaskAgentId) => (
                  <ComboboxItem key={id} value={id}>
                    <span className="min-w-0 flex-1">
                      <Member specialists={specialists} id={id} />
                    </span>
                    {picked.has(id) ? <CheckIcon aria-hidden /> : null}
                  </ComboboxItem>
                )}
              </ComboboxList>
            </ComboboxPopup>
          </Combobox>
        ) : null}
        {!team && ready ? (
          <CopyTeam
            directions={directions.filter(({ id }) => id !== original?.id)}
            onCopy={(copy) => {
              setUnselected(new Map());
              onChange(copy);
            }}
          />
        ) : null}
      </div>
      {team ? (
        <label className="block space-y-1">
          <span className="text-xs text-muted-foreground">{gt`Team name`}</span>
          <Input
            required
            maxLength={120}
            value={team.name}
            placeholder={gt`Client proposals`}
            onChange={(event) => onChange({ ...team, name: event.target.value })}
          />
        </label>
      ) : null}
      {team ? (
        <>
          {picks.length > 0 ? (
            <div className="space-y-1">
              <span className="text-xs text-muted-foreground" id={leadLabel}>{gt`Team lead`}</span>
              <Select<TaskAgentId>
                required
                value={lead}
                onValueChange={(id) => {
                  if (id && picked.has(id)) onChange({ ...team, leadId: id });
                }}
              >
                <SelectTrigger aria-labelledby={leadLabel} size="sm" aria-invalid={!lead}>
                  <SelectValue placeholder={gt`Choose a team lead`}>
                    {lead ? names.get(lead) : null}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {picks.map((id) => (
                    <SelectItem key={id} value={id}>
                      <Member specialists={specialists} id={id} />
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          ) : null}
          {ready && members.length !== picks.length ? (
            <p
              role="alert"
              className="text-xs text-destructive"
            >{gt`Remove unavailable bots before continuing.`}</p>
          ) : null}
          <p className="text-xs text-muted-foreground">{gt`Choose at least one bot and describe each role. Changes apply only to this direction.`}</p>
          <span id={removeLabel} className="sr-only">{gt`Remove from team`}</span>
          <span id={roleLabel} className="sr-only">{gt`Responsibility`}</span>
          <ul className="max-h-80 divide-y divide-border/60 overflow-auto">
            {members.map(({ agentId, role }, index) => (
              <li key={agentId} className="space-y-1 py-1.5">
                <div className="flex items-center justify-between gap-1">
                  <span className="min-w-0" id={`${roleLabel}-${index}`}>
                    <Member specialists={specialists} id={agentId} />
                  </span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-labelledby={`${removeLabel} ${roleLabel}-${index}`}
                    onClick={() => choose(selected.filter((id) => id !== agentId))}
                  >
                    <XIcon />
                  </Button>
                </div>
                <Textarea
                  rows={2}
                  maxLength={500}
                  required
                  value={role}
                  aria-labelledby={`${roleLabel} ${roleLabel}-${index}`}
                  placeholder={gt`What should this bot do?`}
                  onChange={(event) =>
                    onChange({
                      ...team,
                      members: members.map((entry) =>
                        entry.agentId === agentId ? { ...entry, role: event.target.value } : entry,
                      ),
                    })
                  }
                />
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

export function TeamDetails({
  team,
  previous,
  specialists,
}: {
  readonly team: DirectionTeam | undefined;
  readonly previous?: DirectionTeam | undefined;
  readonly specialists: Specialists;
}) {
  const gt = useGT();
  if (!team)
    return previous ? (
      <p
        className="text-sm"
        role="status"
      >{gt`This direction will no longer have a team. Existing tasks keep running.`}</p>
    ) : null;
  const ids = new Set(team.members.map(({ agentId }) => agentId));
  const removed = previous?.members.filter(({ agentId }) => !ids.has(agentId));
  // Keep the lead in view, even for long rosters. Don't reorder the saved brief.
  const rows = team.members.toSorted(
    (a, b) => Number(b.agentId === team.leadId) - Number(a.agentId === team.leadId),
  );
  return (
    <section className="space-y-2 text-sm">
      <div>
        <h4 className="text-xs text-muted-foreground">
          {gt`Specialist team`} · {team.members.length}
        </h4>
        <p className="mt-1 font-medium wrap-anywhere" dir="auto">
          {team.name}
        </p>
      </div>
      <RosterState specialists={specialists} />
      {specialists.ready &&
      team.members.some(({ agentId }) => !specialists.available.has(agentId)) ? (
        <p
          role="alert"
          className="text-xs text-destructive"
        >{gt`Edit this team to remove or replace unavailable bots.`}</p>
      ) : null}
      <ul
        className="max-h-72 divide-y divide-border/60 overflow-auto"
        tabIndex={0}
        aria-label={team.name}
      >
        {rows.map(({ agentId, role }) => (
          <li key={agentId} className="py-1.5">
            <div className="flex items-center gap-2">
              <Member specialists={specialists} id={agentId} />
              {agentId === team.leadId ? (
                <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs">{gt`Team lead`}</span>
              ) : null}
            </div>
            <p className="mt-1 whitespace-pre-wrap wrap-anywhere" dir="auto">
              {role}
            </p>
          </li>
        ))}
      </ul>
      {removed?.length ? (
        <div className="space-y-1">
          <p className="text-xs text-muted-foreground">{gt`Leaving this team`}</p>
          {removed.map(({ agentId }) => (
            <Member key={agentId} specialists={specialists} id={agentId} />
          ))}
        </div>
      ) : null}
    </section>
  );
}
