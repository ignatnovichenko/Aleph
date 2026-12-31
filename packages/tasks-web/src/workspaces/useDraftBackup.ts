import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { DraftConflict, saveWorkDraft, type WorkDraft } from "./drafts.ts";
import { validPick } from "./Fields.tsx";

export type DraftState = "saved" | "changed" | "saving" | "conflict" | "failed" | "invalid";

// An edit to a workspace that already runs is private until the owner publishes it.
// A local draft is autosaved. An untouched editor doesn't create empty drafts.
export function useDraftBackup(scope: string | null, opened: WorkDraft | null, value: WorkDraft) {
  const [state, show] = useState<DraftState>(opened ? "saved" : "changed");
  const [started] = useState(!!opened);
  const stored = useRef(opened);
  const queue = useRef(Promise.resolve<WorkDraft | null>(opened));
  const live = useRef(false);
  const savedContent = useRef(opened ? value : null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(value);
  const current = useMemo(() => ({ scope, key: value.id }), [scope, value.id]);
  const flush = useCallback(
    (input: WorkDraft) => {
      if (timer.current) clearTimeout(timer.current);
      const save = async () => {
        if (savedContent.current === input) return stored.current;
        if (!current.scope || input.id !== current.key) return null;
        if (input.rows.some((r) => r.picks.some((f) => !validPick(f)))) {
          if (live.current) show("invalid");
          return null;
        }
        if (live.current) show("saving");
        try {
          const result = await saveWorkDraft(current.scope, {
            ...input,
            revision: stored.current?.revision ?? 0,
          });
          stored.current = result;
          savedContent.current = input;
          if (live.current) show(latest.current === input ? "saved" : "changed");
          return result;
        } catch (error) {
          if (live.current) show(error instanceof DraftConflict ? "conflict" : "failed");
          return null;
        }
      };
      queue.current = queue.current.then(save, save);
      return queue.current;
    },
    [current],
  );
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      if (timer.current) clearTimeout(timer.current);
      if (started && savedContent.current !== latest.current) void flush(latest.current);
    };
  }, [started, flush]);
  useEffect(() => {
    latest.current = value;
    if (!started || savedContent.current === value) return;
    show("changed");
    timer.current = setTimeout(() => void flush(value), 480);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [started, value, flush]);
  return { state, flush: () => flush(value) };
}
