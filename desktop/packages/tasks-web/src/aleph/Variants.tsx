import { useState, useRef, useEffect, useMemo } from "react";
import { compareDrafts, reviewOrder } from "@t3tools/client-runtime/draft-review";
import { useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckIcon,
  CombineIcon,
  CopyIcon,
  TrophyIcon,
  EyeOffIcon,
  EyeIcon,
  DiffIcon,
  Columns2Icon,
  CircleCheckIcon,
} from "lucide-react";
import {
  type Bot,
  canRunWorkspaceStage,
  type StaffSnapshot,
  type StaffItem,
  type StaffAction,
} from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  Dialog,
  DialogHeader,
  DialogDescription,
  DialogTitle,
  DialogPopup,
  DialogPanel,
  DialogFooter,
} from "../../../../apps/web/src/components/ui/dialog.tsx";
import { randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";
import { useOpenTask } from "../ui/openTask.ts";
import { BotAvatar } from "../bots/botData.tsx";
import { Check } from "../workspaces/Fields.tsx";
import { workerRef, SpokenNote, type Place } from "./Station.tsx";
import type { Row } from "./workCenterModel.ts";

type Props = Place & {
  bots: readonly Bot[];
  lead: Bot | undefined;
  row: Row | undefined;
  refresh: () => void;
  close: () => void;
};
type Change = StaffAction["change"];
function item(entry: StaffItem) {
  return { taskId: entry.taskId, revision: entry.revision };
}
function ready(entry: StaffItem) {
  return entry.status === "complete" && !!entry.output.trim();
}
function reviewSeed(key: string) {
  const seed = randomUUID();
  try {
    const before = sessionStorage.getItem(key);
    if (before) return before;
    sessionStorage.setItem(key, seed);
  } catch {
    /* an in-memory shuffle still works in private windows */
  }
  return seed;
}
export default function Variants({
  bots,
  lead,
  row,
  refresh,
  close,
  environmentId,
  projectId,
}: Props) {
  const gt = useGT();
  const tasks = useOpenTask();
  const access = useTasksWebAccess(environmentId);
  const canEdit = access.canMutateAgents && access.canMutateTasks;
  const [key] = useState(() => row?.variants?.key ?? "variants-" + randomUUID());
  const [group, run] = useState(!!row?.variants);
  const [goal, describe] = useState(() => row?.title.slice(0, 4000) ?? "");
  const [seed] = useState(() =>
    reviewSeed(JSON.stringify(["aleph-review", environmentId, projectId, key])),
  );
  const [anonymous, hide] = useState(true);
  const [diff, highlight] = useState(false);
  const [pair, pairUp] = useState<readonly string[]>([]);
  const [picked, pick] = useState<string[]>([]);
  const [data, set] = useState<StaffSnapshot & { version: string }>();
  const [note, write] = useState("");
  const [merging, combine] = useState(false);
  const [inputs, include] = useState<string[]>([]);
  const [copied, mark] = useState("");
  const [loading, busy] = useState(false);
  const [offline, fail] = useState(false);
  const [error, warn] = useState("");
  const [revision, reload] = useState(0);
  const ref = useRef(false);
  const people = bots.filter((b) => canRunWorkspaceStage(b.agent, projectId));
  const selected = people.filter((b) => picked.includes(b.agent.id));
  const place = { environmentId, projectId };
  const current = data?.comparisons?.find((g) => g.key === key);
  const blind = anonymous && !current?.winner;
  const ordered = (data?.items ?? [])
    .filter((i) => i.group === key && i.status !== "replaced")
    .toReversed();
  // A later combined answer must not renumber the drafts already reviewed.
  const entries = [
    ...reviewOrder(
      ordered.filter((i) => i.taskId !== current?.merged),
      seed,
    ),
    ...ordered.filter((i) => i.taskId === current?.merged),
  ];
  const answers = entries.filter(ready);
  const caption = (entry: StaffItem) => gt`Variant` + " " + (entries.indexOf(entry) + 1);
  const left = answers.find((e) => e.taskId === pair[0]) ?? answers[0];
  const right =
    answers.find((e) => e.taskId === pair[1] && e !== left) ?? answers.find((e) => e !== left);
  const compare = diff && !merging && left && right ? [left, right] : null;
  const a = compare?.[0]?.output,
    b = compare?.[1]?.output;
  const spans = useMemo(() => (a && b ? compareDrafts(a, b) : null), [a, b]);
  const shown = compare ?? entries;
  const contributing = answers.filter((e) => inputs.includes(e.taskId));
  const states = {
    queued: gt`Queued`,
    active: gt`In progress`,
    held: gt`Needs you`,
    stopping: gt`Stopping`,
    complete: gt`Ready`,
    closed: gt`Stopped`,
    replaced: gt`Reassigned`,
  };
  const version = JSON.stringify([key, row?.stamp, row?.variants?.revision, revision]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follow this comparison alone. Stop polling completed work.
  useEffect(() => {
    if (!group) return;
    let live = true,
      timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      let done = false;
      try {
        if (!document.hidden) {
          const snapshot = await readTasksWebClient(environmentId).bots.staff({
            projectId,
            comparison: key,
          });
          if (!snapshot.comparisons?.some((s) => s.key === key)) throw new Error();
          if (live) {
            set({ ...snapshot, version });
            fail(false);
          }
          done =
            snapshot.items.length > 0 &&
            snapshot.items.every(
              (i) => i.status === "complete" || i.status === "closed" || i.status === "replaced",
            );
        }
      } catch {
        if (live) fail(true);
      }
      if (live && !done) timer = setTimeout(() => void load(), document.hidden ? 10000 : 2900);
    };
    void load();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [environmentId, projectId, group, key, version]);

  const send = async (change: Change) => {
    if (!canEdit || ref.current) return;
    ref.current = true;
    busy(true);
    warn("");
    try {
      await readTasksWebClient(environmentId).bots.changeStaff({ projectId, change });
      run(true);
      combine(false);
      include([]);
      if (change.kind === "combineVariants") highlight(false);
      refresh();
      reload((n) => n + 1);
    } catch {
      warn(gt`Could not confirm the change. Check the agents and the current results.`);
      reload((n) => n + 1);
    } finally {
      busy(false);
      ref.current = false;
    }
  };
  const start = () =>
    void send({ kind: "variants", key, workers: selected.map(workerRef), goal: goal.trim() });
  const merge = () => {
    if (!lead?.lead || !current || contributing.length < 2) return;
    void send({
      kind: "combineVariants",
      key,
      expected: current.revision,
      lead: workerRef(lead),
      leadRevision: lead.lead.revision,
      inputs: contributing.map(item),
      note: note.trim(),
    });
  };
  const max = JSON.stringify(contributing.map((i) => i.output)).length + note.length > 63500;
  const eligible = lead && people.some((b) => b.agent.id === lead.agent.id);
  const locked = offline || loading || !canEdit || data?.version !== version;
  const copy = async (i: StaffItem) => {
    try {
      await navigator.clipboard.writeText(i.output);
      mark(i.taskId);
    } catch {
      warn(gt`Copy failed`);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !loading) close();
      }}
    >
      <DialogPopup
        className={
          group ? "w-[min(94vw,1280px)] max-w-[1280px]" : "w-[min(94vw,600px)] max-w-[600px]"
        }
      >
        <DialogHeader className="pe-12">
          <DialogTitle className="flex items-center gap-2">
            <Columns2Icon className="size-4" />
            {group ? gt`Compare results` : gt`Get several variants`}
          </DialogTitle>
          <DialogDescription className="line-clamp-3">
            {group
              ? (entries[0]?.goal ?? row?.title ?? goal)
              : gt`Each agent gets the brief below in a separate chat. Review their drafts side by side.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {!group ? (
            <div className="space-y-4">
              <SpokenNote
                {...place}
                label={gt`What should the agents prepare?`}
                text={goal}
                setText={describe}
                rows={4}
              />
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{gt`Choose at least two agents`}</span>
                <span>
                  {selected.length} / {people.length}
                </span>
              </div>
              <div className="grid gap-1 sm:grid-cols-2">
                {people.map((b) => {
                  const id = b.agent.id,
                    checked = picked.includes(id);
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={checked}
                      disabled={loading || (!checked && selected.length >= 48)}
                      onClick={() =>
                        pick(checked ? picked.filter((k) => k !== id) : [...picked, id])
                      }
                      className={
                        "flex items-center gap-2 rounded-lg px-2.5 py-2 text-start hover:bg-muted " +
                        (checked ? "bg-primary/5 ring-1 ring-inset ring-primary/40" : "")
                      }
                    >
                      <BotAvatar id={id} appearance={b.appearance} size={24} state="idle" />
                      <span className="min-w-0 flex-1 truncate text-sm">{b.agent.name}</span>
                      {checked && <CheckIcon className="size-4 text-primary" />}
                    </button>
                  );
                })}
              </div>
              <Check
                label={gt`Hide the authors until I choose a draft`}
                value={anonymous}
                onChange={hide}
              />
              <p className="text-xs leading-relaxed text-muted-foreground">
                {people.length < 2
                  ? gt`Add two local agents to this project first.`
                  : gt`Only this brief is copied. Each run uses its own model allowance. The original task stays unchanged.`}
              </p>
            </div>
          ) : !current ? (
            <p className="py-6 text-sm">{!offline && gt`Loading…`}</p>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span className="me-auto">
                  {gt`Drafts ready`} · {answers.length}/{entries.length}
                </span>
                {current.winner && (
                  <span className="inline-flex items-center gap-1 font-medium text-primary">
                    <TrophyIcon className="size-3.5" />
                    {gt`Choice saved`}
                  </span>
                )}
                {!current.winner && !merging && (
                  <Button
                    variant={blind ? "secondary" : "ghost"}
                    size="sm"
                    onClick={() => hide(!blind)}
                    aria-pressed={blind}
                  >
                    {blind ? <EyeOffIcon /> : <EyeIcon />}
                    {blind ? gt`Reveal authors` : gt`Hide authors`}
                  </Button>
                )}
                {!merging && (
                  <Button
                    size="sm"
                    variant={compare ? "secondary" : "outline"}
                    aria-pressed={!!compare}
                    disabled={answers.length < 2}
                    onClick={() => {
                      if (!compare && left && right) pairUp([left.taskId, right.taskId]);
                      highlight(!compare);
                    }}
                  >
                    <DiffIcon />
                    {compare ? gt`All drafts` : gt`Highlight differences`}
                  </Button>
                )}
              </div>
              {blind && (
                <p className="text-xs text-muted-foreground">{gt`Names are hidden here. A draft can still mention its author.`}</p>
              )}
              {compare && spans && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {compare.map((entry, side) => (
                    <label className="inline-flex items-center gap-2" key={entry.taskId}>
                      {side === 1 && <span className="text-muted-foreground">↔</span>}
                      <select
                        className="h-7 max-w-[190px] rounded-md border bg-background px-2 text-xs"
                        aria-label={side ? gt`Second draft` : gt`First draft`}
                        value={entry.taskId}
                        onChange={(event) => {
                          const id = event.target.value;
                          const other = compare[1 - side]!.taskId;
                          const opposite = id === other ? entry.taskId : other;
                          pairUp(side ? [opposite, id] : [id, opposite]);
                        }}
                      >
                        {answers.map((e) => (
                          <option key={e.taskId} value={e.taskId}>
                            {caption(e)}
                            {!blind &&
                              " · " +
                                (bots.find((bot) => bot.agent.id === e.worker.id)?.agent.name ??
                                  e.title)}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                  <span className="ms-auto text-muted-foreground" role="status">
                    {!spans.changes
                      ? gt`The texts are identical`
                      : spans.grouped
                        ? gt`Large differences are highlighted in blocks`
                        : gt`Changed passages` + " · " + spans.changes}
                  </span>
                </div>
              )}
              <div className="flex snap-x gap-3 overflow-x-auto px-0.5 pb-3 pt-1">
                {shown.map((i, n) => {
                  const winner = i.taskId === current.winner,
                    merged = current.merged === i.taskId;
                  const bot = bots.find((b) => b.agent.id === i.worker.id);
                  const included = inputs.includes(i.taskId);
                  return (
                    <article
                      key={i.taskId}
                      className={
                        "flex max-h-[50dvh] min-h-52 min-w-[min(76vw,310px)] flex-1 snap-start flex-col rounded-xl border " +
                        (winner ? "border-primary/60 ring-1 ring-primary/40" : "")
                      }
                    >
                      <div className="flex items-center gap-2 border-b px-3 py-3">
                        {!blind && bot && (
                          <BotAvatar
                            id={bot.agent.id}
                            appearance={bot.appearance}
                            size={24}
                            state={i.status === "active" ? "working" : "idle"}
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">
                            {blind ? caption(i) : (bot?.agent.name ?? i.title)}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {!blind && (merged ? gt`Combined draft` : caption(i)) + " · "}
                            {states[i.status]}
                          </p>
                        </div>
                        {!blind && (
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            title={gt`Open task`}
                            aria-label={gt`Open task`}
                            onClick={() => {
                              close();
                              tasks.open(environmentId, i.taskId);
                            }}
                          >
                            <ArrowUpRightIcon />
                          </Button>
                        )}
                      </div>
                      <div
                        dir="auto"
                        className="min-h-24 flex-1 overflow-y-auto whitespace-pre-wrap p-3 text-sm leading-relaxed wrap-anywhere"
                      >
                        {spans
                          ? (n ? spans.right : spans.left).map((part) =>
                              part.changed ? (
                                <mark
                                  key={part.offset}
                                  className={
                                    "rounded-[3px] text-inherit " +
                                    "bg-sky-500/15 underline decoration-sky-500/55 underline-offset-2"
                                  }
                                >
                                  {part.value}
                                </mark>
                              ) : (
                                part.value
                              ),
                            )
                          : i.status === "held" && i.reason === "failed"
                            ? blind
                              ? gt`Draft unavailable`
                              : gt`No finished draft. Open the task to see what happened.`
                            : blind && !ready(i)
                              ? i.status === "held" || i.status === "closed"
                                ? gt`No finished draft. Reveal authors to open the task.`
                                : gt`The response will appear here when the agent finishes.`
                              : i.output || i.plan || gt`Draft unavailable`}
                      </div>
                      {ready(i) && (
                        <div className="flex items-center justify-between gap-1 border-t p-2.5">
                          {merging ? (
                            <Check
                              label={gt`Include in combined draft`}
                              value={included}
                              onChange={(v) =>
                                include(
                                  v ? [...inputs, i.taskId] : inputs.filter((k) => k !== i.taskId),
                                )
                              }
                            />
                          ) : (
                            <Button
                              size="sm"
                              variant={winner ? "secondary" : "outline"}
                              disabled={locked}
                              onClick={() =>
                                void send({
                                  kind: "chooseVariant",
                                  key,
                                  expected: current.revision,
                                  choice: winner ? null : item(i),
                                })
                              }
                            >
                              {winner ? <CircleCheckIcon /> : <TrophyIcon />}
                              {winner ? gt`Undo choice` : gt`Choose this draft`}
                            </Button>
                          )}
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            title={gt`Copy`}
                            aria-label={gt`Copy`}
                            onClick={() => void copy(i)}
                          >
                            {copied === i.taskId ? <CheckIcon /> : <CopyIcon />}
                          </Button>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
              {merging && (
                <div className="space-y-2">
                  <p className="text-[13px] text-muted-foreground">
                    {lead?.agent.name} ·{" "}
                    {gt`Only the checked answers and your instructions will be shared with the lead.`}
                  </p>
                  <SpokenNote
                    {...place}
                    label={gt`What should the final answer keep from each draft?`}
                    text={note}
                    setText={write}
                  />
                  {max && (
                    <p
                      role="alert"
                      className="text-sm text-destructive"
                    >{gt`Select fewer answers.`}</p>
                  )}
                </div>
              )}
              {!merging && !eligible && !current.merged && (
                <p className="text-xs text-muted-foreground">{gt`Assign a local lead to combine answers.`}</p>
              )}
            </div>
          )}
          {(error || offline) && (
            <p role="alert" className="py-2 text-sm text-destructive">
              {error || gt`Could not refresh results. Retrying…`}
            </p>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button
            size="sm"
            variant="ghost"
            disabled={loading}
            onClick={() => (merging ? combine(false) : close())}
          >
            {!group || merging ? gt`Cancel` : gt`Close`}
          </Button>
          {!group ? (
            <Button
              size="sm"
              disabled={!canEdit || loading || !goal.trim() || selected.length < 2}
              onClick={start}
            >
              {gt`Start independently`} · {selected.length}
            </Button>
          ) : (
            current &&
            !current.merged &&
            eligible &&
            (merging ? (
              <Button size="sm" disabled={locked || max || contributing.length < 2} onClick={merge}>
                <CombineIcon />
                {gt`Send to lead`} · {contributing.length}
              </Button>
            ) : (
              <Button
                size="sm"
                disabled={locked || answers.length < 2}
                onClick={() => {
                  include((compare ?? answers).map((i) => i.taskId));
                  combine(true);
                }}
              >
                <CombineIcon />
                {gt`Combine drafts`}
              </Button>
            ))
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
