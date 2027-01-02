import { namedRows } from "../aleph/namedRows.ts";
import { useGT } from "gt-react";
import { FileIcon, MonitorIcon, UserRoundCheckIcon, StarIcon } from "lucide-react";
import type { Bot, LeadDirection, ExpandedStage } from "@t3tools/tasks-contracts/v1";
import { needsWorkspaceReview } from "@t3tools/tasks-contracts/v1";
import { BotAvatar } from "../bots/botData.tsx";
import { useStationNames } from "./Station.tsx";
type Agents = ReadonlyMap<string, Bot>;

function Person({ bot, label }: { bot: Bot | undefined; label?: string | undefined }) {
  const gt = useGT();
  return (
    <span className="flex items-center gap-1.5 text-xs">
      {bot && <BotAvatar id={bot.agent.id} state="idle" size={16} appearance={bot.appearance} />}
      <span className="min-w-0 wrap-anywhere" dir="auto">
        {bot?.agent.name ?? label ?? gt`Unavailable`}
      </span>
    </span>
  );
}
export function StepsPreview({
  stages,
  agents,
}: {
  stages: readonly ExpandedStage[];
  agents: Agents;
}) {
  const gt = useGT();
  const apps = useStationNames();
  return (
    <ol>
      {namedRows(stages).map(({ value: s, key }, i) => {
        const nested = s.path.slice(1).map((p) => p.name);
        const previous = stages[i - 1]?.path.slice(1).map((p) => p.id);
        const changed =
          nested.length > 0 &&
          (nested.length !== previous?.length ||
            previous.some((id, j) => s.path[j + 1]?.id !== id));
        return (
          <li className="relative flex items-start gap-3 pb-5 last:pb-1" key={key}>
            {i < stages.length - 1 && (
              <div aria-hidden className="absolute start-3 top-4 bottom-0 w-px bg-border" />
            )}
            <span className="relative grid size-6 shrink-0 place-items-center rounded-full bg-muted text-xs tabular-nums ring-2 ring-background">
              {i + 1}
            </span>
            <div className="min-w-0 flex-1 space-y-1.5 wrap-anywhere">
              {changed && <p className="text-xs text-muted-foreground">{nested.join(" / ")}</p>}
              <p className="text-sm leading-6 font-medium" dir="auto">
                {s.name}
              </p>
              <div className="flex flex-wrap gap-2 text-muted-foreground">
                <Person bot={agents.get(s.agentId)} />
                {s.specialists?.map((w) => (
                  <Person key={w.agentId} bot={agents.get(w.agentId)} label={w.agentName} />
                ))}
              </div>
              <p className="text-[13px] leading-5 whitespace-pre-wrap" dir="auto">
                {s.instruction}
              </p>
              <p className="text-[13px] leading-5 text-muted-foreground" dir="auto">
                {s.checks}
              </p>
              <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                {needsWorkspaceReview(s) && (
                  <span className="flex items-center gap-1">
                    <UserRoundCheckIcon className="size-3.5" />
                    {gt`Needs your approval`}
                  </span>
                )}
                {s.station && s.station !== "none" && (
                  <span className="flex items-center gap-1">
                    <MonitorIcon className="size-3.5" />
                    {apps[s.station]}
                  </span>
                )}
                {!!s.templates.length && (
                  <span className="flex items-center gap-1">
                    <FileIcon className="size-3.5" />
                    {s.templates.length}
                  </span>
                )}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function CrewPreview({ direction, agents }: { direction: LeadDirection; agents: Agents }) {
  const gt = useGT(),
    brief = direction.brief;
  return (
    <div className="space-y-4 text-sm leading-6 wrap-anywhere">
      <p dir="auto">{brief.goal}</p>
      <div>
        <p className="mb-1 text-xs text-muted-foreground">{gt`Expected result`}</p>
        <p dir="auto">{brief.outcome}</p>
      </div>
      <ul className="divide-y border-y">
        {brief.team?.members.map((member) => (
          <li key={member.agentId} className="flex flex-wrap items-center gap-2 py-3">
            <Person bot={agents.get(member.agentId)} />
            {member.agentId === brief.team?.leadId && (
              <StarIcon
                aria-label={gt`Coordinator`}
                className="size-3.5 fill-amber-400 text-amber-400"
              />
            )}
            <span dir="auto" className="ms-auto text-[13px] leading-5 text-muted-foreground">
              {member.role}
            </span>
          </li>
        ))}
      </ul>
      <div>
        <p className="mb-1 text-xs text-muted-foreground">{gt`Decisions reserved for me`}</p>
        <p dir="auto">{brief.askBefore}</p>
      </div>
    </div>
  );
}
