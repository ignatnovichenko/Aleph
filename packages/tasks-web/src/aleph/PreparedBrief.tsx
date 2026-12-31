import { useGT } from "gt-react";
import type { BriefPreparation } from "@t3tools/tasks-contracts/v1";
export function PreparedBrief({ plan }: { plan: BriefPreparation }) {
  const gt = useGT();
  const label = {
    parallel: gt`Parallel work`,
    compare: gt`Compare independent answers`,
    check: gt`Produce, verify and consolidate`,
    sequence: gt`Consecutive handovers`,
    single: gt`One specialist`,
  };
  return (
    <div className="space-y-2 text-sm">
      <details className="space-y-1">
        <summary className="cursor-pointer text-xs text-muted-foreground">{gt`Your original request`}</summary>
        <p dir="auto" className="max-h-44 overflow-y-auto whitespace-pre-wrap wrap-anywhere">
          {plan.request}
        </p>
        <p className="text-xs text-muted-foreground">{gt`The team receives the reviewed brief and individual assignments. This copy of your request stays with you.`}</p>
      </details>
      <div>
        <dt className="text-xs text-muted-foreground">
          {gt`Suggested approach`} · {label[plan.method]}
        </dt>
        <dd dir="auto" className="whitespace-pre-wrap wrap-anywhere">
          {plan.rationale}
        </dd>
      </div>
      {plan.assumptions.length ? (
        <div>
          <dt className="text-xs text-muted-foreground">{gt`Assumptions to check`}</dt>
          <dd>
            <ul className="list-disc space-y-0.5 ps-4">
              {plan.assumptions.map((a, i) => (
                <li className="wrap-anywhere" key={i} dir="auto">
                  {a}
                </li>
              ))}
            </ul>
          </dd>
        </div>
      ) : null}
      {plan.conflicts.length ? (
        <div className={plan.resolution ? "" : "border-s-2 border-destructive/50 ps-3"}>
          <dt className="text-xs text-muted-foreground">
            {plan.resolution
              ? gt`Conflicting requirements`
              : gt`Resolve these points before work begins`}
          </dt>
          <dd>
            <ul className="list-disc ps-4">
              {plan.conflicts.map((a, i) => (
                <li dir="auto" className="wrap-anywhere" key={i}>
                  {a}
                </li>
              ))}
            </ul>
          </dd>
          {plan.resolution ? (
            <p dir="auto" className="mt-1 whitespace-pre-wrap wrap-anywhere">
              {plan.resolution}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function Deadline({
  deadline,
  urgent,
  closed = false,
}: {
  deadline?: string | undefined;
  urgent?: boolean;
  closed?: boolean;
}) {
  const gt = useGT();
  const due = deadline ? Date.parse(deadline) : NaN;
  if (closed || (!urgent && !Number.isFinite(due))) return null;
  const left = due - Date.now();
  return (
    <span
      className={
        "inline-flex flex-wrap gap-1 text-xs " +
        (left < 0 ? "text-destructive" : "text-muted-foreground")
      }
    >
      {urgent ? <strong>{gt`Urgent`}</strong> : null}
      {Number.isFinite(due) ? (
        <time dateTime={deadline}>
          {left < 0 ? gt`Past due` : gt`Due`} ·{" "}
          {new Date(due).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
        </time>
      ) : null}
    </span>
  );
}
