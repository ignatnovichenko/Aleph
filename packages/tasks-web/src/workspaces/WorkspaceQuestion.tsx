import { useState } from "react";
import { useGT } from "gt-react";
import { SendIcon, XIcon } from "lucide-react";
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
import {
  AgentMode,
  Check,
  Field,
  FileButton,
  FileLine,
  type Roster,
  type FilePick,
  validPick,
} from "./Fields.tsx";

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
  return (
    <div className="space-y-3">
      <Field
        label={gt`Question`}
        placeholder={gt`What should the specialists clarify?`}
        value={text}
        onChange={setText}
        rows={3}
      />
      {reply?.text && quote ? (
        <div className="space-y-1 border-s-2 ps-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <bdi>{reply.name}</bdi>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Remove excerpt`}
              onClick={() => setQuote("")}
            >
              <XIcon />
            </Button>
          </div>
          <Field label={gt`Excerpt to share`} value={quote} onChange={setQuote} rows={2} />
          {!quoteOk ? (
            <p className="text-xs text-destructive">{gt`Keep an exact excerpt or remove it.`}</p>
          ) : null}
        </div>
      ) : null}
      <div>
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-medium">{gt`Who should answer?`}</p>
          {everyone.length > 1 && everyone.length <= 50 ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setSelected(selected.length === everyone.length ? [] : everyone)}
            >
              {selected.length === everyone.length ? gt`Clear selection` : gt`Select all`}
            </Button>
          ) : null}
        </div>
        <div className="max-h-52 divide-y overflow-y-auto pe-1">
          {choices.map((member) => {
            const bot = roster.get(member.agentId);
            const option = target(member);
            const checked = selected.some((s) => s.agentId === member.agentId);
            return (
              <div key={member.agentId} className="flex items-start gap-2 py-2">
                <BotAvatar
                  id={member.agentId}
                  appearance={bot?.appearance}
                  state="idle"
                  size={18}
                />
                <div className="min-w-0 flex-1">
                  {option && bot ? (
                    <Check
                      value={checked}
                      label={bot.agent.name}
                      onChange={(on) => {
                        setSelected(
                          on
                            ? [...selected.filter((s) => s.agentId !== option.agentId), option]
                            : selected.filter((s) => s.agentId !== option.agentId),
                        );
                      }}
                    />
                  ) : (
                    <span className="text-xs text-muted-foreground">{gt`Unavailable`}</span>
                  )}
                  <p className="text-xs text-muted-foreground wrap-anywhere">
                    {member.leadRevision !== null
                      ? gt`Lead bot`
                      : member.role || gt`Invited specialist`}
                  </p>
                  {checked ? <AgentMode bot={bot} /> : null}
                </div>
              </div>
            );
          })}
        </div>
        {!everyone.length ? (
          <p className="text-xs text-muted-foreground">{gt`No eligible recipients. Review assignments or grant a specialist access to this workspace.`}</p>
        ) : null}
        {selected.length > 50 ? (
          <p className="text-xs text-destructive">{gt`Choose up to 50 specialists per question.`}</p>
        ) : null}
      </div>
      {leader && leaderBot && chat.members.length > 1 ? (
        <div className="space-y-1">
          <Check
            label={gt`Have ${{ name: leaderBot.agent.name }} collect the answers`}
            value={!!summary}
            onChange={(on) => {
              setSummary(on ? leader : null);
              if (on) setSelected(selected.filter((s) => s.agentId !== leader.agentId));
            }}
          />
          {summary ? (
            <div className="space-y-1 ps-6">
              <AgentMode bot={leaderBot} />
              <p className="text-xs text-muted-foreground">{gt`After every specialist finishes, the lead gets this question, any quoted text and their full answers. It receives no file copies. Answers may quote files.`}</p>
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="space-y-2">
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
        <FileButton
          label={gt`Attach for this question`}
          onPick={(items) => setPicks([...picks, ...items])}
        />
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
        <p className="text-xs text-muted-foreground">{gt`Each selected bot gets its own question, excerpt and selected files. Other conversations are excluded. Existing project and model permissions still apply.`}</p>
        {selected.length > 0 ? (
          <p className="text-xs wrap-anywhere">
            {gt`To ${{ names: selected.map((s) => roster.get(s.agentId)?.agent.name ?? missing).join(", ") }}`}
            {names.length ? ` · ${names.join(", ")}` : null}
          </p>
        ) : null}
      </div>
      {stale ? (
        <div className="space-y-1">
          <p className="text-xs text-destructive">{gt`This case, workspace or recipient changed. Pick recipients again before sending.`}</p>
          <Button size="sm" variant="outline" onClick={reset}>{gt`Review recipients`}</Button>
        </div>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={back}>{gt`Cancel`}</Button>
        <Button
          size="sm"
          disabled={!canSend}
          onClick={() => {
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
          }}
        >
          <SendIcon />
          {gt`Ask now`}
        </Button>
      </div>
    </div>
  );
}
