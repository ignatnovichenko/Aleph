import { useGT } from "gt-react";
import { CheckCircle2Icon, CircleAlertIcon, CircleHelpIcon, PencilIcon } from "lucide-react";
import type {
  ReviewFinding,
  WorkspaceReviewCopy,
  ResultAssessment,
} from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";

function Assessment({
  value,
  revise,
}: {
  value: ResultAssessment;
  revise?: ((i: number) => void) | undefined;
}) {
  const gt = useGT();
  const labels = {
    supported: gt`Supported`,
    disputed: gt`Disputed`,
    unverified: gt`Unverified`,
    revised: gt`Edited, needs a new check`,
  };
  const supported = value.items.filter((item) => item.status === "supported").length;
  const disputed = value.items.filter((item) => item.status === "disputed").length;
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <h4 className="text-sm font-medium">
          {value.model ? gt`Independent check` : gt`Your source check`}
        </h4>
        <span className="text-xs text-muted-foreground">
          {value.model && (
            <>
              <bdi>{value.model}</bdi> · {gt`Tokens`} {value.tokens?.toLocaleString() ?? "…"} ·{" "}
            </>
          )}
          {new Date(value.at).toLocaleString()}
        </span>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums">
        <span>
          {labels.supported} · {supported}
        </span>
        <span>
          {labels.disputed} · {disputed}
        </span>
        <span>
          {labels.unverified} · {value.items.length - supported - disputed}
        </span>
      </div>
      <div className="divide-y rounded-lg border px-3">
        {value.items.map((item, index) => {
          const source = item.source === null ? null : value.sources[item.source];
          const at = source?.text.indexOf(item.quote) ?? -1;
          const revised = item.status === "revised";
          return (
            <article key={item.start} className="space-y-1.5 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <FindingIcon status={item.status} />
                <span className="font-medium">
                  {index + 1}. {labels[item.status]}
                </span>
                {revise && item.status !== "supported" && (
                  <div className="ms-auto">
                    <Button size="sm" variant="ghost" onClick={() => revise(index)}>
                      <PencilIcon />
                      {gt`Edit passage`}
                    </Button>
                  </div>
                )}
              </div>
              <p
                dir="auto"
                className="text-[13px] leading-relaxed whitespace-pre-wrap wrap-anywhere"
              >
                {item.text}
              </p>
              {revised && (
                <p className="text-muted-foreground">{gt`The evidence below refers to the previous wording.`}</p>
              )}
              {item.reason ? (
                <p dir="auto" className="text-muted-foreground wrap-anywhere">
                  {item.reason}
                </p>
              ) : (
                !revised && (
                  <p className="text-muted-foreground">{gt`No matching citation was returned for this passage.`}</p>
                )
              )}
              {source && at >= 0 && !!item.quote && (
                <div className="space-y-1 border-s-2 ps-2.5">
                  <blockquote dir="auto" className="whitespace-pre-wrap wrap-anywhere">
                    {item.quote}
                  </blockquote>
                  <details className="text-muted-foreground">
                    <summary className="cursor-pointer wrap-anywhere">
                      {source.key === "manual"
                        ? gt`Pasted source`
                        : source.key === "brief"
                          ? gt`Case brief`
                          : source.key === "previous"
                            ? gt`Previous result`
                            : source.key === "app"
                              ? gt`Excerpt from app check`
                              : gt`Case file`}
                      {" · "}
                      <bdi>{source.name}</bdi>
                    </summary>
                    <p
                      dir="auto"
                      className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap wrap-anywhere"
                    >
                      {source.text.slice(0, at)}
                      <mark className="bg-amber-400/25 text-foreground">{item.quote}</mark>
                      {source.text.slice(at + item.quote.length)}
                    </p>
                  </details>
                </div>
              )}
              {item.suggestion && (
                <p className="wrap-anywhere">
                  <span className="text-muted-foreground">{gt`Suggested wording`} · </span>
                  <bdi>{item.suggestion}</bdi>
                </p>
              )}
            </article>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        {value.model
          ? gt`Only these passages were checked. A matching quotation does not guarantee that the model interpreted it correctly.`
          : gt`Only these passages were reviewed. Other claims remain unverified.`}
      </p>
    </section>
  );
}

function FindingIcon({ status }: { status: ReviewFinding["status"] }) {
  if (status === "supported")
    return <CheckCircle2Icon className="size-3.5 text-emerald-600 dark:text-emerald-400" />;
  if (status === "disputed")
    return <CircleAlertIcon className="size-3.5 text-amber-600 dark:text-amber-400" />;
  return <CircleHelpIcon className="size-3.5 text-muted-foreground" />;
}

export function ReviewFindings({
  review,
  revise,
}: {
  review: WorkspaceReviewCopy;
  revise?: ((i: number) => void) | undefined;
}) {
  const gt = useGT();
  return (
    <div className="space-y-2">
      {review.assessment && <Assessment value={review.assessment} revise={revise} />}
      {review.edits.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">
            {gt`Edits to this copy`} · {review.edits.length}
          </summary>
          <ul className="divide-y">
            {review.edits.map((edit) => (
              <li key={edit.at + ":" + edit.start} className="space-y-1 py-2">
                <p className="text-muted-foreground">
                  {edit.group ? gt`Group edit` : gt`Passage edit`} ·{" "}
                  {new Date(edit.at).toLocaleString()}
                </p>
                <p className="whitespace-pre-wrap wrap-anywhere">
                  <del>{edit.previous}</del> → <ins>{edit.next}</ins>
                </p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
