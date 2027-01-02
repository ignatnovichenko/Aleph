import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { randomUUID } from "../lib/utils";
import { combine, refreshHistory, type History } from "./poolTimeline";
import type { PoolBridge, PoolError, PoolResult } from "@t3tools/contracts/ipc";
import { useGT } from "gt-react";
import { ArrowLeftIcon, ArrowUpIcon, LoaderCircleIcon, UsersRoundIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { callPool, poolKey, type Located } from "./poolIndex";
import { Button } from "../components/ui/button";
import { observeResize } from "../lib/observeResize";

export function poolIssue(gt: ReturnType<typeof useGT>, error: PoolError) {
  switch (error) {
    case "offline":
      return gt`Computer unavailable. Open Aleph on that computer and check its connection.`;
    case "denied":
      return gt`You no longer have access to this project.`;
    case "busy":
      return gt`This thread is busy. Wait for the reply before sending.`;
    case "changed":
      return gt`The conversation changed. Read the latest reply before sending again.`;
    case "uncertain":
      return gt`Delivery is unconfirmed. Check the conversation before sending again.`;
    case "missing":
      return gt`This thread is no longer available on the original computer.`;
    case "expired":
      return gt`The list changed. Refresh and try again.`;
    case "invalid":
      return gt`Check your changes and try again.`;
    default:
      return gt`Check that Codex is installed, up to date and signed in on this computer.`;
  }
}

export type PoolDraft = { text: string; revision: string | undefined; nonce: string };

export function PoolTranscript({
  bridge,
  chat,
  back,
  share,
  stash,
}: {
  bridge: PoolBridge;
  chat: Located;
  back: () => void;
  share: () => void;
  stash: Map<string, PoolDraft>;
}) {
  const gt = useGT();
  const { row, machine, archived } = chat;
  const { thread, profile, project } = row;
  const key = poolKey(chat);
  const [data, setData] = useState<History>();
  const [problem, setProblem] = useState<PoolError>();
  const [rejected, reject] = useState<PoolError>();
  const [draft, setDraft] = useState(stash.get(key)?.text ?? "");
  const [busy, working] = useState(false);
  const [previous, loading] = useState(false);
  const [tick, refresh] = useState(0);
  const body = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const prepend = useRef<number | null>(null);
  const last = useRef<PoolResult | undefined>(undefined);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const denied = problem === "denied" || problem === "missing";
  const revision = data?.latest.revision;
  const readOnly = archived || (data?.latest.readOnly ?? row.readOnly);
  const active = data?.latest.active;
  const canSend = !problem && !active && !readOnly && !!draft.trim() && !!revision && !busy;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- read only the visible thread, stop on revocation and guard against late replies on navigation.
  useEffect(() => {
    let live = true;
    let timer: number | undefined;
    let inFlight = false;
    let forceReload = tick > 0;
    async function check() {
      if (!live || inFlight) return;
      window.clearTimeout(timer);
      if (document.hidden) return;
      inFlight = true;
      const known = forceReload ? undefined : last.current?.revision;
      forceReload = false;
      const r = await callPool(bridge, {
        host: machine.id,
        query: {
          op: "read",
          profile,
          thread,
          project,
          archived,
          ...(known ? { revision: known } : {}),
        },
      });
      inFlight = false;
      if (!live) return;
      setProblem(r.error);
      if (r.error === "denied" || r.error === "missing") {
        last.current = undefined;
        setData(undefined);
        stash.delete(key);
        setDraft("");
        return;
      }
      if (!r.error) {
        last.current = r;
        if (!r.unchanged) setData((old) => refreshHistory(old, r));
        else
          setData((old) =>
            old
              ? { ...old, latest: { ...old.latest, active: !!r.active, readOnly: !!r.readOnly } }
              : old,
          );
      }
      timer = window.setTimeout(() => void check(), r.error ? 6000 : r.active ? 1400 : 3500);
    }
    const visible = () => {
      if (!document.hidden) void check();
    };
    document.addEventListener("visibilitychange", visible);
    void check();
    return () => {
      live = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [bridge, machine.id, profile, thread, project, archived, key, stash, tick]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- preserve the top visible line while inserting an older page.
  useLayoutEffect(() => {
    const el = body.current;
    if (!el || !data) return;
    if (prepend.current !== null) {
      el.scrollTop += el.scrollHeight - prepend.current;
      prepend.current = null;
    } else if (atEnd.current) el.scrollTop = el.scrollHeight;
  }, [data]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the last line visible when the pane or composer changes height.
  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return;
    return observeResize(el, () => {
      if (atEnd.current && prepend.current === null) el.scrollTop = el.scrollHeight;
    });
  }, []);

  const older = async () => {
    if (!data?.before || previous) return;
    loading(true);
    const r = await callPool(bridge, {
      host: machine.id,
      query: { op: "read", profile, thread, project, archived, cursor: data.before },
    });
    loading(false);
    if (r.error === "expired") {
      setData((old) => (old ? { ...old, older: [], before: old.latest.more } : old));
      last.current = undefined;
      refresh((v) => v + 1);
      return;
    }
    if (r.error) {
      setProblem(r.error);
      if (r.error === "denied" || r.error === "missing") {
        setData(undefined);
        stash.delete(key);
        setDraft("");
      }
      return;
    }
    if (
      last.current &&
      last.current.more !== data.latest.more &&
      !last.current.unchanged &&
      !data.older.length
    )
      return;
    prepend.current = body.current?.scrollHeight ?? null;
    setData((old) =>
      old && old.before === data.before
        ? {
            ...old,
            older: combine(r.messages ?? [], old.older),
            before: r.more,
            shortened: !!(old.shortened || r.clipped),
          }
        : old,
    );
  };
  const send = async () => {
    if (!canSend || !revision) return;
    const original = stash.get(key);
    if (!original || original.text !== draft) return;
    // A teammate may have posted while we were typing. Keep the draft and
    // require a new explicit send against the updated conversation.
    if (original.revision && original.revision !== revision) {
      stash.set(key, { text: draft, revision, nonce: randomUUID() });
      reject("changed");
      return;
    }
    working(true);
    reject(undefined);
    const result = await callPool(bridge, {
      host: machine.id,
      query: {
        op: "send",
        profile,
        thread,
        project,
        revision,
        prompt: draft,
        nonce: original.nonce,
      },
    });
    working(false);
    if (result.error) {
      if (result.error !== "uncertain" && stash.get(key) === original)
        stash.set(key, {
          text: draft,
          revision: result.error === "changed" ? undefined : revision,
          nonce: randomUUID(),
        });
      reject(result.error);
    } else {
      if (stash.get(key) === original) stash.delete(key);
      setDraft("");
      atEnd.current = true;
      setData((old) => (old ? { ...old, latest: { ...old.latest, active: true } } : old));
    }
    refresh((v) => v + 1);
    textarea.current?.focus();
  };
  const update = (s: string) => {
    setDraft(s);
    reject(undefined);
    if (s)
      stash.set(key, {
        text: s,
        revision: stash.get(key)?.revision ?? revision,
        nonce: randomUUID(),
      });
    else stash.delete(key);
  };
  const messages = combine(data?.older ?? [], data?.latest.messages ?? []);
  return (
    <section data-local-transcript="" data-pool-thread="">
      <header>
        <Button size="icon-sm" variant="ghost" onClick={back} aria-label={gt`Back`}>
          <ArrowLeftIcon />
        </Button>
        <span>
          <strong dir="auto">{row.title || gt`Codex conversation`}</strong>
          <SharedTooltipTrigger
            label={machine.login}
            render={
              <small>
                {machine.name} · {row.folder}
                {row.groups?.length ? " · " + row.groups.join(", ") : ""}
              </small>
            }
          />
        </span>
        {row.localFolder && machine.local && (
          <SharedTooltipTrigger
            label={gt`Project access`}
            render={
              <Button
                size="icon-sm"
                variant="ghost"

                aria-label={gt`Project access`}
                onClick={share}
              >
                <UsersRoundIcon />
              </Button>
            }
          />
        )}
      </header>
      <div
        ref={body}
        data-transcript-body=""
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
      >
        {data?.before && (
          <button
            type="button"
            disabled={previous}
            data-local-more=""
            onClick={() => void older()}
          >{gt`Earlier messages`}</button>
        )}
        {(data?.shortened || data?.latest.clipped) && (
          <p>{gt`Some long messages were shortened.`}</p>
        )}
        {!data && !problem && <p>{gt`Loading…`}</p>}
        {!denied &&
          messages.map((m) => (
            <article key={m.id} data-local-role={m.role}>
              <small>
                {m.role === "user" ? gt`Message` : "Codex"}
                {m.at ? " · " + new Date(m.at > 1e12 ? m.at : m.at * 1000).toLocaleString() : null}
              </small>
              <div dir="auto">{m.text}</div>
            </article>
          ))}
        {active && <p aria-live="polite">{gt`Codex is working…`}</p>}
        {data?.latest.failed && (
          <p>{gt`Codex could not finish this turn. Check the original computer.`}</p>
        )}
      </div>
      <footer>
        {(problem || rejected) && (
          <p role="status" data-local-warn="">
            {poolIssue(gt, (problem || rejected)!)}
          </p>
        )}
        {denied ? null : readOnly ? (
          <p>{archived ? gt`Archived conversation` : gt`Read only`}</p>
        ) : (
          <div data-pool-compose="">
            <textarea
              ref={textarea}
              readOnly={busy}
              rows={2}
              placeholder={gt`Reply on the original computer…`}
              aria-label={gt`Reply`}
              maxLength={7600}
              value={draft}
              onChange={(e) => update(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
            <button
              type="button"
              disabled={!canSend}
              data-aleph-compact-submit=""
              aria-label={gt`Send`}
              onClick={() => void send()}
            >
              {busy ? <LoaderCircleIcon className="animate-spin" /> : <ArrowUpIcon />}
            </button>
          </div>
        )}
      </footer>
    </section>
  );
}
