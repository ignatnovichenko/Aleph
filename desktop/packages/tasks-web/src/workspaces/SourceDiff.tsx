import { useGT } from "gt-react";
import type { WorkspaceInputPreview } from "@t3tools/tasks-contracts/v1";
import { previewInputChange } from "@t3tools/client-runtime/workspace-operations";

export function SourceDiff({
  preview,
}: {
  preview: Pick<WorkspaceInputPreview, "next" | "previous" | "clipped">;
}) {
  const gt = useGT();
  const { previous, next } = preview;
  if (previous === null || next === null)
    return (
      <p className="text-xs text-muted-foreground">{gt`No text comparison is available. Review the originals before updating.`}</p>
    );
  const parts = previewInputChange(previous, next);
  if (previous === next && !preview.clipped)
    return (
      <p className="text-xs text-muted-foreground">{gt`The readable text matches. Other file details may differ.`}</p>
    );
  return (
    <div className="@container w-full min-w-0">
      <div
        className="aleph-scroll grid max-h-80 gap-3 overflow-auto rounded-xl @md:grid-cols-2"
        tabIndex={0}
        role="region"
        aria-label={gt`Compare versions`}
      >
        {(["before", "after"] as const).map((side) => {
          const newer = side === "after";
          return (
            <div
              key={side}
              className="min-w-0 rounded-xl bg-background/65 px-3 pb-3 ring-1 ring-inset ring-border/40"
            >
              <div className="mb-1.5 flex items-center gap-1.5 pt-2.5 text-xs font-medium text-muted-foreground">
                <span
                  aria-hidden
                  className={
                    newer
                      ? "size-1.5 rounded-full bg-emerald-500"
                      : "size-1.5 rounded-full bg-red-400"
                  }
                />
                {newer ? gt`Latest` : gt`Used by the team`}
              </div>
              <div
                className="text-[13px] leading-relaxed whitespace-pre-wrap wrap-anywhere"
                dir="auto"
              >
                {parts
                  ? parts[side].map((piece) =>
                      piece.emphasis ? (
                        <mark
                          key={piece.offset}
                          className={
                            newer
                              ? "rounded-sm bg-emerald-500/15 text-emerald-800 dark:text-emerald-200"
                              : "rounded-sm bg-red-500/10 text-red-800 line-through decoration-red-500/50 dark:text-red-200"
                          }
                        >
                          {piece.text}
                        </mark>
                      ) : (
                        piece.text
                      ),
                    )
                  : newer
                    ? next
                    : previous}
              </div>
            </div>
          );
        })}
      </div>
      {preview.clipped && (
        <p className="mt-1 text-xs text-muted-foreground">{gt`Excerpt around the first difference. Check the full source for other changes.`}</p>
      )}
    </div>
  );
}
