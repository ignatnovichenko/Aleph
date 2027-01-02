import { useCallback, useEffect, useState } from "react";
import { useGT } from "gt-react";
import { ArrowRightIcon, CheckIcon, Columns2Icon, LinkIcon, RotateCwIcon } from "lucide-react";
import type {
  WorkspaceMethod,
  WorkspacePeer,
  WorkspaceResultsResponse,
} from "@t3tools/tasks-contracts/v1";
import { workspaceResult } from "@t3tools/tasks-contracts/v1";
import { compareDrafts } from "@t3tools/client-runtime/draft-review";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { readTasksWebClient } from "../environmentApi.ts";
import { Check, Choice, Field } from "./Fields.tsx";
import { OperationDialog, ReviewPages, useOperation } from "./OperationDialog.tsx";
import type { OperationScope } from "./WorkspaceOperations.tsx";

type GroupQuery = { batchId?: string | undefined; previous: string; next: string };
type Data = WorkspaceResultsResponse & { query: GroupQuery };
type Pair = { left: WorkspacePeer; right: WorkspacePeer; a: string; b: string };
const initial: GroupQuery = { previous: "", next: "" };

function Difference({ pair }: { pair: Pair }) {
  const gt = useGT();
  const diff = compareDrafts(pair.a, pair.b);
  const focus = useCallback((target: HTMLElement | null) => {
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <section
      ref={focus}
      tabIndex={-1}
      aria-label={gt`Highlighted differences`}
      className="@container space-y-2 rounded-lg focus-visible:outline-ring"
    >
      <p className="text-xs text-muted-foreground" role="status">
        {diff.changes ? gt`Highlighted differences` : gt`The drafts are identical.`}
      </p>
      <div className="grid gap-2 @min-[460px]:grid-cols-2">
        {(["left", "right"] as const).map((side) => (
          <div key={side} className="min-w-0 space-y-2 rounded-lg border px-3 py-2">
            <bdi className="block truncate text-xs font-medium">{pair[side].name}</bdi>
            <div
              dir="auto"
              className="max-h-56 overflow-y-auto text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere"
            >
              {diff[side].map((part) =>
                part.changed ? (
                  <mark key={part.offset} className="bg-amber-400/25 text-foreground">
                    {part.value}
                  </mark>
                ) : (
                  <span key={part.offset}>{part.value}</span>
                ),
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function WorkspacePeerReview({
  project,
  index,
  method,
  busy,
  refresh,
  close,
  open,
}: OperationScope & { method: WorkspaceMethod; close: () => void }) {
  const gt = useGT();
  const { pending, error, setError, send } = useOperation();
  const [query, setQuery] = useState<GroupQuery>(initial);
  const [data, setData] = useState<Data | null>(null);
  const [group, pickGroup] = useState<string | null>(null);
  const [selected, select] = useState<Set<string>>(new Set());
  const [reference, pin] = useState<WorkspacePeer | null>(null);
  const [pair, compare] = useState<Pair | null>(null);
  const [confirmation, setConfirmation] = useState<readonly WorkspacePeer[] | null>(null);
  const confirm = !!confirmation;
  const [saved, setSaved] = useState<number | null>(null);
  const client = readTasksWebClient(project.environmentId);
  const projectId = project.id,
    methodId = method.id;
  const batches = index.batches?.filter((b) => b.methodId === method.id) ?? [];
  const readError = gt`Could not read the results. Refresh this list before continuing.`;
  const changed = gt`A result changed. Reload the comparison and review your selection again.`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the owner's comparison on its initial server snapshot until they ask for another preview.
  useEffect(() => {
    let live = true;
    void client.bots
      .workspaceResults({ projectId, command: { kind: "compare", methodId, ...initial } })
      .then(
        (value) => {
          if (live) setData({ ...value, query: initial });
        },
        () => {
          if (live) setError(readError);
        },
      );
    return () => {
      live = false;
    };
  }, [projectId, methodId, client, setError, readError]);

  const all = data?.peers ?? [];
  const groups = new Map<string, WorkspacePeer[]>();
  for (const row of all) {
    const list = groups.get(row.group) ?? [];
    list.push(row);
    groups.set(row.group, list);
  }
  const key = group ?? all[0]?.group;
  const shared =
    data?.common?.filter((item) => item.group === key || (!item.group && groups.size === 1)) ?? [];
  const rows = (key ? groups.get(key) : undefined) ?? [];
  const anchor = reference ?? rows[0];
  const fresh = new Map(index.cases.map((c) => [c.id, c.revision]));
  const matches = rows.filter((r) => r.state === "match");
  const picked = matches.filter((r) => selected.has(r.id));
  const stale = picked.some((row) => fresh.get(row.id) !== row.revision);
  const dirty =
    !data ||
    data.query.previous !== query.previous.trim() ||
    data.query.next !== query.next.trim() ||
    data.query.batchId !== query.batchId;
  const preview = !!data && !!data.query.previous && !dirty;
  const patch = preview && !!data.query.next && data.query.next !== data.query.previous;
  const locked = pending || busy;
  const running = locked || (!data && !error);
  const state = {
    match: gt`Exact match`,
    ambiguous: gt`Several matches. Choose a longer excerpt.`,
    missing: gt`No exact match`,
    locked: gt`Protected passage`,
    unchanged: gt`Exact match`,
    limit: gt`Edit limit reached`,
  };
  const draft = (next: GroupQuery) => {
    setQuery(next);
    compare(null);
    select(new Set());
    setError("");
  };
  const choose = (row: WorkspacePeer | undefined, items: readonly WorkspacePeer[]) => {
    pickGroup(row?.group ?? null);
    pin(null);
    compare(null);
    select(
      new Set(items.filter((r) => r.group === row?.group && r.state === "match").map((r) => r.id)),
    );
  };
  const inspect = (raw: GroupQuery) => {
    const value = { ...raw, previous: raw.previous.trim(), next: raw.next.trim() };
    setQuery(value);
    void send(
      () =>
        client.bots.workspaceResults({
          projectId,
          command: { kind: "compare", methodId, ...value },
        }),
      (result) => {
        const list = result.peers ?? [];
        const first =
          list.find((r) => r.group === key && r.state === "match") ??
          list.find((r) => r.state === "match") ??
          list.find((r) => r.group === key) ??
          list[0];
        setData({ ...result, query: value });
        choose(first, list);
        if (!dirty && !saved && patch && first?.group === key) {
          // A refresh may introduce new matches. Preserve exclusions and
          // never broaden a previously reviewed selection without consent.
          select(
            new Set(
              list
                .filter((r) => r.group === key && r.state === "match" && selected.has(r.id))
                .map((r) => r.id),
            ),
          );
        }
        setSaved(null);
        setConfirmation(null);
      },
      readError,
    );
  };
  const showPair = (left: WorkspacePeer, right: WorkspacePeer) => {
    const read = async (peer: WorkspacePeer) => {
      const record = await client.bots.workspaceCase({ projectId, id: peer.id });
      if (record.revision !== peer.revision || record.taskId !== peer.taskId) throw new Error();
      return workspaceResult(record) ?? "";
    };
    void send(
      () => Promise.all([read(left), read(right)]),
      ([a, b]) => compare({ left, right, a, b }),
      changed,
    );
  };
  const apply = () => {
    if (!data || !picked.length || !patch || !confirm || locked || stale) return;
    void send(
      () =>
        client.bots.workspaceResults({
          projectId,
          command: {
            kind: "apply",
            methodId,
            ...data.query,
            choices: picked.map(({ id, taskId, revision, proof }) => ({
              id,
              taskId,
              revision,
              proof,
            })),
          },
        }),
      (result) => {
        setSaved(result.applied ?? picked.length);
        setConfirmation(null);
        refresh();
      },
      gt`Could not confirm the changes. Check the case copies and refresh before retrying.`,
    );
  };
  const summary = rows[0];
  const selectedCompleted = summary?.phase === "done";
  return (
    <OperationDialog
      title={
        saved ? gt`Updated copies` : confirm ? gt`Review selected changes` : gt`Compare results`
      }
      subject={method.name}
      pending={pending}
      close={close}
      step={saved ? "saved" : confirm ? "confirm" : "compare"}
      error={error || (!saved && stale ? changed : "")}
      actions={
        <>
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => {
              if (!confirm) return close();
              setConfirmation(null);
              setError("");
            }}
          >
            {confirm ? gt`Back` : gt`Close`}
          </Button>
          {saved ? (
            <Button disabled={pending} onClick={() => inspect(initial)}>{gt`Compare again`}</Button>
          ) : confirm ? (
            <Button disabled={locked || stale || !picked.length} onClick={apply}>
              <CheckIcon />
              {gt`Apply to copies`} · {picked.length}
            </Button>
          ) : patch && !stale && matches.length > 0 ? (
            <Button disabled={locked || !picked.length} onClick={() => setConfirmation(picked)}>
              {gt`Review changes`} · {picked.length}
              <ArrowRightIcon />
            </Button>
          ) : (
            <Button disabled={running} onClick={() => inspect(query)}>
              {query.previous.trim() ? gt`Preview changes` : gt`Refresh`}
            </Button>
          )}
        </>
      }
    >
      {saved ? (
        <div className="space-y-3">
          <p role="status" className="font-medium">
            {gt`Updated copies`} · {saved}
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {selectedCompleted
              ? gt`The original approvals are intact. Open a case to copy the edited text or restore the original.`
              : gt`Each case still needs your decision. The edited copy will be used if you approve or return it.`}
          </p>
          <ReviewPages items={picked}>
            {(page) => (
              <ul className="divide-y">
                {page.map((row) => (
                  <li key={row.id}>
                    <button
                      className="block w-full truncate py-2 text-start hover:underline focus-visible:outline-ring"
                      type="button"
                      onClick={() => open(row.id)}
                    >
                      <bdi>{row.name}</bdi>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </ReviewPages>
        </div>
      ) : (
        <>
          {!confirm ? (
            <fieldset disabled={running} className="min-w-0 space-y-3">
              {!!batches.length && (
                <Choice
                  label={gt`Filter by batch`}
                  value={query.batchId ?? "all"}
                  onChange={(v) => inspect({ ...query, batchId: v === "all" ? undefined : v })}
                  options={[
                    { id: "all", name: gt`All case batches and individual cases` },
                    ...batches.map((b) => ({
                      id: b.id,
                      name: b.name + " · " + new Date(b.created).toLocaleString(),
                    })),
                  ]}
                />
              )}
              <div className="grid grid-cols-1 items-end gap-2 sm:grid-cols-2">
                <Field
                  rows={1}
                  label={gt`Exact text`}
                  value={query.previous}
                  onChange={(previous) => draft({ ...query, previous })}
                  limit={400}
                />
                <Field
                  rows={1}
                  label={gt`Replace with`}
                  value={query.next}
                  onChange={(next) => draft({ ...query, next })}
                  limit={1600}
                />
              </div>
              {!!shared.length && (
                <div className="space-y-1">
                  <p className="text-xs text-muted-foreground">{gt`Shared wording across results`}</p>
                  <div className="flex flex-wrap gap-1">
                    {shared.slice(0, 5).map(({ text, count }) => (
                      <Button
                        key={text}
                        size="sm"
                        variant="outline"
                        title={text}
                        onClick={() => inspect({ ...query, previous: text })}
                      >
                        <span className="max-w-40 truncate">
                          <bdi>{text}</bdi>
                        </span>{" "}
                        · {count}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
            </fieldset>
          ) : (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {selectedCompleted
                ? gt`Save a separate copy in each completed case. The approved text and task output stay unchanged.`
                : gt`Update only the selected case copies. Each still needs your decision. No other step will start.`}
            </p>
          )}
          {!data && !error && <p>{gt`Loading workspaces…`}</p>}
          {data?.limited && (
            <p className="text-xs text-muted-foreground">{gt`Only recent results within the size limit are shown. Select a batch to narrow the list.`}</p>
          )}
          {data && !all.length && (
            <p className="py-4 text-sm text-muted-foreground">{gt`Complete a step or wait for a result that is ready to approve. You can compare cases from the same step here.`}</p>
          )}
          {!!all.length && !confirm && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Choice
                  label={gt`Comparable results`}
                  value={key ?? null}
                  onChange={(id) => {
                    if (!running) choose(groups.get(id)?.[0], all);
                  }}
                  options={Array.from(groups, ([id, groupRows]) => {
                    const row = groupRows[0]!;
                    return {
                      id,
                      name:
                        row.step +
                        " · v" +
                        row.version +
                        " · " +
                        (row.phase === "done" ? gt`Completed` : gt`Your decision`) +
                        " · " +
                        groupRows.length,
                    };
                  })}
                />
                <Button size="sm" variant="ghost" disabled={running} onClick={() => inspect(query)}>
                  <RotateCwIcon />
                  {gt`Refresh`}
                </Button>
              </div>
              {pair && <Difference key={pair.left.id + "/" + pair.right.id} pair={pair} />}
              {patch ? (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
                  <p className="text-xs tabular-nums">
                    {gt`Selected`} · {picked.length}/{rows.length}
                  </p>
                  {!!matches.length && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={running}
                      onClick={() =>
                        select(
                          picked.length === matches.length
                            ? new Set()
                            : new Set(matches.map((m) => m.id)),
                        )
                      }
                    >
                      {picked.length === matches.length
                        ? gt`Clear selection`
                        : gt`Select all matches`}
                    </Button>
                  )}
                </div>
              ) : (
                <p className="text-xs leading-relaxed text-muted-foreground">{gt`Compare the full text of two cases or choose a shared phrase. Only a single exact match in each result can be replaced.`}</p>
              )}
            </>
          )}
          {confirm && (
            <p className="text-xs text-muted-foreground" aria-live="polite">
              {gt`Selected`} · {picked.length}/{confirmation?.length}
            </p>
          )}
          <ReviewPages items={confirmation ?? rows} key={key} size={10}>
            {(page) => (
              <ol className="divide-y border-y">
                {page.map((row) => {
                  const include = selected.has(row.id);
                  const isAnchor = anchor?.id === row.id;
                  return (
                    <li key={row.id} className="space-y-2 py-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="min-w-0 flex-1">
                          {patch && row.state === "match" ? (
                            <Check
                              label={row.name}
                              value={include}
                              onChange={(value) => {
                                if (running) return;
                                const next = new Set(selected);
                                if (value) next.add(row.id);
                                else next.delete(row.id);
                                select(next);
                              }}
                            />
                          ) : (
                            <bdi className="block truncate font-medium">{row.name}</bdi>
                          )}
                          {preview && row.state !== "match" && (
                            <span className="text-xs text-muted-foreground">
                              {state[row.state]}
                            </span>
                          )}
                        </div>
                        {!confirm && anchor && rows.length > 1 && (
                          <>
                            <Button
                              aria-pressed={isAnchor}
                              size="sm"
                              variant="ghost"
                              disabled={running || isAnchor}
                              onClick={() => {
                                pin(row);
                                compare(null);
                              }}
                            >
                              <LinkIcon />
                              {isAnchor ? gt`Reference` : gt`Use as reference`}
                            </Button>
                            {!isAnchor && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={running}
                                onClick={() => showPair(anchor, row)}
                              >
                                <Columns2Icon />
                                {gt`Compare`}
                              </Button>
                            )}
                          </>
                        )}
                      </div>
                      <p
                        className="text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere"
                        dir="auto"
                      >
                        {row.before}
                        {preview && row.state === "match" && include ? (
                          <>
                            <del className="bg-destructive/10 text-destructive">{row.match}</del>{" "}
                            <ins className="bg-emerald-500/15 no-underline">{data?.query.next}</ins>
                          </>
                        ) : preview && row.match ? (
                          <mark className="bg-amber-400/25 text-foreground">{row.match}</mark>
                        ) : (
                          row.match
                        )}
                        {row.after}
                      </p>
                    </li>
                  );
                })}
              </ol>
            )}
          </ReviewPages>
        </>
      )}
    </OperationDialog>
  );
}
