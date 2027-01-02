import { PreparedBrief, Deadline } from "./PreparedBrief.tsx";
import { useGT } from "gt-react";
import { useDirectionStatus } from "./useDirectionStatus.ts";
import {
  ArrowUpRightIcon,
  ChevronRightIcon,
  ClipboardCheckIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  PauseCircleIcon,
} from "lucide-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { LeadDirection } from "@t3tools/tasks-contracts/v1";
import { readTasksWebAccess, readTasksWebClient } from "../environmentApi.ts";
import { CorrectRuns } from "../ui/CorrectRuns.tsx";
import { useOpenTask } from "../ui/openTask.ts";
import type { DirectionSnapshot, sortedDirections, Review } from "./directionState.ts";

function Summary({ review }: { readonly review: Review }) {
  const gt = useGT();
  return (
    <span
      className="flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums text-muted-foreground"
      role="status"
    >
      {review.needsDecision > 0 ? (
        <span className="font-medium text-foreground">
          {gt`Needs you`} · {review.needsDecision}
        </span>
      ) : null}
      {review.blocked > 0 ? (
        <span className="text-destructive">
          {gt`Needs attention`} · {review.blocked}
        </span>
      ) : null}
      {review.reviews ? (
        <span>
          {gt`Review results`} · {review.reviews}
        </span>
      ) : null}
      {review.rows.length > 0 ? (
        <span>
          {gt`Closed tasks`} · {review.closed}/{review.rows.length}
        </span>
      ) : (
        <span>{gt`No linked tasks`}</span>
      )}
      {review.changed > 0 ? (
        <span>
          {gt`Changed since handover`} · {review.changed}
        </span>
      ) : null}
    </span>
  );
}

export function DirectionList({
  directions,
  onPick,
}: {
  readonly directions: ReturnType<typeof sortedDirections>;
  readonly onPick: (direction: LeadDirection) => void;
}) {
  const gt = useGT();
  if (directions.length === 0)
    return (
      <p className="py-2 text-sm text-muted-foreground">
        {gt`Set a goal and decide what needs your approval. You can choose a team, link existing tasks or do both.`}
      </p>
    );
  return (
    <div className="-mx-2 divide-y divide-border/60">
      {directions.map(({ direction, review, run }) => (
        <button
          type="button"
          className="flex w-full items-center gap-3 rounded-lg px-2 py-3 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
          key={direction.id}
          onClick={() => onPick(direction)}
        >
          <span className="min-w-0 flex-1 space-y-1">
            <span className="flex items-center gap-2">
              <span className="line-clamp-2 min-w-0 text-sm wrap-anywhere font-medium" dir="auto">
                {direction.brief.goal}
              </span>
              {!direction.assigned ? (
                <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                  {direction.proposed ? gt`Lead’s proposal` : gt`With you`}
                </span>
              ) : null}
            </span>
            <Deadline
              urgent={direction.brief.priority === "urgent"}
              deadline={direction.brief.deadline}
              closed={!direction.inputHold && !!run && run.done === run.rows.length}
            />
            {direction.brief.team ? (
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <bdi className="min-w-0 truncate" dir="auto">
                  {direction.brief.team.name}
                </bdi>
                <span>· {direction.brief.team.members.length}</span>
                {run ? (
                  <>
                    {direction.inputHold ? (
                      <span className="text-amber-700 dark:text-amber-300">{gt`Sources changed`}</span>
                    ) : run.stale ? (
                      <span className="text-destructive">{gt`Handover stopped`}</span>
                    ) : (
                      <span>
                        {gt`Completed handoffs`} · {run.prepared}/{run.rows.length}
                      </span>
                    )}
                    {run.decisions ? (
                      <span className="font-medium text-foreground">
                        {gt`Needs you`} · {run.decisions}
                      </span>
                    ) : null}
                    {run.issues ? (
                      <span className="text-destructive">
                        {gt`Needs attention`} · {run.issues}
                      </span>
                    ) : null}
                    {run.reviews ? (
                      <span>
                        {gt`Review results`} · {run.reviews}
                      </span>
                    ) : null}
                  </>
                ) : null}
              </span>
            ) : null}
            {review.rows.length || !direction.brief.team ? <Summary review={review} /> : null}
          </span>
          <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        </button>
      ))}
    </div>
  );
}

const stateIcon = {
  decision: CircleAlertIcon,
  review: ClipboardCheckIcon,
  issue: PauseCircleIcon,
  missing: CircleAlertIcon,
  work: CircleDashedIcon,
  closed: CircleCheckIcon,
};

export function ScopeReview({
  review,
  environmentId,
  snapshot,
  onClose,
  preview,
  canWrite,
}: {
  readonly review: Review;
  readonly environmentId: EnvironmentId;
  readonly snapshot: DirectionSnapshot;
  readonly onClose: () => void;
  readonly preview: boolean;
  readonly canWrite: boolean;
}) {
  const gt = useGT();
  const { open } = useOpenTask();
  const statusLabel = useDirectionStatus();
  if (!review.rows.length) return null;
  const tasks = review.rows.flatMap(({ task }) =>
    task ? [{ ...task, environmentId, projectName: null }] : [],
  );
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <Summary review={review} />
        {!preview && canWrite ? (
          <CorrectRuns
            tasks={tasks}
            agents={snapshot.agents}
            labelled
            getClient={(id) => (id === environmentId ? readTasksWebClient(id) : null)}
            canMutateEnvironment={(id) =>
              id === environmentId && readTasksWebAccess(id).canMutateTasks
            }
          />
        ) : null}
      </div>
      {review.rows.length ? (
        <ul className="divide-y divide-border/60 border-y border-border/60">
          {review.rows.map(({ task, status, changed, reference }) => {
            const Icon = stateIcon[status];
            const meaning =
              status === "decision"
                ? gt`Needs you`
                : status === "review"
                  ? gt`Review result`
                  : status === "issue"
                    ? gt`Needs attention`
                    : status === "closed"
                      ? gt`Closed`
                      : gt`Open`;
            if (!task)
              return (
                <li
                  className="flex items-center gap-2 py-2 text-sm text-muted-foreground"
                  key={reference.id}
                >
                  <Icon aria-hidden className="size-4" />
                  {gt`Task moved, archived or no longer available`}
                </li>
              );
            return (
              <li key={reference.id}>
                <button
                  type="button"
                  disabled={preview}
                  onClick={() => {
                    onClose();
                    open(environmentId, task.id);
                  }}
                  className="group flex w-full items-center gap-2 py-2 text-left text-sm enabled:hover:text-primary disabled:opacity-100"
                >
                  <Icon
                    aria-hidden
                    className={
                      status === "issue"
                        ? "size-4 shrink-0 text-destructive"
                        : "size-4 shrink-0 text-muted-foreground"
                    }
                  />
                  <span className="sr-only">{meaning}</span>
                  <span className="min-w-0 flex-1 wrap-anywhere" dir="auto">
                    {task.title}
                  </span>
                  {changed ? (
                    <span className="text-2xs text-muted-foreground">{gt`Changed`}</span>
                  ) : null}
                  <span dir="auto" className="max-w-1/3 truncate text-xs text-muted-foreground">
                    {statusLabel(task.status)}
                  </span>
                  {!preview ? (
                    <ArrowUpRightIcon
                      aria-hidden
                      className="size-3.5 shrink-0 opacity-60 group-hover:opacity-100"
                    />
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

export function BriefDetails({ direction }: { readonly direction: LeadDirection["brief"] }) {
  const gt = useGT();
  return (
    <dl className="space-y-3 break-words text-sm">
      {direction.preparation ? <PreparedBrief plan={direction.preparation} /> : null}
      <Deadline urgent={direction.priority === "urgent"} deadline={direction.deadline} />
      <div>
        <dt className="mb-1 text-xs text-muted-foreground">{gt`What a good result looks like`}</dt>
        <dd className="whitespace-pre-wrap wrap-anywhere" dir="auto">
          {direction.outcome}
        </dd>
      </div>
      <div>
        <dt className="mb-1 text-xs text-muted-foreground">{gt`Decisions you keep`}</dt>
        <dd className="whitespace-pre-wrap wrap-anywhere" dir="auto">
          {direction.askBefore}
        </dd>
      </div>
    </dl>
  );
}
