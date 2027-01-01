import { alephLens } from "../../../../apps/web/src/alephOptics.ts";
import { useState } from "react";
import { useGT } from "gt-react";
import { CloudBadge, usesCloud } from "./Station.tsx";
import { ArrowRightIcon, CheckIcon, UserPlusIcon } from "lucide-react";
import type { Bot } from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { BotAvatar } from "../bots/botData.tsx";
import type { DirectoryData } from "./StaffDirectory.tsx";

// The order of selection sets the initial coordinator and roles. No bot or
// permission is created by the preview. The shared editor still owns saving.
export function TeamBuilder({ bots, edit }: Pick<DirectoryData, "bots" | "edit">) {
  const gt = useGT();
  const [picked, set] = useState<readonly string[]>([]);
  const [expanded, show] = useState(false);
  const known = new Map<string, Bot>(bots.map((b) => [b.agent.id, b]));
  const selected = picked.flatMap((id) => known.get(id) ?? []);
  const active = new Set<string>(selected.map((b) => b.agent.id));
  const visible = expanded ? bots : bots.filter((b, i) => i < 8 || active.has(b.agent.id));
  if (!bots.length)
    return (
      <p className="text-sm text-muted-foreground">{gt`Start with a role. You can create your agents while you build the team.`}</p>
    );
  return (
    <section className="aleph-assemble isolate relative mx-auto flex max-w-[750px] flex-col items-center px-2 py-7 text-center @xl:py-12">
      <div
        aria-hidden
        className="pointer-events-none relative mb-5 flex h-[88px] w-full max-w-[320px] justify-center"
      >
        <svg
          viewBox="0 0 320 88"
          preserveAspectRatio="none"
          fill="none"
          className="absolute inset-0 size-full text-muted-foreground/30"
        >
          {Array.from({ length: 5 }, (_, i) => (
            <path
              key={i}
              d={`M${34 + i * 63} 0v6C${34 + i * 63} 35 160 12 160 54V76`}
              stroke="currentColor"
              strokeDasharray={selected[i] ? undefined : "2 3"}
            />
          ))}
        </svg>
        <div className="absolute inset-x-0 top-[-7px] flex justify-around">
          {Array.from({ length: 5 }, (_, i) => {
            const bot = (active.size ? selected : bots)[i];
            return (
              <span
                key={bot?.agent.id ?? i}
                className={`aleph-seat grid size-8 place-items-center rounded-full ${active.size && !bot ? "border border-dashed opacity-50" : !active.size ? "opacity-60" : "shadow-sm"}`}
              >
                {bot && (
                  <BotAvatar id={bot.agent.id} appearance={bot.appearance} state="idle" size={29} />
                )}
              </span>
            );
          })}
        </div>
        <div
          className="absolute bottom-0 flex h-9 min-w-[92px] items-center justify-center gap-2 rounded-full px-4 text-xs font-medium tabular-nums"
          ref={alephLens}
          data-aleph-lens=""
        >
          <UserPlusIcon className="size-4" />
          {active.size ? gt`Selected` + " · " + active.size : gt`Team`}
        </div>
      </div>
      <h3 className="text-[20px] font-semibold tracking-tight">{gt`Who will work together?`}</h3>
      <p className="mt-1.5 max-w-[410px] text-sm leading-5 text-muted-foreground">
        {selected[0]
          ? gt`Coordinator` + " · " + selected[0].agent.name
          : gt`Pick your coordinator first. You can adjust roles, apps and backups before saving.`}
      </p>
      <div className="scrollbar-gutter-both mt-5 flex max-h-[35vh] flex-wrap justify-center gap-1.5 overflow-auto p-1">
        {visible.map((b) => {
          const chosen = active.has(b.agent.id);
          return (
            <button
              key={b.agent.id}
              aria-pressed={chosen}
              type="button"
              className="flex h-9 max-w-full items-center gap-2 rounded-full border border-transparent bg-foreground/[0.045] px-3 text-[13px] transition-colors hover:bg-foreground/10 aria-pressed:border-foreground/15 aria-pressed:bg-foreground/10 disabled:opacity-50"
              disabled={!chosen && active.size >= 48}
              onClick={() =>
                set(
                  chosen ? [...active].filter((id) => id !== b.agent.id) : [...active, b.agent.id],
                )
              }
            >
              <BotAvatar id={b.agent.id} appearance={b.appearance} state="idle" size={21} />
              <span className="truncate">{b.agent.name}</span>
              {usesCloud(b) && <CloudBadge />}
              {chosen && (
                <CheckIcon className="size-3.5 shrink-0 text-teal-700 dark:text-teal-300" />
              )}
            </button>
          );
        })}
        {visible.length < bots.length && (
          <Button variant="ghost" size="sm" onClick={() => show(true)}>
            {gt`Show all`} · {bots.length}
          </Button>
        )}
      </div>
      {selected.some(usesCloud) && (
        <p className="mt-2 max-w-[410px] text-xs leading-5 text-muted-foreground">{gt`Cloud agents receive the task brief. Keep Aleph running to coordinate handoffs between agents.`}</p>
      )}
      <Button className="mt-4" onClick={() => edit(selected.length ? { pair: selected } : {})}>
        {selected.length ? gt`Set up roles` : gt`Start with a new role`}
        <ArrowRightIcon />
      </Button>
    </section>
  );
}
