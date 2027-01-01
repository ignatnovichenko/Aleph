import { useRoleReview } from "./RoleReview.tsx";
import { useRef, useState } from "react";
import { useGT } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  PlusIcon,
  Trash2Icon,
  UserRoundPlusIcon,
} from "lucide-react";
import {
  TaskAgentId,
  type Bot,
  type Roster,
  type StaffSnapshot,
  type StaffAction,
  type StationApp,
} from "@t3tools/tasks-contracts/v1";
import { botWriteInput, randomBotAppearance } from "@t3tools/tasks-client/bots/botForm";
import { readProject } from "../../../../apps/web/src/state/entities.ts";
import { randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { useRosterDraft } from "./useRosterDraft.ts";
import type { WorkDraft } from "../workspaces/drafts.ts";
import { toastManager } from "../../../../apps/web/src/components/ui/toast.tsx";
import { Input } from "../../../../apps/web/src/components/ui/input.tsx";
import { useDefaultBotModel } from "../bots/addReadyBots.ts";
import { BotAvatar, botsChanged } from "../bots/botData.tsx";
import { readTasksWebClient } from "../environmentApi.ts";
import { Choice, Check, Field } from "../workspaces/Fields.tsx";
import { StationChoice, usesCloud, workerRef, type Place } from "./Station.tsx";
export type Crew = StaffSnapshot["crews"][number];
export type Proposal = StaffSnapshot["proposals"][number];
export type Change = (value: StaffAction["change"]) => Promise<void>;
export type RosterOrigin = {
  crew?: Crew;
  proposal?: Proposal;
  single?: Bot;
  pair?: readonly Bot[];
};
type Role = {
  key: TaskAgentId;
  pick: string;
  name: string;
  responsibility: string;
  instructions: string;
  deliverable: string;
  app: StationApp;
  backup: string;
  automatic: boolean;
};
const blank = (bot?: Bot): Role => ({
  key: TaskAgentId.make("bot:" + randomUUID()),
  pick: bot?.agent.id ?? "new",
  name: bot?.agent.name ?? "",
  responsibility: bot?.agent.config.role.slice(0, 140) ?? "",
  instructions: "",
  deliverable: "",
  app: "none",
  backup: "none",
  automatic: false,
});
export function RosterEditor({
  bots,
  send,
  origin,
  close,
  openDraft,
  environmentId,
  projectId,
}: Place & {
  bots: readonly Bot[];
  send: Change;
  origin: RosterOrigin;
  close: (id?: string) => void;
  openDraft: (draft: WorkDraft) => void;
}) {
  const gt = useGT();
  const [build, draftAlso] = useState(false);
  const draft = useRosterDraft({ environmentId, projectId });
  const model = useDefaultBotModel(environmentId);
  const selection = model?.selectionFor(readProject({ environmentId, projectId })) ?? undefined;
  const { proposal, crew } = origin;
  const [id] = useState(() => crew?.roster.id ?? randomUUID());
  const [name, rename] = useState(crew?.roster.name ?? proposal?.design.name ?? "");
  const [purpose, describe] = useState(crew?.roster.purpose ?? proposal?.design.purpose ?? "");
  const find = (value: string) => bots.find((b) => b.agent.id === value);
  const [roles, replace] = useState<Role[]>(() =>
    crew
      ? crew.roster.members.map((m) => ({
          ...blank(find(m.worker.id)),
          pick: m.worker.id,
          app: usesCloud(find(m.worker.id)) ? "none" : m.app,
          responsibility: m.responsibility,
          deliverable: m.deliverable,
          backup: m.backup?.id ?? "none",
          automatic: !usesCloud(find(m.worker.id)) && m.automatic,
        }))
      : proposal
        ? proposal.design.roles.map((r) => ({ ...blank(), ...r, pick: r.reuse ?? "new" }))
        : (origin.pair?.map((b) => blank(b)) ?? [blank(origin.single)]),
  );
  const versions = useRoleReview(
    bots,
    crew,
    roles.flatMap((r) => [r.pick, r.backup]),
  );
  const [focus, show] = useState(0),
    [saving, working] = useState(false),
    [error, warn] = useState("");
  const lock = useRef(false);
  const revise = (i: number, patch: Partial<Role>) =>
    replace((old) => old.map((v, n) => (n === i ? { ...v, ...patch } : v)));
  const move = (i: number, by: number) => {
    const copy = [...roles];
    copy.splice(i, 1);
    copy.splice(i + by, 0, roles[i]!);
    replace(copy);
    show(i + by);
  };
  const created = useRef(new Map<string, Bot>());
  const creating = roles.filter((r) => r.pick === "new");
  const problem = (r: Role) => {
    if (r.pick === "new") {
      if (!r.name.trim() || !r.instructions.trim())
        return gt`Give this bot a name and instructions.`;
      const same = (name: string) => name.trim().toLowerCase() === r.name.trim().toLowerCase();
      if (
        bots.some((b) => same(b.agent.name) && b.agent.id !== r.key) ||
        creating.filter((o) => same(o.name)).length > 1
      )
        return gt`This name is taken. Select the existing bot or rename this one.`;
    } else if (!find(r.pick) || roles.filter((o) => o.pick === r.pick).length > 1)
      return gt`Select an available bot for each role.`;
    if (!r.responsibility.trim() || !r.deliverable.trim())
      return gt`Describe the role and what it delivers.`;
    if (r.backup !== "none" && (!find(r.backup) || r.pick === r.backup))
      return gt`Choose a different backup.`;
    return "";
  };
  const save = async () => {
    if (lock.current || versions.blocked) return;
    warn("");
    const i = roles.findIndex((r) => !!problem(r));
    if (i >= 0) {
      show(i);
      warn(problem(roles[i]!));
      return;
    }
    if (!name.trim() || !purpose.trim()) {
      warn(gt`Add a team name and a purpose.`);
      return;
    }
    lock.current = true;
    working(true);
    try {
      const api = readTasksWebClient(environmentId).bots;
      const all = await api.list({});
      const people: Bot[] = [];
      for (const row of roles) {
        const picked = find(row.pick);
        if (picked) {
          people.push(picked);
          continue;
        }
        const existing =
          created.current.get(row.key) ??
          all.find((b) => b.agent.id === row.key && b.projectId === projectId);
        if (existing) {
          if (
            existing.agent.name !== row.name.trim() ||
            existing.agent.config.instructions !== row.instructions.trim()
          )
            throw Error();
          people.push(existing);
          continue;
        }
        if (
          all.some(
            (b) =>
              b.projectId === projectId &&
              b.agent.name.toLowerCase() === row.name.trim().toLowerCase(),
          )
        )
          throw Error();
        const input = botWriteInput({
          name: row.name.trim(),
          id: row.key,
          appearance: randomBotAppearance(Math.random),
          projectId,
          selection,
          runtimeMode: "approval-required",
          memoryMode: "upcomputer",
          instructions: row.instructions.trim(),
        });
        if (!input) throw Error();
        const bot = await api.save({
          ...input,
          config: { ...input.config, role: row.responsibility.trim() },
        });
        created.current.set(row.key, bot);
        people.push(bot);
      }
      const roster: Roster = {
        id,
        name: name.trim(),
        purpose: purpose.trim(),
        members: roles.map((r, n) => ({
          worker: workerRef(people[n]!),
          app: r.app,
          responsibility: r.responsibility.trim(),
          deliverable: r.deliverable.trim(),
          backup: r.backup === "none" ? null : workerRef(find(r.backup)!),
          automatic: r.backup !== "none" && r.automatic,
        })),
      };
      await send({
        kind: "save",
        roster,
        expected: crew?.revision ?? 0,
        proposal: proposal?.id ?? null,
      });
      if (build) {
        try {
          const saved = await draft(roster, people);
          openDraft(saved);
          return;
        } catch {
          toastManager.add({
            type: "warning",
            title: gt`Team saved. Open the team to retry creating its workspace draft.`,
          });
        }
      }
      close(id);
    } catch {
      warn(
        created.current.size
          ? gt`Some bots were created. They are in Agents. Review the team and retry without creating duplicates.`
          : gt`Check that bots are local, still available and the backup has no broader permissions.`,
      );
    } finally {
      if (created.current.size) botsChanged();
      lock.current = false;
      working(false);
    }
  };
  return (
    <section className="mx-auto max-w-[720px] space-y-4 pb-8">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[17px] font-semibold tracking-tight">
          {proposal
            ? gt`Review the proposed team`
            : crew
              ? gt`Edit team`
              : gt`Create a permanent team`}
        </h2>
        <Button
          size="sm"
          variant="ghost"
          disabled={saving}
          onClick={() => close()}
        >{gt`Cancel`}</Button>
      </div>
      {proposal && (
        <blockquote className="max-h-28 overflow-auto border-s-2 ps-3 text-[13px] leading-5 text-muted-foreground">
          {proposal.source.replace(/^[^\n]*bot_staff_prepare[^\n]*\n+/u, "")}
        </blockquote>
      )}
      {versions.notice}
      <fieldset disabled={saving} className="space-y-3">
        <Input
          value={name}
          onChange={(e) => rename(e.target.value)}
          placeholder={gt`Team name`}
          maxLength={140}
          aria-label={gt`Team name`}
        />
        <Field label={gt`What is this team responsible for?`} value={purpose} onChange={describe} />
        <div className="divide-y border-y">
          {roles.map((r, i) => {
            const person = find(r.pick),
              selected = focus === i;
            const backups = bots
              .filter((b) => b.agent.id !== r.pick && (r.app === "none" || !usesCloud(b)))
              .map((b) => ({ id: b.agent.id, name: b.agent.name }));
            return (
              <div key={r.key} className="py-2">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-2.5 py-1.5 text-start"
                    aria-expanded={selected}
                    onClick={() => show(selected ? -1 : i)}
                  >
                    {person ? (
                      <BotAvatar
                        id={person.agent.id}
                        appearance={person.appearance}
                        state="idle"
                        size={28}
                      />
                    ) : (
                      <span className="grid size-7 place-items-center rounded-full bg-muted">
                        <UserRoundPlusIcon className="size-4 text-muted-foreground" />
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium">
                        {person?.agent.name || r.name || gt`New role`}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {r.responsibility || gt`Define a responsibility`}
                      </span>
                    </span>
                    {!i && roles.length > 1 && (
                      <span className="me-1 text-xs text-muted-foreground">{gt`Coordinator`}</span>
                    )}
                    <ChevronDownIcon
                      className={`size-4 text-muted-foreground ${selected ? "rotate-180" : ""}`}
                    />
                  </button>
                  {roles.length > 1 && (
                    <>
                      <Button
                        aria-label={gt`Move role up`}
                        size="icon-xs"
                        variant="ghost"
                        disabled={!i}
                        onClick={() => move(i, -1)}
                      >
                        <ChevronUpIcon />
                      </Button>
                      <Button
                        aria-label={gt`Move role down`}
                        size="icon-xs"
                        variant="ghost"
                        disabled={i === roles.length - 1}
                        onClick={() => move(i, 1)}
                      >
                        <ChevronDownIcon />
                      </Button>
                      <Button
                        aria-label={gt`Remove role`}
                        size="icon-xs"
                        variant="ghost"
                        onClick={() => {
                          replace(roles.filter((t) => r !== t));
                          show(0);
                        }}
                      >
                        <Trash2Icon />
                      </Button>
                    </>
                  )}
                </div>
                {selected && (
                  <div className="grid gap-3 pb-3 pt-1.5 @md:ps-9">
                    <div className="grid gap-2 @lg:grid-cols-2">
                      <Choice
                        value={r.pick}
                        label={gt`Agent`}
                        options={[
                          { id: "new", name: gt`Create a new bot` },
                          ...bots.map((b) => ({ id: b.agent.id, name: b.agent.name })),
                        ]}
                        onChange={(pick) => {
                          const b = find(pick);
                          versions.select(pick);
                          revise(i, {
                            pick,
                            ...(usesCloud(b) ? { app: "none" } : {}),
                            backup: "none",
                            automatic: false,
                            responsibility:
                              r.responsibility || b?.agent.config.role.slice(0, 140) || "",
                          });
                        }}
                      />
                      <StationChoice
                        cloud={usesCloud(person)}
                        label={gt`Desktop app`}
                        value={r.app}
                        onChange={(app) =>
                          revise(i, {
                            app,
                            ...(app !== "none" && usesCloud(find(r.backup))
                              ? { backup: "none", automatic: false }
                              : {}),
                          })
                        }
                      />
                    </div>
                    {r.pick === "new" && (
                      <>
                        <Input
                          value={r.name}
                          aria-label={gt`Bot name`}
                          placeholder={gt`Bot name`}
                          maxLength={80}
                          onChange={(e) => revise(i, { name: e.target.value })}
                        />
                        <Field
                          label={gt`Permanent instructions`}
                          rows={3}
                          value={r.instructions}
                          onChange={(instructions) => revise(i, { instructions })}
                        />
                        <p className="text-xs text-muted-foreground">
                          {gt`New bots have their own chat and memory. They ask for approval.`}{" "}
                          {selection?.model}
                        </p>
                      </>
                    )}
                    <Field
                      rows={1}
                      label={gt`Responsibility`}
                      value={r.responsibility}
                      limit={140}
                      onChange={(responsibility) => revise(i, { responsibility })}
                    />
                    <Field
                      label={gt`Expected result`}
                      value={r.deliverable}
                      onChange={(deliverable) => revise(i, { deliverable })}
                    />
                    {backups.length > 0 && (
                      <div className="grid grid-cols-[auto_1fr] items-center gap-2 text-xs text-muted-foreground">
                        <span>{gt`Backup`}</span>
                        <Choice
                          label={gt`Backup`}
                          value={r.backup}
                          options={[{ id: "none", name: gt`Choose on failure` }, ...backups]}
                          onChange={(backup) => {
                            versions.select(backup);
                            revise(i, { backup, automatic: false });
                          }}
                        />
                      </div>
                    )}
                    {r.backup !== "none" && !usesCloud(person) && (
                      <Check
                        label={gt`Allow one automatic handover if no external action is possible`}
                        value={r.automatic}
                        onChange={(automatic) => revise(i, { automatic })}
                      />
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <Button
          variant="ghost"
          size="sm"
          disabled={roles.length >= 48}
          onClick={() => {
            replace([...roles, blank()]);
            show(roles.length);
          }}
        >
          <PlusIcon />
          {gt`Add role`}
        </Button>
      </fieldset>
      {error && (
        <p role="alert" className="text-[13px] text-destructive">
          {error}
        </p>
      )}
      <div className="space-y-1.5">
        <Check
          label={gt`Create a workspace draft with this team`}
          value={build}
          onChange={draftAlso}
        />
        {build && (
          <p className="ps-6 text-xs leading-relaxed text-muted-foreground">{gt`Review the steps, attach materials and choose which results require your approval before the first run.`}</p>
        )}
      </div>
      <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 border-t bg-background/95 py-3 backdrop-blur-md">
        <p className="max-w-sm text-xs leading-relaxed text-muted-foreground">
          {creating.length && !selection
            ? gt`Connect a model to create new bots.`
            : gt`Saving a team does not start work or grant new permissions to existing bots.`}
        </p>
        <Button
          size="sm"
          disabled={saving || versions.blocked || !!(creating.length && !selection)}
          onClick={() => void save()}
        >
          <CheckIcon />
          {creating.length ? gt`Create bots and save team` : gt`Save team`}
        </Button>
      </div>
    </section>
  );
}
