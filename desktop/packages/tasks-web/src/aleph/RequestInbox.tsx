import { conversationBot } from "@t3tools/tasks-client/bots/bots";
import {
  readDeferrals,
  isAsleep,
  wakeBy,
  type Deferral,
} from "@t3tools/client-runtime/request-deferral";
import { quickLook } from "./QuickLook.tsx";
import { useWorkChoice, useWorkScroll } from "./WorkPosition.tsx";
import { usePulseQuestion } from "./PulseQuestion.ts";
import { WorkLoading } from "./WorkSearch.tsx";
import { Choice } from "../workspaces/Fields.tsx";
import {
  Popover,
  PopoverPopup,
  PopoverTrigger,
} from "../../../../apps/web/src/components/ui/popover.tsx";
import { useState, useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { useDraftScope } from "../workspaces/drafts.ts";
import { useNowMinute } from "../../../../apps/web/src/hooks/useNowMinute.ts";
import { useGT, useMessages } from "gt-react";
import { REASONS } from "./stopMessages.ts";
import { useIssueDiscussion, discussionId } from "./IssueDiscussion.ts";
import {
  ArrowUpRightIcon,
  FileDiffIcon,
  ChevronRightIcon,
  CheckIcon,
  ListFilterIcon,
  InboxIcon,
  AlarmClockIcon,
  MessageCirclePlusIcon,
  MessagesSquareIcon,
  ShieldCheckIcon,
  CircleAlertIcon,
  XIcon,
} from "lucide-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ThreadId, type EnvironmentId, type ProjectId } from "@t3tools/contracts/baseSchemas";
import type { Bot, DirectionTask } from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { useThreadShell } from "../../../../apps/web/src/state/entities.ts";
import { useEnvironmentSessionId } from "../../../../apps/web/src/state/session.ts";
import { environmentThreadShells } from "../../../../apps/web/src/state/threads.ts";
import { appAtomRegistry } from "../../../../apps/web/src/rpc/atomRegistry.ts";
import { DraftId, useComposerDraftStore } from "../../../../apps/web/src/composerDraftStore.ts";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";
import { botChatStatus } from "../bots/botStatus.ts";
import { RowFace, ShortDate, StatusMark, useOrigin, useLanes } from "./WorkBoard.tsx";
import { requestVersion, sourceNotice, type Row } from "./workCenterModel.ts";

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
    // The host and the person doing the work can both show activity.
    // Each pending decision, however, has a single inbox entry.
    const workers = new Set(
      bots.flatMap((b) =>
        (b.swarmActivity ?? []).filter((s) => s.participant).map((s) => s.worker),
      ),
    );
    return bots.flatMap((bot) => {
      const chats = [bot, ...(bot.conversations ?? []).map((chat) => conversationBot(bot, chat))];
      return [
        ...chats.map((chat) => ({ id: chat.threadId, bot: chat })),
        ...(bot.activeTaskRunThreadIds ?? []).map((id) => ({ id, bot })),
        ...(bot.swarmActivity ?? [])
          .filter((s) => s.participant || !workers.has(s.worker))
          .map((s) => ({ id: s.worker, bot })),
      ].flatMap(({ id, bot: owner }) => {
        if (seen.has(id)) return [];
        seen.add(id);
        return [
          {
            id,
            bot: owner,
            swarm: owner.swarmActivity?.find((s) => s.worker === id),
            atom: environmentThreadShells.threadShellAtom(scopeThreadRef(environmentId, id)),
          },
        ];
      });
    });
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
        threads.flatMap(({ atom, bot, id, swarm }, i) => {
          const shell = appAtomRegistry.get(atom);
          if (!shell && swarm?.waiting) return [[i, "input", bot.agent.updatedAt]];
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
  const talking = new Set<string>(
    bots.filter((b) => b.swarmActivity?.some((s) => !s.waiting)).map((b) => b.agent.id),
  );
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
export function visibleRequests(
  queue: readonly Row[],
  raw: string | null,
  now: number,
  all?: readonly Row[],
) {
  const keys = new Set(
    (all ? all.filter((r) => r.lane === "waiting" || r.lane === "running") : queue).map(
      (r) => r.key,
    ),
  );
  const later = new Map(readDeferrals(raw).map((d) => [d.key, d]));
  return queue.filter(
    (r) =>
      !isAsleep(
        later.get(r.key),
        {
          revision: requestVersion(r),
          urgent: r.request === "approval" || !!urgent(r, now),
          waiting: r.wait?.count ?? 0,
          deadline: r.team?.brief.deadline,
        },
        keys,
        now,
      ),
  );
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
  if (row.team?.inputHold)
    return row.team.inputHold.replacements?.length
      ? gt`An updated result is ready. Compare it before sending it to the team.`
      : row.team.inputHold.reason === "review"
        ? gt`A source case needs a decision. Resolve it first. Completed work is still available.`
        : gt`The team used a result that has since changed. Review the affected tasks before continuing.`;
  if (run?.budgetHold)
    return gt`The team reached its spending threshold. Review the cost before starting more work.`;
  if (run?.queuePausedAt)
    return gt`The next steps are paused. Review the current results before resuming the queue.`;
  if (sourceNotice(row))
    return gt`A source changed after this case started. Compare it with the original before using the result.`;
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
function marker(row: Row) {
  return sourceNotice(row) ? requestVersion(row) : row.stamp;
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
    <Popover>
      <PopoverTrigger
        render={<Button size="icon-sm" variant="ghost-muted" aria-label={gt`Snooze request`} />}
      >
        <AlarmClockIcon />
      </PopoverTrigger>
      <PopoverPopup align="end" className="space-y-3 text-[13px]">
        <h4 className="font-medium">{gt`Remind me`}</h4>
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
            <Choice
              label={gt`Wait for another task`}
              value={target.key}
              options={choices.map((c) => ({ id: c.key, name: c.title }))}
              onChange={setEvent}
            />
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
      </PopoverPopup>
    </Popover>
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
  const [unread, setUnread] = useWorkChoice("inbox:unread", false);
  const [selected, select] = useState<Row | null>(null);
  const storage = "snooze-" + (cache ?? key);
  const [later, setLater] = useState(() => readDeferrals(read(storage)));
  const [folder, chooseFolder] = useWorkChoice("inbox:later", false);
  const [savedKey, chooseId] = useWorkChoice<string | null>("inbox:selected", null);
  const scroll = useWorkScroll("inbox:queue");
  const [byChange, showChange] = useWorkChoice("inbox:versions", false);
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
            revision: requestVersion(r),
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
  const affected = items.filter((r) => sourceNotice(r) && !asleep.has(r.key));
  const sourcesOnly = byChange && !!affected.length && !snoozed;
  const visible = items.filter(
    (r) =>
      r.request === "approval" ||
      (asleep.has(r.key) === snoozed &&
        (!sourcesOnly || !!sourceNotice(r)) &&
        (!unread ||
          snoozed ||
          r.key === selected?.key ||
          r.key === savedKey ||
          marks[r.key] !== marker(r))),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- local reminders reflect updates from a second window of the same profile.
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (!e.key || e.key === storage) setLater(readDeferrals(read(storage)));
      if (!e.key || e.key === key) remember(loadMarkers(key));
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [storage, key]);
  function update(row: Row, until: number | null, event?: string) {
    // Match the resolution of the shared minute clock. Otherwise a reminder
    // created at xx:xx:59 would be hidden for nearly a full extra minute.
    const stamp = now;
    if (!items.some((item) => item.key === row.key && requestVersion(item) === requestVersion(row)))
      return;
    if (until !== null && (until <= stamp || row.request === "approval" || urgent(row, stamp)))
      return;
    const saved = later.filter((d) => d.key !== row.key && d.until > stamp).slice(-299);
    if (until !== null)
      saved.push({
        key: row.key,
        revision: requestVersion(row),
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
    chooseId(null);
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
  const restored = !selected && savedKey ? visible.find((r) => r.key === savedKey) : undefined;
  const first = ready ? (restored ?? visible[0]) : undefined;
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
    chooseId(row.key);
    hidePreview(false);
    const updated = Object.fromEntries([
      ...Object.entries(marks)
        .filter(([id]) => id !== row.key)
        .slice(-399),
      [row.key, marker(row)],
    ]);
    remember(updated);
    save(key, JSON.stringify(updated));
  };
  const causes = new Set(sourceNotice(current)?.causes);
  const related = causes.size
    ? visible.filter(
        (r) => r.key !== current?.key && sourceNotice(r)?.causes?.some((c) => causes.has(c)),
      )
    : [];
  const moveTo = (row: Row) => {
    choose(row);
    document
      .querySelector<HTMLElement>('[data-inbox-key="' + CSS.escape(row.key) + '"]')
      ?.scrollIntoView({ block: "nearest" });
  };
  if (!ready && !items.length) return <WorkLoading />;
  return (
    <div
      className="@container flex min-h-0 flex-1 overflow-hidden border-t"
      onKeyDown={(e) => {
        if (
          e.defaultPrevented ||
          e.metaKey ||
          e.ctrlKey ||
          e.altKey ||
          e.shiftKey ||
          e.nativeEvent.isComposing
        )
          return;
        if (
          e.target instanceof HTMLElement &&
          (e.target.isContentEditable ||
            e.target.closest('input,textarea,select,[role="dialog"],[role="menu"],[role="slider"]'))
        )
          return;
        if ((e.key === "j" || e.key === "k") && visible.length) {
          const index = visible.findIndex((r) => r.key === current?.key);
          const row = visible[index < 0 ? 0 : index + (e.key === "j" ? 1 : -1)];
          if (row) {
            e.preventDefault();
            moveTo(row);
          }
        }
      }}
    >
      <div
        ref={scroll}
        className={
          "aleph-scroll min-h-0 shrink-0 flex-col gap-0.5 overflow-y-auto border-e pb-2 [scroll-padding-top:56px] " +
          (current && (selected || restored)
            ? "hidden @2xl:flex @2xl:w-[37%]"
            : "flex w-full @2xl:w-[37%]")
        }
      >
        <div className="sticky top-0 z-[1] mb-1 flex flex-wrap items-center gap-1 bg-background/95 px-2 py-2 text-xs text-muted-foreground backdrop-blur-md">
          <Button
            size="xs"
            variant={!snoozed && !unread && !sourcesOnly ? "secondary" : "ghost"}
            aria-pressed={!snoozed && !unread && !sourcesOnly}
            onClick={() => {
              chooseFolder(false);
              setUnread(false);
              showChange(false);
              select(null);
              chooseId(null);
              hidePreview(false);
            }}
          >
            {gt`Decisions`}
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {items.length - asleep.size}
            </span>
          </Button>
          <Button
            variant={unread ? "secondary" : "ghost-muted"}
            size="icon-xs"
            className="ms-auto"
            title={gt`Unread`}
            aria-label={gt`Unread`}
            aria-pressed={unread}
            onClick={() => {
              setUnread(!unread);
              chooseFolder(false);
              showChange(false);
              select(null);
              chooseId(null);
              hidePreview(false);
            }}
          >
            <ListFilterIcon />
          </Button>
          {asleep.size > 0 && (
            <Button
              variant={snoozed ? "secondary" : "ghost-muted"}
              size="xs"
              title={gt`Snoozed`}
              aria-label={gt`Snoozed`}
              aria-pressed={snoozed}
              onClick={() => {
                chooseFolder(!snoozed);
                setUnread(false);
                showChange(false);
                select(null);
                chooseId(null);
                hidePreview(false);
              }}
            >
              <AlarmClockIcon />
              {asleep.size}
            </Button>
          )}
          {affected.length > 0 && (
            <Button
              variant={sourcesOnly ? "secondary" : "ghost-muted"}
              size="xs"
              title={gt`Sources changed`}
              aria-label={gt`Sources changed`}
              aria-pressed={sourcesOnly}
              className="text-amber-700 dark:text-amber-400"
              onClick={() => {
                showChange(!sourcesOnly);
                chooseFolder(false);
                setUnread(false);
                select(null);
                chooseId(null);
                hidePreview(false);
              }}
            >
              <FileDiffIcon />
              {affected.length}
            </Button>
          )}
          {(snoozed || unread || sourcesOnly) && (
            <span className="aleph-reveal flex w-full items-center gap-1 px-2 pt-1.5">
              <CheckIcon className="size-3" />
              {snoozed ? gt`Snoozed` : unread ? gt`Unread` : gt`Sources changed`}
            </span>
          )}
        </div>
        {visible.map((row) => (
          <button
            key={row.key}
            data-inbox-key={row.key}
            className={
              "aleph-row mx-2 flex shrink-0 flex-col gap-1.5 rounded-xl px-3 py-3 text-start " +
              (current?.key === row.key ? "bg-foreground/[.06]" : "hover:bg-foreground/[.032]")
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
              {marks[row.key] !== marker(row) && (
                <span
                  className="size-1.5 shrink-0 rounded-full bg-sky-500"
                  aria-label={gt`Unread`}
                />
              )}
            </div>
            <div className="text-sm leading-5 font-medium wrap-anywhere" dir="auto">
              {row.title}
            </div>
            <div className="flex w-full items-start gap-1.5 text-xs leading-[17px] text-muted-foreground [&>svg]:mt-0.5 [&>svg]:shrink-0">
              {sourceNotice(row) ? (
                <FileDiffIcon className="size-3.5 text-amber-600" />
              ) : row.request === "approval" ? (
                <ShieldCheckIcon className="size-3.5 text-amber-600" />
              ) : (
                <StatusMark lane={row.lane} />
              )}
              <span className="line-clamp-2 min-w-0 flex-1 wrap-anywhere">
                {sourceNotice(row)
                  ? gt`Sources changed`
                  : row.request === "approval"
                    ? gt`Always shown`
                    : lanes[row.lane].title}
                {row.step && <span> · {row.step}</span>}
              </span>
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
            (selected || restored ? "flex" : "hidden @2xl:flex")
          }
        >
          <Message
            key={requestVersion(current)}
            showLatest={
              latest && requestVersion(latest) !== requestVersion(current)
                ? () => choose(latest)
                : undefined
            }
            row={current}
            related={related}
            choose={moveTo}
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
              chooseId(null);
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
  choose,
  related,
}: Shared & {
  related: readonly Row[];
  choose: (row: Row) => void;
  reminder: Reminder | undefined;
  row: Row;
  back: () => void;
  showLatest: (() => void) | undefined;
}) {
  const gt = useGT(),
    origin = useOrigin();
  const session = useEnvironmentSessionId(environmentId);
  const discussion = useIssueDiscussion({ environmentId, projectId });
  const m = useMessages();
  const guidance = useRequestGuidance(row);
  const question = usePulseQuestion({ environmentId, projectId }, showLatest ? undefined : row);
  const keep = useWorkScroll("inbox:details:" + requestVersion(row));
  const [item, setItem] = useState<DirectionTask>();
  const [stale, setStale] = useState(false);
  const [failed, setFailed] = useState(false);
  const access = useTasksWebAccess(environmentId);
  const task = sourceNotice(row) ? undefined : row.task;
  const id = discussionId({ environmentId, projectId }, session, row);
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
  const rawResult = sourceNotice(row) || row.variants ? undefined : item?.output?.trim();
  const result = rawResult?.includes("(run task-agent-run-") ? "" : rawResult;
  const excerpt =
    sourceNotice(row) || row.variants
      ? ""
      : result ||
        row.team?.brief.outcome ||
        (row.duty ? row.step : item?.description?.trim()) ||
        "";
  const discuss = () => discussion(row, { source: origin(row), reason, guidance, excerpt });
  const e = row.team?.brief;
  return (
    <section
      ref={keep}
      className="aleph-scroll scrollbar-gutter-both min-w-0 flex-1 overflow-y-auto px-5 py-5 @3xl:px-8"
    >
      <div className="mx-auto max-w-[65ch] space-y-4">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <RowFace row={row} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium text-foreground">
              {row.bot?.agent.name ?? origin(row)}
            </span>
            {row.bot && row.bot.agent.name !== origin(row) && (
              <span className="block truncate">{origin(row)}</span>
            )}
          </span>
          <ShortDate value={row.stamp} />
          {reminder && !reminder.snoozed && !showLatest && !stale && !failed && (
            <Snooze reminder={reminder} deadline={row.team?.brief.deadline ?? undefined} />
          )}
          <Button aria-label={gt`Back`} variant="ghost" size="icon-xs" onClick={back}>
            <XIcon />
          </Button>
        </div>
        <h3 className="text-[20px] leading-7 font-semibold tracking-tight wrap-anywhere" dir="auto">
          {row.title}
        </h3>
        {!!question && (
          <div className="space-y-1.5 text-sm wrap-anywhere">
            <h4 className="font-medium">{question.title}</h4>
            <p dir="auto" className="whitespace-pre-wrap">
              {question.text}
            </p>
          </div>
        )}
        {row.process && (
          <p className="flex items-start gap-2 text-[13px] text-muted-foreground">
            <span className="shrink-0 font-medium tabular-nums">
              {gt`Step`} {Math.min(row.process.current + 1, row.process.count)}/{row.process.count}
            </span>
            {row.step && <span className="min-w-0 border-s ps-2 wrap-anywhere">{row.step}</span>}
          </p>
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
        {reminder?.snoozed && !showLatest && !stale && !failed && (
          <Snooze reminder={reminder} deadline={row.team?.brief.deadline ?? undefined} />
        )}
        {reason && <p className="text-sm font-medium">{reason}</p>}
        <p className="text-sm leading-6 text-muted-foreground">{guidance}</p>
        {!showLatest && related.length > 0 && (
          <details className="group rounded-xl border border-foreground/[.055] bg-foreground/[.035] px-3 py-2.5 text-[13px]">
            <summary className="flex cursor-pointer items-center gap-1.5 text-muted-foreground">
              <FileDiffIcon className="size-3.5 shrink-0 text-amber-600" />
              {gt`Also affected by this change`} · {related.length}
              <ChevronRightIcon className="ms-auto size-3.5 shrink-0 group-open:rotate-90" />
            </summary>
            <div className="aleph-reveal mt-2 max-h-56 divide-y divide-border/70 overflow-auto">
              {related.map((item) => (
                <button
                  type="button"
                  className="aleph-row flex w-full items-center gap-2 rounded-md p-1.5 text-start hover:bg-foreground/5"
                  key={item.key}
                  onClick={() => choose(item)}
                >
                  <RowFace row={item} />
                  <span className="min-w-0 flex-1">
                    <bdi className="block font-medium wrap-anywhere">{item.title}</bdi>
                    <span className="text-xs text-muted-foreground">
                      {item.team ? (
                        item.team.brief.team?.name
                      ) : (
                        <>
                          {item.process?.method.name} · {gt`Step`}{" "}
                          {(item.process?.inputNotice?.from ?? 0) + 1}
                        </>
                      )}
                    </span>
                  </span>
                  <ChevronRightIcon className="size-3.5 text-muted-foreground" />
                </button>
              ))}
            </div>
          </details>
        )}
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
            {sourceNotice(row)
              ? gt`Review sources`
              : row.request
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
        {!existing && !validDraft && (
          <p className="text-xs leading-5 text-muted-foreground">{gt`Discussing this in chat leaves the decision open.`}</p>
        )}
      </div>
    </section>
  );
}
