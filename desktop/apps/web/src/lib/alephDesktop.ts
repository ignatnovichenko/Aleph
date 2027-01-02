import type { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";

export interface DesktopOpen {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly app?: string;
  readonly anchor?: string;
  readonly request?: string;
  readonly mode?: "guide" | "together" | "perform";
  readonly onSent?: (messageId: MessageId) => void;
}

// A client-only draft for the tasks extension. Opening it never grants
// desktop access, edits a task, or sends the app reply to another agent.
export type WorkIntake = {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  app: string;
  request: string;
  answer: string;
};
const INTAKE = "aleph.work.draft";
export function openWorkIntake(detail: WorkIntake) {
  return !window.dispatchEvent(new CustomEvent<WorkIntake>(INTAKE, { detail, cancelable: true }));
}
export function onWorkIntake(fn: (input: WorkIntake) => void) {
  const receive = (e: Event) => {
    if (e.defaultPrevented) return;
    const input = (e as CustomEvent<WorkIntake>).detail;
    if (
      !input ||
      ![input.environmentId, input.threadId, input.app, input.request, input.answer].every(
        (x) => typeof x === "string" && x.length <= 32_000,
      )
    )
      return;
    e.preventDefault();
    fn(input);
  };
  window.addEventListener(INTAKE, receive);
  return () => window.removeEventListener(INTAKE, receive);
}

const OPEN = "aleph.desktop.open";

export function openDesktopControl(detail: DesktopOpen) {
  window.dispatchEvent(new CustomEvent<DesktopOpen>(OPEN, { detail }));
}

export function onDesktopControl(listener: (detail: DesktopOpen) => void) {
  const receive = (event: Event) => listener((event as CustomEvent<DesktopOpen>).detail);
  window.addEventListener(OPEN, receive);
  return () => window.removeEventListener(OPEN, receive);
}
