import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { userInputDraftKey } from "@t3tools/client-runtime/state/thread-requests";
import { setPendingUserInputCustomAnswer } from "@t3tools/client-runtime/state/pending-user-input";
import {
  useThreadStructureValue,
  readThreadShell,
} from "../../../../apps/web/src/state/entities.ts";
import { selectPendingRequests } from "../../../../apps/web/src/components/chat/threadSelections.ts";
import { derivePendingUserInputs } from "../../../../apps/web/src/session-logic.ts";
import {
  trackPendingUserInputRequest,
  usePendingUserInputAnswers,
  usePendingUserInputQuestionIndex,
} from "../../../../apps/web/src/questionAttachments.ts";
import type { Place } from "./Station.tsx";
import type { Row } from "./workCenterModel.ts";

// Show only one actual question, using the native chat's selection and answer
// draft. The user must still review/submit it there. No RPC answers questions
// or grants permissions from this window.
export function usePulseQuestion({ environmentId, projectId }: Place, row: Row | undefined) {
  const threadId =
    row?.request === "input" && row.target.kind === "bot" ? row.target.threadId : undefined;
  const ref = threadId ? scopeThreadRef(environmentId, threadId) : null;
  const requests = useThreadStructureValue(ref, selectPendingRequests);
  const input = requests && derivePendingUserInputs(requests.userInputs)[0];
  const key = userInputDraftKey(environmentId, threadId ?? null, input?.requestId);
  const index = usePendingUserInputQuestionIndex((s) => s[key] ?? 0);
  const q = input?.questions[index];
  if (!ref || !threadId || !input || !q || !row) return;
  return {
    id: JSON.stringify([input.requestId, q.id, index]),
    title: q.header,
    text: q.question,
    allow: input.responseCapability !== "not_resumable" && q.allowCustomAnswer !== false,
    draft: (value: string) => {
      const shell = readThreadShell(ref);
      if (
        !shell ||
        shell.projectId !== projectId ||
        shell.updatedAt !== row.stamp ||
        !shell.hasPendingUserInput ||
        shell.hasPendingApprovals ||
        shell.archivedAt ||
        shell.deletedAt ||
        (usePendingUserInputQuestionIndex.getState()[key] ?? 0) !== index ||
        input.responseCapability === "not_resumable" ||
        q.allowCustomAnswer === false
      )
        return false;
      const previous = usePendingUserInputAnswers.getState()[key]?.[q.id];
      if (previous?.customAnswer === value) return true;
      if (
        previous?.customAnswer ||
        previous?.selectedOptionValues?.length ||
        previous?.attachmentCount ||
        previous?.attachmentsBlocked ||
        q.initialAnswer
      )
        return false;
      trackPendingUserInputRequest(environmentId, threadId, input.requestId);
      usePendingUserInputAnswers.setState((state) => ({
        [key]: { ...state[key], [q.id]: setPendingUserInputCustomAnswer(q, previous, value) },
      }));
      return true;
    },
  };
}
