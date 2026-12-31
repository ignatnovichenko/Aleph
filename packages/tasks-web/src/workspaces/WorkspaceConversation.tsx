import { useState, useRef, useEffect } from "react";
import { useGT } from "gt-react";
import { ArrowUpRightIcon, QuoteIcon, RefreshCwIcon } from "lucide-react";
import type {
  WorkspaceAnswer,
  WorkspaceChat,
  WorkspaceExchange,
  WorkspaceRoom,
} from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { readTasksWebClient } from "../environmentApi.ts";
import type { TasksWebProject } from "../ui/shared.ts";
import { BotAvatar } from "../bots/botData.tsx";
import { upload, type Roster, type FilePick } from "./Fields.tsx";
import { WorkspaceQuestion, type QuestionDraft } from "./WorkspaceQuestion.tsx";

function QuestionHistory({
  item,
  roster,
  busy,
  reply,
  open,
  stop,
}: {
  readonly item: WorkspaceExchange;
  readonly roster: Roster;
  readonly busy: boolean;
  readonly reply: ((answer: WorkspaceAnswer) => void) | null;
  readonly open: (id: string) => void;
  readonly stop: () => void;
}) {
  const gt = useGT();
  const [confirm, setConfirm] = useState(false);
  const state = {
    waiting: gt`Waiting for completed replies`,
    queued: gt`Queued`,
    running: gt`Working`,
    answered: gt`Answered`,
    attention: gt`Needs your decision`,
    failed: gt`Interrupted or failed`,
    stopped: gt`Stopped`,
    changed: gt`Source or access changed`,
  };
  const working = item.answers.some(
    (a) => a.state === "queued" || a.state === "running" || a.state === "waiting",
  );
  const lead = item.answers.find((a) => a.final);
  const others = item.answers.filter((a) => !a.final);
  const render = (a: WorkspaceAnswer) => (
    <div key={a.taskId} className="space-y-1 py-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <BotAvatar
          id={a.agentId}
          appearance={roster.get(a.agentId)?.appearance}
          state="idle"
          size={18}
        />
        <bdi className="max-w-56 truncate font-medium">{a.name}</bdi>
        {a.final ? <span className="text-xs text-muted-foreground">{gt`Lead bot`}</span> : null}
        <span className="me-auto text-xs text-muted-foreground">{state[a.state]}</span>
        {a.text && a.version && a.runId && reply ? (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Ask about an excerpt`}
            title={gt`Ask about an excerpt`}
            disabled={busy}
            onClick={() => reply(a)}
          >
            <QuoteIcon />
          </Button>
        ) : null}
        {a.runId || a.state === "queued" ? (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Open task`}
            title={gt`Open task`}
            disabled={busy}
            onClick={() => open(a.taskId)}
          >
            <ArrowUpRightIcon />
          </Button>
        ) : null}
      </div>
      {a.text ? (
        <p dir="auto" className="whitespace-pre-wrap wrap-anywhere">
          {a.text}
        </p>
      ) : null}
      {a.shortened ? (
        <p className="text-xs text-muted-foreground">{gt`Open the task to read the full reply.`}</p>
      ) : null}
    </div>
  );
  return (
    <article className="space-y-2 py-4">
      <div className="ms-auto w-fit max-w-[94%] space-y-1 rounded-2xl bg-muted px-3 py-2">
        {item.quote ? (
          <blockquote
            dir="auto"
            className="border-s-2 ps-2 text-xs whitespace-pre-wrap text-muted-foreground wrap-anywhere"
          >
            {item.quote.text}
          </blockquote>
        ) : null}
        <p dir="auto" className="whitespace-pre-wrap wrap-anywhere">
          {item.text}
        </p>
        {item.files.length ? (
          <p className="text-xs text-muted-foreground wrap-anywhere">{item.files.join(" · ")}</p>
        ) : null}
        <p className="text-end text-xs text-muted-foreground">
          {new Date(item.at).toLocaleString()}
        </p>
      </div>
      {lead ? render(lead) : null}
      {lead?.text || others.length > 6 ? (
        <details open={lead?.state !== "answered" && others.length <= 6}>
          <summary className="cursor-pointer text-xs text-muted-foreground">
            {gt`Specialist replies`} · {others.filter((a) => !!a.text).length}/{others.length}
          </summary>
          <div className="divide-y">{others.map(render)}</div>
        </details>
      ) : (
        <div className="divide-y">{others.map(render)}</div>
      )}
      {item.phase === "changed" ? (
        <p className="text-xs text-muted-foreground">
          {gt`The handoff stopped after a change. Check the original tasks before asking again.`}
        </p>
      ) : null}
      {item.phase === "stopped" ? (
        <p className="text-xs text-muted-foreground">
          {working
            ? gt`Stop requested. Check the active tasks.`
            : gt`Further replies are off for this question.`}
        </p>
      ) : null}
      {working ? (
        confirm ? (
          <div className="space-y-2 rounded-md border p-3">
            <p>{gt`Stop pending work on this question? Replies already received stay here. Case stages continue separately.`}</p>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setConfirm(false)}
            >{gt`Cancel`}</Button>{" "}
            <Button
              size="sm"
              disabled={busy}
              onClick={() => {
                setConfirm(false);
                stop();
              }}
            >{gt`Stop this question`}</Button>
          </div>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => setConfirm(true)}
          >{gt`Stop this question`}</Button>
        )
      ) : null}
    </article>
  );
}

export function WorkspaceConversation({
  project,
  methodId,
  caseId,
  initialQuestion,
  roster,
  busy,
  setBusy,
  open,
}: {
  readonly project: TasksWebProject;
  readonly methodId: string;
  readonly caseId: string | null;
  readonly initialQuestion: string | undefined;
  readonly roster: Roster;
  readonly busy: boolean;
  readonly setBusy: (value: boolean) => void;
  readonly open: (id: string) => void;
}) {
  const gt = useGT();
  const { environmentId, id: projectId } = project;
  const client = readTasksWebClient(environmentId);
  const [chat, setChat] = useState<WorkspaceChat | null>(null);
  const [draft, setDraft] = useState<WorkspaceAnswer | null>(null);
  const [composerKey, resetComposer] = useState(0);
  const end = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [before, setBefore] = useState<number | undefined>(undefined);
  const [focus, setFocus] = useState(initialQuestion);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const live = useRef(false);
  const writing = useRef(false);
  const room: WorkspaceRoom = { projectId, methodId, caseId };
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    let disposed = false,
      fetching = false,
      again = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      if (disposed || writing.current) return;
      if (fetching) {
        again = true;
        return;
      }
      fetching = true;
      try {
        const result = await client.bots.workspaceChat({
          projectId,
          methodId,
          caseId,
          action: {
            kind: "read",
            ...(before ? { before } : {}),
            ...(focus ? { only: focus } : {}),
          },
        });
        if (!disposed && !writing.current) {
          setChat(result);
          setStale(false);
        }
      } catch {
        if (!disposed) setStale(true);
      } finally {
        fetching = false;
        if (!disposed && again) {
          again = false;
          void load();
        }
      }
    };
    void load();
    const prefix = `aleph-case:${caseId ?? ""}:chat:${methodId}:`;
    const unsubscribe = client.tasks.subscribe(
      (event) => {
        if (
          event.kind !== "sync" &&
          !event.agentsChanged &&
          !event.taskIds.some(
            (id) => id.startsWith(prefix) || (caseId && id.startsWith(`aleph-case:${caseId}:`)),
          )
        )
          return;
        if (timer === undefined)
          timer = setTimeout(() => {
            timer = undefined;
            void load();
          }, 200);
      },
      () => {
        if (!disposed) setStale(true);
      },
    );
    return () => {
      disposed = true;
      clearTimeout(timer);
      unsubscribe();
    };
  }, [projectId, methodId, caseId, client, before, focus, refresh]);
  const mutate = async (
    action: QuestionDraft | { kind: "stop"; id: string },
    picks: readonly FilePick[] = [],
  ) => {
    if (writing.current || !live.current) return;
    writing.current = true;
    setBusy(true);
    setError("");
    try {
      const data =
        action.kind === "stop"
          ? await client.bots.workspaceChat({ ...room, action })
          : await upload(
              environmentId,
              picks,
              () => live.current,
              (files) => client.bots.workspaceChat({ ...room, action: { ...action, files } }),
            );
      if (!live.current) return;
      setBefore(undefined);
      setFocus(undefined);
      setChat(data);
      if (action.kind === "post") {
        setDraft(null);
        resetComposer((k) => k + 1);
      }
      setStale(false);
    } catch (cause) {
      if (live.current) {
        const code = typeof cause === "object" && cause && "code" in cause ? cause.code : null;
        setError(
          code === "workspace_files" || code === "workspace_file"
            ? gt`Check file names, access and recipients. Reattach missing files.`
            : code === "workspace_changed"
              ? gt`The case, permissions or quoted answer changed. Review the current discussion.`
              : gt`Could not confirm the action. Review this discussion before trying again.`,
        );
      }
    } finally {
      writing.current = false;
      if (live.current) {
        setBusy(false);
        setRefresh((n) => n + 1);
      }
    }
  };
  const navigate = (seq?: number) => {
    setBefore(seq);
    setFocus(undefined);
    setChat(null);
    setError("");
    setRefresh((n) => n + 1);
  };
  const compose = (reply: WorkspaceAnswer | null) => {
    setDraft(reply);
    setError("");
  };
  const latest = chat?.history[0]?.id;
  useEffect(() => {
    if (!latest) return;
    const element = scroller.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [latest]);
  return (
    <section className="flex min-h-0 flex-1 flex-col text-sm">
      <div className="flex shrink-0 items-center gap-2 px-5 pb-2">
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-medium">
            <bdi>{chat?.caseName ?? chat?.name}</bdi>
          </h3>
          {chat?.caseName ? (
            <p className="truncate text-xs text-muted-foreground">
              <bdi>{chat.name}</bdi>
            </p>
          ) : null}
        </div>
        {(before || focus) && (
          <Button size="sm" disabled={busy} variant="ghost" onClick={() => navigate()}>
            {focus ? gt`All questions` : gt`Latest questions`}
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={gt`Refresh`}
          disabled={busy}
          onClick={() => setRefresh((n) => n + 1)}
        >
          <RefreshCwIcon />
        </Button>
      </div>
      <div ref={scroller} className="min-h-24 flex-1 overflow-y-auto px-5 pb-2 leading-relaxed">
        {chat?.more ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => navigate(chat.history.at(-1)?.seq)}
          >{gt`Earlier questions`}</Button>
        ) : null}
        {chat && !chat.history.length ? (
          <p className="mx-auto max-w-md py-10 text-center text-sm text-muted-foreground">{gt`Ask one or more specialists directly or have the lead collect their replies. Each question starts with only what you share.`}</p>
        ) : null}
        {!chat && !stale ? gt`Loading replies…` : null}
        {chat?.history.toReversed().map((item) => (
          <QuestionHistory
            key={item.id}
            item={item}
            roster={roster}
            busy={busy}
            reply={chat.writable ? compose : null}
            open={open}
            stop={() => void mutate({ kind: "stop", id: item.id })}
          />
        ))}
        <div ref={end} />
      </div>
      {stale || error ? (
        <p role="alert" className="px-5 py-2 text-xs text-destructive">
          {error || gt`Could not update this view. Refresh before continuing.`}
        </p>
      ) : null}
      {chat && !chat.writable ? (
        <p className="px-5 py-4 text-xs text-muted-foreground">
          {methodId.startsWith("@")
            ? gt`Only this question and its replies are shared here. Ask your lead for a new consultation.`
            : gt`This case is closed to new questions. Earlier replies are still available.`}
        </p>
      ) : null}
      {chat?.writable && (
        <div className="max-h-[55dvh] shrink-0 overflow-auto px-4 pt-2 pb-4">
          <WorkspaceQuestion
            key={composerKey}
            chat={chat}
            roster={roster}
            busy={busy || stale}
            reply={draft}
            submit={(question, picks) => void mutate(question, picks)}
            back={() => {
              setDraft(null);
              setError("");
              resetComposer((k) => k + 1);
            }}
          />
        </div>
      )}
    </section>
  );
}
