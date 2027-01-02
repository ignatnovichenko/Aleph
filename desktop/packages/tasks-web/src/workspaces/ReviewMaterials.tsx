import { randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { useState, type Dispatch, type SetStateAction } from "react";
import { useGT } from "gt-react";
import { FileTextIcon, PlusIcon, TextSelectIcon, XIcon } from "lucide-react";
import {
  workspaceReviewSources,
  type ReviewPassage,
  type ReviewSource,
  type ReviewVerdict,
  type WorkspaceCase,
} from "@t3tools/tasks-contracts/v1";
import { exactSelection, reviewPassages } from "@t3tools/client-runtime/workspace-operations";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";
import { Check, Choice, Field } from "./Fields.tsx";

export type SourceDraft = {
  id: string;
  key: string;
  name: string;
  text: string;
  full?: string | undefined;
};
type Source = ReturnType<typeof workspaceReviewSources>[number];
export const sourceDraft = (origin?: Source): SourceDraft => {
  const full = origin?.text?.replace(/\r\n?/gu, "\n");
  return {
    id: randomUUID(),
    key: origin?.key ?? "manual",
    name: origin?.name ?? "",
    text: full && full.length <= 12000 ? full.trim() : "",
    full,
  };
};

export function Passages({
  text,
  items,
  set,
  available,
  setAvailable,
}: {
  text: string;
  items: readonly ReviewPassage[];
  available: readonly ReviewPassage[];
  setAvailable: (items: ReviewPassage[]) => void;
  set: (items: ReviewPassage[]) => void;
}) {
  const gt = useGT();
  const [selection, pick] = useState<ReviewPassage | null>(null);
  const rest = selection
    ? items.filter(
        (p) =>
          p.start + p.text.length <= selection.start ||
          p.start >= selection.start + selection.text.length,
      )
    : items;
  const valid = !!selection && selection.text.length <= 1600 && rest.length < 12;
  const include = (p: ReviewPassage) => {
    const updated = [...rest, p].sort((a, b) => a.start - b.start);
    setAvailable(updated);
    set(updated);
    pick(null);
  };
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">
          {gt`Passages to check`} · {items.length}/12
        </h3>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            const values = reviewPassages(text);
            setAvailable(values);
            set(values);
            pick(null);
          }}
        >{gt`Reset passages`}</Button>
      </div>
      <p className="text-xs text-muted-foreground">{gt`Choose up to 12 passages. Check the selection before continuing. Other text stays unverified.`}</p>
      <div className="max-h-60 divide-y overflow-y-auto rounded-lg border px-3">
        {available.map((item, i) => {
          const enabled = items.some((p) => p.start === item.start);
          return (
            <div key={item.start} className="py-2">
              <Check
                label={i + 1 + ". " + item.text}
                value={enabled}
                onChange={(v) => {
                  set(
                    v
                      ? [...items, item].sort((a, b) => a.start - b.start)
                      : items.filter((p) => p.start !== item.start),
                  );
                }}
              />
            </div>
          );
        })}
      </div>
      <details className="space-y-2 text-xs">
        <summary className="cursor-pointer text-muted-foreground">{gt`Select an exact passage from the result`}</summary>
        <Textarea
          readOnly
          aria-label={gt`Original passage`}
          rows={6}
          value={text}
          onSelect={(event) => {
            const input = event.currentTarget;
            pick(exactSelection(text, input.selectionStart, input.selectionEnd));
          }}
        />
        <p className="text-muted-foreground">{gt`Select up to 1,600 characters. This replaces overlapping passages and removes unchecked ones.`}</p>
        {selection && !valid && (
          <p className="text-destructive" role="status">
            {selection.text.length > 1600
              ? gt`Shorten the selection to 1,600 characters.`
              : gt`Uncheck a passage before adding another one.`}
          </p>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={!valid}
          onClick={() => {
            if (selection && valid) include(selection);
          }}
        >
          <TextSelectIcon />
          {gt`Use selection`}
        </Button>
      </details>
    </section>
  );
}

export function Materials({
  record,
  sources,
  set,
  load,
}: {
  record: WorkspaceCase;
  sources: readonly SourceDraft[];
  set: Dispatch<SetStateAction<SourceDraft[]>>;
  load: (key: string, done: (text: string) => void) => void;
}) {
  const gt = useGT();
  const options = workspaceReviewSources(record);
  const change = (i: number, row: SourceDraft) =>
    set(sources.map((s, index) => (index === i ? row : s)));
  return (
    <section className="space-y-2 border-t pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">
          {gt`Source excerpts`} · {sources.length}/6
        </h3>
        <Button
          size="sm"
          variant="outline"
          disabled={sources.length >= 6}
          onClick={() => set([...sources, sourceDraft()])}
        >
          <PlusIcon />
          {gt`Add source`}
        </Button>
      </div>
      {sources.map((source, i) => {
        const update = (patch: Partial<SourceDraft>) => change(i, { ...source, ...patch });
        const paste = source.key === "manual";
        const full = source.full;
        const invalid =
          !paste && !!full && !!source.text.trim() && !full.includes(source.text.trim());
        return (
          <div key={source.id} className="space-y-2 rounded-lg border p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <Choice
                  label={gt`Source`}
                  value={source.key}
                  options={[
                    ...options.map((s) => ({
                      id: s.key,
                      name:
                        (s.key === "brief"
                          ? gt`Case brief`
                          : s.key === "previous"
                            ? gt`Previous result`
                            : s.key === "app"
                              ? gt`Excerpt from app check`
                              : s.key.startsWith("template:")
                                ? gt`Shared templates`
                                : gt`Case file`) +
                        " · " +
                        s.name,
                    })),
                    { id: "manual", name: gt`Paste a source` },
                  ]}
                  onChange={(value) => change(i, sourceDraft(options.find((s) => s.key === value)))}
                />
              </div>
              {sources.length > 1 && (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={gt`Remove source`}
                  onClick={() => set(sources.filter((_, index) => index !== i))}
                >
                  <XIcon />
                </Button>
              )}
            </div>
            {paste && (
              <Field
                limit={320}
                rows={1}
                label={gt`Source and location`}
                value={source.name}
                onChange={(name) => update({ name })}
              />
            )}
            {!paste && !full ? (
              <div className="space-y-1">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    load(source.key, (text) =>
                      set((rows) =>
                        rows.map((s) =>
                          s.id === source.id
                            ? { ...s, full: text, text: text.length <= 12000 ? text.trim() : "" }
                            : s,
                        ),
                      ),
                    )
                  }
                >
                  <FileTextIcon />
                  {gt`Read file text`}
                </Button>
                <p className="text-xs text-muted-foreground">{gt`Use text or an available Office extract up to 256 KB. For other files, paste the relevant passage.`}</p>
              </div>
            ) : (
              <>
                {!!full && (
                  <Extract key={source.key} full={full} set={(text) => update({ text })} />
                )}
                <Field
                  label={gt`Exact excerpt`}
                  rows={3}
                  value={source.text}
                  limit={12000}
                  onChange={(text) => update({ text })}
                />
                {invalid && (
                  <p
                    role="alert"
                    className="text-xs text-destructive"
                  >{gt`Keep an exact excerpt from the source or switch to pasted text.`}</p>
                )}
              </>
            )}
          </div>
        );
      })}
    </section>
  );
}

function Extract({ full, set }: { full: string; set: (text: string) => void }) {
  const gt = useGT();
  const [choice, select] = useState("");
  return (
    <details open={full.length > 12000} className="space-y-2 text-xs">
      <summary className="cursor-pointer text-muted-foreground">{gt`Choose a shorter excerpt`}</summary>
      <Textarea
        value={full}
        readOnly
        rows={5}
        aria-label={gt`Source text`}
        onSelect={(event) => {
          const target = event.currentTarget;
          select(target.value.slice(target.selectionStart, target.selectionEnd).trim());
        }}
      />
      <Button
        size="sm"
        variant="outline"
        disabled={!choice || choice.length > 12000}
        onClick={() => set(choice)}
      >
        <TextSelectIcon />
        {gt`Use selection`} · {choice.length}/12000
      </Button>
    </details>
  );
}

export function ManualFindings({
  items,
  sources,
  verdicts,
  set,
}: {
  items: readonly ReviewPassage[];
  sources: readonly ReviewSource[];
  verdicts: readonly ReviewVerdict[];
  set: (rows: ReviewVerdict[]) => void;
}) {
  const gt = useGT();
  return (
    <ol className="divide-y border-y">
      {items.map((item, i) => {
        const verdict = verdicts[i]!;
        const update = (patch: Partial<ReviewVerdict>) =>
          set(verdicts.map((v, index) => (index === i ? { ...v, ...patch } : v)));
        const source = sources[verdict.source ?? 0];
        const supported = verdict.status === "supported";
        const uncertain = verdict.status === "unverified";
        return (
          <li key={item.start} className="space-y-2 py-3">
            <p className="whitespace-pre-wrap wrap-anywhere">
              {i + 1}. <bdi>{item.text}</bdi>
            </p>
            <div className="flex flex-wrap gap-2">
              <Choice
                label={gt`Finding`}
                value={verdict.status}
                options={[
                  { id: "unverified", name: gt`Unverified` },
                  { id: "supported", name: gt`Supported` },
                  { id: "disputed", name: gt`Disputed` },
                ]}
                onChange={(s) => update({ status: s as ReviewVerdict["status"] })}
              />
              {!uncertain && (
                <Choice
                  label={gt`Source`}
                  value={String(verdict.source ?? 0)}
                  options={sources.map((s, j) => ({ id: String(j), name: j + 1 + ". " + s.name }))}
                  onChange={(v) => update({ source: +v, quote: "" })}
                />
              )}
            </div>
            {!uncertain && (
              <>
                <p
                  dir="auto"
                  className="max-h-32 overflow-y-auto rounded-lg bg-muted/50 p-2 text-xs whitespace-pre-wrap wrap-anywhere"
                >
                  {source?.text}
                </p>
                <Field
                  label={gt`Exact quotation`}
                  rows={2}
                  limit={1000}
                  value={verdict.quote}
                  onChange={(quote) => update({ quote })}
                />
                {!!verdict.quote && !source?.text.includes(verdict.quote.trim()) && (
                  <p
                    role="alert"
                    className="text-xs text-destructive"
                  >{gt`This quotation was not found in the selected source.`}</p>
                )}
              </>
            )}
            <Field
              label={
                uncertain
                  ? gt`Missing evidence`
                  : supported
                    ? gt`Why this part is supported`
                    : gt`Explain the discrepancy`
              }
              limit={1200}
              value={verdict.reason}
              onChange={(reason) => update({ reason })}
            />
            {verdict.status === "disputed" && (
              <Field
                label={gt`Suggested wording`}
                limit={1600}
                value={verdict.suggestion}
                onChange={(suggestion) => update({ suggestion })}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}
