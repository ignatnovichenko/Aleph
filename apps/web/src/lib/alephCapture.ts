import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { MessageId } from "@t3tools/contracts/baseSchemas";
import { readThreadShell, readVisibleChatItems } from "../state/entities";
import { randomUUID } from "./utils";

export type CaptureLine = { id: string; author: "owner" | "agent"; text: string; picked: boolean };
export type ChatCapture = NonNullable<ReturnType<typeof collectChat>>;
let current: ReturnType<typeof collectChat> = null;

function collectChat(ref: ScopedThreadRef, messageId: MessageId, fallback: string) {
  const thread = readThreadShell(ref);
  if (!thread || thread.archivedAt || thread.deletedAt || thread.linkOrigin || thread.delegatedFrom)
    return null;
  const lines: CaptureLine[] = [];
  let found = false;
  for (const entry of readVisibleChatItems(ref)) {
    const item = entry.item;
    if (entry.sourceThreadId !== ref.threadId || entry.visibility !== "local") continue;
    if (
      item.type === "user_message" &&
      item.createdBy === "user" &&
      !item.scheduledTaskId &&
      !item.idleCompaction &&
      !item.senderThreadId &&
      !item.linkedSender &&
      !item.context?.guest &&
      item.text.trim()
    ) {
      lines.push({ id: item.messageId, author: "owner", text: item.text.trim(), picked: false });
    } else if (
      item.type === "assistant_message" &&
      !item.streaming &&
      item.status === "completed"
    ) {
      if (item.text.trim())
        lines.push({ id: item.messageId, author: "agent", text: item.text.trim(), picked: false });
      if (item.messageId === messageId) {
        found = true;
        break;
      }
    }
  }
  if (!found || lines.at(-1)?.id !== messageId) {
    // A handed-off or partially loaded history must not pull in unrelated later turns.
    lines.length = 0;
    lines.push({ id: messageId, author: "agent", text: fallback.trim(), picked: true });
  }
  const picked = lines.findLast((x) => x.author === "owner") ?? lines.at(-1);
  if (picked) picked.picked = true;
  const last = lines.slice(-48);
  if (picked && !last.includes(picked)) last.unshift(picked);
  return {
    ...ref,
    projectId: thread.projectId,
    model: thread.modelSelection,
    token: randomUUID(),
    lines: last,
    expires: Date.now() + 5 * 60_000,
  };
}

// Text lives only during the transition. Nothing from a chat goes in a URL,
// persistent client preferences or a shared provider prompt by default.
export function beginCapture(ref: ScopedThreadRef, messageId: MessageId, text: string) {
  const capture = collectChat(ref, messageId, text);
  current = capture;
  if (capture) {
    const token = capture.token;
    setTimeout(() => {
      if (current?.token === token) current = null;
    }, 5 * 60_000);
  }
  return capture?.token;
}
export function readCapture(token: string) {
  return current?.token === token && current.expires > Date.now() ? current : null;
}
export function dropCapture(token: string) {
  if (current?.token === token) current = null;
}
