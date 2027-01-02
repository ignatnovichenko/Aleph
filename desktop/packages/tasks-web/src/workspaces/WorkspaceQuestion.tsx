import { useState, useEffect, useRef } from "react";
import { useGT } from "gt-react";
import { ArrowUpIcon, CheckIcon, InfoIcon, XIcon } from "lucide-react";
import type {
  WorkspaceChat,
  WorkspacePost,
  WorkspaceRecipient,
  WorkspaceMember,
  WorkspaceAnswer,
} from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { BotAvatar } from "../bots/botData.tsx";
import { Check, FileButton, FileLine, type Roster, type FilePick, validPick } from "./Fields.tsx";

export type QuestionDraft = Omit<WorkspacePost, "files">;

export function WorkspaceQuestion({
  chat,
  roster,
  busy,
  reply,
  submit,
  back,
}: {
  readonly chat: WorkspaceChat;
  readonly roster: Roster;
  readonly busy: boolean;
  readonly reply: WorkspaceAnswer | null;
  readonly submit: (draft: QuestionDraft, picks: readonly FilePick[]) => void;
  readonly back: () => void;
}) {
  const gt = useGT();
  const [id] = useState(() => randomUUID());
  const [text, setText] = useState("");
  const [picks, setPicks] = useState<readonly FilePick[]>([]);
  const [caseFiles, setCaseFiles] = useState<number[]>([]);
  const [quote, setQuote] = useState(reply?.text?.slice(0, 4000) ?? "");
  const [snapshot, setSnapshot] = useState(chat.snapshot);
  const target = (member: WorkspaceMember): WorkspaceRecipient | null => {
    const bot = roster.get(member.agentId);
    return bot && (!member.assignedAt || member.assignedAt === bot.agent.updatedAt)
      ? {
          agentId: member.agentId,
          agentUpdatedAt: bot.agent.updatedAt,
          grantId: member.grantId,
          leadRevision: member.leadRevision,
        }
      : null;
  };
  const [selected, setSelected] = useState<WorkspaceRecipient[]>(() => {
    const member = reply && chat.members.find((m) => m.agentId === reply.agentId);
    const first = member ? target(member) : null;
    return first ? [first] : [];
  });
  const [summary, setSummary] = useState<WorkspaceRecipient | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    // A reply never expands its audience. Keep any typed question, but review
    // specific files and recipients again before quoting another person.
    if (!reply) return;
    const member = chat.members.find((m) => m.agentId === reply.agentId);
    const recipient = member ? target(member) : null;
    setQuote(reply.text?.slice(0, 4000) ?? "");
    setSelected(recipient ? [recipient] : []);
    setSummary(null);
    setCaseFiles([]);
    setPicks([]);
    inputRef.current?.focus();
  }, [reply]);
  const lead = chat.members.find((m) => m.leadRevision !== null);
  const leader = lead ? target(lead) : null;
  const leaderBot = leader ? roster.get(leader.agentId) : undefined;
  const choices = chat.members.filter((member) => member.agentId !== summary?.agentId);
  const everyone = choices.flatMap((m) => target(m) ?? []);
  const matches = (picked: WorkspaceRecipient) => {
    const current = chat.members.find((m) => m.agentId === picked.agentId);
    return (
      !!current &&
      current.grantId === picked.grantId &&
      current.leadRevision === picked.leadRevision &&
      (!current.assignedAt || current.assignedAt === picked.agentUpdatedAt) &&
      roster.get(picked.agentId)?.agent.updatedAt === picked.agentUpdatedAt
    );
  };
  const stale =
    JSON.stringify(snapshot) !== JSON.stringify(chat.snapshot) ||
    selected.some((s) => !matches(s)) ||
    (summary !== null && !matches(summary));
  const fileAllowed = (index: number) =>
    selected.length > 0 &&
    selected.every((s) =>
      chat.members.find((m) => m.agentId === s.agentId)?.caseFiles.includes(index),
    );
  const names = [...picks.map((p) => p.file.name), ...caseFiles.map((i) => chat.caseFiles[i])];
  const missing = gt`Unavailable`;
  const duplicate = new Set(names).size !== names.length;
  const quoteOk =
    !quote ||
    !!(reply?.runId && reply.version && quote.trim() && reply.text?.includes(quote.trim()));
  const canSend =
    !busy &&
    !stale &&
    chat.writable &&
    text.trim().length > 0 &&
    selected.length > 0 &&
    selected.length <= 50 &&
    !duplicate &&
    picks.every(validPick) &&
    caseFiles.every(fileAllowed) &&
    quoteOk;
  const reset = () => {
    setSelected([]);
    setSummary(null);
    setSnapshot(chat.snapshot);
    setCaseFiles([]);
  };
  const post = () => {
    if (!canSend) return;
    submit(
      {
        kind: "post",
        id,
        text: text.trim(),
        snapshot,
        recipients: selected,
        summarize: summary,
        caseFiles,
        quote:
          quote.trim() && reply?.runId && reply.version
            ? {
                taskId: reply.taskId,
                runId: reply.runId,
                version: reply.version,
                text: quote.trim(),
              }
            : null,
      },
      picks,
    );
  };
  return (
    <div className="space-y-2">
      {stale ? (
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-destructive">{gt`This case, workspace or recipient changed. Pick recipients again before sending.`}</p>
          <Button size="sm" variant="outline" onClick={reset}>{gt`Review recipients`}</Button>
        </div>
      ) : null}
      {reply?.text && quote ? (
        <div className="flex items-start gap-2 border-s-2 ps-2">
          <div className="min-w-0 flex-1 text-[13px]">
            <bdi className="font-medium">{reply.name}</bdi>
            <textarea
              className="block max-h-24 w-full resize-y bg-transparent text-muted-foreground outline-none"
              aria-label={gt`Excerpt to share`}
              value={quote}
              onChange={(e) => setQuote(e.target.value)}
              maxLength={4000}
              rows={2}
            />
            {!quoteOk && (
              <p className="text-xs text-destructive">{gt`Keep an exact excerpt or remove it.`}</p>
            )}
          </div>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={gt`Remove excerpt`}
            onClick={() => setQuote("")}
          >
            <XIcon />
          </Button>
        </div>
      ) : null}
      <div
        className="flex max-h-28 flex-wrap items-center gap-1 overflow-y-auto"
        role="group"
        aria-label={gt`Who should answer?`}
      >
        {choices.map((member) => {
          const bot = roster.get(member.agentId);
          const option = target(member);
          const checked = selected.some((s) => s.agentId === member.agentId);
          return (
            <button
              key={member.agentId}
              type="button"
              disabled={!option || !bot || busy}
              title={member.role || bot?.agent.name}
              aria-pressed={checked}
              className={
                "inline-flex max-w-full items-center gap-1.5 rounded-lg px-2 py-1 text-[13px] disabled:opacity-40 " +
                (checked
                  ? "bg-foreground/[0.08] font-medium text-foreground"
                  : "text-muted-foreground hover:bg-muted/70")
              }
              onClick={() => {
                if (!option) return;
                setSelected(
                  checked
                    ? selected.filter((s) => s.agentId !== member.agentId)
                    : [...selected, option],
                );
              }}
            >
              <BotAvatar id={member.agentId} appearance={bot?.appearance} state="idle" size={16} />
              <span className="truncate">{bot?.agent.name ?? missing}</span>
              {checked && <CheckIcon className="size-3" />}
            </button>
          );
        })}
        {everyone.length > 1 && everyone.length <= 50 && (
          <Button
            variant="ghost"
            size="sm"
            className="text-xs text-muted-foreground"
            disabled={busy}
            onClick={() => setSelected(selected.length === everyone.length ? [] : everyone)}
          >
            {selected.length === everyone.length ? gt`Clear selection` : gt`Select all`}
          </Button>
        )}
      </div>
      {!everyone.length && (
        <p className="text-xs text-muted-foreground">{gt`No eligible recipients. Review assignments or grant a specialist access to this workspace.`}</p>
      )}
      {selected.length > 50 && (
        <p className="text-xs text-destructive">{gt`Choose up to 50 specialists per question.`}</p>
      )}
      {leader && leaderBot && chat.members.length > 1 && (
        <div className="ps-2">
          <Check
            label={gt`Have ${{ name: leaderBot.agent.name }} collect the answers`}
            value={!!summary}
            onChange={(on) => {
              setSummary(on ? leader : null);
              if (on) setSelected(selected.filter((s) => s.agentId !== leader.agentId));
            }}
          />
          {summary && (
            <p className="mt-1 ps-6 text-xs text-muted-foreground">{gt`After every specialist finishes, the lead gets this question, any quoted text and their full answers. It receives no file copies. Answers may quote files.`}</p>
          )}
        </div>
      )}
      <div className="max-h-32 space-y-1 overflow-auto px-2">
        {chat.caseFiles.length ? (
          <details>
            <summary className="cursor-pointer text-xs text-muted-foreground">
              {gt`Choose case files`} · {caseFiles.length}
            </summary>
            <div className="mt-1 space-y-1.5">
              <p className="text-xs text-muted-foreground">{gt`Only files already assigned to every selected specialist can be shared here.`}</p>
              {chat.caseFiles.map((name, i) =>
                fileAllowed(i) || caseFiles.includes(i) ? (
                  <Check
                    key={i}
                    label={name}
                    value={caseFiles.includes(i)}
                    onChange={(on) =>
                      setCaseFiles(on ? [...caseFiles, i] : caseFiles.filter((n) => n !== i))
                    }
                  />
                ) : (
                  <p key={i} className="text-xs text-muted-foreground wrap-anywhere">
                    <bdi>{name}</bdi> · {gt`Unavailable`}
                  </p>
                ),
              )}
            </div>
          </details>
        ) : null}

        {picks.map((pick) => (
          <FileLine
            key={pick.key}
            name={pick.file.name}
            invalid={!validPick(pick)}
            onRemove={() => setPicks(picks.filter((p) => p.key !== pick.key))}
          />
        ))}
        {duplicate || !caseFiles.every(fileAllowed) ? (
          <p className="text-xs text-destructive">{gt`Check file names, access and recipients. Reattach missing files.`}</p>
        ) : null}
      </div>
      <div className="rounded-[24px] border border-foreground/10 bg-background p-2 shadow-[0_3px_14px_rgba(0,0,0,0.045)] focus-within:border-foreground/20">
        <textarea
          ref={inputRef}
          aria-label={gt`Question`}
          rows={1}
          maxLength={4000}
          value={text}
          readOnly={busy}
          className="block max-h-40 min-h-9 w-full resize-none bg-transparent px-2.5 py-2 text-sm leading-5 outline-none [field-sizing:content] placeholder:text-muted-foreground/70"
          placeholder={gt`What should the specialists clarify?`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              post();
            }
          }}
        />
        <div className="mt-1 flex items-center gap-1 text-muted-foreground">
          <FileButton
            compact
            label={gt`Attach for this question`}
            onPick={(items) => setPicks([...picks, ...items])}
          />
          <span className="flex-1 truncate text-[12px]" title={names.join(", ")}>
            {selected.length
              ? gt`To ${{ names: selected.map((s) => roster.get(s.agentId)?.agent.name ?? missing).join(", ") }}`
              : gt`Who should answer?`}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={gt`Cancel`}
            disabled={busy}
            onClick={back}
          >
            <XIcon />
          </Button>
          <Button
            aria-label={gt`Ask now`}
            size="icon-sm"
            className="rounded-full bg-foreground text-background hover:bg-foreground/85"
            disabled={!canSend}
            onClick={post}
          >
            <ArrowUpIcon />
          </Button>
        </div>
      </div>
      <details className="ps-2 text-xs text-muted-foreground">
        <summary className="flex w-fit cursor-pointer items-center gap-1.5">
          <InfoIcon className="size-3" />
          {gt`What will be shared?`}
        </summary>
        <p className="mt-1">{gt`Each selected bot gets its own question, excerpt and selected files. Other conversations are excluded. Existing project and model permissions still apply.`}</p>
      </details>
    </div>
  );
}
