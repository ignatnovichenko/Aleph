import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { alephAgentName, BOTS_RPC_METHODS, type Bot } from "@t3tools/tasks-contracts/v1";
import { useRouter } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import {
  MessageSquareIcon,
  CornerDownRightIcon,
  LockKeyholeIcon,
  SearchIcon,
  SquarePenIcon,
  CheckIcon,
} from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";
import { BotAvatar, useBots } from "../../../../packages/tasks-web/src/bots/botData";
import { openAgentConversation } from "../../../../packages/tasks-web/src/bots/openConversation";
import { useExperimentalFeatureRpcPermission } from "../extensionApi";
import { useQuietThreadShells } from "../state/entities";
import { isThreadPoppedOut } from "../threadPopoutStore";
import { useColumns } from "./layout";

type Row = {
  ref: ScopedThreadRef;
  title: string;
  note?: string;
  bot?: Bot;
  branch?: boolean;
  private?: boolean;
};

export default function Picker({
  origin,
  choose,
}: {
  origin: ScopedThreadRef;
  choose: (next: ScopedThreadRef) => void;
}) {
  const router = useRouter();
  const gt = useGT();
  const m = useMessages();
  const layout = useColumns(origin);
  const { environmentId } = origin;
  const { bots } = useBots(environmentId);
  const threads = useQuietThreadShells();
  const create = useExperimentalFeatureRpcPermission(
    environmentId,
    BOTS_RPC_METHODS.openConversation,
  );
  const field = useRef<HTMLInputElement | null>(null);
  const search = (node: HTMLInputElement | null) => {
    field.current = node;
    node?.focus({ preventScroll: true });
  };
  const [query, filter] = useState("");
  const [creating, begin] = useState(false);
  const included = new Set(layout?.keys ?? [scopedThreadKey(origin)]);
  const reserved = new Set<string>();
  const entries: Row[] = [];
  const shell = new Map(
    threads.filter((t) => t.environmentId === environmentId).map((t) => [t.id, t]),
  );
  const q = query.toLocaleLowerCase().trim();
  const matches = (s: string) => s.toLocaleLowerCase().includes(q);
  for (const bot of bots) {
    if (bot.agent.archivedAt || !bot.agent.enabled) continue;
    const name = alephAgentName(bot);
    reserved.add(bot.threadId);
    if (matches(name))
      entries.push({ ref: scopeThreadRef(environmentId, bot.threadId), title: name, bot });
    for (const c of bot.conversations ?? []) {
      reserved.add(c.threadId);
      const thread = shell.get(c.threadId);
      if (thread?.archivedAt || thread?.deletedAt) continue;
      const title = thread?.title || c.title;
      const label =
        title && title !== "New thread"
          ? title
          : c.parentId
            ? gt`New branch`
            : gt`New conversation`;
      if (matches(name + " " + label))
        entries.push({
          ref: scopeThreadRef(environmentId, c.threadId),
          title: label,
          note: name,
          branch: true,
          private: c.mode === "isolated",
        });
    }
  }
  const others = threads
    .filter(
      (t) =>
        !t.archivedAt &&
        !t.deletedAt &&
        !t.sidebarHidden &&
        !t.lineage.sideChat &&
        t.lineage.relationshipToParent !== "subagent" &&
        !t.delegatedFrom &&
        !t.workflowRun &&
        !(t.environmentId === environmentId && reserved.has(t.id)) &&
        matches(t.title),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  for (const t of others) {
    entries.push({ ref: scopeThreadRef(t.environmentId, t.id), title: t.title });
  }
  const [limit, more] = useState(60);
  const keyboard = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing) return;
    const target = e.target;
    if (e.key === "Enter" && target !== field.current) return;
    if (!["ArrowUp", "ArrowDown", "Enter"].includes(e.key)) return;
    if (e.key === "Enter" && q === "") return;
    const results = [
      ...e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-column-option]:not(:disabled)"),
    ];
    if (!results.length) return;
    const current = results.findIndex((b) => b === target);
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Enter") results[0]?.click();
    else if (e.key === "ArrowUp" && current === 0) field.current?.focus();
    else
      results[
        e.key === "ArrowUp"
          ? current === -1
            ? results.length - 1
            : current - 1
          : (current + 1) % results.length
      ]?.focus();
  };
  return (
    <div data-column-options="" onKeyDown={keyboard}>
      <label>
        <SearchIcon />
        <input
          type="search"
          value={query}
          ref={search}
          onChange={(e) => {
            filter(e.target.value);
            more(60);
          }}
          placeholder={gt`Find an agent or conversation`}
          aria-label={gt`Find an agent or conversation`}
        />
      </label>
      <div>
        {entries.slice(0, limit).map((row) => {
          const key = scopedThreadKey(row.ref);
          const here = included.has(key);
          const label = row.note ? row.note + " · " + row.title : row.title;
          const bot = row.bot;
          const add = gt`New conversation with ${{ name: row.title }}`;
          return (
            <div data-pick-row="" key={key}>
              <SharedTooltipTrigger
                label={label}
                render={
                  <button
                    type="button"
                    disabled={here || creating || isThreadPoppedOut(row.ref)}
                    aria-label={label}

                    data-column-option=""
                    onClick={() => choose(row.ref)}
                  >
                    <span>
                      {row.private ? (
                        <LockKeyholeIcon />
                      ) : row.branch ? (
                        <CornerDownRightIcon />
                      ) : bot?.lead?.selected ? (
                        <span data-aleph-agent-mark="idle" />
                      ) : bot ? (
                        <BotAvatar
                          id={bot.agent.id}
                          appearance={bot.appearance}
                          size={19}
                          state="idle"
                        />
                      ) : (
                        <MessageSquareIcon />
                      )}
                    </span>
                    <span className="min-w-0 flex-1 truncate" dir="auto">
                      {row.title}
                    </span>
                    {row.note && <small className="truncate">{row.note}</small>}
                    {here && <CheckIcon />}
                  </button>
                }
              />
              {bot?.conversations && create && (
                <SharedTooltipTrigger
                  label={add}
                  render={
                    <button
                      type="button"
                      disabled={creating}
                      aria-label={add}

                      onClick={() => {
                        begin(true);
                        void openAgentConversation(router, m, {
                          bot,
                          environmentId,
                          mode: "shared",
                          openBeside: choose,
                        }).finally(() => begin(false));
                      }}
                    >
                      <SquarePenIcon />
                    </button>
                  }
                />
              )}
            </div>
          );
        })}
        {!entries.length && <p>{gt`No conversations found`}</p>}
        {entries.length > limit && (
          <button
            type="button"
            data-more-chats=""
            onClick={() => more(limit + 60)}
          >{gt`Show more`}</button>
        )}
      </div>
    </div>
  );
}
