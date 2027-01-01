import { useState } from "react";
import { useGT } from "gt-react";
import { ArrowRightIcon, ChevronRightIcon, PlusIcon, RepeatIcon } from "lucide-react";
import {
  needsWorkspaceReview,
  validStandingLabel,
  type StandingWorkspace,
  type StandingWorkspaceRequest,
  type StandingReport,
  type WorkspaceCase,
} from "@t3tools/tasks-contracts/v1";
import { randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { DialogPanel } from "../../../../apps/web/src/components/ui/dialog.tsx";
import { Input } from "../../../../apps/web/src/components/ui/input.tsx";
import { AgentMode, Check, Field, type Roster } from "./Fields.tsx";
import { useCasePhase } from "./WorkspaceCaseView.tsx";

export type SendStanding = (
  id: string,
  command: StandingWorkspaceRequest["command"],
) => Promise<boolean>;

// The same included workspace may appear multiple times in one fixed plan.
function numbered<T>(steps: readonly T[]) {
  return steps.map((step, index) => ({ step, position: index + 1 }));
}
function useRuleState() {
  const gt = useGT();
  return (rule: StandingWorkspace) => {
    switch (rule.state) {
      case "active":
        return rule.started + rule.waiting >= rule.limit
          ? gt`All places reserved`
          : gt`Accepting requests`;
      case "paused":
        return gt`On hold`;
      case "stale":
        return gt`Method or bot changed`;
      case "spent":
        return gt`Run limit reached`;
      case "expired":
        return gt`Expired`;
      case "revoked":
        return gt`Revoked`;
    }
  };
}

export function NumberField({
  title,
  value,
  set,
  max,
}: {
  readonly title: string;
  readonly value: string;
  readonly max: number;
  readonly set: (value: string) => void;
}) {
  return (
    <label className="space-y-1 text-xs text-muted-foreground">
      <span>{title}</span>
      <Input
        type="number"
        inputMode="numeric"
        min={1}
        max={max}
        step={1}
        value={value}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  );
}

export function StandingSetup({
  source,
  roster,
  busy,
  send,
  cancel,
}: {
  readonly source: WorkspaceCase;
  readonly roster: Roster;
  readonly busy: boolean;
  readonly send: SendStanding;
  readonly cancel: () => void;
}) {
  const gt = useGT();
  const [id] = useState(() => randomUUID());
  const [label, setLabel] = useState("");
  const [limit, setLimit] = useState("5");
  const [days, setDays] = useState("7");
  const [parallel, setParallel] = useState("1");
  const [agreed, setAgreed] = useState(false);
  const marker = label.trim();
  const available =
    source.phase === "done" &&
    source.stages.every(
      (s) =>
        roster.get(s.agentId)?.agent.updatedAt === s.agentUpdatedAt &&
        (s.specialists ?? []).every(
          (p) => roster.get(p.agentId)?.agent.updatedAt === p.agentUpdatedAt,
        ),
    );
  const valid = (v: string, max: number) =>
    Number.isInteger(Number(v)) && Number(v) > 0 && Number(v) <= max;
  const budget =
    valid(limit, 100) && valid(days, 90) && valid(parallel, Math.min(10, Number(limit)));
  const ready = available && validStandingLabel(marker) && budget && agreed && !busy;
  return (
    <DialogPanel className="space-y-4 text-sm">
      <p className="font-medium wrap-anywhere">
        <bdi>{source.method.name}</bdi> · v{source.method.version}
      </p>
      <div className="space-y-1.5">
        <Field
          label={gt`Request label`}
          rows={1}
          limit={40}
          placeholder={gt`For example, Contracts`}
          value={label}
          onChange={(text) => {
            setLabel(text);
            setAgreed(false);
          }}
        />
        {marker && !validStandingLabel(marker) ? (
          <p
            role="alert"
            className="text-xs text-destructive"
          >{gt`Start with a letter or digit. Use letters, digits, dots, underscores or hyphens.`}</p>
        ) : null}
        <p className="text-xs text-muted-foreground">{gt`Use New request here or create a personal task in My Tasks in this project. Start its title with this exact label and a space.`}</p>
        <p className="rounded-md bg-muted px-2 py-1.5 text-xs">
          <bdi>{`[${marker || gt`Contracts`}] `}</bdi>
          {gt`Name of the new case`}
        </p>
      </div>
      <div className="space-y-1.5">
        <div className="grid grid-cols-3 items-end gap-3">
          <NumberField title={gt`Total cases`} value={limit} max={100} set={setLimit} />
          <NumberField title={gt`Days`} value={days} max={90} set={setDays} />
          <NumberField
            title={gt`Open at once`}
            value={parallel}
            max={Math.min(10, Number(limit))}
            set={setParallel}
          />
        </div>
        {!budget ? (
          <p
            role="alert"
            className="text-xs text-destructive"
          >{gt`Choose 1–100 cases over 1–90 days. Keep 1–10 cases open, up to your total.`}</p>
        ) : null}
        <p className="text-xs text-muted-foreground">{gt`A case awaiting review keeps its place. Extra requests wait in order up to the total. These limits apply to cases, not to tokens or fees.`}</p>
      </div>
      <div>
        <h3 className="font-medium">{gt`Who receives the title and description`}</h3>
        <ol className="divide-y">
          {numbered(source.stages).map(({ step: s, position }) => {
            const agent = roster.get(s.agentId)?.agent;
            return (
              <li key={position} className="space-y-1 py-2 text-xs">
                <p className="wrap-anywhere">
                  {position}. <bdi>{s.name}</bdi> · <bdi>{s.agentName}</bdi>
                </p>
                {!!s.specialists?.length && (
                  <p>
                    {gt`Parallel work`} · {s.specialists.map((p) => p.agentName).join(", ")}
                  </p>
                )}
                {agent?.updatedAt === s.agentUpdatedAt ? (
                  <AgentMode bot={roster.get(s.agentId)} />
                ) : (
                  <p className="text-destructive">{gt`Unavailable or changed`}</p>
                )}
                <p className="text-muted-foreground wrap-anywhere">
                  {[
                    needsWorkspaceReview(s) ? gt`Owner review` : gt`Automatic handoff`,
                    s.receivePrevious && position > 1 ? gt`Previous result` : null,
                    s.skill?.name,
                    ...s.templates.map((t) => t.name),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </li>
            );
          })}
        </ol>
        <p className="text-xs text-muted-foreground">{gt`Each case uses only its new request and the shared method, including its templates. No files or answers from this case carry over. Bot permissions still apply. A changed method or bot stops new starts.`}</p>
      </div>
      <Check
        value={agreed}
        onChange={setAgreed}
        label={gt`Start cases automatically for new matching tasks from people with access to this project.`}
      />
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" disabled={busy} onClick={cancel}>{gt`Cancel`}</Button>
        <Button
          disabled={!ready}
          onClick={() => {
            if (ready)
              void send(id, {
                kind: "enable",
                source: source.id,
                sourceRevision: source.revision,
                label: marker,
                limit: Number(limit),
                days: Number(days),
                parallel: Number(parallel),
              });
          }}
        >{gt`Enable automatic intake`}</Button>
      </div>
    </DialogPanel>
  );
}

export function StandingList({
  rules,
  open,
}: {
  readonly rules: readonly StandingWorkspace[];
  readonly open: (id: string) => void;
}) {
  const gt = useGT();
  const label = useRuleState();
  if (!rules.length) return null;
  const live = rules.filter(
    (r) => r.state === "active" || r.state === "paused" || r.open > 0 || r.state === "stale",
  );
  const rows = (entries: readonly StandingWorkspace[]) => (
    <ul className="divide-y">
      {entries.map((r) => (
        <li key={r.id}>
          <button
            type="button"
            className="flex w-full items-center gap-2 rounded-md p-2 text-start hover:bg-accent focus-visible:outline-ring"
            onClick={() => open(r.id)}
          >
            <RepeatIcon className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <bdi className="block truncate">
                {r.label} · {r.method.name}
              </bdi>
              <span className="block text-xs text-muted-foreground">
                {label(r)} · {r.started}/{r.limit}
                {r.waiting ? ` · ${gt`Waiting: ${{ count: r.waiting }}`}` : ""}
              </span>
            </span>
            <ChevronRightIcon className="size-4 shrink-0" />
          </button>
        </li>
      ))}
    </ul>
  );
  return (
    <section className="space-y-1">
      <h3 className="font-medium">{gt`Ongoing processes`}</h3>
      {rows(live)}
      {live.length < rules.length ? (
        <details>
          <summary className="cursor-pointer text-xs text-muted-foreground">{gt`Past processes`}</summary>
          {rows(rules.filter((r) => !live.includes(r)))}
        </details>
      ) : null}
    </section>
  );
}

export function StandingDetail({
  report,
  busy,
  send,
  open,
}: {
  readonly report: StandingReport;
  readonly busy: boolean;
  readonly send: SendStanding;
  readonly open: (id: string) => void;
}) {
  const gt = useGT();
  const status = useRuleState();
  const phase = useCasePhase();
  const { rule, steps, entries } = report;
  const [confirm, setConfirm] = useState(false);
  const [draft, setDraft] = useState<{ name: string; description: string; id: string } | null>(
    null,
  );
  const active = rule.state === "active";
  const available = active && rule.started + rule.waiting < rule.limit;
  const act = (kind: "pause" | "resume" | "revoke") =>
    void send(rule.id, { kind, revision: rule.revision }).then((ok) => {
      if (ok) setConfirm(false);
    });
  const submit = () => {
    if (!available || busy || !draft?.name.trim()) return;
    void send(rule.id, {
      kind: "submit",
      revision: rule.revision,
      requestId: draft.id,
      name: draft.name.trim(),
      description: draft.description,
    }).then((ok) => {
      if (ok) setDraft(null);
    });
  };
  return (
    <DialogPanel className="space-y-4 text-sm">
      <div>
        <h3 className="font-medium wrap-anywhere">
          <bdi>{rule.label}</bdi> · {status(rule)}
        </h3>
        <p className="text-xs text-muted-foreground wrap-anywhere">
          <bdi>{rule.method.name}</bdi> · v{rule.method.version} ·{" "}
          {gt`Ends ${{ date: new Date(rule.expiresAt).toLocaleString() }}`}
        </p>
        <p className="mt-2 text-xs">
          {gt`Started ${{ started: rule.started }} of ${{ limit: rule.limit }} · Open ${{ open: rule.open }} of ${{ places: rule.parallel }} · Waiting ${{ waiting: rule.waiting }}`}
        </p>
      </div>
      {active || rule.state === "paused" ? (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            {available && !draft ? (
              <Button
                size="sm"
                disabled={busy}
                onClick={() => setDraft({ name: "", description: "", id: randomUUID() })}
              >
                <PlusIcon />
                {gt`New request`}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => act(active ? "pause" : "resume")}
            >
              {active ? gt`Pause intake` : gt`Resume intake`}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirm(!confirm)}>
              {gt`Revoke`}
            </Button>
          </div>
          {confirm ? (
            <div className="space-y-2 rounded-md border p-3">
              <p>{gt`Revoke this rule and discard waiting requests? Personal tasks stay in My Tasks. Open cases continue unless stopped individually.`}</p>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => setConfirm(false)}
              >{gt`Cancel`}</Button>{" "}
              <Button
                size="sm"
                disabled={busy}
                onClick={() => act("revoke")}
              >{gt`Revoke intake`}</Button>
            </div>
          ) : null}
          <p className="text-xs text-muted-foreground">
            {available
              ? gt`In My Tasks, start a new personal task title with [${{ label: rule.label }}] and a space. Existing tasks, edits, routines and scheduled deferrals do not qualify.`
              : active
                ? gt`All remaining places are reserved. New tasks stay in My Tasks only.`
                : gt`Waiting requests resume in order. Tasks created during the pause are excluded.`}
          </p>
          <p className="text-xs text-muted-foreground">
            {gt`Pausing holds the queue. Open cases continue separately. Editing a waiting task skips it. The original task stays yours to close.`}
          </p>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">{gt`No further cases will start under this rule. To set up another run, open a completed case.`}</p>
      )}
      <div className="space-y-1">
        <p className="text-xs text-muted-foreground">{gt`Who receives the title and description`}</p>
        <ol className="text-xs">
          {numbered(steps).map(({ step: s, position }) => (
            <li key={position} className="wrap-anywhere">
              <bdi>{s.agent}</bdi> · <bdi>{s.name}</bdi>
              {position > 1 && s.previous ? ` · ${gt`Previous result`}` : ""}
              {s.review ? ` · ${gt`Owner review`}` : ""}
            </li>
          ))}
        </ol>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => open(rule.source)}>
          {gt`Open original case`}
          <ArrowRightIcon />
        </Button>
      </div>
      {draft ? (
        <div className="space-y-2 rounded-md border p-3">
          <p className="font-medium">{gt`New request`}</p>
          <Field
            label={gt`Case title`}
            rows={1}
            limit={160}
            value={draft.name}
            onChange={(name) => setDraft({ ...draft, name })}
          />
          <Field
            label={gt`New case details`}
            rows={4}
            value={draft.description}
            onChange={(description) => setDraft({ ...draft, description })}
          />
          <p className="text-xs text-muted-foreground">
            {gt`This creates a personal task and queues its title and description for the bots above. No previous case data is added.`}
          </p>
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => setDraft(null)}
            >{gt`Cancel`}</Button>
            <Button size="sm" disabled={busy || !available || !draft.name.trim()} onClick={submit}>
              {gt`Create and queue`}
            </Button>
          </div>
        </div>
      ) : null}
      <section>
        <h3 className="font-medium">{gt`Requests`}</h3>
        {!entries.length ? (
          <p className="text-xs text-muted-foreground">{gt`No matching requests yet. No bot runs while waiting.`}</p>
        ) : null}
        <ol className="divide-y">
          {entries.map((item) => (
            <li key={item.taskId} className="flex items-center gap-2 py-2">
              <span className="min-w-0 flex-1">
                {item.name ? <bdi className="block truncate">{item.name}</bdi> : null}
                <span className="text-xs text-muted-foreground">
                  {new Date(item.at).toLocaleString()} ·{" "}
                  {item.phase
                    ? phase(item.phase)
                    : item.status === "waiting"
                      ? gt`In queue`
                      : item.status === "changed"
                        ? gt`Skipped. The task changed.`
                        : item.status === "invalid"
                          ? gt`Skipped. Limit the title to 160 characters and the details to 4,000.`
                          : gt`Not started`}
                </span>
              </span>
              {item.caseId ? (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => open(item.caseId!)}
                >
                  {gt`Open case`}
                </Button>
              ) : null}
            </li>
          ))}
        </ol>
      </section>
    </DialogPanel>
  );
}
