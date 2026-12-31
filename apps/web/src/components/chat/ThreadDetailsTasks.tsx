import {
  PLAN_PHASE,
  PLAN_STEP,
  planStepState,
  type AgentPlanView,
} from "@t3tools/client-runtime/state/thread-execution";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import {
  CheckIcon,
  ChevronDownIcon,
  CircleDotIcon,
  CircleIcon,
  ClockIcon,
  PauseCircleIcon,
} from "lucide-react";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useFormattingLocale } from "~/i18n/I18nProvider";
import { textDirection } from "~/textDirection";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { ThreadDetailsSection } from "./ThreadDetailsSection";

const STEP_ICON = {
  completed: CheckIcon,
  running: CircleDotIcon,
  pending: CircleIcon,
  waiting: ClockIcon,
  last: PauseCircleIcon,
};

export function PlanCount({ view }: { readonly view: AgentPlanView }) {
  const gt = useGT();
  const total = view.plan.steps.length;
  return (
    <span
      className={cn(
        "shrink-0 text-2xs font-medium tabular-nums",
        view.done === total ? "text-success-foreground" : "text-muted-foreground",
      )}
    >
      <span className="sr-only">{gt`Steps marked done`} </span>
      <span>
        {view.done}/{total}
      </span>
    </span>
  );
}

export function PlanSummary({ view }: { readonly view: AgentPlanView }) {
  const m = useMessages();
  const text = view.focus?.text ?? view.plan.details?.goal;
  return (
    <>
      <span
        className={cn(
          "max-w-40 truncate",
          view.phase === "failed" ? "text-destructive-foreground" : "text-muted-foreground",
        )}
      >
        {m(PLAN_PHASE[view.phase])}
      </span>
      {text ? (
        <span
          className="min-w-0 flex-1 truncate text-start text-foreground/90"
          dir={textDirection(text)}
        >
          {text}
        </span>
      ) : null}
      {view.active > 1 ? <span className="shrink-0 tabular-nums">+{view.active - 1}</span> : null}
    </>
  );
}

/** One read-only presentation for the conversation and the details card. */
export function PlanDetails({ view }: { readonly view: AgentPlanView }) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const { details, steps } = view.plan;
  const updated = details?.updatedAt ? Date.parse(details.updatedAt) : NaN;
  return (
    <div className="space-y-2 text-xs">
      {details?.author || details?.revision || Number.isFinite(updated) ? (
        <div className="flex flex-wrap items-center gap-x-2 px-2.5 text-2xs wrap-anywhere text-muted-foreground">
          {details?.author ? <bdi>{details.author}</bdi> : null}
          {details?.revision ? (
            <span>
              {gt`Version`} {details.revision}
            </span>
          ) : null}
          {Number.isFinite(updated) ? (
            <time dateTime={details?.updatedAt}>
              {new Date(updated).toLocaleString(locale, {
                month: "short",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </time>
          ) : null}
        </div>
      ) : null}
      {details?.goal ? (
        <p dir={textDirection(details.goal)} className="px-2.5 font-medium wrap-anywhere">
          {details.goal}
        </p>
      ) : null}
      <div
        className="mx-2.5 space-y-1 rounded-md bg-muted/60 px-2 py-1.5 wrap-anywhere"
        aria-live="polite"
        aria-atomic
      >
        <div className="text-muted-foreground">
          {m(PLAN_PHASE[view.phase])}
          {view.active > 1 ? <span className="ms-1.5 tabular-nums">{view.active}</span> : null}
        </div>
        {steps.length > 6 && view.focus ? (
          <p dir={textDirection(view.focus.text)}>{view.focus.text}</p>
        ) : null}
        {view.next && steps.length > 6 ? (
          <p className="text-muted-foreground">
            {gt`Up next`} · <bdi>{view.next.text}</bdi>
          </p>
        ) : null}
      </div>
      {view.notes.length ? (
        <details
          className="group/changes px-2.5 text-muted-foreground"
          open={steps.length <= 6 || undefined}
        >
          <summary className="flex cursor-pointer items-center gap-1">
            <ChevronDownIcon
              aria-hidden
              className="size-3 shrink-0 -rotate-90 group-open/changes:rotate-0"
            />
            <span className="shrink-0 font-medium">{gt`Plan updates`}</span>
            <span className="truncate group-open/changes:hidden">
              {details?.lastChange ?? m(view.notes[0]!.label)}
            </span>
          </summary>
          <dl className="space-y-2 pt-2 wrap-anywhere">
            {view.notes.map(({ label, lines }) => (
              <div key={m(label)}>
                <dt className="mb-0.5 font-medium text-foreground/90">{m(label)}</dt>
                {lines.map((text, index) => (
                  <dd key={index} dir={textDirection(text)}>
                    {text}
                  </dd>
                ))}
              </div>
            ))}
          </dl>
        </details>
      ) : null}
      <ol data-thread-details-task-list className="relative flex flex-col">
        {steps.map((step, index) => {
          const status = planStepState(view, step);
          const Icon = STEP_ICON[status];
          return (
            <li
              key={step.id + ":" + index}
              className="flex min-w-0 items-start gap-2 px-2.5 py-1"
              aria-current={status === "running" && view.focus === step ? "step" : undefined}
            >
              <span
                aria-hidden
                className={cn(
                  "flex h-4 shrink-0 items-center [&>svg]:size-3.5",
                  status === "completed"
                    ? "text-success"
                    : status === "running"
                      ? "text-primary"
                      : status === "pending"
                        ? "text-muted-foreground/45"
                        : "text-muted-foreground",
                )}
              >
                <Icon />
              </span>
              <span
                className={cn(
                  "min-w-0 flex-1 wrap-anywhere whitespace-pre-wrap",
                  status === "completed"
                    ? "text-muted-foreground/80"
                    : status === "running"
                      ? "font-medium text-foreground"
                      : "text-foreground/85",
                )}
              >
                <span className="sr-only">{m(PLAN_STEP[status])}: </span>
                <bdi>{step.text}</bdi>
                {step.waitingReason && status !== "completed" ? (
                  <span
                    className="mt-0.5 block text-muted-foreground"
                    dir={textDirection(step.waitingReason)}
                  >
                    {step.waitingReason}
                  </span>
                ) : null}
              </span>
              {step.durationMs !== undefined ? (
                <span className="shrink-0 text-3xs/4 text-muted-foreground/65 tabular-nums">
                  {formatDuration(step.durationMs, m)}
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function ThreadDetailsTasks({
  view,
  compact,
}: {
  readonly view: AgentPlanView;
  readonly compact: boolean;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const title = gt`Agent plan`;
  const count = <PlanCount view={view} />;

  if (compact) {
    return (
      <ThreadDetailsSection
        headingId="thread-details-tasks-heading"
        title={title}
        showHeading={false}
        data-thread-details-compact-rows
      >
        <div className="flex h-6 min-w-0 items-center gap-2 px-2.5 text-xs">
          <PlanSummary view={view} />
          {count}
        </div>
      </ThreadDetailsSection>
    );
  }

  return (
    <ThreadDetailsSection
      headingId="thread-details-tasks-heading"
      title={title}
      actions={
        <Button
          variant="ghost-muted"
          size="micro"
          aria-expanded={expanded}
          aria-label={expanded ? gt`Collapse agent plan` : gt`Expand agent plan`}
          onClick={() => setExpanded((value) => !value)}
        >
          {count}
          <ChevronDownIcon
            aria-hidden
            className={cn("size-3 shrink-0 transition-transform", !expanded && "-rotate-90")}
          />
        </Button>
      }
    >
      {expanded ? (
        <div className="max-h-64 overflow-y-auto overscroll-contain">
          <PlanDetails view={view} />
        </div>
      ) : (
        <div className="flex items-center gap-2 px-2.5 py-1 text-xs">
          <PlanSummary view={view} />
        </div>
      )}
    </ThreadDetailsSection>
  );
}
