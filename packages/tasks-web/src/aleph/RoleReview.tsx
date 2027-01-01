import { useState } from "react";
import { useGT } from "gt-react";
import { AlertCircleIcon, ArrowRightIcon } from "lucide-react";
import type { Bot, WorkerRef } from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import type { Crew } from "./RosterEditor.tsx";

// A refresh may silently replace a visible name, tool grant or backup during
// editing. Only a deliberate change of selection or review advances the pin.
// The server checks the same worker revisions in the enqueue transaction.
type Pin = { version: WorkerRef["version"]; name?: string };
export function useRoleReview(
  bots: readonly Bot[],
  crew: Crew | undefined,
  ids: readonly string[],
) {
  const gt = useGT();
  const byId = new Map<string, Bot>(bots.map((b) => [b.agent.id, b]));
  const snapshot = (selected: Crew | undefined) => {
    const map = new Map<string, Pin>();
    for (const b of bots) map.set(b.agent.id, { name: b.agent.name, version: b.agent.updatedAt });
    for (const seat of selected?.roster.members ?? []) {
      for (const pin of [seat.worker, seat.backup])
        if (pin) map.set(pin.id, { ...map.get(pin.id), version: pin.version });
    }
    return map;
  };
  const [basis, set] = useState(() => snapshot(crew));
  const changed = [...new Set(ids)].filter(
    (id) =>
      id &&
      id !== "new" &&
      id !== "none" &&
      (!byId.has(id) || byId.get(id)?.agent.updatedAt !== basis.get(id)?.version),
  );
  const missing = changed.some((id) => !byId.has(id));
  const review = (next?: Crew) => set(snapshot(next));
  return {
    blocked: !!changed.length,
    review,
    select: (id: string) => {
      const bot = byId.get(id);
      if (bot && !ids.includes(id))
        set((old) => new Map(old).set(id, { name: bot.agent.name, version: bot.agent.updatedAt }));
    },
    notice: changed.length ? (
      <div role="status" className="space-y-2 border-s-2 border-amber-500/60 ps-3 text-[13px]">
        <p className="flex items-center gap-2 font-medium">
          <AlertCircleIcon className="size-4 text-amber-600 dark:text-amber-300" />
          {gt`Agent settings changed`}
        </p>
        <ul className="space-y-1">
          {changed.map((id) => {
            const before = basis.get(id)?.name;
            const after = byId.get(id)?.agent;
            return (
              <li key={id} className="flex flex-wrap items-center gap-2">
                {before && before !== after?.name && (
                  <>
                    <span className="text-muted-foreground">{before}</span>
                    <ArrowRightIcon className="size-3" />
                  </>
                )}
                {after?.name ?? gt`Unavailable`}
                {after && (
                  <span className="text-xs text-muted-foreground">
                    {after.config.role} · {after.config.modelSelection.model}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-muted-foreground">
          {missing
            ? gt`Replace unavailable agents in the roles below.`
            : gt`Check the current roles and access before continuing.`}
        </p>
        {!missing && (
          <Button
            size="sm"
            variant="outline"
            type="button"
            onClick={() => review()}
          >{gt`Use current settings`}</Button>
        )}
      </div>
    ) : null,
  };
}
