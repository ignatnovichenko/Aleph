import { createContext, use, useLayoutEffect, useRef, useState } from "react";
import { useBlocker } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { requestConfirmDialog } from "../../../../apps/web/src/confirmDialog.ts";

export const Unwritten = createContext<Set<symbol> | null>(null);

// The team may update while a form is open. Keep the text and files in its
// owner component, registering only the presence of edits for navigation.
export function useUnwritten(dirty: boolean) {
  const panel = use(Unwritten);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- register pending edits only for the lifetime of the mounted input.
  useLayoutEffect(() => {
    if (!panel || !dirty) return;
    const token = Symbol();
    panel.add(token);
    return () => {
      panel.delete(token);
    };
  }, [panel, dirty]);
}

export function useWorkspaceLeave(busy: boolean | (() => boolean)) {
  const inFlight = () => typeof busy === "function" ? busy() : busy;
  const gt = useGT();
  const [unwritten] = useState(() => new Set<symbol>());
  const confirming = useRef(false);
  const mounted = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a confirmation can settle after a project switch or a disconnected session.
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const allow = async () => {
    if (!mounted.current || inFlight() || confirming.current) return false;
    if (!unwritten.size) return true;
    confirming.current = true;
    const seen = new Set(unwritten);
    try {
      const confirmed = await requestConfirmDialog(
        gt`Leave without saving? You’ll lose your edits and file selections.`,
        { variant: "destructive" },
      );
      return mounted.current && !!confirmed && Array.from(unwritten).every((id) => seen.has(id));
    } finally {
      confirming.current = false;
    }
  };
  useBlocker({
    shouldBlockFn: async () => !(await allow()),
    enableBeforeUnload: () => inFlight() || !!unwritten.size,
  });
  const guard = (next: () => void) => () => {
    if (!mounted.current || inFlight() || confirming.current) return;
    if (!unwritten.size) next();
    else
      void allow().then((ok) => {
        if (ok && mounted.current) next();
      });
  };
  return { guard, unwritten };
}
