import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { useNowMinute } from "../hooks/useNowMinute";
import {
  scopedThreadKey,
  scopeThreadRef,
  scopedProjectKey,
  scopeProjectRef,
} from "@t3tools/client-runtime/environment";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  AlephLocalBridge,
  LocalChat,
  LocalChatList,
  LocalTranscript,
} from "@t3tools/contracts/ipc";
import { readChatBot } from "@t3tools/tasks-web/feature";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  Columns2Icon,
  CopyIcon,
  LockKeyholeIcon,
  MessageSquareIcon,
  MonitorIcon,
  SearchIcon,
  TerminalIcon,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { alephConversationTitle, isAlephPrincipal } from "../alephPrincipal";
import { joinColumn, useColumns } from "../alephColumns/layout";
import { MOST } from "../alephColumns/geometry";
import { OpenAI, ClaudeAI } from "../components/Icons";
import { Button } from "../components/ui/button";
import { useThreadRouteRef } from "../hooks/useThreadRouteTarget";
import { useQuietThreadShells, useProjects } from "../state/entities";
import { BotAvatar } from "../../../../packages/tasks-web/src/bots/botData";
import { useEnvironments, usePrimaryEnvironmentId } from "../state/environments";
import { buildThreadRouteParams } from "../threadRoutes";
import { isThreadPoppedOut } from "../threadPopoutStore";
import "./local.css";

type Item = {
  key: string;
  title: string;
  computer: string;
  source: string;
  note: string;
  active: boolean;
  updated: number;
  external?: LocalChat;
  ref?: ScopedThreadRef;
  lead?: boolean;
  private?: boolean;
  agent?: ReturnType<typeof readChatBot>;
};
const drivers = { claude: "Claude Code", codex: "Codex", grok: "Grok" };

function useExternal(bridge: AlephLocalBridge | undefined) {
  const [external, update] = useState<LocalChatList | null>(null);
  const [error, failure] = useState(false);
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const refresh = (toggle?: boolean) => {
    if (!bridge) return;
    const id = ++request.current;
    const read = toggle === undefined ? bridge.listChats() : bridge.connectChats(toggle);
    return read.then(
      (answer) => {
        if (request.current !== id) return;
        update(answer);
        failure(false);
        setBusy(false);
      },
      () => {
        if (request.current !== id) return;
        failure(true);
        setBusy(false);
      },
    );
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribe to the local, opt-in file index only while this dialog is visible.
  useEffect(() => {
    if (!bridge) return;
    const stop = bridge.onChanges(() => void refresh());
    void refresh();
    return () => {
      ++request.current;
      stop();
    };
  }, [bridge, refresh]);
  return {
    external,
    error,
    busy,
    refresh,
    connect: (on: boolean) => {
      setBusy(true);
      void refresh(on);
    },
  };
}

function Mark({ item }: { item: Item }) {
  if (item.private) return <LockKeyholeIcon />;
  if (item.lead) return <span data-aleph-agent-mark="idle" />;
  if (item.agent)
    return (
      <BotAvatar
        id={item.agent.agent.id}
        appearance={item.agent.appearance}
        size={19}
        state="idle"
      />
    );
  if (item.external?.driver === "claude") return <ClaudeAI className="text-queued" />;
  if (item.external?.driver === "codex") return <OpenAI />;
  return item.external ? <TerminalIcon /> : <MessageSquareIcon />;
}

function Transcript({
  chat,
  bridge,
  back,
}: {
  chat: LocalChat;
  bridge: AlephLocalBridge;
  back: () => void;
}) {
  const gt = useGT();
  const [data, store] = useState<LocalTranscript | null | undefined>();
  const [copied, mark] = useState<string | null>(null);
  const [resume, reveal] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetch the selected transcript, never prefetch other conversations.
  useEffect(() => {
    let current = true;
    void bridge.messages(chat.id).then(
      (result) => {
        if (current) store(result);
      },
      () => {
        if (current) store(null);
      },
    );
    return () => {
      current = false;
    };
    // A growing JSONL transcript keeps the same id as new messages arrive.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- refetch only on a new file revision.
  }, [bridge, chat.id, chat.updated]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the transcript scrolled to its last message unless the reader scrolled away.
  useLayoutEffect(() => {
    if (data && body.current && atEnd.current) body.current.scrollTop = body.current.scrollHeight;
  }, [data]);
  const copy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      mark(id);
    } catch {
      mark("error");
    }
  };
  return (
    <section data-local-transcript="">
      <header>
        <SharedTooltipTrigger
          label={gt`Back`}
          render={
            <button type="button" aria-label={gt`Back`} onClick={back}>
              <ArrowLeftIcon />
            </button>
          }
        />
        <span>
          <strong>{chat.title}</strong>
          <small>
            {[
              drivers[chat.driver],
              chat.account !== drivers[chat.driver] && chat.account,
              chat.project,
            ]
              .filter(Boolean)
              .join(" · ")}
          </small>
        </span>
      </header>
      <div
        data-transcript-body=""
        ref={body}
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 48;
        }}
      >
        {data === undefined ? (
          <p>{gt`Loading…`}</p>
        ) : !data ? (
          <p>{gt`This local conversation is no longer available.`}</p>
        ) : (
          <>
            {data.earlier && <p>{gt`Showing part of a long conversation.`}</p>}
            {data.messages.map((msg, i) => {
              const key = i + "-" + msg.text.slice(0, 40);
              return (
                <article data-local-role={msg.role} key={key}>
                  <small>
                    {msg.role === "user" ? gt`You` : drivers[chat.driver]}
                    {msg.at !== null && (
                      <time>
                        {new Date(msg.at).toLocaleTimeString(undefined, {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </time>
                    )}
                    <SharedTooltipTrigger
                      label={gt`Copy`}
                      render={
                        <button
                          type="button"
                          aria-label={gt`Copy`}

                          onClick={() => void copy(key, msg.text)}
                        >
                          {copied === key ? <CheckIcon /> : <CopyIcon />}
                        </button>
                      }
                    />
                  </small>
                  <div dir="auto">{msg.text}</div>
                </article>
              );
            })}
          </>
        )}
      </div>
      <footer>
        {copied === "error" && <p role="alert">{gt`Copy failed`}</p>}
        <div>
          <span>{gt`Local history · read only`}</span>
          {data?.resume && (
            <Button
              size="sm"
              variant="outline"
              aria-expanded={resume}
              onClick={() => reveal(!resume)}
            >
              <TerminalIcon />
              {gt`Resume in terminal`}
            </Button>
          )}
        </div>
        {resume && data?.resume && (
          <div data-resume-command="">
            <code dir="ltr">{data.resume}</code>
            <SharedTooltipTrigger
              label={gt`Copy command`}
              render={
                <button
                  type="button"
                  aria-label={gt`Copy command`}

                  onClick={() => void copy("resume", data.resume!)}
                >
                  {copied === "resume" ? <CheckIcon /> : <CopyIcon />}
                </button>
              }
            />
          </div>
        )}
      </footer>
    </section>
  );
}

export default function Conversations({ close }: { close: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const bridge = window.desktopBridge?.alephLocal;
  const { external, busy, error, refresh, connect } = useExternal(bridge);
  const [chosen, select] = useState<string | null>(null);
  const [query, filter] = useState("");
  const [computer, scope] = useState("");
  const [source, pick] = useState("");
  const [limit, more] = useState(60);
  const threads = useQuietThreadShells();
  const projects = new Map(
    useProjects()
      .filter((p) => !p.isScratch)
      .map((p) => [scopedProjectKey(scopeProjectRef(p.environmentId, p.id)), p.title]),
  );
  const { environments } = useEnvironments();
  const primary = usePrimaryEnvironmentId();
  const here = useThreadRouteRef();
  const layout = useColumns(here);
  const input = useRef<HTMLInputElement>(null);
  const computers = new Map<string, string>(environments.map((e) => [e.environmentId, e.label]));
  const home = primary ?? "@local";
  computers.set(home, gt`This computer`);
  const rows: Item[] = [];
  const sessions = new Set<string>();
  for (const thread of threads) {
    if (thread.environmentId === primary && thread.activeProviderThreadId)
      sessions.add(thread.activeProviderThreadId);
    const imported = thread.id.startsWith("import:") ? thread.id.split(":").at(-1) : undefined;
    if (thread.environmentId === primary && imported) sessions.add(imported);
    if (
      thread.archivedAt ||
      thread.deletedAt ||
      thread.lineage.sideChat ||
      thread.workflowRun ||
      thread.delegatedFrom ||
      thread.lineage.relationshipToParent === "subagent"
    )
      continue;
    const ref = scopeThreadRef(thread.environmentId, thread.id);
    const bot = readChatBot(ref);
    if ((thread.sidebarHidden && !bot) || bot?.agent.archivedAt) continue;
    const topic = bot?.conversations?.find((c) => c.threadId === thread.id);
    const lead = isAlephPrincipal(bot);
    const agent = bot ? alephConversationTitle(bot.agent.name, lead, m) : "";
    const title = alephConversationTitle(thread.title, lead, m, topic);
    const origin = computers.get(thread.environmentId);
    const project = projects.get(
      scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId)),
    );
    const note = [
      agent && agent !== title && agent,
      project,
      origin && thread.environmentId !== primary && origin,
    ]
      .filter(Boolean)
      .join(" · ");
    rows.push({
      key: scopedThreadKey(ref),
      ref,
      title,
      lead,
      agent: bot,
      private: topic?.mode === "isolated",
      note,
      source: "aleph",
      computer: thread.environmentId,
      updated: Date.parse(thread.updatedAt) || 0,
      active: isThreadWorking(thread),
    });
  }
  for (const chat of external?.chats ?? []) {
    if (sessions.has(chat.session)) continue;
    const note = [
      drivers[chat.driver],
      chat.account !== drivers[chat.driver] && chat.account,
      chat.project,
    ]
      .filter(Boolean)
      .join(" · ");
    rows.push({
      key: chat.id,
      external: chat,
      title: chat.title,
      active: chat.active,
      note,
      computer: home,
      source: chat.driver,
      updated: chat.updated,
    });
  }
  const q = query.toLocaleLowerCase().trim();
  const filtered = rows
    .filter(
      (r) =>
        (!source || r.source === source) &&
        (!computer || r.computer === computer) &&
        (!q || (r.title + " " + r.note).toLocaleLowerCase().includes(q)),
    )
    .sort((a, b) => b.updated - a.updated);
  const preview = chosen ? rows.find((row) => row.key === chosen)?.external : null;
  const included = new Set(layout?.keys ?? (here ? [scopedThreadKey(here)] : []));
  const canSplit = here && !isThreadPoppedOut(here) && included.size < MOST;
  const open = (row: Item, beside = false) => {
    if (row.external) {
      select(row.key);
      return;
    }
    if (!row.ref) return;
    if (beside && here) {
      if (joinColumn(here, row.ref)) close();
      return;
    }
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(row.ref) });
    close();
  };
  const keyboard = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (!["ArrowUp", "ArrowDown", "Enter"].includes(e.key)) return;
    if (
      !(e.target instanceof HTMLElement) ||
      !e.target.matches("[data-local-result], [data-conversation-search]")
    )
      return;
    const controls = Array.from(
      e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-local-result]"),
    );
    if (!controls.length) return;
    e.preventDefault();
    e.stopPropagation();
    const i = controls.findIndex((el) => el === e.target);
    if (e.key === "Enter") controls[Math.max(0, i)]?.click();
    else if (e.key === "ArrowUp" && i === 0) input.current?.focus();
    else
      controls[
        e.key === "ArrowUp" ? (i === -1 ? controls.length - 1 : i - 1) : (i + 1) % controls.length
      ]?.focus();
  };
  const today = new Date(`${useNowMinute()}Z`).toDateString();
  const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
  const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
  return (
    <div data-local-history="" data-expanded={preview ? "yes" : "no"}>
      <section data-local-search="" onKeyDown={keyboard}>
        <header>{gt`All conversations`}</header>
        <div data-local-filter="">
          <label>
            <SearchIcon />
            <input
              ref={input}
              data-conversation-search=""
              type="search"
              autoFocus
              aria-label={gt`Search`}
              value={query}
              onChange={(e) => {
                filter(e.target.value);
                more(60);
              }}
              placeholder={gt`Search conversations`}
            />
          </label>
          {computers.size > 1 && (
            <label data-local-choose="">
              <MonitorIcon />
              <select
                aria-label={gt`Computer`}
                value={computer}
                onChange={(e) => {
                  scope(e.target.value);
                  more(60);
                }}
              >
                <option value="">{gt`All computers`}</option>
                {[...computers].map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
              <ChevronDownIcon />
            </label>
          )}
          {external?.enabled && (
            <label data-local-choose="">
              <select
                aria-label={gt`Source`}
                value={source}
                onChange={(e) => {
                  pick(e.target.value);
                  more(60);
                }}
              >
                <option value="">{gt`All sources`}</option>
                <option value="aleph">{gt`Aleph`}</option>
                {Object.entries(drivers).map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
              <ChevronDownIcon />
            </label>
          )}
        </div>
        <div data-local-matches="">
          {filtered.slice(0, limit).map((row) => {
            const instant = new Date(row.updated);
            const split =
              canSplit && row.ref && !included.has(row.key) && !isThreadPoppedOut(row.ref);
            return (
              <div
                key={row.key}
                data-conversation-row=""
                data-selected={chosen === row.key || undefined}
              >
                <button
                  type="button"
                  data-local-result={row.source}
                  onClick={(e) => open(row, e.altKey && !!split)}
                >
                  <span data-local-icon="">
                    <Mark item={row} />
                    {row.active && <i />}
                  </span>
                  <span>
                    <strong dir="auto">{row.title}</strong>
                    {row.note && <small>{row.note}</small>}
                  </span>
                  <time dateTime={instant.toISOString()} aria-label={instant.toLocaleString()}>
                    {(instant.toDateString() === today ? clock : date).format(instant)}
                  </time>
                  {row.external ? <ChevronRightIcon /> : <ArrowUpRightIcon />}
                </button>
                {split && (
                  <SharedTooltipTrigger
                    label={gt`Open another chat alongside`}
                    render={
                      <button
                        type="button"
                        data-local-beside=""

                        aria-label={gt`Open another chat alongside`}
                        onClick={() => open(row, true)}
                      >
                        <Columns2Icon />
                      </button>
                    }
                  />
                )}
              </div>
            );
          })}
          {filtered.length > limit && (
            <button
              type="button"
              data-local-more=""
              onClick={() => more(limit + 60)}
            >{gt`Show more`}</button>
          )}
          {!filtered.length && <p>{gt`No conversations found`}</p>}
        </div>
        {bridge && (
          <footer>
            {error ? (
              <Button variant="ghost" size="sm" onClick={() => void refresh()}>{gt`Retry`}</Button>
            ) : external ? (
              <>
                <span>
                  {external.enabled
                    ? gt`Local chats update live`
                    : gt`Show local Codex, Claude Code and Grok histories here. They stay on this computer.`}
                  {external.enabled && external.limited && (
                    <small>{gt`Only recent conversations are shown.`}</small>
                  )}
                  {external.enabled && external.unavailable > 0 && (
                    <small>{gt`Some histories could not be read.`}</small>
                  )}
                </span>
                <Button
                  disabled={busy}
                  size="sm"
                  data-connect-local=""
                  variant={external.enabled ? "ghost" : "outline"}
                  onClick={() => {
                    select(null);
                    pick("");
                    more(60);
                    connect(!external.enabled);
                  }}
                >
                  {external.enabled ? gt`Hide local chats` : gt`Show local chats`}
                </Button>
              </>
            ) : (
              <span>{gt`Loading…`}</span>
            )}
          </footer>
        )}
      </section>
      {preview && bridge && (
        <Transcript
          key={preview.id}
          chat={preview}
          bridge={bridge}
          back={() => {
            select(null);
            input.current?.focus();
          }}
        />
      )}
    </div>
  );
}
