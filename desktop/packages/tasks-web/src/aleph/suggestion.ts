import type { Bot } from "@t3tools/tasks-contracts/v1";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { readThreadShell } from "../../../../apps/web/src/state/entities.ts";
import { useComposerDraftStore } from "../../../../apps/web/src/composerDraftStore.ts";
import { createComputerUseWebRpcClient } from "../../../computer-use-web/src/rpc/computerUseRpcClient.ts";
import type { Place } from "./Station.tsx";

export function safeChat(place: Place, bot: Bot) {
  const thread = scopeThreadRef(place.environmentId, bot.threadId);
  const shell = readThreadShell(thread);
  if (
    !bot.agent.enabled ||
    bot.agent.archivedAt ||
    bot.projectId !== place.projectId ||
    !shell ||
    shell.deletedAt ||
    shell.archivedAt ||
    shell.linkOrigin ||
    shell.delegatedFrom ||
    shell.projectId !== place.projectId
  )
    return;
  return { thread, shell };
}

export function prepareDraft(place: Place, bot: Bot, text: string) {
  const target = safeChat(place, bot);
  if (!target) return false;
  const store = useComposerDraftStore.getState();
  const draft = store.getComposerDraft(target.thread);
  if (
    draft &&
    (draft.prompt.trim() ||
      draft.files.length ||
      draft.images.length ||
      draft.reviewComments.length ||
      draft.previewAnnotations.length ||
      draft.persistedAttachments.length ||
      draft.terminalContexts.length ||
      draft.environmentContexts.length ||
      draft.threadContexts.length)
  )
    return false;
  store.setPrompt(target.thread, text);
  return true;
}
export async function suggest(
  place: Place,
  bot: Bot,
  kind: "layout" | "tabs",
  instruction: string,
  evidence: string,
) {
  const chat = safeChat(place, bot);
  if (!chat || bot.modelPending) throw Error();
  const { model, instanceId } = chat.shell.modelSelection;
  const { role, instructions } = bot.agent.config;
  const profile = kind === "layout" ? "" : [role, instructions].filter(Boolean).join("\n\n");
  if (
    profile.length > 8000 ||
    evidence.length > 30000 ||
    !instruction.trim() ||
    instruction.length > 3000
  )
    throw Error();
  const response = await createComputerUseWebRpcClient(place.environmentId).localSuggestion({
    kind,
    threadId: bot.threadId,
    projectId: place.projectId,
    model,
    instance: instanceId,
    role: profile,
    task: instruction,
    evidence,
  });
  const answer = response.answer
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  let json: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = JSON.parse(answer);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      json = parsed as Record<string, unknown>;
  } catch {
    /* A free-text result can still be reviewed as a note. */
  }
  return { answer, json, tokens: response.tokens };
}
