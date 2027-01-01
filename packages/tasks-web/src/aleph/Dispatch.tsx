import { useState, useRef } from "react";
import { useGT } from "gt-react";
import { ArrowUpIcon, ChevronDownIcon, PlusIcon, Trash2Icon } from "lucide-react";
import type { Bot, StationApp, StaffSnapshot } from "@t3tools/tasks-contracts/v1";
import { randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { BotAvatar } from "../bots/botData.tsx";
import { Check, Choice, Field } from "../workspaces/Fields.tsx";
import { SpokenNote, StationChoice, usesCloud, workerRef, type Place } from "./Station.tsx";
import { useRoleReview } from "./RoleReview.tsx";
import type { Crew, Change } from "./RosterEditor.tsx";

type Entry = {
  id: string;
  bot: string;
  app: StationApp;
  backup: string;
  automatic: boolean;
  instruction: string;
};
const blank = (bot: string): Entry => ({
  id: randomUUID(),
  bot,
  app: "none",
  backup: "none",
  automatic: false,
  instruction: "",
});
function forTeam(crew: Crew): Entry[] {
  return crew.roster.members.map((row) => ({
    id: randomUUID(),
    bot: row.worker.id,
    app: row.app,
    backup: row.backup?.id ?? "none",
    automatic: row.automatic,
    instruction: [row.responsibility, row.deliverable].join("\n").slice(0, 4000),
  }));
}
export type DispatchOrigin = { crew?: Crew; person?: Bot; goal?: string };
export function Dispatch({
  origin,
  bots,
  data,
  send,
  close,
  launched,
  ...place
}: Place & {
  origin: DispatchOrigin;
  bots: readonly Bot[];
  data: StaffSnapshot;
  send: Change;
  close: () => void;
  launched: (key: string) => void;
}) {
  const gt = useGT();
  const [key] = useState(randomUUID),
    lock = useRef(false);
  const [basis, pin] = useState(origin.crew);
  const team = basis?.roster.id ?? "single";
  const [goal, describe] = useState(origin.goal ?? "");
  const [priority, urgent] = useState(false),
    [busy, wait] = useState(false),
    [error, warn] = useState("");
  const [rows, replace] = useState<Entry[]>(() =>
    origin.crew
      ? forTeam(origin.crew)
      : [blank(origin.person?.agent.id ?? bots[0]?.agent.id ?? "")],
  );
  const find = (id: string) => bots.find((b) => b.agent.id === id);
  const people = bots.map((b) => ({ id: b.agent.id, name: b.agent.name }));
  const teams = data.crews.filter((c) => !c.archived);
  const [more, expand] = useState("");
  const versions = useRoleReview(
    bots,
    origin.crew,
    rows.flatMap((r) => [r.bot, r.backup]),
  );
  const current = teams.find((c) => c.roster.id === team);
  const revised = basis !== undefined && current?.revision !== basis.revision;
  const apply = (choice: Crew | undefined) => {
    pin(choice);
    versions.review(choice);
    const entries = choice ? forTeam(choice) : [blank(bots[0]?.agent.id ?? "")];
    replace(entries);
    expand("");
    warn("");
  };
  const patch = (row: Entry, change: Partial<Entry>) =>
    replace((all) => all.map((v) => (v.id === row.id ? { ...row, ...change } : v)));
  const start = async () => {
    if (lock.current || !goal.trim() || revised || versions.blocked) return;
    lock.current = true;
    wait(true);
    warn("");
    try {
      if (rows.some((r) => !find(r.bot) || (r.backup !== "none" && !find(r.backup)))) throw Error();
      await send({
        kind: "dispatch",
        ...(basis ? { fromRoster: { id: basis.roster.id, revision: basis.revision } } : {}),
        key,
        goal: goal.trim(),
        priority,
        tasks: rows.map((r) => ({
          worker: workerRef(find(r.bot)!),
          backup: r.backup === "none" ? null : workerRef(find(r.backup)!),
          app: r.app,
          automatic: r.backup !== "none" && r.automatic,
          supervised: false,
          instructions: r.instruction.trim() || goal.trim(),
        })),
      });
      launched(key);
    } catch {
      warn(gt`Could not start this assignment. Review availability and backup permissions.`);
    } finally {
      lock.current = false;
      wait(false);
    }
  };
  return (
    <div className="mx-auto max-w-[680px] space-y-4 pb-8">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[17px] font-semibold tracking-tight">{gt`Assign work`}</h2>
        <Button size="sm" variant="ghost" disabled={busy} onClick={close}>{gt`Cancel`}</Button>
      </div>
      <SpokenNote
        {...place}
        text={goal}
        setText={describe}
        rows={4}
        label={gt`What result do you need?`}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        {teams.length ? (
          <Choice
            label={gt`Choose a team`}
            value={team}
            options={[
              { id: "single", name: gt`Choose agents` },
              ...teams.map((c) => ({ id: c.roster.id, name: c.roster.name })),
            ]}
            onChange={(id) => apply(teams.find((c) => c.roster.id === id))}
          />
        ) : (
          <span className="text-[13px] font-medium">{gt`Agents`}</span>
        )}
        <Check label={gt`High priority`} value={priority} onChange={urgent} />
      </div>
      {revised && (
        <div role="status" className="space-y-2 border-s-2 border-amber-500/60 ps-3 text-[13px]">
          <p>
            {current
              ? gt`This team has changed. Choose how to continue with your assignment.`
              : gt`This team was archived. You can keep the roles as an individual assignment.`}
          </p>
          {current && (
            <p className="text-xs text-muted-foreground">
              {current.roster.members
                .map((m) => find(m.worker.id)?.agent.name ?? gt`Unavailable`)
                .join(" · ")}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {current && (
              <Button
                size="sm"
                onClick={() => apply(current)}
              >{gt`Replace roles with current team`}</Button>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                pin(undefined);
                warn("");
              }}
            >{gt`Keep my roles separately`}</Button>
          </div>
        </div>
      )}
      {versions.notice}
      <fieldset disabled={busy} className="divide-y border-y">
        {rows.map((row) => {
          const bot = find(row.bot);
          const details = more === row.id;
          const required = rows.length > 1;
          return (
            <div key={row.id} className="space-y-2 py-3">
              <div className="flex flex-wrap items-center gap-1">
                {bot && (
                  <BotAvatar state="idle" size={25} id={bot.agent.id} appearance={bot.appearance} />
                )}
                <Choice
                  quiet
                  label={gt`Assigned bot`}
                  value={row.bot}
                  options={people}
                  onChange={(id) => {
                    versions.select(id);
                    patch(row, {
                      bot: id,
                      backup: "none",
                      automatic: false,
                      ...(usesCloud(find(id)) ? { app: "none" } : {}),
                    });
                  }}
                />
                <div className="ms-auto flex items-center gap-1">
                  <StationChoice
                    cloud={usesCloud(bot)}
                    label={gt`Desktop app`}
                    value={row.app}
                    onChange={(app) =>
                      patch(row, {
                        app,
                        ...(app !== "none" && usesCloud(find(row.backup))
                          ? { backup: "none", automatic: false }
                          : {}),
                      })
                    }
                  />
                  {required && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={gt`Remove role`}
                      onClick={() => replace(rows.filter((r) => r !== row))}
                    >
                      <Trash2Icon />
                    </Button>
                  )}
                </div>
              </div>
              {required || details ? (
                <Field
                  rows={2}
                  label={gt`Individual assignment`}
                  value={row.instruction}
                  onChange={(instruction) => patch(row, { instruction })}
                  placeholder={gt`Which part should this agent handle?`}
                />
              ) : null}
              <button
                className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                type="button"
                aria-expanded={details}
                onClick={() => expand(details ? "" : row.id)}
              >
                <ChevronDownIcon className={`size-3.5 ${details ? "rotate-180" : ""}`} />
                {row.backup === "none"
                  ? gt`Handover settings`
                  : gt`Backup` +
                    " · " +
                    (find(row.backup)?.agent.name ?? gt`Unavailable`) +
                    (row.automatic ? " · " + gt`Automatic` : "")}
              </button>
              {details && (
                <div className="space-y-2 rounded-xl bg-muted/50 p-3">
                  <Choice
                    label={gt`Backup`}
                    value={row.backup}
                    options={[
                      { id: "none", name: gt`Choose on failure` },
                      ...people.filter(
                        (b) => b.id !== row.bot && (row.app === "none" || !usesCloud(find(b.id))),
                      ),
                    ]}
                    onChange={(backup) => {
                      versions.select(backup);
                      patch(row, { backup, automatic: false });
                    }}
                  />
                  {row.backup !== "none" && !usesCloud(bot) && (
                    <Check
                      label={gt`Allow one automatic handover if no external action is possible`}
                      value={row.automatic}
                      onChange={(automatic) => patch(row, { automatic })}
                    />
                  )}
                  <p className="text-xs leading-relaxed text-muted-foreground">{gt`The replacement gets this assignment and the saved progress. It must have the same or narrower permissions. An uncertain external action always needs your review.`}</p>
                </div>
              )}
            </div>
          );
        })}
      </fieldset>
      <Button
        size="sm"
        variant="ghost"
        disabled={busy || rows.length >= 48}
        onClick={() => {
          const free = bots.find((b) => rows.every((r) => r.bot !== b.agent.id)) ?? bots[0];
          if (free) {
            versions.select(free.agent.id);
            replace([...rows, blank(free.agent.id)]);
          }
        }}
      >
        <PlusIcon />
        {gt`Add parallel assignment`}
      </Button>
      {rows.some((row) => usesCloud(find(row.bot)) || usesCloud(find(row.backup))) && (
        <p className="text-xs leading-relaxed text-muted-foreground">{gt`Cloud agents receive the task brief. Keep Aleph running to coordinate handoffs between agents.`}</p>
      )}
      {rows.some((row) => row.app !== "none") && (
        <p className="text-xs leading-relaxed text-muted-foreground">{gt`Aleph allocates a separate display for each app. If memory is low, the next task waits. Files remain accessible under your Linux account. Each temporary profile closes on completion.`}</p>
      )}
      {rows.length > 1 && (
        <p className="text-xs leading-relaxed text-muted-foreground">{gt`Each assignment runs in a separate chat. Even the same bot can work on different parts in parallel.`}</p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="sticky bottom-0 flex items-center justify-end gap-3 border-t bg-background/95 py-3 backdrop-blur-md">
        <span className="me-auto text-xs text-muted-foreground">
          {gt`Assignments`} · {rows.length} <span className="mx-1.5 opacity-50">/</span>{" "}
          {gt`Desktops`} · {rows.filter((r) => r.app !== "none").length}
        </span>
        <Button
          disabled={
            busy ||
            revised ||
            versions.blocked ||
            !goal.trim() ||
            rows.some((r) => !find(r.bot) || (rows.length > 1 && !r.instruction.trim()))
          }
          onClick={() => void start()}
        >
          <ArrowUpIcon />
          {gt`Start work`}
        </Button>
      </div>
    </div>
  );
}
