import { toastManager } from "../../../../apps/web/src/components/ui/toast.tsx";
import { useEffect, useState, useRef } from "react";
import { useGT } from "gt-react";
import {
  CameraIcon,
  ArchiveIcon,
  CirclePlayIcon,
  CircleDotIcon,
  CircleStopIcon,
  FilePenLineIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
  ChevronDownIcon,
  ChevronUpIcon,
} from "lucide-react";
import type { Bot, StaffAction, StationApp } from "@t3tools/tasks-contracts/v1";
import type { ScreenAction, Screens } from "../../../computer-use-contracts/src/screens.ts";
import { randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Input } from "../../../../apps/web/src/components/ui/input.tsx";
import { useDraftScope, saveWorkDraft, type WorkDraft } from "../workspaces/drafts.ts";
import { Choice, Check, Field, type FilePick } from "../workspaces/Fields.tsx";
import { useLessonDraft, loadLesson, savedLessons, discardLesson } from "./lessonDrafts.ts";
import { type Place, StationChoice, SpokenNote, useStationNames, workerRef } from "./Station.tsx";

type Step = {
  key: string;
  title: string;
  app: StationApp;
  actions: readonly { id: string; text: string }[];
  note: string;
  stop: string;
  check: string;
  before?: string | undefined;
  after?: string | undefined;
};
export type Session = {
  version?: number;
  assignee?: string;
  key: string;
  desktop: string;
  name: string;
  phase: "live" | "paused" | "review";
  steps: readonly Step[];
  selected: string;
};
const step = (app: StationApp = "none", title = ""): Step => ({
  key: randomUUID(),
  app,
  title,
  actions: [],
  note: "",
  stop: "",
  check: "",
});
const append = (row: Step, line: string): Step =>
  !line || row.actions.at(-1)?.text === line
    ? row
    : { ...row, actions: [...row.actions, { id: randomUUID(), text: line }] };
function record(s: Session, action: string, app?: StationApp, appName?: string) {
  const last = s.steps.at(-1)!;
  // A change of application is a meaningful boundary. Keystrokes and
  // scroll repetitions, on the other hand, are never individual steps.
  const split = last.actions.length >= 48;
  const next =
    split || (app && last.app !== app && !!(last.actions.length || last.note || last.after));
  const target = next
    ? step(app ?? last.app, appName ?? last.title)
    : app
      ? { ...last, app, title: last.title || appName || "" }
      : last;
  return {
    ...s,
    steps: [...s.steps.slice(0, next ? undefined : -1), append(target, action)],
    selected: target.key,
  };
}
export function useDemonstration({ environmentId, projectId }: Place) {
  const gt = useGT(),
    names = useStationNames();
  const [session, set] = useState<Session | null>(null);
  const scope = useDraftScope(environmentId, projectId);
  const { journal, status } = useLessonDraft(scope, session);
  const [ready, start] = useState(false);
  const [confirm, check] = useState(false);
  function begin(id: string) {
    const first = step();
    set({
      key: randomUUID(),
      desktop: id,
      name: "",
      phase: "live",
      steps: [first],
      selected: first.key,
    });
    start(false);
  }
  function capture(input: ScreenAction, reply: Screens) {
    if (session?.phase !== "live" || !("id" in input) || input.id !== session.desktop) return;
    const origin = session.key;
    // Do not retain input strings or keyboard values, even in a draft.
    const action = () => {
      if (input.kind === "launch") return gt`Open the application` + " · " + names[input.app];
      if (input.kind === "paste") return gt`Enter the current case data`;
      if (input.kind === "key") {
        if (input.keys.includes("Tab") && input.keys.includes("Alt_L")) return gt`Switch window`;
        if (input.keys.includes("Return")) return gt`Confirm the entry`;
        if (input.keys.includes("Escape")) return gt`Close the current menu`;
        if (input.keys.includes("Tab")) return gt`Move to the next field`;
        if (input.keys.includes("Control_L")) {
          // Record the operation only for a short allow-list. A pressed key,
          // including a text or clipboard value, never becomes a draft field.
          const shortcut = input.keys.at(-1)?.toLowerCase();
          if (shortcut === "s")
            return input.keys.includes("Shift_L") ? gt`Save a copy` : gt`Save the document`;
          if (shortcut === "a") return gt`Select all`;
          if (shortcut === "c") return gt`Copy selection`;
          if (shortcut === "f") return gt`Find in the current window`;
          if (shortcut === "z") return gt`Undo`;
          return gt`Use a keyboard shortcut`;
        }
        return gt`Enter the current case data`;
      }
      if (input.kind === "click") {
        if (input.button === 4 || input.button === 5) return gt`Scroll to the relevant section`;
        if (input.button === 3) return gt`Open the context menu`;
        if (reply.target?.role === "field") return gt`Select the input field`;
        if (reply.target?.label) return gt`Select control` + " · " + reply.target.label;
        const col = Math.min(2, Math.floor((input.x * 3) / 1280)),
          row = Math.min(2, Math.floor((input.y * 3) / 800));
        const loc = [
          gt`top left`,
          gt`top centre`,
          gt`top right`,
          gt`middle left`,
          gt`centre`,
          gt`middle right`,
          gt`bottom left`,
          gt`bottom centre`,
          gt`bottom right`,
        ][row * 3 + col];
        return gt`Select an item` + " · " + loc;
      }
      return "";
    };
    const label = action(),
      app = input.kind === "launch" ? input.app : undefined;
    if (label)
      set((prev) =>
        prev?.key === origin && prev.phase === "live"
          ? record(prev, label, app, app ? names[app] : undefined)
          : prev,
      );
  }
  function update(patch: Partial<Session>) {
    set((prev) => (prev ? { ...prev, ...patch } : null));
  }
  function change(key: string, patch: Partial<Step>) {
    set((prev) =>
      prev
        ? {
            ...prev,
            steps: prev.steps.map((item) => (item.key === key ? { ...item, ...patch } : item)),
          }
        : null,
    );
  }
  const clear = () => {
    set(null);
    start(false);
    check(false);
  };
  const restore = (saved: Session, desk?: string) => {
    check(false);
    start(false);
    set({
      ...saved,
      desktop: desk ?? saved.desktop,
      phase: desk && saved.phase !== "review" ? "paused" : "review",
    });
  };
  return {
    session,
    ready,
    confirm,
    begin,
    capture,
    update,
    change,
    clear,
    start,
    check,
    scope,
    restore,
    journal,
    status,
  };
}
type Lesson = ReturnType<typeof useDemonstration>;
export function SavedLessons({ lesson, resume }: { lesson: Lesson; resume: (s: Session) => void }) {
  const gt = useGT();
  const scope = lesson.scope;
  const [entries, show] = useState<Awaited<ReturnType<typeof savedLessons>>>([]);
  const [failed, warn] = useState(false);
  const [confirm, ask] = useState("");
  const [busy, wait] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- request the local metadata only while the project recovery list is mounted.
  useEffect(() => {
    if (!scope) return;
    let live = true;
    void savedLessons(scope).then(
      (list) => {
        if (live) show(list);
      },
      () => {
        if (live) warn(true);
      },
    );
    return () => {
      live = false;
    };
  }, [scope]);
  if (!scope || (!entries.length && !failed)) return null;
  return (
    <section className="space-y-1">
      <h3 className="text-[13px] font-medium">{gt`Unfinished demonstrations`}</h3>
      {failed && (
        <p
          role="alert"
          className="text-xs text-destructive"
        >{gt`Could not read the local draft. Reopen this view to refresh.`}</p>
      )}
      {entries.map((item) => (
        <div key={item.key} className="flex items-center gap-2 rounded-lg bg-muted/50 px-3 py-2">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium">
              {item.name.trim() || gt`Untitled demonstration`}
            </span>
            <span className="text-xs text-muted-foreground">
              {new Date(item.at).toLocaleString()} · {gt`Steps`} · {item.count}
            </span>
          </span>
          {confirm === item.key ? (
            <>
              <Button size="xs" variant="ghost" onClick={() => ask("")}>{gt`Cancel`}</Button>
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={async () => {
                  wait(true);
                  try {
                    await discardLesson(scope, item);
                    show((list) => list.filter((t) => t.key !== item.key));
                    ask("");
                  } catch {
                    warn(true);
                  } finally {
                    wait(false);
                  }
                }}
              >{gt`Discard`}</Button>
            </>
          ) : (
            <>
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={async () => {
                  wait(true);
                  try {
                    resume(await loadLesson(scope, item.key));
                  } catch {
                    warn(true);
                  } finally {
                    wait(false);
                  }
                }}
              >
                <CirclePlayIcon />
                {gt`Continue`}
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                disabled={busy}
                aria-label={gt`Discard demonstration` + " · " + item.name}
                onClick={() => ask(item.key)}
              >
                <Trash2Icon />
              </Button>
            </>
          )}
        </div>
      ))}
    </section>
  );
}
export function LessonIntro({ lesson, id }: { lesson: Lesson; id: string }) {
  const gt = useGT();
  return (
    <div className="mx-auto max-w-3xl space-y-3 rounded-2xl border px-5 py-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-medium">{gt`Show how you work`}</h3>
        <Button variant="ghost" size="icon-sm" aria-label={gt`Close`} onClick={lesson.clear}>
          <XIcon />
        </Button>
      </div>
      <p className="text-[13px] leading-relaxed text-muted-foreground">{gt`Only actions on this desktop become steps. Typed text and pasted values are omitted. Use sample data and pause before entering anything private. Add pictures only when you choose.`}</p>
      <p className="text-[13px] leading-relaxed text-muted-foreground">{gt`Steps, notes and pictures you select are saved on this device. Leaving pauses the demonstration. Resume it here or in the desktop overview.`}</p>
      <SavedLessons lesson={lesson} resume={(saved) => lesson.restore(saved, id)} />
      <Button size="sm" onClick={() => lesson.begin(id)}>
        <CircleDotIcon />
        {gt`Start demonstration`}
      </Button>
    </div>
  );
}
function framePick(step: Step, when: "before" | "after", index: number): FilePick[] {
  const img = step[when];
  if (!img) return [];
  const bytes = Uint8Array.from(atob(img), (c) => c.charCodeAt(0));
  return [
    {
      key: randomUUID(),
      file: new File([bytes], `step-${index + 1}-${when}.jpg`, { type: "image/jpeg" }),
    },
  ];
}
type Props = Place & {
  lesson: Lesson;
  bots: readonly Bot[];
  owner: Bot | undefined;
  manual: boolean;
  preview: () => Promise<Screens>;
  open: (draft: WorkDraft) => void;
  send: (change: StaffAction["change"]) => Promise<void>;
  showJobs: () => void;
  leave: () => void;
};
export function LessonEditor({
  lesson,
  owner,
  manual,
  bots,
  preview,
  open,
  send,
  showJobs,
  leave,
  ...place
}: Props) {
  const gt = useGT();
  const scope = useDraftScope(place.environmentId, place.projectId);
  const [keep, attach] = useState(false),
    [busy, wait] = useState(false),
    [error, warn] = useState("");
  const [practice, prepare] = useState(false);
  const sending = useRef(false);
  const s = lesson.session!;
  const selected = s.steps.findIndex((t) => t.key === s.selected);
  const row = s.steps[selected]!;
  const stepsList = useRef<HTMLDivElement>(null);
  const eventList = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the active step in the visible DOM viewport without moving the desktop or stealing input focus.
  useEffect(() => {
    const list = stepsList.current;
    const active = list?.children.item(selected);
    if (!list || !(active instanceof HTMLElement)) return;
    if (active.offsetTop < list.scrollTop) list.scrollTop = active.offsetTop;
    else if (active.offsetTop + active.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = active.offsetTop + active.offsetHeight - list.clientHeight;
  }, [selected]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follow incoming actions in the DOM scroll area only during live recording.
  useEffect(() => {
    const list = eventList.current;
    if (list && s.phase === "live" && row.actions.length > 0) list.scrollTop = list.scrollHeight;
  }, [s.phase, row.actions.length]);
  const bot = s.assignee
    ? bots.find((b) => b.agent.id === s.assignee)
    : (bots.find((b) => b.agent.id === owner?.agent.id) ?? bots[0]);
  const change = (patch: Partial<Step>) => lesson.change(row.key, patch);
  const review = s.phase === "review" || !manual;
  const spoken = gt`What matters here? Add a rule or explain it by voice.`;
  const watching = manual && s.phase === "live";
  const add = () => {
    const item = step(row.app);
    lesson.update({ steps: [...s.steps, item], selected: item.key });
  };
  const remove = () => {
    const next = s.steps.filter((t) => t !== row);
    if (!next.length) next.push(step());
    lesson.update({ steps: next, selected: next[Math.max(0, selected - 1)]!.key });
  };
  function shift(by: number) {
    const next = [...s.steps];
    next.splice(selected, 1);
    next.splice(selected + by, 0, row);
    lesson.update({ steps: next });
  }
  const shot = async (which: "before" | "after") => {
    wait(true);
    warn("");
    try {
      const img = (await preview()).frame;
      if (!img) throw Error();
      change({ [which]: img });
    } catch {
      warn(gt`Could not capture this screen.`);
    } finally {
      wait(false);
    }
  };
  const missing = s.steps.findIndex(
    (item) => !item.actions.some((a) => a.text.trim()) && !item.note.trim(),
  );
  const frames = s.steps.some((item) => item.before || item.after);
  const canTry =
    !!bot &&
    (bot.agent.config.runtimeMode ?? "approval-required") === "approval-required" &&
    s.steps.some((item) => item.app !== "none");
  const closeDraft = async (discard: boolean) => {
    if (sending.current) return;
    wait(true);
    try {
      if (discard) await lesson.journal?.remove();
      else {
        if (!lesson.journal) throw new Error();
        await lesson.journal.flush();
      }
      leave();
    } catch {
      warn(
        gt`The draft could not be updated. Keep this view open and save your work before leaving.`,
      );
    } finally {
      wait(false);
    }
  };
  const save = async (test: boolean) => {
    if (!s.name.trim() || missing !== -1 || !scope || sending.current || (test && !canTry)) return;
    sending.current = true;
    wait(true);
    warn("");
    try {
      const draft: WorkDraft = {
        id: s.key,
        revision: 0,
        baseVersion: 0,
        fromChat: false,
        name: s.name.trim(),
        rows: s.steps.map((item, i) => {
          const description = [
            item.note.trim(),
            item.actions.length
              ? gt`Demonstrated sequence. Confirm the current controls before acting.` +
                "\n" +
                item.actions.map((a) => "• " + a.text).join("\n")
              : "",
          ]
            .filter(Boolean)
            .join("\n\n");
          return {
            key: item.key,
            picks: keep ? [...framePick(item, "before", i), ...framePick(item, "after", i)] : [],
            step: {
              kind: "stage" as const,
              agentId: bot?.agent.id ?? null,
              station: item.app,
              name: (
                item.title.trim() ||
                item.note.trim().split("\n")[0] ||
                item.actions[0]?.text ||
                s.name
              )
                .slice(0, 160)
                .trim(),
              instruction: description,
              templates: [],
              review: true,
              tools: gt`Prefer a permitted app integration when it can produce the same result. Otherwise use the assigned desktop and verify the active window.`,
              skills: "",
              example: "",
              checks: item.check.trim() || gt`Show what changed and the evidence for the result.`,
              stopWhen:
                item.stop.trim() ||
                gt`Ask before any external action or if the screen differs from the example.`,
            },
          };
        }),
      };
      const tooLong = draft.rows.findIndex(
        (r) => r.step.kind === "stage" && r.step.instruction.length > 6000,
      );
      if (tooLong >= 0) {
        lesson.update({ selected: draft.rows[tooLong]!.key });
        warn(gt`Split this step into shorter actions before saving.`);
        return;
      }
      let action: Parameters<typeof send>[0] | undefined;
      if (test && canTry && bot) {
        const instructions = draft.rows
          .map((r, i) =>
            r.step.kind === "stage"
              ? [
                  String(i + 1) + ". " + r.step.name,
                  r.step.instruction,
                  r.step.checks,
                  r.step.stopWhen,
                ].join("\n")
              : "",
          )
          .join("\n\n");
        if (instructions.length > 4000) {
          warn(
            gt`For practice, shorten the sequence to 4,000 characters or save it and run each step separately.`,
          );
          return;
        }
        const app = s.steps.find((t) => t.app !== "none")!.app;
        action = {
          kind: "dispatch",
          goal: s.name.trim(),
          key: s.key,
          priority: false,
          tasks: [
            {
              worker: workerRef(bot),
              backup: null,
              automatic: false,
              supervised: true,
              app,
              instructions,
            },
          ],
        };
      }
      const saved = await saveWorkDraft(scope, draft);
      await lesson.journal?.remove().catch(() =>
        toastManager.add({
          type: "warning",
          title: gt`Workspace saved. The local demonstration could not be removed.`,
        }),
      );
      if (action) {
        try {
          await send(action);
        } catch {
          lesson.clear();
          toastManager.add({
            type: "warning",
            title: gt`Your draft is saved. Check Assignments before retrying practice.`,
          });
          open(saved);
          return;
        }
      }
      lesson.clear();
      if (action) showJobs();
      else open(saved);
    } catch {
      warn(gt`Could not save this demonstration. Check the selected agent and the project.`);
    } finally {
      sending.current = false;
      wait(false);
    }
  };
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-2xl border bg-background p-3.5 text-[13px] shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-medium">
          <span
            className={
              watching
                ? "size-2 rounded-full bg-red-500"
                : "size-2 rounded-full bg-muted-foreground/60"
            }
          />
          {review ? gt`Review lesson` : watching ? gt`Recording actions` : gt`Recording paused`}
        </div>
        <div className="flex gap-1">
          {!review && manual && (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={watching ? gt`Pause recording` : gt`Resume recording`}
              onClick={() =>
                lesson.update({
                  phase: watching ? "paused" : "live",
                  selected: s.steps.at(-1)!.key,
                })
              }
            >
              {watching ? <PauseIcon /> : <PlayIcon />}
            </Button>
          )}
          <Button
            size="icon-sm"
            variant="ghost"
            disabled={busy || !lesson.journal}
            aria-label={gt`Save and leave`}
            title={gt`Save and leave`}
            onClick={() => void closeDraft(false)}
          >
            <ArchiveIcon />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            disabled={busy}
            aria-label={gt`Discard demonstration`}
            onClick={() => lesson.check(!lesson.confirm)}
          >
            <XIcon />
          </Button>
        </div>
      </div>
      {lesson.confirm && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted p-2 text-xs">
          {gt`Discard all unsaved steps?`}
          <Button
            size="xs"
            variant="ghost"
            onClick={() => lesson.check(false)}
          >{gt`Cancel`}</Button>
          <Button
            size="xs"
            disabled={busy}
            variant="outline"
            onClick={() => void closeDraft(true)}
          >{gt`Discard`}</Button>
        </div>
      )}
      <div className="-mt-2 text-xs text-muted-foreground">
        {lesson.status === "failed" ? (
          <span
            role="alert"
            className="text-destructive"
          >{gt`Autosave unavailable. Save before leaving.`}</span>
        ) : lesson.status === "saving" ? (
          gt`Saving…`
        ) : (
          gt`Saved on this device`
        )}
      </div>
      <Input
        value={s.name}
        maxLength={140}
        placeholder={gt`Name this process`}
        aria-label={gt`Process name`}
        onChange={(e) => lesson.update({ name: e.target.value })}
      />
      <div
        ref={stepsList}
        className="relative max-h-40 space-y-0.5 overflow-auto [scrollbar-width:thin]"
      >
        {s.steps.map((item, i) => (
          <button
            type="button"
            className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start ${i === selected ? "bg-muted font-medium" : "hover:bg-muted/60"}`}
            key={item.key}
            aria-current={i === selected ? "step" : undefined}
            onClick={() =>
              lesson.update({
                selected: item.key,
                ...(watching && i !== s.steps.length - 1 ? { phase: "paused" } : {}),
              })
            }
          >
            <span className="font-mono text-[11px] text-muted-foreground">
              {String(i + 1).padStart(2, "0")}
            </span>
            <span className="truncate">
              {item.title || item.note || item.actions[0]?.text || gt`New step`}
            </span>
            <span className="ms-auto text-xs text-muted-foreground">{item.actions.length}</span>
          </button>
        ))}
      </div>
      <div className="flex items-center gap-1">
        <Button size="xs" variant="ghost" className="me-auto" onClick={add}>
          <PlusIcon />
          {gt`New step`}
        </Button>
        {review && (
          <>
            <Button
              variant="ghost"
              size="icon-xs"
              disabled={!selected}
              aria-label={gt`Move step up`}
              onClick={() => shift(-1)}
            >
              <ChevronUpIcon />
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              disabled={selected >= s.steps.length - 1}
              aria-label={gt`Move step down`}
              onClick={() => shift(1)}
            >
              <ChevronDownIcon />
            </Button>
          </>
        )}
        <Button variant="ghost" size="icon-xs" aria-label={gt`Remove step`} onClick={remove}>
          <Trash2Icon />
        </Button>
      </div>
      <div className="space-y-2 border-t pt-3">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <span className="text-xs text-muted-foreground">{gt`Application`}</span>
          <StationChoice
            label={gt`Application`}
            value={row.app}
            onChange={(app) => change({ app })}
          />
        </div>
        {review && (
          <Input
            value={row.title}
            maxLength={160}
            placeholder={gt`Step title`}
            aria-label={gt`Step title`}
            onChange={(e) => change({ title: e.target.value })}
          />
        )}
        {row.actions.length > 0 && (
          <div
            ref={eventList}
            className="max-h-36 overflow-auto text-xs text-muted-foreground [scrollbar-width:thin]"
          >
            {row.actions.map(({ id: actionId, text: line }, i) => (
              <div
                key={actionId}
                className="group flex items-center gap-1 border-b border-dashed py-1 last:border-none"
              >
                {review ? (
                  <input
                    className="min-w-0 flex-1 bg-transparent px-1 py-1 text-foreground"
                    aria-label={gt`Observed action` + " " + (i + 1)}
                    value={line}
                    maxLength={140}
                    onChange={(e) =>
                      change({
                        actions: row.actions.map((a, j) =>
                          j === i ? { ...a, text: e.target.value } : a,
                        ),
                      })
                    }
                  />
                ) : (
                  <span className="min-w-0 flex-1">{line}</span>
                )}
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Remove action`}
                  onClick={() => change({ actions: row.actions.filter((_, j) => j !== i) })}
                >
                  <XIcon />
                </Button>
              </div>
            ))}
          </div>
        )}
        <SpokenNote
          key={row.key}
          {...place}
          text={row.note}
          limit={2600}
          setText={(note) => change({ note })}
          label={spoken}
          rows={3}
        />
        {review && (
          <>
            <Field
              label={gt`How to check the result`}
              value={row.check}
              onChange={(check) => change({ check })}
            />
            <Field
              label={gt`When to stop and ask you`}
              value={row.stop}
              onChange={(stop) => change({ stop })}
            />
          </>
        )}
        {((manual && !review) || row.before || row.after) && (
          <div className="grid grid-cols-2 gap-2">
            {(["before", "after"] as const).map((which) => {
              const label = which === "before" ? gt`Before` : gt`After`;
              return row[which] ? (
                <div key={which} className="relative">
                  <img
                    className="aspect-[8/5] rounded-lg border"
                    src={"data:image/jpeg;base64," + row[which]}
                    alt={label}
                  />
                  <Button
                    className="absolute end-1 top-1"
                    variant="outline"
                    size="icon-xs"
                    aria-label={gt`Remove screenshot` + " · " + label}
                    onClick={() => change({ [which]: undefined })}
                  >
                    <XIcon />
                  </Button>
                </div>
              ) : manual && !review ? (
                <Button
                  variant="outline"
                  disabled={busy}
                  size="sm"
                  key={which}
                  onClick={() => void shot(which)}
                >
                  <CameraIcon />
                  {label}
                </Button>
              ) : null;
            })}
          </div>
        )}
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {review ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
            <span className="text-xs text-muted-foreground">{gt`Assigned bot`}</span>
            <Choice
              label={gt`Assigned bot`}
              value={bot?.agent.id ?? null}
              options={bots.map((b) => ({ id: b.agent.id, name: b.agent.name }))}
              onChange={(id) => lesson.update({ assignee: id })}
            />
          </div>
          {frames && (
            <Check
              label={gt`Include these screenshots in the shared template`}
              value={keep}
              onChange={attach}
            />
          )}
          {missing >= 0 && (
            <p className="text-xs text-muted-foreground">
              {gt`Add instructions or remove the empty step.`} {missing + 1}
            </p>
          )}
          {!s.name.trim() && (
            <p className="text-xs text-muted-foreground">{gt`Name the process before saving.`}</p>
          )}
          {practice && (
            <p className="rounded-lg bg-muted p-2.5 text-xs leading-relaxed">{gt`Practice saves the draft and sends the reviewed instructions to the selected bot on a fresh desktop. Screenshots stay out of practice. Approve each computer action. Apps share your Linux file permissions.`}</p>
          )}
          <div className="sticky bottom-0 z-[1] -mx-1.5 flex flex-wrap items-center justify-between gap-1.5 border-t bg-background/95 px-1.5 pt-3 pb-2 backdrop-blur-md">
            {manual && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  prepare(false);
                  lesson.update({ phase: "paused" });
                }}
              >{gt`Back`}</Button>
            )}
            {canTry && (
              <Button
                size="sm"
                variant={practice ? "default" : "outline"}
                disabled={busy || !s.name.trim() || missing >= 0}
                onClick={() => (practice ? void save(true) : prepare(true))}
              >
                <PlayIcon />
                {practice ? gt`Start practice` : gt`Practice`}
              </Button>
            )}
            <Button
              size="sm"
              variant={practice ? "outline" : "default"}
              className="grow"
              disabled={busy || !s.name.trim() || missing >= 0}
              onClick={() => void save(false)}
            >
              <FilePenLineIcon />
              {gt`Open draft`}
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="text-xs leading-relaxed text-muted-foreground">{gt`Only control labels and actions are recorded. Add pictures manually. Do not demonstrate passwords.`}</p>
          <Button onClick={() => lesson.update({ phase: "review" })}>
            <CircleStopIcon />
            {gt`Finish and review`}
          </Button>
        </>
      )}
    </section>
  );
}
