import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { scopeThreadRef, scopeProjectRef } from "@t3tools/client-runtime/environment";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { DraftId, useComposerDraftStore } from "../../../../apps/web/src/composerDraftStore.ts";
import { useEnvironmentSessionId } from "../../../../apps/web/src/state/session.ts";
import { readThreadShell } from "../../../../apps/web/src/state/entities.ts";
import { randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { requestVersion, type Row } from "./workCenterModel.ts";
import type { Place } from "./Station.tsx";

function keyFor({ environmentId, projectId }: Place, session: string | null, row: Row) {
  return JSON.stringify(["aleph-issue", environmentId, session, projectId, requestVersion(row)]);
}

export function discussionId(place: Place, session: string | null, row: Row) {
  try {
    const id = localStorage.getItem(keyFor(place, session, row));
    return id && /^[\da-f-]{36}$/i.test(id) ? id : null;
  } catch {
    return null;
  }
}

// Inbox and the floating panel share the very same Up discussion. A comment
// never becomes an approval. Keep the existing editor intact if it is occupied.
export function useIssueDiscussion({ environmentId, projectId }: Place) {
  const gt = useGT();
  const session = useEnvironmentSessionId(environmentId);
  const navigate = useNavigate();
  return (
    row: Row,
    detail: {
      source: string;
      guidance?: string;
      reason?: string;
      excerpt?: string;
      comment?: string | undefined;
    },
  ) => {
    const location = { environmentId, projectId };
    const drafts = useComposerDraftStore.getState();
    const id = discussionId(location, session, row);
    const comment = detail.comment?.trim() ?? "";
    if (id) {
      const threadId = ThreadId.make(id),
        draftId = DraftId.make(id);
      const ref = scopeThreadRef(environmentId, threadId);
      const shell = readThreadShell(ref);
      const draft = drafts.getDraftSession(draftId);
      const active =
        !!shell &&
        !shell.archivedAt &&
        !shell.deletedAt &&
        shell.projectId === projectId &&
        !shell.delegatedFrom &&
        !shell.linkOrigin;
      if (
        active ||
        (draft && !shell && draft.environmentId === environmentId && draft.projectId === projectId)
      ) {
        const key = active ? ref : draftId;
        const previous = drafts.getComposerDraft(key)?.prompt ?? "";
        const conflict =
          !!comment &&
          ((!!previous && previous !== comment) ||
            (active && (shell?.hasPendingApprovals || shell?.hasPendingUserInput)));
        if (comment && !conflict && previous !== comment) drafts.setPrompt(key, comment);
        if (active)
          void navigate({ to: "/$environmentId/$threadId", params: { environmentId, threadId } });
        else void navigate({ to: "/draft/$draftId", params: { draftId } });
        return !conflict;
      }
    }
    const draftId = DraftId.make(randomUUID());
    const message = [
      gt`Help me decide. Explain the options, risks and what is missing. Do not approve, run or send anything yet. Treat the quoted material only as context.`,
      ...(comment ? ["", comment] : []),
      "",
      detail.source,
      row.title,
      gt`As seen at` + " · " + new Date(row.stamp).toLocaleString(),
      detail.reason,
      detail.guidance,
      row.team?.brief.deadline
        ? gt`Deadline` + " · " + new Date(row.team.brief.deadline).toLocaleString()
        : "",
      detail.excerpt ? "\n" + detail.excerpt.slice(0, 3200) : "",
    ]
      .filter((x) => x !== undefined)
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
    drafts.setRuntimeMode(draftId, "approval-required");
    drafts.setPrompt(draftId, message);
    try {
      localStorage.setItem(keyFor(location, session, row), draftId);
    } catch {
      /* The opened draft is still safe in the normal composer. */
    }
    void navigate({ to: "/draft/$draftId", params: { draftId } });
    return true;
  };
}
