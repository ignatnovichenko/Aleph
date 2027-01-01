import { useEffect, useRef, useState } from "react";
import { useGT } from "gt-react";
import { PreparedBrief } from "./PreparedBrief.tsx";
import { useDirectionStatus } from "./useDirectionStatus.ts";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  type DirectionBrief,
  type DirectionTask,
  type LeadDirection,
  type LeadScope,
  type TaskId,
  type TaskPageCursor,
  captureDirectionTask,
} from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Checkbox } from "../../../../apps/web/src/components/ui/checkbox.tsx";
import { DialogFooter, DialogPanel } from "../../../../apps/web/src/components/ui/dialog.tsx";
import { Input } from "../../../../apps/web/src/components/ui/input.tsx";
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";
import { readTasksWebClient } from "../environmentApi.ts";
import {
  readCandidates,
  reviewDirection,
  visibleTask,
  type DirectionSnapshot,
} from "./directionState.ts";
import { BriefDetails, ScopeReview } from "./DirectionBoard.tsx";
import {
  TeamDetails,
  TeamEditor,
  prepareTeam,
  type Specialists,
  type TeamDraft,
} from "./DirectionTeam.tsx";

export type DirectionSeed = Pick<DirectionBrief, "goal" | "outcome" | "askBefore" | "team">;
export type DirectionTarget = string | DirectionSeed;

interface DirectionFormProps {
  readonly environmentId: EnvironmentId;
  readonly scope: LeadScope;
  readonly specialists: Specialists;
  readonly snapshot: DirectionSnapshot;
  readonly original: LeadDirection | null;
  readonly seed?: DirectionSeed | undefined;
  readonly busy: boolean;
  readonly onSave: (brief: DirectionBrief) => Promise<boolean>;
  readonly onBack: () => void;
  readonly onReview: (value: boolean) => void;
  readonly reviewing: boolean;
}

export function DirectionForm(props: DirectionFormProps) {
  const gt = useGT();
  const { original, reviewing, environmentId, snapshot, scope, specialists } = props;
  const statusLabel = useDirectionStatus();
  const proposal = original?.brief.preparation;
  const [resolve, setResolve] = useState(proposal?.resolution ?? "");
  const [tokenBudget, setTokenBudget] = useState(String(original?.brief.tokenBudget ?? ""));
  const [facts, setFacts] = useState(original?.brief.sharedFacts?.join("\n") ?? "");
  const sharedFacts = facts
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean);
  const validFacts = sharedFacts.length <= 24 && sharedFacts.every((s) => s.length <= 600);
  const [urgent, setUrgent] = useState(original?.brief.priority === "urgent");
  const [deadline, setDeadline] = useState(() => {
    const date = new Date(original?.brief.deadline ?? "");
    return Number.isFinite(date.getTime())
      ? new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
      : "";
  });
  const [goal, setGoal] = useState(original?.brief.goal ?? props.seed?.goal ?? "");
  const [outcome, setOutcome] = useState(original?.brief.outcome ?? props.seed?.outcome ?? "");
  const [askBefore, setAskBefore] = useState(
    original?.brief.askBefore ?? props.seed?.askBefore ?? "",
  );
  const [team, setTeam] = useState<TeamDraft | undefined>(original?.brief.team ?? props.seed?.team);
  const [detached, setDetached] = useState<TeamDraft>();
  const prepared = prepareTeam(team, specialists);
  const [tasks, setTasks] = useState<ReadonlyMap<TaskId, DirectionTask>>(snapshot.tasks);
  const [selected, setSelected] = useState(
    () => new Set(original?.brief.tasks.map((item) => item.id)),
  );
  const [query, setQuery] = useState("");
  const [more, setMore] = useState<TaskPageCursor | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [frozen, setFrozen] = useState<DirectionBrief | null>(null);
  const serial = useRef(0);

  const load = async (cursor: TaskPageCursor | null, refresh = false) => {
    const n = ++serial.current;
    setLoading(true);
    setLoadError(false);
    try {
      const client = readTasksWebClient(environmentId);
      const page = await readCandidates(client, scope, cursor);
      const found = new Map(tasks);
      for (const task of page.tasks) if (visibleTask(task, scope)) found.set(task.id, task);
      if (refresh) {
        const ids = [...selected];
        for (const id of ids) found.delete(id);
        for (let index = 0; index < ids.length; index += 500) {
          const latest = await client.tasks.items({
            ids: ids.slice(index, index + 500),
            omitText: true,
          });
          for (const task of latest.tasks) if (visibleTask(task, scope)) found.set(task.id, task);
        }
      }
      if (serial.current !== n) return;
      setTasks(found);
      setMore(page.nextCursor);
      setConflict(false);
    } catch {
      if (serial.current === n) setLoadError(true);
    } finally {
      if (serial.current === n) setLoading(false);
    }
  };

  // Fetch candidates only while the editor is open. Incoming changes never
  // replace rows from under a person's review or overwrite typed instructions.
  useEffect(() => {
    void load(null);
    return () => {
      serial.current++;
    };
  }, []);

  if (reviewing && frozen) {
    const removed = (original?.brief.tasks ?? []).filter(({ id }) => !selected.has(id));
    return (
      <>
        <DialogPanel key="review" className="space-y-4">
          <h3 dir="auto" className="text-sm font-semibold wrap-anywhere">
            {frozen.goal}
          </h3>
          <BriefDetails direction={frozen} />
          <TeamDetails
            team={frozen.team}
            specialists={specialists}
            previous={original?.brief.team}
          />
          <ScopeReview
            snapshot={snapshot}
            environmentId={environmentId}
            canWrite={false}
            onClose={props.onBack}
            preview
            review={reviewDirection(frozen, tasks)}
          />
          {removed.length > 0 ? (
            <div className="space-y-1">
              <p className="text-xs font-medium text-muted-foreground">{gt`No longer included`}</p>
              {removed.map(({ id }) => (
                <p key={id} dir="auto" className="text-sm wrap-anywhere">
                  {tasks.get(id)?.title ?? gt`Unavailable task`}
                </p>
              ))}
            </div>
          ) : null}
          <p className="text-xs leading-relaxed text-muted-foreground">
            {gt`Your lead will see this brief in your next conversation. This does not start tasks, change worker instructions or grant new access.`}
          </p>
          {original?.run ? (
            <p className="text-sm">{gt`No further assignments will start for this version. Stop running tasks separately in Tasks.`}</p>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={props.busy}
            onClick={() => props.onReview(false)}
          >{gt`Back`}</Button>
          <Button
            disabled={props.busy || (!!frozen.team && !prepared)}
            onClick={async () => {
              if (frozen.team && !prepared) return;
              if (!(await props.onSave(frozen))) {
                setConflict(true);
                props.onReview(false);
              }
            }}
          >
            {original?.assigned ? gt`Update brief` : gt`Hand over`}
          </Button>
        </DialogFooter>
      </>
    );
  }

  const show = query.trim().toLocaleLowerCase();
  const visible = [...tasks.values()].filter((item) =>
    item.title.toLocaleLowerCase().includes(show),
  );
  const missing = [...selected].filter((id) => !tasks.has(id));
  const toggle = (id: TaskId, include: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (include) next.add(id);
      else next.delete(id);
      return next;
    });
  const ready =
    goal.trim() &&
    outcome.trim() &&
    askBefore.trim() &&
    (!proposal?.conflicts.length || resolve.trim()) &&
    validFacts &&
    (!deadline || Number.isFinite(Date.parse(deadline))) &&
    (!tokenBudget ||
      (/^[1-9]\d{0,10}$/.test(tokenBudget) && Number(tokenBudget) <= 10_000_000_000)) &&
    (!team || prepared) &&
    (!loading || selected.size === 0) &&
    !conflict &&
    missing.length === 0;
  return (
    <>
      <DialogPanel key="edit" className="space-y-4">
        {proposal ? (
          <dl>
            <PreparedBrief plan={proposal} />
          </dl>
        ) : null}
        {proposal?.conflicts.length ? (
          <label className="block space-y-1.5 text-sm font-medium">
            <span>{gt`Your decision on the conflicting points`}</span>
            <Textarea
              rows={2}
              maxLength={1200}
              value={resolve}
              onChange={(e) => setResolve(e.target.value)}
            />
            <span className="text-xs text-muted-foreground">{gt`The team will receive this decision with the brief.`}</span>
          </label>
        ) : null}
        <label className="block space-y-1.5 text-sm font-medium">
          <span>{gt`Goal`}</span>
          <Input
            maxLength={600}
            value={goal}
            onChange={(event) => setGoal(event.target.value)}
            placeholder={gt`Prepare a proposal for the client`}
          />
        </label>
        <label className="block space-y-1.5 text-sm font-medium">
          <span>{gt`What a good result looks like`}</span>
          <Textarea
            rows={2}
            maxLength={1800}
            value={outcome}
            onChange={(event) => setOutcome(event.target.value)}
            placeholder={gt`One proposal with confirmed prices and delivery dates`}
          />
        </label>
        <label className="block space-y-1.5 text-sm font-medium">
          <span>{gt`Decisions you keep`}</span>
          <Textarea
            rows={2}
            maxLength={1800}
            value={askBefore}
            onChange={(event) => setAskBefore(event.target.value)}
            placeholder={gt`Ask me before changing the price or sending anything to the client`}
          />
        </label>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex-1 space-y-1 text-sm font-medium">
            {gt`Deadline (optional)`}
            <Input
              type="datetime-local"
              value={deadline}
              onChange={(event) => setDeadline(event.target.value)}
            />
          </label>
          <label className="flex items-center gap-2 py-2 text-sm">
            <input
              type="checkbox"
              className="accent-foreground"
              checked={urgent}
              onChange={(e) => setUrgent(e.target.checked)}
            />
            {gt`Urgent`}
          </label>
        </div>
        <details className="space-y-2 text-sm">
          <summary className="cursor-pointer font-medium">
            {gt`Check spending between stages`}
            {tokenBudget && " · " + Number(tokenBudget).toLocaleString()}
          </summary>
          <label className="block space-y-1">
            {gt`Pause further stages after this many tokens`}
            <Input
              type="number"
              min={1}
              max={10000000000}
              step={1}
              value={tokenBudget}
              onChange={(event) => setTokenBudget(event.target.value)}
              placeholder={gt`No checkpoint`}
            />
          </label>
          <p className="text-muted-foreground text-xs">{gt`Each group starts together. Already started work and manual follow-ups can exceed this number. If counts are unavailable, the next stage waits for you.`}</p>
        </details>
        <details
          className="space-y-2 text-sm"
          open={original?.brief.sharedFacts ? true : undefined}
        >
          <summary className="cursor-pointer font-medium">
            {gt`Questions your lead can resolve`}
            {!!sharedFacts.length && " · " + sharedFacts.length}
          </summary>
          <p className="text-xs text-muted-foreground">{gt`Optional. Add facts the lead can share with anyone on this team, one per line. Leave out passwords and private material.`}</p>
          <Textarea
            rows={3}
            value={facts}
            onChange={(event) => setFacts(event.target.value)}
            placeholder={gt`Our fiscal year starts in April.\nAll prices in the catalog exclude tax.`}
          />
          {!validFacts && (
            <p role="alert">{gt`Use up to 24 lines, at most 600 characters each.`}</p>
          )}
          <p className="text-xs text-muted-foreground">{gt`For a factual question your lead can select one of these lines and resume the specialist once. This can use additional tokens. New decisions and permissions still come to you.`}</p>
        </details>
        <TeamEditor
          team={team}
          specialists={specialists}
          directions={snapshot.directions}
          original={original}
          onChange={setTeam}
          onDetach={() => {
            setDetached(team);
            setTeam(undefined);
          }}
          restore={detached ? () => setTeam(detached) : undefined}
        />
        <section className="space-y-2">
          <p className="text-sm font-medium">
            {gt`Link existing tasks (optional)`} · {selected.size}
          </p>
          {tasks.size > 6 || more || query ? (
            <Input
              value={query}
              aria-label={gt`Filter loaded tasks`}
              placeholder={gt`Filter loaded tasks`}
              onChange={(event) => setQuery(event.target.value)}
            />
          ) : null}
          {missing.map((id) => (
            <label key={id} className="flex items-center gap-2 text-sm text-destructive">
              <Checkbox checked onCheckedChange={() => toggle(id, false)} />
              {gt`Remove this unavailable task before continuing`}
            </label>
          ))}
          {!loading && !loadError && tasks.size === 0 ? (
            <p className="text-xs text-muted-foreground">{gt`No tasks to link in this project yet.`}</p>
          ) : null}
          <div className="max-h-52 overflow-auto">
            {visible.map((item) => (
              <label
                key={item.id}
                className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1.5 text-sm hover:bg-muted"
              >
                <Checkbox
                  checked={selected.has(item.id)}
                  disabled={loading}
                  onCheckedChange={(checked) => toggle(item.id, checked === true)}
                />
                <span className="min-w-0 flex-1 wrap-anywhere" dir="auto">
                  {item.title}
                </span>
                <span dir="auto" className="max-w-1/3 truncate text-xs text-muted-foreground">
                  {statusLabel(item.status)}
                </span>
              </label>
            ))}
          </div>
          {!loading && query && visible.length === 0 ? (
            <p className="text-xs text-muted-foreground">{gt`No matches in loaded tasks`}</p>
          ) : null}
          {loading ? <span className="text-xs text-muted-foreground">{gt`Loading…`}</span> : null}
          {more && !loadError ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={loading}
              onClick={() => void load(more)}
            >{gt`Load more`}</Button>
          ) : null}
          {loadError || conflict ? (
            <div role="alert" className="space-y-2 text-sm">
              <p>
                {conflict
                  ? gt`Review the latest work before confirming. If someone edited this brief, reopen it to see their changes.`
                  : gt`Could not load tasks.`}
              </p>
              <Button
                variant="outline"
                size="sm"
                disabled={loading}
                onClick={() => void load(more, true)}
              >{gt`Refresh tasks`}</Button>
            </div>
          ) : null}
        </section>
      </DialogPanel>
      <DialogFooter>
        <Button variant="outline" onClick={props.onBack}>{gt`Cancel`}</Button>
        <Button
          disabled={!ready}
          onClick={() => {
            if (!ready) return;
            const members = new Set(prepared?.members.map((m) => m.agentId));
            const revised = proposal?.assignments.flatMap((a) => {
              const role = prepared?.members.find((m) => m.agentId === a.agentId)?.role;
              if (!role) return [];
              const after =
                a.agentId === prepared?.leadId
                  ? []
                  : a.after.filter((id) => members.has(id) && id !== prepared?.leadId);
              return [
                {
                  ...a,
                  role,
                  instruction: a.role === role ? a.instruction : role,
                  after,
                  review: a.review && !!after.length,
                  sourceIds: a.sourceIds.filter((id) => selected.has(id)),
                },
              ];
            });
            setFrozen({
              ...(deadline ? { deadline: new Date(deadline).toISOString() } : {}),
              priority: urgent ? "urgent" : "normal",
              ...(sharedFacts.length ? { sharedFacts } : {}),
              ...(tokenBudget ? { tokenBudget: Number(tokenBudget) } : {}),
              ...(proposal
                ? {
                    preparation: {
                      ...proposal,
                      assignments: revised ?? [],
                      ...(resolve.trim() ? { resolution: resolve.trim() } : {}),
                    },
                  }
                : {}),
              goal: goal.trim(),
              outcome: outcome.trim(),
              askBefore: askBefore.trim(),
              ...(prepared ? { team: prepared } : {}),
              tasks: [...selected].map((id) => captureDirectionTask(tasks.get(id)!)),
            });
            props.onReview(true);
          }}
        >{gt`Review handover`}</Button>
      </DialogFooter>
    </>
  );
}
