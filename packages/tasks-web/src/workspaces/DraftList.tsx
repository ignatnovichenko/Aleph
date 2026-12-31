import { useEffect, useRef, useState } from "react";
import { useGT } from "gt-react";
import { FilePenLineIcon, ChevronRightIcon, Trash2Icon } from "lucide-react";
import type { ProjectId, EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  useDraftScope,
  draftsChanged,
  listWorkDrafts,
  loadWorkDraft,
  removeWorkDraft,
  type DraftInfo,
  type WorkDraft,
} from "./drafts.ts";

export function DraftList({
  environmentId,
  projectId,
  onOpen,
  filter = "",
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  onOpen: (draft: WorkDraft) => void;
  filter?: string;
}) {
  const gt = useGT();
  const scope = useDraftScope(environmentId, projectId);
  const [items, setItems] = useState<readonly DraftInfo[]>([]);
  const [ask, confirm] = useState<DraftInfo | null>(null);
  const [error, setError] = useState(false);
  const live = useRef<string | null>(null);
  useEffect(() => {
    live.current = scope;
    if (!scope) return;
    let version = 0;
    const refresh = () => {
      const now = ++version;
      void listWorkDrafts(scope).then(
        (data) => {
          if (now === version && live.current === scope) {
            setItems(data);
            setError(false);
          }
        },
        () => {
          if (now === version && live.current === scope) setError(true);
        },
      );
    };
    refresh();
    window.addEventListener(draftsChanged, refresh);
    window.addEventListener("focus", refresh);
    return () => {
      live.current = null;
      version++;
      window.removeEventListener(draftsChanged, refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [scope]);
  const visible = items.filter(
    (d) =>
      d.scope === scope && d.name.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()),
  );
  if (!scope || (!error && !visible.length)) return null;
  const open = async (info: DraftInfo) => {
    try {
      const value = await loadWorkDraft(scope, info.id);
      if (live.current !== scope) return;
      if (!value) throw new Error();
      onOpen(value);
    } catch {
      if (live.current === scope) setError(true);
    }
  };
  const discard = async (info: DraftInfo) => {
    confirm(null);
    try {
      await removeWorkDraft(scope, info.id, info.revision);
    } catch {
      if (live.current === scope) setError(true);
    }
  };
  return (
    <section className="space-y-1">
      <h3 className="flex items-center gap-2 pb-2 text-sm font-medium">
        {gt`Drafts`}
        <span className="font-normal text-muted-foreground">{visible.length}</span>
      </h3>
      {error && (
        <p
          role="alert"
          className="text-sm text-destructive"
        >{gt`Check drafts on this device before trying again.`}</p>
      )}
      {visible.map((d) => (
        <div key={d.id} className="group flex items-center gap-1 rounded-lg hover:bg-muted/60">
          <button
            className="flex flex-1 items-center gap-3 min-w-0 px-2 py-2.5 text-left"
            onClick={() => void open(d)}
          >
            <FilePenLineIcon className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">
                {d.name || gt`New workspace`}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {gt`Steps`} {d.steps} · {gt`Files`} {d.files} ·{" "}
                {new Date(d.updatedAt).toLocaleString(undefined, {
                  dateStyle: "short",
                  timeStyle: "short",
                })}
              </span>
            </span>
            <ChevronRightIcon className="size-4 text-muted-foreground" />
          </button>
          {ask?.id === d.id && ask.revision === d.revision ? (
            <>
              <Button size="sm" variant="ghost" onClick={() => confirm(null)}>{gt`Cancel`}</Button>
              <Button
                size="sm"
                variant="outline"
                className="text-destructive"
                onClick={() => void discard(d)}
              >{gt`Delete draft`}</Button>
            </>
          ) : (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt`Delete draft`}
              className="text-muted-foreground pointer-fine:opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
              onClick={() => confirm(d)}
            >
              <Trash2Icon />
            </Button>
          )}
        </div>
      ))}
    </section>
  );
}
