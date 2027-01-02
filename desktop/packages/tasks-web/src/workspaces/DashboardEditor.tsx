import { useRef, useState } from "react";
import { useGT } from "gt-react";
import {
  ArrowDownToLineIcon,
  ArrowUpFromLineIcon,
  CheckIcon,
  Columns2Icon,
  PanelTopIcon,
  SparklesIcon,
  RotateCcwIcon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import type { Bot } from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { SpokenNote, type Place } from "../aleph/Station.tsx";
import { suggest } from "../aleph/suggestion.ts";
import {
  type Layout,
  type Panel,
  type Filter,
  panels,
  initialLayout,
  interpret,
  serializeLayout,
  readLayout,
  decodeLayout,
} from "./dashboardLayout.ts";

function download(view: Layout) {
  const a = document.createElement("a");
  a.download = "aleph-view.json";
  a.href = URL.createObjectURL(new Blob([serializeLayout(view)], { type: "application/json" }));
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export function DashboardEditor({
  view,
  place,
  lead,
  apply,
  close,
  labels,
  filters,
  undo,
}: {
  view: Layout;
  place: Place;
  lead: Bot | undefined;
  apply: (v: Layout) => void;
  close: () => void;
  labels: Record<Panel, string>;
  filters: Record<Filter, string>;
  undo: (() => void) | undefined;
}) {
  const gt = useGT();
  const [text, write] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const [busy, wait] = useState(false);
  const [issue, warn] = useState<string>();
  const [answer, set] = useState<{ next: Layout; source: Layout; text: string }>();
  const request = useRef(0);
  const preview =
    answer?.source === view && answer.text === text ? answer.next : interpret(view, text);
  const propose = async (read: () => Promise<Layout | null>) => {
    const count = ++request.current;
    wait(true);
    warn(undefined);
    set(undefined);
    try {
      const next = await read();
      if (count !== request.current) return;
      if (next) set({ next, source: view, text });
      else warn(gt`This view is invalid. Check the panels, column count and filter.`);
    } catch {
      if (count === request.current)
        warn(gt`Could not load a layout. Change it manually or try again.`);
    } finally {
      if (count === request.current) wait(false);
    }
  };
  const change = (next: string) => {
    request.current++;
    wait(false);
    warn(undefined);
    write(next);
    set(undefined);
  };
  const commit = (next: Layout) => {
    change("");
    apply(next);
  };
  return (
    <div className="space-y-3 rounded-xl bg-muted/55 p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <h4 className="font-medium">{gt`Describe your view`}</h4>
        <Button variant="ghost" size="icon-xs" aria-label={gt`Close customization`} onClick={close}>
          <XIcon />
        </Button>
      </div>
      <SpokenNote
        {...place}
        text={text}
        setText={change}
        label={gt`For example, show stages, agents and costs in two columns`}
        limit={3000}
        rows={2}
      />
      <div className="flex flex-wrap gap-1">
        {panels.map((key) => {
          const checked = view.panels.includes(key);
          return (
            <Button
              key={key}
              size="xs"
              variant={checked ? "outline" : "ghost"}
              disabled={busy || (checked && view.panels.length === 1)}
              aria-pressed={checked}
              onClick={() =>
                commit({
                  ...view,
                  panels: checked ? view.panels.filter((p) => p !== key) : [...view.panels, key],
                })
              }
            >
              {checked && <CheckIcon />}
              {labels[key]}
            </Button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <Button
          size="xs"
          variant="ghost"
          aria-pressed={view.columns === 1}
          onClick={() => commit({ ...view, columns: 1 })}
        >
          <PanelTopIcon />
          {gt`One column`}
        </Button>
        <Button
          size="xs"
          variant="ghost"
          aria-pressed={view.columns === 2}
          onClick={() => commit({ ...view, columns: 2 })}
        >
          <Columns2Icon />
          {gt`Two columns`}
        </Button>
        <Button
          size="xs"
          variant="ghost"
          disabled={!undo}
          onClick={() => {
            change("");
            undo?.();
          }}
        >
          <Undo2Icon />
          {gt`Undo`}
        </Button>
        <Button size="xs" variant="ghost" onClick={() => commit(initialLayout())}>
          <RotateCcwIcon />
          {gt`Reset layout`}
        </Button>
        <div className="flex-1" />
        <input
          type="file"
          ref={file}
          className="hidden"
          accept=".json,application/json"
          onChange={(e) => {
            const f = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (f) void propose(async () => (f.size > 2048 ? null : readLayout(await f.text())));
          }}
        />
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => file.current?.click()}>
          <ArrowUpFromLineIcon />
          {gt`Import view`}
        </Button>
        <Button size="xs" variant="ghost" onClick={() => download(view)}>
          <ArrowDownToLineIcon />
          {gt`Export layout only`}
        </Button>
      </div>
      {issue && (
        <p role="alert" className="text-destructive">
          {issue}
        </p>
      )}
      {(text.trim() || answer || busy) && (
        <div className="space-y-2 border-t pt-3">
          <div aria-live="polite">
            {busy ? (
              gt`Preparing view…`
            ) : preview ? (
              <>
                <div className="flex items-center gap-2 text-muted-foreground">
                  <span>{filters[preview.filter]}</span> ·{" "}
                  {preview.columns === 1 ? gt`One column` : gt`Two columns`}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1 font-medium">
                  {preview.panels.map((p, i) => (
                    <span key={p}>
                      {i ? " / " : ""}
                      {labels[p]}
                    </span>
                  ))}
                </div>
              </>
            ) : (
              gt`Name a panel, filter or number of columns to see a preview.`
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {lead && text.trim() && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void propose(async () =>
                    decodeLayout(
                      (
                        await suggest(
                          place,
                          lead,
                          "layout",
                          text,
                          JSON.stringify({ catalog: panels, view }),
                        )
                      ).json,
                    ),
                  )
                }
              >
                <SparklesIcon />
                {gt`Ask Codex once`}
              </Button>
            )}
            <Button
              size="sm"
              className="ms-auto"
              disabled={busy || !preview}
              onClick={() => {
                if (preview) {
                  commit(preview);
                  close();
                }
              }}
            >{gt`Apply preview`}</Button>
          </div>
          {lead && text.trim() && (
            <p className="text-muted-foreground">{gt`The local preview is free. Asking Codex sends only this instruction and the layout, without case data.`}</p>
          )}
        </div>
      )}
    </div>
  );
}
