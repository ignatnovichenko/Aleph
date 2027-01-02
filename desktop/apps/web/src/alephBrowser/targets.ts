import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useLayoutEffect } from "react";
import type { ComposerHandleRef } from "../composerHandleContext";

interface RegisteredTarget {
  readonly ref: ScopedThreadRef;
  readonly title: string;
  readonly element: HTMLElement;
  readonly composer: ComposerHandleRef;
  readonly preview: boolean;
}

export interface BrowserTarget extends RegisteredTarget {
  readonly draftKey: string;
}

// A target is a real mounted editor. A route, project or matching agent name
// does not identify a particular branch in a three-column conversation.
const targets = new Map<HTMLElement, RegisteredTarget>();

export function useBrowserTarget(
  ref: ScopedThreadRef | null,
  title: string,
  element: HTMLElement | null,
  composer: ComposerHandleRef,
  preview: boolean,
) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the list of eligible mounted editors in sync with the chat's actual lifetime
  useLayoutEffect(() => {
    if (
      import.meta.env.VITE_ALEPH_DISTRIBUTION !== "1" ||
      !ref ||
      !element ||
      !window.desktopBridge?.preview
    )
      return;
    targets.set(element, { ref, title, element, composer, preview });
    return () => {
      targets.delete(element);
    };
  }, [ref, title, element, composer, preview]);
}

function eligible(element: HTMLElement) {
  return (
    element.isConnected &&
    element.ownerDocument === document &&
    !element.closest("[inert],[hidden],[aria-hidden=true]") &&
    element.getClientRects().length > 0
  );
}

export function browserTargets(): BrowserTarget[] {
  return Array.from(targets.values())
    .flatMap((target) => {
      const draftKey = target.composer.current?.getAttachmentTargetKey();
      return draftKey && eligible(target.element) ? [{ ...target, draftKey }] : [];
    })
    .sort(
      (a, b) => a.element.getBoundingClientRect().left - b.element.getBoundingClientRect().left,
    );
}

export function targetComposer(target: BrowserTarget) {
  const active = targets.get(target.element);
  const handle = active?.composer.current;
  if (
    !handle ||
    !active ||
    !eligible(active.element) ||
    active.ref.threadId !== target.ref.threadId ||
    active.ref.environmentId !== target.ref.environmentId ||
    handle.getAttachmentTargetKey() !== target.draftKey ||
    active.preview !== target.preview
  )
    return null;
  return handle;
}
