import { useEffect, useRef, useState } from "react";
import { useGT } from "gt-react";
import { SendIcon, RefreshCwIcon } from "lucide-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  BOTS_RPC_METHODS,
  type Bot,
  type TelegramItem,
  type TelegramCommand,
  type TelegramView,
} from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../../../apps/web/src/components/ui/dialog.tsx";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { useEnvironmentCanConfigureRelay } from "../../../../apps/web/src/state/session.ts";
import { useProjects } from "../../../../apps/web/src/state/entities.ts";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";
import { Field } from "../workspaces/Fields.tsx";

type Inbox = Extract<TelegramView, { kind: "linked" }>;
type Draft = { row: TelegramItem; action: "assign" | "reply"; text: string; preview: boolean };

export function TelegramInbox({ environmentId, bot }: { environmentId: EnvironmentId; bot: Bot }) {
  const access = useTasksWebAccess(environmentId);
  const admin = useEnvironmentCanConfigureRelay(environmentId);
  const allowed = useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.telegram);
  const project = useProjects().find(
    (p) => p.environmentId === environmentId && p.id === bot.projectId,
  );
  if (
    !project ||
    !allowed ||
    !admin ||
    !access.canReadAgents ||
    !access.canMutateAgents ||
    !bot.lead?.selected
  )
    return null;
  return <Entry environmentId={environmentId} bot={bot} project={project.title} />;
}

// The parent keys this to the actual session, chat, project and appointment.
// Reading availability neither returns the mailbox nor contacts Telegram.
function Entry({
  environmentId,
  bot,
  project,
}: {
  environmentId: EnvironmentId;
  bot: Bot;
  project: string;
}) {
  const gt = useGT();
  const [send] = useState(() => {
    const scope = {
      threadId: bot.threadId,
      projectId: bot.projectId,
      agentId: bot.agent.id,
      leadRevision: bot.lead!.revision,
    };
    return (command: TelegramCommand) =>
      readTasksWebClient(environmentId).bots.telegram({ ...scope, command });
  });
  const [available, setAvailable] = useState(false);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<TelegramView | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const lock = useRef(false);
  useEffect(() => {
    let live = true;
    void send({ action: "available" })
      .then((reply) => {
        if (live) setAvailable(reply.kind === "available");
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [send]);
  if (!available) return null;
  const perform = async (command: TelegramCommand) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setProblem("");
    try {
      const data = await send(command);
      setView(data);
      if (command.action === "revoke") setOpen(false);
    } catch (cause) {
      setView(null);
      const code = typeof cause === "object" && cause && "code" in cause ? cause.code : null;
      setProblem(
        code === "telegram_unavailable"
          ? gt`Could not reach Telegram. Check the host setup and connection.`
          : gt`Status not confirmed. Reopen this inbox before taking another action.`,
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return (
    <>
      <Button
        size="xs-pill"
        variant="outline"
        disabled={busy}
        onClick={() => {
          setOpen(true);
          void perform({ action: "open" });
        }}
      >
        <SendIcon />
        Telegram
      </Button>
      {open ? (
        <Dialog
          open
          onOpenChange={(value) => {
            if (!lock.current && !value) {
              setOpen(false);
              setView(null);
              setProblem("");
            }
          }}
        >
          <DialogPopup bottomStickOnMobile className="sm:max-w-lg" showCloseButton={!busy}>
            <DialogHeader>
              <DialogTitle>Telegram</DialogTitle>
              <DialogDescription>
                <bdi>{bot.agent.name}</bdi> · <bdi>{project}</bdi>
              </DialogDescription>
            </DialogHeader>
            <DialogPanel className="space-y-3 text-sm" aria-busy={busy}>
              {problem ? (
                <>
                  <p role="alert" className="text-destructive">
                    {problem}
                  </p>
                  <Button
                    size="sm"
                    onClick={() => void perform({ action: "open" })}
                  >{gt`Reopen inbox`}</Button>
                </>
              ) : view?.kind === "linked" ? (
                <Messages
                  key={view.binding}
                  inbox={view}
                  busy={busy}
                  send={(command) => void perform(command)}
                />
              ) : view?.kind === "ready" ? (
                <>
                  <p>
                    {gt`Host bot ID`} <bdi>{view.botId}</bdi> · {gt`Telegram user ID`}{" "}
                    <bdi>{view.userId}</bdi>
                  </p>
                  <p>{gt`Connect a dedicated bot to this lead and project. Only new private messages from this user will be collected when you check the inbox.`}</p>
                  <p className="text-xs text-muted-foreground">{gt`No automatic replies. Changing the lead clears this inbox.`}</p>
                  <Button
                    disabled={busy}
                    onClick={() => void perform({ action: "connect", approval: view.approval })}
                  >{gt`Connect Telegram`}</Button>
                </>
              ) : busy ? (
                <p role="status">{gt`Opening inbox…`}</p>
              ) : (
                <p role="alert">{gt`The private Telegram configuration is missing or invalid on this host.`}</p>
              )}
            </DialogPanel>
          </DialogPopup>
        </Dialog>
      ) : null}
    </>
  );
}

function Messages({
  inbox,
  busy,
  send,
}: {
  inbox: Inbox;
  busy: boolean;
  send: (command: TelegramCommand) => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [disconnect, setDisconnect] = useState(false);
  const binding = inbox.binding;
  const label = {
    new: gt`New`,
    assigned: gt`Sent to lead chat`,
    replied: gt`Replied in Telegram`,
    assignUncertain: gt`Check the lead chat. Delivery was not confirmed and will not be retried.`,
    replyUncertain: gt`Check Telegram. Delivery was not confirmed and will not be retried.`,
  };
  const time = (at: number) => new Date(at * 1000).toLocaleString();
  const display = (text: string) => (
    <p dir="auto" className="whitespace-pre-wrap wrap-anywhere">
      {text}
    </p>
  );
  const target = (
    <p className="text-xs text-muted-foreground">
      @<bdi>{inbox.bot}</bdi> · {gt`Telegram user ID`} <bdi>{inbox.userId}</bdi>
    </p>
  );
  if (disconnect)
    return (
      <>
        {target}
        <p>{gt`Disconnect and clear this inbox? Messages already sent to Telegram or the lead chat stay there.`}</p>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => setDisconnect(false)}
          >{gt`Cancel`}</Button>
          <Button
            size="sm"
            disabled={busy}
            onClick={() => send({ action: "revoke", binding })}
          >{gt`Disconnect and clear`}</Button>
        </div>
      </>
    );
  if (draft && inbox.items.some((r) => r.id === draft.row.id && r.state === draft.row.state)) {
    const reply = draft.action === "reply";
    const limit = reply ? 500 : 1000;
    const valid =
      draft.text.trim().length > 0 && draft.text.length <= limit && !/^\s*\//u.test(draft.text);
    return (
      <>
        {target}
        <p className="text-xs text-muted-foreground">
          {gt`Original request`} · {time(draft.row.at)}
        </p>
        {display(draft.row.text)}
        <p className="border-t pt-3">
          {reply
            ? gt`Only the exact text below will leave Up as a reply to the original message. Leave out confidential details.`
            : gt`The text below becomes your message in this chat. People with chat access may see it. The lead can act with its usual permissions.`}
        </p>
        {draft.preview ? (
          <div className="rounded-lg bg-muted p-3">{display(draft.text)}</div>
        ) : (
          <Field
            label={reply ? gt`Your Telegram reply` : gt`Your instructions to the lead`}
            value={draft.text}
            rows={4}
            limit={limit}
            onChange={(text) => setDraft({ ...draft, text })}
          />
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => setDraft(draft.preview ? { ...draft, preview: false } : null)}
          >
            {draft.preview ? gt`Edit` : gt`Cancel`}
          </Button>
          <Button
            size="sm"
            disabled={busy || !valid}
            onClick={() => {
              if (!draft.preview) {
                setDraft({ ...draft, preview: true });
                return;
              }
              if (draft.action === "reply")
                send({ action: "reply", text: draft.text, binding, id: draft.row.id });
              else send({ action: "assign", text: draft.text, binding, id: draft.row.id });
            }}
          >
            {!draft.preview ? gt`Preview` : reply ? gt`Send to Telegram` : gt`Send to lead chat`}
          </Button>
        </div>
      </>
    );
  }
  return (
    <>
      {target}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          disabled={busy || inbox.items.length >= 30}
          size="sm"
          variant="outline"
          onClick={() => send({ action: "check", binding })}
        >
          <RefreshCwIcon />
          {gt`Check Telegram`}
        </Button>
        {inbox.checkedAt ? (
          <span className="text-xs text-muted-foreground">
            {gt`Last checked`} · {time(inbox.checkedAt)}
          </span>
        ) : null}
      </div>
      {!inbox.items.length ? (
        <p className="text-muted-foreground">{gt`Write to the bot in a private chat, then check here. Use plain text up to 1,000 characters, without links, commands, replies or forwards.`}</p>
      ) : null}
      {inbox.items.length >= 30 ? (
        <p className="text-xs text-muted-foreground">{gt`Remove a request before checking again.`}</p>
      ) : null}
      <ul className="divide-y border-y">
        {inbox.items.map((row) => (
          <li key={row.id} className="space-y-2 py-3">
            <p className="text-xs text-muted-foreground">
              {label[row.state]} · {time(row.at)}
            </p>
            {display(row.text)}
            <div className="flex flex-wrap gap-1">
              {row.state === "new" ? (
                <Button
                  disabled={busy}
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setDraft({ row, action: "assign", text: row.text, preview: false })
                  }
                >{gt`Review for lead`}</Button>
              ) : null}
              {row.state === "assigned" ? (
                <Button
                  disabled={busy}
                  size="sm"
                  variant="outline"
                  onClick={() => setDraft({ row, action: "reply", text: "", preview: false })}
                >{gt`Write reply`}</Button>
              ) : null}
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => send({ action: "dismiss", binding, id: row.id })}
              >{gt`Remove from inbox`}</Button>
            </div>
          </li>
        ))}
      </ul>
      <Button
        size="sm"
        variant="ghost"
        disabled={busy}
        onClick={() => setDisconnect(true)}
      >{gt`Disconnect Telegram`}</Button>
    </>
  );
}
