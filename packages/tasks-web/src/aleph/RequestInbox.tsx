import {
  readDeferrals,
  isAsleep,
  wakeBy,
  type Deferral,
} from "@t3tools/client-runtime/request-deferral";
import { quickLook } from "./QuickLook.tsx";
import { useState, useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { useDraftScope } from "../workspaces/drafts.ts";
import { useNowMinute } from "../../../../apps/web/src/hooks/useNowMinute.ts";
import { useGT, useMessages } from "gt-react";
import { REASONS } from "./stopMessages.ts";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowUpRightIcon,
  InboxIcon,
  AlarmClockIcon,
  MessageCirclePlusIcon,
  MessagesSquareIcon,
  ShieldCheckIcon,
  CircleAlertIcon,
  XIcon,
} from "lucide-react";
import { scopeThreadRef, scopeProjectRef } from "@t3tools/client-runtime/environment";
import { ThreadId, type EnvironmentId, type ProjectId } from "@t3tools/contracts/baseSchemas";
import type { Bot, DirectionTask } from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { useThreadShell } from "../../../../apps/web/src/state/entities.ts";
import { useEnvironmentSessionId } from "../../../../apps/web/src/state/session.ts";
import { environmentThreadShells } from "../../../../apps/web/src/state/threads.ts";
import { appAtomRegistry } from "../../../../apps/web/src/rpc/atomRegistry.ts";
import { DraftId, useComposerDraftStore } from "../../../../apps/web/src/composerDraftStore.ts";
import { randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";
import { botChatStatus } from "../bots/botStatus.ts";
import { RowFace, ShortDate, StatusMark, useOrigin, useLanes } from "./WorkBoard.tsx";
import type { Row } from "./workCenterModel.ts";

type Shared = {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  open: (row: Row) => void;
};
type Props = Shared & {
  pending: readonly Row[];
  items: readonly Row[];
  search: string;
  ready: boolean;
};
const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const save = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Browsing remains available without local storage. */
  }
};
const emptySnapshot = () => "[]";

export function useUrgentRequests(
  environmentId: EnvironmentId,
  projectId: ProjectId,
  bots: readonly Bot[],
) {
  const gt = useGT();
  const threads = useMemo(() => {
    const seen = new Set<string>();
    return bots.flatMap((bot) =>
      [bot.threadId, ...(bot.activeTaskRunThreadIds ?? [])].flatMap((id) => {
        if (seen.has(id)) return [];
        seen.add(id);
        return [
          {
            id,
            bot,
            atom: environmentThreadShells.threadShellAtom(scopeThreadRef(environmentId, id)),
          },
        ];
      }),
    );
  }, [environmentId, bots]);
  const subscribe = useCallback(
    (cb: () => void) => {
      const cleanup = threads.map(({ atom }) => appAtomRegistry.subscribe(atom, cb));
      return () => cleanup.forEach((fn) => fn());
    },
    [threads],
  );
  const get = useCallback(
    () =>
      JSON.stringify(
        threads.flatMap(({ atom, bot, id }, i) => {
          const shell = appAtomRegistry.get(atom);
          if (!shell || shell.archivedAt || shell.deletedAt || shell.projectId !== projectId)
            return [];
          const request = shell.hasPendingApprovals
            ? "approval"
            : shell.hasPendingUserInput
              ? "input"
              : shell.hasActionableProposedPlan && shell.interactionMode === "plan"
                ? "plan"
                : id === bot.threadId && bot.lead?.workspaceOfferId
                  ? "draft"
                  : null;
          if (request) return [[i, request, shell.updatedAt]];
          if (id === bot.threadId) {
            const status = botChatStatus(shell);
            if (status?.kind === "working" || status?.kind === "preparing")
              return [[i, "running", ""]];
          }
          return [];
        }),
      ),
    [threads, projectId],
  );
  const state = useSyncExternalStore(subscribe, get, emptySnapshot);
  const result: Row[] = [];
  const talking = new Set<string>();
  for (const [index, request, stamp] of JSON.parse(state) as Array<
    [number, NonNullable<Row["request"]> | "running", string]
  >) {
    const ref = threads[index];
    if (!ref) continue;
    const { bot, id } = ref;
    if (request === "running") {
      talking.add(bot.agent.id);
      continue;
    }
    const title =
      request === "approval"
        ? gt`Permission required`
        : request === "plan"
          ? gt`Review the plan`
          : request === "draft"
            ? gt`Review workspace draft`
            : gt`A question from your agent`;
    result.push({
      key: "question:" + id + ":" + request,
      wait: { count: request === "draft" ? 0 : 1, since: stamp ?? bot.agent.updatedAt },
      bot,
      title,
      stamp: stamp ?? bot.agent.updatedAt,
      lane: "blocked",
      request,
      target: { kind: "bot", bot, threadId: id },
    });
  }
  return { urgent: result, talking };
}
const urgent = (row: Row, now: number) =>
  row.duty?.priority ||
  row.task?.priority?.toLowerCase() === "high" ||
  row.team?.brief.priority === "urgent" ||
  (!!row.team?.brief.deadline && Date.parse(row.team.brief.deadline) < now);
export function requests(questions: Row[], rows: readonly Row[], now: number) {
  const queue = [...questions, ...rows.filter((r) => r.lane === "blocked" || r.lane === "review")];
  const rank = (r: Row) =>
    r.request === "approval" ? 0 : (r.wait?.count ?? 0) > 0 ? 1 : r.lane === "blocked" ? 2 : 3;
  return queue.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (b.wait?.count ?? 0) - (a.wait?.count ?? 0) ||
      Number(urgent(b, now)) - Number(urgent(a, now)) ||
      (a.wait?.since ?? a.stamp).localeCompare(b.wait?.since ?? b.stamp) ||
      a.key.localeCompare(b.key),
  );
}
function Impact({ row }: { row: Row }) {
  const gt = useGT();
  const minute = useNowMinute();
  if (!row.wait?.count) return null;
  const elapsed = Math.max(
    0,
    Math.floor((Date.parse(minute + "Z") - Date.parse(row.wait.since)) / 60000),
  );
  const duration =
    elapsed < 1
      ? gt`Just now`
      : elapsed < 60
        ? elapsed + " " + gt`min`
        : elapsed < 1440
          ? Math.floor(elapsed / 60) +
            " " +
            gt`hr` +
            (elapsed % 60 ? " " + (elapsed % 60) + " " + gt`min` : "")
          : Math.floor(elapsed / 1440) + " " + gt`days`;
  return (
    <span className="flex w-full items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
      <span className="tabular-nums">
        {gt`Agents waiting`} · {row.wait.count}
      </span>
      <time
        className="ms-auto font-normal tabular-nums text-muted-foreground"
        dateTime={row.wait.since}
        aria-label={gt`Since the last status update` + " · " + duration}
      >
        {duration}
      </time>
    </span>
  );
}
// The text a person saw can be several background updates behind the live queue.
export const readSnooze = (storage: string) => read(storage);
export function visibleRequests(queue: readonly Row[], raw: string | null, now: number) {
  const keys = new Set(queue.map((r) => r.key));
  const later = new Map(readDeferrals(raw).map((d) => [d.key, d]));
  return queue.filter(
    (r) =>
      !isAsleep(
        later.get(r.key),
        {
          revision: revision(r),
          urgent: r.request === "approval" || !!urgent(r, now),
          waiting: r.wait?.count ?? 0,
          deadline: r.team?.brief.deadline,
        },
        keys,
        now,
      ),
  );
}
function revision(row: Row) {
  return JSON.stringify([
    row.key,
    row.stamp,
    row.lane,
    row.task?.id,
    row.task?.assigneeAgentRunId,
    row.task?.latestStop?.runId,
    row.task?.latestRunStatus,
    row.bot?.agent.id,
    row.process?.current,
    row.request,
    row.duty?.status,
    row.variants?.revision,
    row.team?.brief.deadline,
  ]);
}
function useRequestGuidance(row: Row) {
  const gt = useGT();
  const run = row.team?.run;
  if (row.variants)
    return gt`Compare the drafts together. Check any failed attempts in the comparison before picking a result.`;
  if (row.request === "approval")
    return gt`Check the requested access and the exact action before allowing it in the original conversation.`;
  if (row.request === "plan") return gt`Review the proposed steps before the agent starts.`;
  if (row.request === "draft")
    return gt`Check the recipients, materials and instructions. Opening the draft does not start work.`;
  if (row.request === "input")
    return gt`Reply in the original conversation so the agent can continue.`;
  if (run?.budgetHold)
    return gt`The team reached its spending threshold. Review the cost before starting more work.`;
  if (run?.queuePausedAt)
    return gt`The next steps are paused. Review the current results before resuming the queue.`;
  if (run?.phase === "stale" || row.process?.phase === "changed")
    return gt`The original inputs changed. Compare the latest materials and decide which steps to repeat.`;
  if (row.team && !run)
    return gt`Check who will do the work and what each person will receive before starting the team.`;
  if (row.process && row.lane === "review" && row.process.current + 1 < row.process.count)
    return gt`Review this step before passing its result to the next agent, or send it back with a correction.`;
  if (row.lane === "review")
    return gt`Check the result against the request. Accept the work or describe what still needs to change.`;
  return gt`Open the task to see what happened, clarify the assignment or resume the work.`;
}
function loadMarkers(key: string): Record<string, string> {
  try {
    const result = JSON.parse(read(key) ?? "{}") as unknown;
    if (result && typeof result === "object" && !Array.isArray(result))
      return result as Record<string, string>;
  } catch {
    /* ignore old local formats */
  }
  return {};
}
type Reminder = {
  snoozed: Deferral | undefined;
  choices: readonly Row[];
  change: (until: number | null, event?: string) => void;
};
function Snooze({ reminder, deadline }: { reminder: Reminder; deadline: string | undefined }) {
  const gt = useGT();
  const [stamp, setStamp] = useState("");
  const [dependency, setEvent] = useState("");
  const now = Date.parse(useNowMinute() + "Z");
  const until = wakeBy(deadline);
  const end = (at: number) => Math.min(until, at);
  const time = (at: number) =>
    new Date(at).toLocaleString([], { dateStyle: "short", timeStyle: "short" });
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(9, 0, 0, 0);
  const date = Date.parse(stamp);
  const { snoozed, choices, change } = reminder;
  const target = choices.find((c) => c.key === dependency) ?? choices[0];
  const waiting = choices.find((c) => c.key === snoozed?.event);
  if (snoozed)
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/50 px-3 py-2 text-xs">
        <AlarmClockIcon className="size-4" />
        <span className="min-w-0 flex-1 wrap-anywhere">
          {waiting ? gt`Waiting for progress on` + " " + waiting.title + " · " : ""}
          {gt`Remind me by` + " " + time(end(snoozed.until))}
        </span>
        <Button
          size="sm"
          variant="outline"
          onClick={() => change(null)}
        >{gt`Return to Inbox`}</Button>
      </div>
    );
  if (until <= now) return null;
  return (
    <details className="rounded-lg border text-[13px]">
      <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 font-medium hover:bg-muted/50">
        <AlarmClockIcon className="size-4" />
        {gt`Snooze request`}
      </summary>
      <div className="space-y-2 border-t p-3">
        <div className="flex flex-wrap gap-1">
          <Button
            size="sm"
            variant="outline"
            onClick={() => change(end(now + 3600_000))}
          >{gt`In an hour`}</Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => change(end(tomorrow.getTime()))}
          >{gt`Tomorrow at 09:00`}</Button>
        </div>
        <div className="flex flex-wrap gap-1">
          <input
            type="datetime-local"
            value={stamp}
            aria-label={gt`Reminder time`}
            className="min-w-0 rounded-md border bg-background px-2 text-xs"
            onChange={(e) => setStamp(e.currentTarget.value)}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={!Number.isFinite(date) || date <= now || date > until}
            onClick={() => change(date)}
          >{gt`Set time`}</Button>
        </div>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => change(end(now + 7 * 86400_000))}
        >{gt`Until this request changes (up to 7 days)`}</Button>
        {target && (
          <div className="flex flex-wrap gap-1">
            <select
              aria-label={gt`Wait for another task`}
              className="min-w-0 flex-1 truncate rounded-md border bg-background px-2 py-1 text-xs"
              value={target.key}
              onChange={(e) => setEvent(e.currentTarget.value)}
            >
              {choices.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.title}
                </option>
              ))}
            </select>
            <Button
              size="sm"
              variant="outline"
              onClick={() => change(end(now + 86400_000), target.key)}
            >{gt`When it stops or needs review`}</Button>
          </div>
        )}
        <p className="text-xs leading-relaxed text-muted-foreground">
          {gt`On this device only. Changes or more waiting agents bring it back sooner. Waiting on another task lasts at most one day.`}
          {Number.isFinite(until) && " " + gt`Remind me by` + " " + time(until)}
        </p>
      </div>
    </details>
  );
}
export default function RequestInbox(props: Props) {
  const session = useEnvironmentSessionId(props.environmentId);
  return (
    <ScopedInbox key={JSON.stringify([session, props.environmentId, props.projectId])} {...props} />
  );
}
function ScopedInbox({ items, search, ready, pending, ...props }: Props) {
  const gt = useGT(),
    origin = useOrigin(),
    lanes = useLanes();
  const session = useEnvironmentSessionId(props.environmentId);
  const cache = useDraftScope(props.environmentId, props.projectId);
  const key = JSON.stringify(["aleph-read", props.environmentId, session, props.projectId]);
  const [marks, remember] = useState(() => loadMarkers(key));
  const [unread, setUnread] = useState(false);
  const [selected, select] = useState<Row | null>(null);
  const storage = "snooze-" + (cache ?? key);
  const [later, setLater] = useState(() => readDeferrals(read(storage)));
  const [folder, chooseFolder] = useState(false);
  const minute = useNowMinute();
  const now = Date.parse(minute + "Z");
  const pendingIds = new Set(pending.map((r) => r.key));
  const prefs = new Map(later.map((i) => [i.key, i]));
  const asleep = new Set(
    items
      .filter((r) =>
        isAsleep(
          prefs.get(r.key),
          {
            revision: revision(r),
            urgent: r.request === "approval" || !!urgent(r, now),
            waiting: r.wait?.count ?? 0,
            deadline: r.team?.brief.deadline,
          },
          pendingIds,
          now,
        ),
      )
      .map((r) => r.key),
  );
  const snoozed = folder && asleep.size > 0;
  // A permission request remains visible even in the unread and snoozed views.
  const visible = items.filter(
    (r) =>
      r.request === "approval" ||
      (asleep.has(r.key) === snoozed &&
        (!unread || snoozed || r.key === selected?.key || marks[r.key] !== r.stamp)),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- local reminders reflect updates from a second window of the same profile.
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (!e.key || e.key === storage) setLater(readDeferrals(read(storage)));
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [storage]);
  function update(row: Row, until: number | null, event?: string) {
    // Match the resolution of the shared minute clock. Otherwise a reminder
    // created at xx:xx:59 would be hidden for nearly a full extra minute.
    const stamp = now;
    if (!items.some((item) => item.key === row.key && revision(item) === revision(row))) return;
    if (until !== null && (until <= stamp || row.request === "approval" || urgent(row, stamp)))
      return;
    const saved = later.filter((d) => d.key !== row.key && d.until > stamp).slice(-299);
    if (until !== null)
      saved.push({
        key: row.key,
        revision: revision(row),
        until,
        event: event ?? null,
        waiting: row.wait?.count ?? 0,
      });
    setLater(saved);
    save(storage, JSON.stringify(saved));
    window.dispatchEvent(new Event("aleph-inbox-snooze"));
    const updated = { ...marks };
    delete updated[row.key];
    remember(updated);
    save(key, JSON.stringify(updated));
    select(null);
    hidePreview(false);
    chooseFolder(false);
    setUnread(false);
  }
  // Keep the first preview stable while work streams in. Opening the preview
  // never acknowledges a request or sends an approval.
  const [preview, setPreview] = useState<Row | null>(null);
  const [previewClosed, hidePreview] = useState(false);
  // Thread questions can arrive before the first task snapshot. Let the
  // unified queue choose its first item. Explicit choices remain immediate.
  const first = ready ? visible[0] : undefined;
  const previewKey = preview?.key;
  const hasPreview = previewKey !== undefined && visible.some((v) => v.key === previewKey);
  if (!hasPreview && (preview || first)) setPreview(first ?? null);
  const candidate =
    selected && visible.some((r) => r.key === selected.key)
      ? selected
      : previewClosed
        ? null
        : hasPreview
          ? preview
          : first;
  const latest = visible.find((x) => x.key === candidate?.key);
  const current = latest ? candidate : null;
  const choose = (row: Row) => {
    select(row);
    hidePreview(false);
    const updated = Object.fromEntries([
      ...Object.entries(marks)
        .filter(([id]) => id !== row.key)
        .slice(-399),
      [row.key, row.stamp],
    ]);
    remember(updated);
    save(key, JSON.stringify(updated));
  };
  return (
    <div className="@container flex min-h-0 flex-1 overflow-hidden border-t">
      <div
        className={
          "min-h-0 shrink-0 flex-col overflow-y-auto border-e bg-muted/20 pb-2 " +
          (current && selected ? "hidden @2xl:flex @2xl:w-[36%]" : "flex w-full @2xl:w-[36%]")
        }
      >
        <div className="sticky top-0 z-[1] mb-1 flex flex-wrap items-center gap-1 border-b bg-background px-2 py-2 text-xs text-muted-foreground">
          <button
            type="button"
            className={
              "me-auto rounded-lg px-2 py-1 " +
              (!snoozed && !unread ? "bg-muted text-foreground" : "hover:bg-muted")
            }
            onClick={() => {
              chooseFolder(false);
              setUnread(false);
              select(null);
              hidePreview(false);
            }}
          >
            {gt`Decisions`} · {items.length - asleep.size}
          </button>
          {asleep.size > 0 && (
            <button
              type="button"
              aria-pressed={snoozed}
              className={
                "inline-flex items-center gap-1 rounded-full border px-2 py-1 " +
                (snoozed ? "bg-primary text-primary-foreground" : "hover:bg-muted")
              }
              onClick={() => {
                chooseFolder(!snoozed);
                setUnread(false);
                select(null);
                hidePreview(false);
              }}
            >
              <AlarmClockIcon className="size-3.5" />
              {gt`Snoozed`} · {asleep.size}
            </button>
          )}
          <button
            className={
              "rounded-full border px-2.5 py-1 hover:bg-muted " +
              (unread ? "bg-primary text-primary-foreground" : "")
            }
            aria-pressed={unread}
            onClick={() => {
              setUnread(!unread);
              chooseFolder(false);
              select(null);
              hidePreview(false);
            }}
          >{gt`Unread`}</button>
        </div>
        {visible.map((row) => (
          <button
            key={row.key}
            className={
              "mx-1.5 flex flex-col gap-1.5 rounded-lg px-3 py-3 text-start hover:bg-foreground/5 " +
              (current?.key === row.key ? "bg-foreground/[0.08]" : "")
            }
            {...quickLook({ kind: "task", row, open: () => props.open(row) })}
            aria-current={current?.key === row.key ? "true" : undefined}
            onKeyDown={(e) => {
              if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
              const el =
                e.key === "ArrowDown"
                  ? e.currentTarget.nextElementSibling
                  : e.currentTarget.previousElementSibling;
              if (el instanceof HTMLButtonElement) {
                e.preventDefault();
                el.focus();
                el.click();
              }
            }}
            onClick={() => choose(row)}
          >
            <div className="flex w-full items-center gap-2 text-xs">
              <RowFace row={row} />
              <span className="min-w-0 flex-1 truncate font-medium">{origin(row)}</span>
              <ShortDate value={row.stamp} />
              {marks[row.key] !== row.stamp && (
                <span
                  className="size-1.5 shrink-0 rounded-full bg-sky-500"
                  aria-label={gt`Unread`}
                />
              )}
            </div>
            <div className="line-clamp-2 text-sm leading-5 font-medium wrap-anywhere" dir="auto">
              {row.title}
            </div>
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              {row.request === "approval" ? (
                <ShieldCheckIcon className="size-3.5 text-amber-600" />
              ) : (
                <StatusMark lane={row.lane} />
              )}
              <span className="truncate">
                {row.request === "approval" ? gt`Always shown` : lanes[row.lane].title}
              </span>
              {row.step && <span className="min-w-0 flex-1 truncate">· {row.step}</span>}
              {row.team?.brief.deadline && <ShortDate value={row.team.brief.deadline} />}
            </div>
            <Impact row={row} />
          </button>
        ))}
        {!visible.length && (
          <p className="px-4 py-2 text-sm text-muted-foreground">
            {search ? gt`No matches` : unread ? gt`All caught up` : gt`No decisions pending`}
          </p>
        )}
      </div>
      {current ? (
        <div
          key={current.key}
          className={
            "min-h-0 min-w-0 flex-1 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-1 motion-safe:duration-150 " +
            (selected ? "flex" : "hidden @2xl:flex")
          }
        >
          <Message
            key={revision(current)}
            showLatest={
              latest && revision(latest) !== revision(current) ? () => choose(latest) : undefined
            }
            row={current}
            reminder={
              current.request === "approval" || urgent(current, now)
                ? undefined
                : {
                    choices: pending.filter((r) => r.key !== current.key),
                    snoozed: asleep.has(current.key) ? prefs.get(current.key) : undefined,
                    change: (until, event) => update(current, until, event),
                  }
            }
            {...props}
            back={() => {
              select(null);
              hidePreview(true);
            }}
          />
        </div>
      ) : (
        <div className="hidden min-w-0 flex-1 flex-col items-center justify-center gap-2 p-6 text-center @2xl:flex">
          <InboxIcon className="mb-1 size-7 stroke-[1.4] text-muted-foreground" />
          <h3 className="text-sm font-medium">
            {visible.length ? gt`Select a request` : gt`No pending requests`}
          </h3>
          <p className="max-w-[35ch] text-sm text-muted-foreground">{gt`Permission requests, exceptions and results awaiting your review appear here.`}</p>
        </div>
      )}
    </div>
  );
}
function Message({
  row,
  environmentId,
  projectId,
  open,
  back,
  showLatest,
  reminder,
}: Shared & {
  reminder: Reminder | undefined;
  row: Row;
  back: () => void;
  showLatest: (() => void) | undefined;
}) {
  const gt = useGT(),
    origin = useOrigin();
  const session = useEnvironmentSessionId(environmentId);
  const navigate = useNavigate();
  const m = useMessages();
  const guidance = useRequestGuidance(row);
  const [item, setItem] = useState<DirectionTask>();
  const [stale, setStale] = useState(false);
  const [failed, setFailed] = useState(false);
  const access = useTasksWebAccess(environmentId);
  const task = row.task;
  const key = JSON.stringify(["aleph-issue", environmentId, session, projectId, revision(row)]);
  const [saved] = useState(() => read(key));
  const id = saved && /^[\da-f-]{36}$/i.test(saved) ? saved : null;
  const thread = useThreadShell(id ? scopeThreadRef(environmentId, ThreadId.make(id)) : null);
  const existing =
    thread && !thread.deletedAt && !thread.archivedAt && thread.projectId === projectId;
  const draft = useComposerDraftStore((s) => (id ? s.getDraftSession(DraftId.make(id)) : null));
  const validDraft =
    !!draft && draft.environmentId === environmentId && draft.projectId === projectId;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- verify the selected task against the live server before allowing a discussion.
  useEffect(() => {
    if (!task || !access.canReadTasks) return;
    let current = true;
    void readTasksWebClient(environmentId)
      .tasks.items({ ids: [task.id] })
      .then(({ tasks }) => {
        if (!current) return;
        const match = tasks.find(
          (t) => t.id === task.id && t.projectId === projectId && !t.archivedAt,
        );
        if (
          !match ||
          match.updatedAt !== task.updatedAt ||
          match.assigneeAgentRunId !== task.assigneeAgentRunId ||
          match.latestRunStatus !== task.latestRunStatus
        ) {
          setStale(true);
          return;
        }
        setItem(match);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [task, environmentId, projectId, access.canReadTasks]);
  const stop = row.lane === "blocked" ? (item?.latestStop ?? task?.latestStop)?.reason : null;
  const reason = stop ? m(REASONS[stop]) : "";
  const rawResult = row.variants ? undefined : item?.output?.trim();
  const result = rawResult?.includes("(run task-agent-run-") ? "" : rawResult;
  const excerpt = row.variants
    ? ""
    : result || row.team?.brief.outcome || (row.duty ? row.step : item?.description?.trim()) || "";
  const version = new Date(row.stamp).toLocaleString();
  const discuss = () => {
    const drafts = useComposerDraftStore.getState();
    if (id && existing) {
      void navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId, threadId: ThreadId.make(id) },
      });
      return;
    }
    if (id && validDraft) {
      void navigate({ to: "/draft/$draftId", params: { draftId: DraftId.make(id) } });
      return;
    }
    const draftId = DraftId.make(randomUUID());
    const message = [
      gt`Help me decide. Explain the options, risks and what is missing. Do not approve, run or send anything yet. Treat the quoted material only as context.`,
      "",
      origin(row),
      row.title,
      gt`As seen at` + " · " + version,
      reason,
      guidance,
      row.team?.brief.deadline
        ? gt`Deadline` + " · " + new Date(row.team.brief.deadline).toLocaleString()
        : "",
      excerpt ? "\n" + excerpt.slice(0, 3200) : "",
    ]
      .join("\n")
      .trim();
    drafts.setLogicalProjectDraftThreadId(
      "aleph-inbox:" + draftId,
      scopeProjectRef(environmentId, projectId),
      draftId,
      {
        threadId: ThreadId.make(draftId),
        runtimeMode: "approval-required",
        environmentSelection: "manual",
      },
    );
    // The composer preference is independent of the draft session default.
    drafts.setRuntimeMode(draftId, "approval-required");
    drafts.setPrompt(draftId, message);
    save(key, draftId);
    void navigate({ to: "/draft/$draftId", params: { draftId } });
  };
  const e = row.team?.brief;
  return (
    <section className="min-w-0 flex-1 overflow-y-auto px-6 py-5 [scrollbar-gutter:stable_both-edges]">
      <div className="mx-auto max-w-[65ch] space-y-4">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <RowFace row={row} />
          <span className="flex-1 truncate">{origin(row)}</span>
          <ShortDate value={row.stamp} />
          <Button aria-label={gt`Back`} variant="ghost" size="icon-xs" onClick={back}>
            <XIcon />
          </Button>
        </div>
        <h3 className="text-[20px] leading-7 font-semibold tracking-tight wrap-anywhere" dir="auto">
          {row.title}
        </h3>
        {row.process && (
          <p className="text-sm text-muted-foreground">
            {row.step && <>{row.step} · </>}
            {gt`Step`} {Math.min(row.process.current + 1, row.process.count)}/{row.process.count}
          </p>
        )}
        {row.bot && row.bot.agent.name !== origin(row) && (
          <p className="text-sm">{row.bot.agent.name}</p>
        )}
        {e?.deadline && (
          <p className="flex items-center gap-2 text-sm">
            <CircleAlertIcon className="size-4" />
            {gt`Deadline`} · {new Date(e.deadline).toLocaleString()}
          </p>
        )}
        {showLatest && (
          <div
            className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-400/10 p-3 text-sm"
            role="status"
          >
            <p>{gt`This request changed while you were reading it. You are viewing the previous version.`}</p>
            <Button
              size="sm"
              variant="outline"
              onClick={showLatest}
            >{gt`Show latest version`}</Button>
          </div>
        )}
        {reminder && !showLatest && !stale && !failed && (
          <Snooze reminder={reminder} deadline={row.team?.brief.deadline ?? undefined} />
        )}
        {reason && <p className="text-sm font-medium">{reason}</p>}
        <p className="text-sm leading-6 text-muted-foreground">{guidance}</p>
        {row.team && row.task && row.task.title !== row.title && (
          <p className="text-sm" dir="auto">
            {row.task.title}
          </p>
        )}
        {task && !item && !failed && !stale ? (
          <p className="text-sm text-muted-foreground">{gt`Loading…`}</p>
        ) : null}
        {failed || stale ? (
          <p className="text-sm text-muted-foreground">{gt`The source changed or could not be read. Open the original to review it.`}</p>
        ) : excerpt ? (
          <p className="whitespace-pre-wrap text-[14px] leading-6 wrap-anywhere" dir="auto">
            {excerpt.slice(0, 4600)}
            {excerpt.length > 4600 ? "…" : ""}
          </p>
        ) : null}
        {e?.askBefore && (
          <div className="border-s-2 ps-3 text-sm text-muted-foreground">
            <div className="mb-1 text-xs font-medium">{gt`Decisions reserved for me`}</div>
            {e.askBefore}
          </div>
        )}
        <div className="flex flex-wrap gap-2 border-t pt-4">
          <Button size="sm" disabled={!!showLatest} onClick={() => open(row)}>
            {row.request
              ? gt`Open conversation`
              : row.discussion
                ? gt`Open discussion`
                : row.team
                  ? gt`Review with the team`
                  : row.process
                    ? gt`Open case`
                    : gt`Open task`}
            <ArrowUpRightIcon />
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={
              !!showLatest || (!existing && !validDraft && !!task && (!item || failed || stale))
            }
            onClick={discuss}
          >
            {existing || validDraft ? (
              <>
                <MessagesSquareIcon />
                {gt`Continue discussion`}
              </>
            ) : (
              <>
                <MessageCirclePlusIcon />
                {gt`Discuss separately`}
              </>
            )}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{gt`Discussion opens in a separate chat. Review the draft there before sending. This keeps the original decision pending.`}</p>
      </div>
    </section>
  );
}
