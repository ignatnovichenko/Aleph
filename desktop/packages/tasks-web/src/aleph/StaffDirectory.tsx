import { TeamBuilder } from "./TeamBuilder.tsx";
import { sourceProps, targetProps } from "./relay.ts";
import { TransferButton } from "./TransferButton.tsx";
import { useState, useRef } from "react";
import { useAlephDisplayName } from "../../../../apps/web/src/alephPrincipal.ts";
import { useGT } from "gt-react";
import {
  ArchiveIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  ArrowUpRightIcon,
  ChevronRightIcon,
  LayersIcon,
  PlusIcon,
  PencilIcon,
  UserRoundPlusIcon,
  PlayIcon,
  UsersRoundIcon,
} from "lucide-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { Bot, StaffSnapshot } from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { newMessageId } from "../../../../apps/web/src/lib/utils.ts";
import { readThreadShell } from "../../../../apps/web/src/state/entities.ts";
import { threadEnvironment } from "../../../../apps/web/src/state/threads.ts";
import { useOrchestrationCommand } from "../../../../apps/web/src/state/use-orchestration-command.ts";
import { useRosterDraft } from "./useRosterDraft.ts";
import type { WorkDraft } from "../workspaces/drafts.ts";
import type { DirectionTarget } from "./DirectionForm.tsx";
import { BotAvatar } from "../bots/botData.tsx";
import { useBotArchive } from "../bots/botArchive.tsx";
import { SpokenNote, CloudBadge, usesCloud, useStationNames, type Place } from "./Station.tsx";
import type { Change, Crew, RosterOrigin } from "./RosterEditor.tsx";
import type { DispatchOrigin } from "./Dispatch.tsx";

export type DirectoryData = Place & {
  lead: Bot | undefined;
  bots: readonly Bot[];
  data: StaffSnapshot;
  edit: (origin: RosterOrigin) => void;
  send: Change;
  dispatch: (value: DispatchOrigin) => void;
  chat: (bot: Bot) => void;
  openDraft: (draft: WorkDraft) => void;
  openTeam: (target: DirectionTarget) => void;
  initial: string;
  teamSearch?: string;
  onSelected?: (id: string) => void;
};
function LeadRequest({
  environmentId,
  projectId,
  lead,
  chat,
}: Place & { lead: Bot; chat: (bot: Bot) => void }) {
  const gt = useGT();
  const leadName = useAlephDisplayName(lead);
  const [text, write] = useState(""),
    [busy, wait] = useState(false),
    [error, warn] = useState(false),
    [sent, done] = useState(false);
  const start = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const sending = useRef(false);
  const ask = async () => {
    if (sending.current || !text.trim()) return;
    sending.current = true;
    wait(true);
    warn(false);
    try {
      const chat = readThreadShell(scopeThreadRef(environmentId, lead.threadId));
      if (!chat || chat.projectId !== projectId || chat.interactionMode === "plan") throw Error();
      const request = gt`Suggest a permanent team for this work. Reuse existing agents where possible. Let me review the roles before anyone starts.`;
      const response = await start({
        environmentId,
        input: {
          threadId: lead.threadId,
          message: {
            messageId: newMessageId(),
            role: "user",
            text: [request, text.trim()].join("\n\n"),
            attachments: [],
          },
          runtimeMode: chat.runtimeMode,
          interactionMode: chat.interactionMode,
          waitForSession: true,
        },
      });
      if (response._tag !== "Success") throw Error();
      done(true);
      write("");
    } catch {
      warn(true);
    } finally {
      sending.current = false;
      wait(false);
    }
  };
  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-2">
        <BotAvatar
          appearance={lead.appearance}
          state={busy ? "working" : "idle"}
          id={lead.agent.id}
          size={26}
        />
        <h3 className="text-sm font-medium">{leadName}</h3>
        <span className="text-xs text-muted-foreground">{gt`Lead agent`}</span>
      </div>
      <SpokenNote
        environmentId={environmentId}
        projectId={projectId}
        label={gt`What should the team take responsibility for?`}
        text={text}
        setText={(value) => {
          write(value);
          done(false);
        }}
        rows={3}
      />
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs leading-relaxed text-muted-foreground">
        <div className="max-w-md">
          {error
            ? gt`Open the lead chat and check the connection and working mode.`
            : sent
              ? gt`Request sent. The proposed roles will appear here for review.`
              : gt`The lead checks your existing agents first. You decide which roles to add.`}
        </div>
        {sent || error ? (
          <Button size="sm" variant="outline" onClick={() => chat(lead)}>
            {gt`Open chat`}
            <ArrowUpRightIcon />
          </Button>
        ) : (
          <Button size="sm" disabled={busy || !text.trim()} onClick={() => void ask()}>
            {gt`Propose a team`}
            <ArrowUpIcon />
          </Button>
        )}
      </div>
    </div>
  );
}
export function StaffDirectory(props: DirectoryData) {
  const {
    bots,
    environmentId,
    projectId,
    lead,
    data,
    edit,
    send,
    dispatch,
    chat,
    openDraft,
    openTeam,
  } = props;
  const gt = useGT(),
    names = useStationNames(),
    archive = useBotArchive();
  const [pinnedAtEntry] = useState(props.initial);
  const [expanded, show] = useState(pinnedAtEntry);
  const [old, history] = useState(
      () =>
        props.teamSearch !== undefined &&
        !!data.crews.find((c) => c.roster.id === pinnedAtEntry)?.archived,
    ),
    [busy, wait] = useState(false),
    [error, warn] = useState("");
  const draft = useRosterDraft({ environmentId, projectId });
  const separate = props.teamSearch !== undefined;
  const query = props.teamSearch?.trim().toLocaleLowerCase();
  const roster = data.crews.filter(
    (c) =>
      c.archived === old &&
      (!query ||
        [
          c.roster.name,
          c.roster.purpose,
          ...c.roster.members.flatMap((m) => [
            m.responsibility,
            m.deliverable,
            personName(m.worker.id),
            m.backup && personName(m.backup.id),
          ]),
        ]
          .join(" ")
          .toLocaleLowerCase()
          .includes(query)),
  );
  const proposals = data.proposals.filter(
    (p) =>
      !query ||
      [
        p.design.name,
        p.design.purpose,
        ...p.design.roles.map((r) => r.name + " " + r.responsibility),
      ]
        .join(" ")
        .toLocaleLowerCase()
        .includes(query),
  );
  const builder = separate && !old && !query && !roster.length && !proposals.length;
  function personName(id: string) {
    return bots.find((b) => b.agent.id === id)?.agent.name;
  }
  const activeTeams = new Map<string, number>();
  for (const a of data.activity ?? [])
    if (a.fromRoster && a.status === "active")
      activeTeams.set(a.fromRoster.id, 1 + (activeTeams.get(a.fromRoster.id) ?? 0));
  const person = (id: string) => bots.find((b) => b.agent.id === id);
  const make = async (action: () => Promise<unknown>) => {
    if (busy) return;
    warn("");
    wait(true);
    try {
      await action();
    } catch {
      warn(gt`Refresh and check the team members and project permissions.`);
    } finally {
      wait(false);
    }
  };
  const draftOf = async ({ roster }: Crew) => openDraft(await draft(roster, bots));
  // A roster is a starting point. The existing direction editor reviews
  // the current lead, roles and source grants before issuing the brief.
  const direction = ({ roster: r }: Crew) => {
    if (!lead?.lead?.selected) return;
    openTeam({
      goal: r.purpose.slice(0, 600).trim(),
      outcome: r.members[0]!.deliverable.slice(0, 1800).trim(),
      askBefore: gt`Ask before taking an external action.`,
      team: {
        name: r.name.slice(0, 120).trim(),
        leadId: r.members[0]!.worker.id,
        members: r.members.map((m) => ({ agentId: m.worker.id, role: m.responsibility })),
      },
    });
  };
  return (
    <section className={separate ? "space-y-4" : "mx-auto max-w-[800px] space-y-6 pb-6"}>
      {proposals.map((proposal) => (
        <div key={proposal.id} className="space-y-2.5 rounded-2xl border p-4">
          <p className="text-xs font-medium text-muted-foreground">{gt`Proposed by your lead`}</p>
          <div className="font-medium">{proposal.design.name}</div>
          <p className="text-[13px] leading-relaxed">{proposal.design.purpose}</p>
          <div className="space-y-1.5">
            {proposal.design.roles.map((role) => (
              <div className="flex items-center justify-between gap-4 text-[13px]" key={role.name}>
                <span className="truncate">
                  {role.name} · {role.responsibility}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {role.reuse ? gt`Existing bot` : gt`New bot`}
                </span>
              </div>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <Button
              disabled={busy}
              size="sm"
              variant="ghost"
              onClick={() => void make(() => send({ kind: "dismiss", id: proposal.id }))}
            >{gt`Dismiss`}</Button>
            <Button size="sm" onClick={() => edit({ proposal })}>
              {gt`Review roles`}
              <ArrowRightIcon />
            </Button>
          </div>
        </div>
      ))}
      {lead && !separate && (
        <LeadRequest environmentId={environmentId} projectId={projectId} lead={lead} chat={chat} />
      )}
      {error && (
        <p role="alert" className="text-[13px] text-destructive">
          {error}
        </p>
      )}
      <div>
        <div className="flex flex-wrap items-center gap-1 pb-2">
          <h3 className="me-auto text-[15px] font-medium">
            {old ? gt`Archived teams` : gt`Permanent teams`}
            {separate && !!roster.length && (
              <span className="ms-2 text-sm text-muted-foreground">{roster.length}</span>
            )}
          </h3>
          {(old || data.crews.some((c) => c.archived)) && (
            <Button size="sm" variant="ghost" onClick={() => history(!old)}>
              {old ? gt`Active` : gt`Archive`}
            </Button>
          )}
          {(!builder || !bots.length) && (
            <Button size="sm" variant="outline" onClick={() => edit({})}>
              <PlusIcon />
              {gt`Create team`}
            </Button>
          )}
        </div>
        {builder ? (
          <TeamBuilder bots={bots} edit={edit} />
        ) : query && !roster.length && !proposals.length ? (
          <p className="py-2 text-sm text-muted-foreground">{gt`No matches`}</p>
        ) : !roster.length ? (
          <p className="border-t py-4 text-[13px] leading-relaxed text-muted-foreground">{gt`Keep the same people, responsibilities, desktop apps and backups for the next assignment.`}</p>
        ) : (
          <div className="divide-y border-y">
            {roster
              .toSorted(
                (a, b) =>
                  Number(b.roster.id === pinnedAtEntry) - Number(a.roster.id === pinnedAtEntry),
              )
              .map((crew) => {
                const { roster: r } = crew,
                  isOpen = r.id === expanded;
                const changed = r.members.some(
                  (m) =>
                    person(m.worker.id)?.agent.updatedAt !== m.worker.version ||
                    (m.backup && person(m.backup.id)?.agent.updatedAt !== m.backup.version),
                );
                return (
                  <div
                    key={r.id}
                    {...(!old ? targetProps({ kind: "team", crew, environmentId, projectId }) : {})}
                  >
                    <div className="flex items-center gap-2 py-3">
                      {!old && (
                        <TransferButton parcel={{ kind: "team", crew, environmentId, projectId }} />
                      )}
                      <button
                        {...(!old
                          ? sourceProps({ kind: "team", crew, environmentId, projectId })
                          : {})}
                        type="button"
                        className="flex min-w-0 flex-1 items-center gap-3 text-start"
                        aria-expanded={isOpen}
                        onClick={() => {
                          const id = isOpen ? "" : r.id;
                          show(id);
                          props.onSelected?.(id);
                        }}
                      >
                        <div className="flex shrink-0 -space-x-2">
                          {r.members.slice(0, 3).map((m) => {
                            const b = person(m.worker.id);
                            return b ? (
                              <span
                                className="rounded-full bg-background ring-2 ring-background"
                                key={b.agent.id}
                              >
                                <BotAvatar
                                  id={b.agent.id}
                                  state="idle"
                                  size={27}
                                  appearance={b.appearance}
                                />
                              </span>
                            ) : null;
                          })}
                        </div>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-medium">
                            {r.name}
                            {activeTeams.has(r.id) && (
                              <span className="ms-2 text-xs font-normal text-teal-700 dark:text-teal-300">
                                {gt`Working`} · {activeTeams.get(r.id)}
                              </span>
                            )}
                          </span>
                          {!isOpen && (
                            <span className="block truncate text-xs text-muted-foreground">
                              {r.purpose}
                            </span>
                          )}
                        </span>
                        <ChevronRightIcon
                          className={`size-4 text-muted-foreground ${isOpen ? "rotate-90" : ""}`}
                        />
                      </button>
                      {old || changed ? (
                        <Button size="sm" variant="outline" onClick={() => edit({ crew })}>
                          {old ? gt`Review and restore` : gt`Review changes`}
                        </Button>
                      ) : (
                        <Button size="sm" variant="outline" onClick={() => dispatch({ crew })}>
                          <PlayIcon />
                          {gt`Assign work`}
                        </Button>
                      )}
                    </div>
                    {isOpen && (
                      <div className="space-y-3 pb-4 @lg:ps-9">
                        <p className="whitespace-pre-wrap text-[13px] leading-5">{r.purpose}</p>
                        {r.members.length > 1 && (
                          <p className="text-xs leading-relaxed text-muted-foreground">{gt`Assign work to receive individual answers. For a single result reviewed by the coordinator, open a workspace draft.`}</p>
                        )}
                        {r.members.map((m, i) => {
                          const b = person(m.worker.id);
                          return (
                            <div className="flex items-center gap-2 text-[13px]" key={m.worker.id}>
                              {b && (
                                <BotAvatar
                                  id={b.agent.id}
                                  appearance={b.appearance}
                                  state="idle"
                                  size={24}
                                />
                              )}
                              <div className="min-w-0 flex-1">
                                <p>
                                  {b?.agent.name ?? gt`Unavailable`}
                                  {!i && r.members.length > 1 ? " · " + gt`Coordinator` : ""}
                                </p>
                                <p className="text-xs leading-relaxed text-muted-foreground">
                                  {m.responsibility} ·{" "}
                                  {usesCloud(b) ? <CloudBadge /> : names[m.app]}{" "}
                                  {m.backup
                                    ? " · " +
                                      gt`Backup` +
                                      " " +
                                      (person(m.backup.id)?.agent.name ?? gt`Unavailable`)
                                    : ""}
                                </p>
                              </div>
                              {b && (
                                <Button size="sm" variant="ghost" onClick={() => chat(b)}>
                                  {gt`Chat`}
                                  <ArrowUpRightIcon />
                                </Button>
                              )}
                            </div>
                          );
                        })}
                        {!old && (
                          <div className="flex flex-wrap gap-1">
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy || changed}
                              onClick={() => void make(() => draftOf(crew))}
                            >
                              <LayersIcon />
                              {gt`Create workspace draft`}
                            </Button>
                            {lead && !r.members.some((m) => m.worker.id === lead.agent.id) && (
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={busy || changed}
                                onClick={() => direction(crew)}
                              >
                                <UsersRoundIcon />
                                {gt`New direction`}
                              </Button>
                            )}
                            <Button size="sm" variant="ghost" onClick={() => edit({ crew })}>
                              <PencilIcon />
                              {gt`Edit`}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() =>
                                void make(() =>
                                  send({ kind: "retire", id: r.id, expected: crew.revision }),
                                )
                              }
                            >
                              <ArchiveIcon />
                              {gt`Archive team`}
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        )}
      </div>
      {separate && lead && (
        <details className="border-t py-2">
          <summary className="flex cursor-pointer items-center gap-2 py-1 text-[13px] text-muted-foreground hover:text-foreground">
            <BotAvatar id={lead.agent.id} appearance={lead.appearance} state="idle" size={20} />
            {gt`Ask the lead to suggest a team`}
            <ChevronRightIcon className="size-3.5 in-open:rotate-90" />
          </summary>
          <LeadRequest
            environmentId={environmentId}
            projectId={projectId}
            lead={lead}
            chat={chat}
          />
        </details>
      )}
      {!separate && (
        <div>
          <h3 className="mb-2 text-[15px] font-medium">{gt`Project agents`}</h3>
          <div className="divide-y border-y">
            {bots.map((b) => {
              const active = data.items.filter(
                (i) => i.worker.id === b.agent.id && i.status === "active",
              ).length;
              return (
                <div key={b.agent.id} className="group flex items-center gap-2 py-2.5">
                  <BotAvatar
                    state={active ? "working" : "idle"}
                    appearance={b.appearance}
                    id={b.agent.id}
                    size={25}
                  />
                  <button
                    type="button"
                    onClick={() => chat(b)}
                    className="min-w-0 flex-1 text-start"
                  >
                    <span className="block truncate text-[13px] font-medium">{b.agent.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {b.agent.config.role} ·{" "}
                      {usesCloud(b) ? <CloudBadge /> : b.agent.config.modelSelection.model}
                    </span>
                  </button>
                  {!!active && (
                    <span className="text-xs text-muted-foreground">
                      {gt`Active`} · {active}
                    </span>
                  )}
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    title={gt`Add to a new team`}
                    aria-label={gt`Add to a new team`}
                    onClick={() => edit({ single: b })}
                  >
                    <UserRoundPlusIcon />
                  </Button>
                  {!active &&
                    !b.lead?.selected &&
                    !data.crews.some(
                      (c) =>
                        !c.archived &&
                        c.roster.members.some(
                          (m) => m.worker.id === b.agent.id || m.backup?.id === b.agent.id,
                        ),
                    ) && (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        title={gt`Archive bot`}
                        aria-label={gt`Archive bot`}
                        onClick={() => archive.archive(environmentId, b)}
                      >
                        <ArchiveIcon />
                      </Button>
                    )}
                  <Button variant="ghost" size="sm" onClick={() => dispatch({ person: b })}>
                    {gt`Assign`}
                    <ArrowRightIcon />
                  </Button>
                </div>
              );
            })}
          </div>
          {archive.dialog}
        </div>
      )}
    </section>
  );
}
