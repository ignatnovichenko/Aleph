import { SharedTooltipTrigger } from "../../../../../apps/web/src/components/ui/shared-tooltip.tsx";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useGT } from "gt-react";
import {
  ArrowUpIcon,
  ArrowUpRightIcon,
  CheckIcon,
  CopyIcon,
  InboxIcon,
  LoaderCircleIcon,
  MailIcon,
  MessageSquarePlusIcon,
  OrbitIcon,
  RefreshCwIcon,
  Settings2Icon,
  Share2Icon,
  ShieldCheckIcon,
} from "lucide-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  DotBridge,
  DotCommand,
  DotError,
  DotLink,
  DotMail,
  DotResult,
} from "@t3tools/contracts/ipc";
import {
  Dialog,
  DialogPopup,
  DialogTitle,
} from "../../../../../apps/web/src/components/ui/dialog.tsx";
import { Button } from "../../../../../apps/web/src/components/ui/button.tsx";
import { randomUUID } from "../../../../../apps/web/src/lib/utils.ts";
import { DotSharing } from "./DotSharing.tsx";
import "./dot.css";

type View = "messages" | "settings" | "sharing";
type Action = (command: DotCommand) => Promise<DotResult>;
type GT = ReturnType<typeof useGT>;

export function issue(gt: GT, err: DotError) {
  switch (err) {
    case "auth":
      return gt`Check your Gmail address and Google app password.`;
    case "network":
    case "offline":
      return gt`Connection failed. Check your network and try again.`;
    case "delivery":
      return gt`Gmail declined the message. Check the address and sending limits.`;
    case "imap":
      return gt`Gmail did not allow reading replies. Check IMAP access.`;
    case "missing":
      return gt`Reconnect your account or start a new conversation.`;
    case "changed":
      return gt`Remove the previous account before switching addresses.`;
    case "busy":
      return gt`Another request is still in progress.`;
    case "storage":
      return gt`Could not save your settings. Check the system keyring and disk access.`;
    case "uncertain":
      return gt`Delivery unconfirmed. Check Sent in Gmail before sending again.`;
    case "invalid":
      return gt`Check the addresses, app password and message length.`;
    default:
      return gt`Could not reach the local service. Try reconnecting.`;
  }
}

function time(at: number) {
  return new Date(at).toLocaleString(document.documentElement.lang || undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function MailSettings({
  state,
  run,
  busy,
  done,
}: {
  state: DotResult;
  run: Action;
  busy: boolean;
  done: () => void;
}) {
  const gt = useGT();
  const a = state.account;
  const [remove, setRemove] = useState(false);
  const [remember, setRemember] = useState(false);
  return (
    <section data-dt="paper">
      <div data-dt="heading">
        <MailIcon size={20} />
        <h3>{gt`Email connection`}</h3>
      </div>
      {a?.connected ? (
        <>
          <p>{gt`Aleph sends messages from this Gmail address to your personal dot.`}</p>
          <dl data-dt="account">
            <dt>{gt`From`}</dt>
            <dd>{a.address}</dd>
            <dt>ChatGPT Dot</dt>
            <dd>{a.dot}</dd>
          </dl>
          <p>
            {a.remembered
              ? gt`Saved in your system keyring.`
              : gt`The app password is kept only until you quit Aleph.`}
          </p>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void run({ op: "signOut" })}
          >{gt`Disconnect email`}</Button>
        </>
      ) : (
        <>
          <p>{gt`Use the Gmail address on your ChatGPT account. Ask your dot for its dotmail.com address.`}</p>
          <form
            data-dt="fields"
            onSubmit={(event) => {
              event.preventDefault();
              if (busy) return;
              const data = new FormData(event.currentTarget);
              const password = event.currentTarget.querySelector('input[type="password"]');
              if (password instanceof HTMLInputElement) password.value = "";
              void run({
                op: "connect",
                address: String(data.get("address")),
                dot: String(data.get("dot")),
                password: String(data.get("password")),
                remember,
              }).then((r) => {
                if (r.account?.connected) done();
              });
            }}
          >
            <label>
              {gt`Your Gmail address`}
              <input
                name="address"
                type="email"
                required
                autoComplete="email"
                readOnly={!!a}
                defaultValue={a?.address ?? ""}
                maxLength={96}
              />
            </label>
            <label>
              {gt`Your dot’s email address`}
              <input
                name="dot"
                type="email"
                required
                autoComplete="off"
                readOnly={!!a}
                defaultValue={a?.dot ?? ""}
                maxLength={160}
              />
            </label>
            <label>
              {gt`Google app password`}
              <input
                name="password"
                type="password"
                required
                autoComplete="off"
                maxLength={32}
                placeholder="•••• •••• •••• ••••"
              />
            </label>
            <button
              type="button"
              data-dt="inline"
              onClick={() =>
                void window.desktopBridge?.openExternal("https://myaccount.google.com/apppasswords")
              }
            >
              {gt`Create an app password`}
              <ArrowUpRightIcon size={14} />
            </button>
            <small>{gt`Use a separate 16-character password with two-step verification. It grants mailbox access. Aleph checks new messages from your dot without marking them read.`}</small>
            {state.vault ? (
              <label data-dt="remember">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                />
                {gt`Remember in the system keyring`}
              </label>
            ) : (
              <small>{gt`The app password is kept only until you quit Aleph.`}</small>
            )}
            <div data-dt="buttons">
              <Button type="submit" size="sm" disabled={busy}>
                {busy ? <LoaderCircleIcon className="animate-spin" /> : <ShieldCheckIcon />}
                {gt`Verify and connect`}
              </Button>
              <small>{gt`No email will be sent.`}</small>
            </div>
          </form>
        </>
      )}
      {a && (
        <div data-dt="forget">
          {remove ? (
            <>
              <p>{gt`Remove email settings and local history from this computer? Messages in Gmail will be kept.`}</p>
              <div data-dt="buttons">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => setRemove(false)}
                >{gt`Cancel`}</Button>
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    void run({ op: "forget" }).then((r) => {
                      if (!r.error) setRemove(false);
                    })
                  }
                >{gt`Remove local history`}</Button>
              </div>
            </>
          ) : (
            <button
              type="button"
              data-dt="inline"
              disabled={busy}
              onClick={() => setRemove(true)}
            >{gt`Remove account and history`}</button>
          )}
        </div>
      )}
    </section>
  );
}

function Conversation({
  thread,
  state,
  run,
  busy,
  connected,
  openSettings,
  select,
  drafts,
}: {
  thread: string;
  state: DotResult;
  run: Action;
  busy: boolean;
  connected: boolean;
  openSettings: () => void;
  select: (id: string) => void;
  drafts: Map<string, string>;
}) {
  const gt = useGT();
  const [value, setValue] = useState(() => drafts.get(thread) ?? "");
  const [copied, copy] = useState("");
  const sending = useRef(false);
  const token = useRef({ value: "", id: "" });
  const [pending, setPending] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const rows = state.messages?.filter((m) => m.thread === thread) ?? [];
  const last = rows.at(-1);
  const pinned = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the current scroll position when a reply arrives while reading earlier messages.
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!last?.id || !el) return;
    const follow = () => {
      if (pinned.current) el.scrollTop = el.scrollHeight;
    };
    follow();
    const observer = new ResizeObserver(follow);
    observer.observe(el);
    return () => observer.disconnect();
  }, [last?.id]);
  const tooLong = value.length > 6000 && new TextEncoder().encode(value).length > 40000;
  const send = () => {
    if (
      !connected ||
      busy ||
      sending.current ||
      tooLong ||
      !value.trim() ||
      last?.from === "unverified"
    )
      return;
    sending.current = true;
    setPending(true);
    if (token.current.value !== value)
      token.current = { value, id: randomUUID().replaceAll("-", "") };
    void run({ op: "send", body: value, thread, token: token.current.id }).then((result) => {
      sending.current = false;
      setPending(false);
      if (!result.thread) return;
      token.current = { value: "", id: "" };
      drafts.delete(thread);
      setValue("");
      pinned.current = true;
      select(result.thread);
    });
  };
  return (
    <div data-dt="conversation">
      <div
        data-dt="log"
        ref={viewport}
        role="log"
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        {rows.length === 0 ? (
          <div data-dt="empty">
            <OrbitIcon size={28} strokeWidth={1.5} />
            <h3>{gt`Message your dot`}</h3>
            <p>{gt`Each conversation is one email thread. Only the text you send here goes to your dot.`}</p>
          </div>
        ) : (
          rows.map((row) => (
            <article key={row.id} data-author={row.from}>
              <header>
                <b>
                  {row.from === "me"
                    ? gt`You`
                    : row.from === "unverified"
                      ? gt`Unverified sender`
                      : "ChatGPT Dot"}
                </b>{" "}
                <time>{time(row.at)}</time>
                <SharedTooltipTrigger
                  label={gt`Copy`}
                  render={
                    <button
                      type="button"

                      aria-label={gt`Copy`}
                      onClick={() =>
                        void navigator.clipboard.writeText(row.text).then(
                          () => copy(row.id),
                          () => copy(""),
                        )
                      }
                    >
                      {row.id === copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
                    </button>
                  }
                />
              </header>
              <div dir="auto">
                {row.text || gt`Open the original in Gmail to view this message.`}
              </div>
              {row.clipped && <small>{gt`Long message. Read the rest in Gmail.`}</small>}
              {row.uncertain && <small>{issue(gt, "uncertain")}</small>}
            </article>
          ))
        )}
      </div>
      {last?.from === "unverified" ? (
        <p data-dt="warning">{gt`Sender verification failed. This message is kept separate and replies are disabled.`}</p>
      ) : connected ? (
        <div data-dt="write">
          <textarea
            rows={2}
            maxLength={40000}
            readOnly={pending}
            aria-label={gt`Message your dot`}
            placeholder={gt`Write to ChatGPT Dot…`}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              drafts.set(thread, e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
          />
          <div>
            <small>
              {tooLong
                ? gt`Shorten your message to 40 KB.`
                : last?.from === "me" && !last.uncertain
                  ? gt`Sent via Gmail`
                  : gt`Via Gmail`}
            </small>
            <button
              type="button"
              data-aleph-compact-submit=""
              data-dt="send"
              disabled={!value.trim() || busy || tooLong || pending}
              onClick={send}
              aria-label={gt`Send`}
            >
              {pending ? <LoaderCircleIcon className="animate-spin" /> : <ArrowUpIcon />}
            </button>
          </div>
        </div>
      ) : (
        <div data-dt="connect">
          <Button size="sm" onClick={openSettings}>{gt`Connect Gmail`}</Button>
        </div>
      )}
    </div>
  );
}

function conversations(messages: DotMail[] = []) {
  const threads = new Map<string, { item: DotMail; updated: number }>();
  for (const m of messages) {
    const first = threads.get(m.thread);
    threads.set(m.thread, { item: first?.item ?? m, updated: Math.max(m.at, first?.updated ?? 0) });
  }
  return [...threads.values()].sort((a, b) => b.updated - a.updated);
}

export default function DotPanel({
  bridge,
  environmentId,
  onClose,
  onSharing,
}: {
  bridge: DotBridge;
  environmentId: EnvironmentId;
  onClose: () => void;
  onSharing: (badge: number) => void;
}) {
  const gt = useGT();
  const [view, setView] = useState<View>("messages");
  const [mail, setMail] = useState<DotResult>();
  const [link, setLink] = useState<DotLink>({ phase: "off" });
  const [mailError, setMailError] = useState<DotError>();
  const [linkError, setLinkError] = useState<DotError>();
  const [mailBusy, setBusy] = useState(false);
  const [linkBusy, setLinkBusy] = useState(false);
  const [selected, select] = useState("");
  const [drafts] = useState(() => new Map<string, string>());
  const mailbox = useRef(false);
  const channel = useRef<DotCommand["op"] | undefined>(undefined);
  const send = useCallback(
    async (cmd: DotCommand): Promise<DotResult> => {
      if (mailbox.current) return { error: "busy" };
      mailbox.current = true;
      setBusy(true);
      const r: DotResult = await bridge(cmd).catch(() => ({ error: "unavailable" }));
      setMailError(r.error);
      if (r.messages) {
        setMail(r);
        if (cmd.op === "forget") {
          select("");
          drafts.clear();
        } else if (cmd.op === "info") {
          if (!r.account?.connected) setView("settings");
          else select(r.messages.at(-1)?.thread ?? "");
        }
      }
      setBusy(false);
      mailbox.current = false;
      return r;
    },
    [bridge, drafts],
  );
  const version = useRef(0);
  const remote = useCallback(
    async (cmd: DotCommand): Promise<DotResult> => {
      // A background status read must never swallow a revoke or remove.
      if (
        channel.current &&
        cmd.op !== "stopLink" &&
        (cmd.op === "link" || channel.current !== "link")
      ) {
        if (cmd.op !== "link") setLinkError("busy");
        return { error: "busy" };
      }
      const ticket = ++version.current;
      channel.current = cmd.op;
      if (cmd.op !== "link") setLinkBusy(true);
      const result: DotResult = await bridge(cmd).catch(() => ({ error: "unavailable" }));
      if (ticket !== version.current) return { error: "offline" };
      if (result.link) {
        setLink(result.link);
        if (result.link.published || result.link.phase === "published")
          onSharing(result.link.inbox?.length ?? 0);
        else if (result.link.phase === "off") onSharing(-1);
      }
      if (cmd.op !== "link" || result.error) setLinkError(result.error);
      setLinkBusy(false);
      channel.current = undefined;
      return result;
    },
    [bridge, onSharing],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hydrate the two independent native channels only while the dialog is mounted.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void send({ op: "info" });
      void remote({ op: "link" });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [send, remote]);
  const connected = !!mail?.account?.connected;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- IMAP polling belongs only to a signed-in, visible mailbox.
  useEffect(() => {
    if (!connected) return;
    let active = true;
    let id = 0;
    async function load() {
      if (!active) return;
      if (document.hidden) return;
      const r = await send({ op: "check" });
      if (active && !document.hidden) {
        window.clearTimeout(id);
        id = window.setTimeout(
          () => void load(),
          r.more ? 1200 : r.error === "busy" ? 3500 : 45000,
        );
      }
    }
    const show = () => {
      window.clearTimeout(id);
      if (!document.hidden && !mailbox.current) void load();
      else if (!document.hidden) id = window.setTimeout(() => void load(), 3000);
    };
    document.addEventListener("visibilitychange", show);
    id = window.setTimeout(() => void load(), 0);
    return () => {
      document.removeEventListener("visibilitychange", show);
      active = false;
      window.clearTimeout(id);
    };
  }, [connected, send]);
  const status = link.phase;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follow sign-in, pairing and new incoming requests until the panel closes.
  useEffect(() => {
    if (status === "off") return;
    const timer = window.setInterval(
      () => {
        if (!channel.current) void remote({ op: "link" });
      },
      status === "published" || status === "failed" ? 6000 : 2500,
    );
    return () => window.clearInterval(timer);
  }, [remote, status]);
  const error = view === "sharing" ? linkError : mailError;
  const threads = conversations(mail?.messages);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup data-dot-panel="" className="sm:max-w-[49rem]">
        <header data-dt="bar">
          <DialogTitle>
            <OrbitIcon size={18} strokeWidth={1.65} />
            ChatGPT Dot
          </DialogTitle>
          {connected && (
            <SharedTooltipTrigger
              label={gt`Check for replies`}
              render={
                <button
                  aria-label={gt`Check for replies`}
                  type="button"
                  data-dt="inline"
                  onClick={() => void send({ op: "check" })}
                  disabled={mailBusy}
                >
                  <RefreshCwIcon size={13} className={mailBusy ? "animate-spin" : ""} />
                  {mail?.account?.lastCheck ? time(mail.account.lastCheck) : gt`Refresh`}
                </button>
              }
            />
          )}
        </header>
        <div data-dt="body">
          <nav>
            <button
              type="button"
              aria-pressed={view === "messages" && !selected}
              onClick={() => {
                select("");
                setView("messages");
              }}
            >
              <MessageSquarePlusIcon />
              {gt`New conversation`}
            </button>
            <div data-dt="threads">
              {threads.map(({ item }) => (
                <SharedTooltipTrigger
                  key={item.thread}
                  label={item.subject}
                  render={
                    <button
                      type="button"

                      aria-pressed={view === "messages" && item.thread === selected}

                      onClick={() => {
                        select(item.thread);
                        setView("messages");
                      }}
                    >
                      <span>{item.subject || gt`No subject`}</span>
                    </button>
                  }
                />
              ))}
            </div>
            <button
              type="button"
              aria-pressed={view === "sharing"}
              onClick={() => setView("sharing")}
            >
              {link.inbox?.length ? <InboxIcon /> : <Share2Icon />}
              {gt`Dot access`}
              {!!link.inbox?.length && <b>{link.inbox.length}</b>}
            </button>
            <button
              type="button"
              aria-pressed={view === "settings"}
              onClick={() => setView("settings")}
            >
              <Settings2Icon />
              {gt`Email`}
            </button>
          </nav>
          <div data-dt="detail">
            {error && (
              <div data-dt="warning" role="alert">
                {issue(gt, error)}
                {!mail && view !== "sharing" && (
                  <button
                    type="button"
                    onClick={() => void send({ op: "info" })}
                  >{gt`Retry`}</button>
                )}
              </div>
            )}
            {view === "sharing" ? (
              <DotSharing environmentId={environmentId} link={link} run={remote} busy={linkBusy} />
            ) : !mail ? (
              <div data-dt="empty">
                <LoaderCircleIcon className="animate-spin" />
              </div>
            ) : view === "settings" ? (
              <MailSettings
                state={mail}
                run={send}
                busy={mailBusy}
                done={() => setView("messages")}
              />
            ) : (
              <Conversation
                key={selected}
                thread={selected}
                drafts={drafts}
                state={mail}
                connected={connected}
                busy={mailBusy}
                select={(id) => select((old) => (old === selected ? id : old))}
                run={send}
                openSettings={() => setView("settings")}
              />
            )}
          </div>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
