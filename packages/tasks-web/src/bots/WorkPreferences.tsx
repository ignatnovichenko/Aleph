import { useState, useRef, useEffect } from "react";
import { useGT } from "gt-react";
import { CopyIcon, PlusIcon, SlidersHorizontalIcon, Trash2Icon } from "lucide-react";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  type WorkPreferences,
  type WorkProfile,
  type Bot,
  type WorkRule,
  MAX_ACTIVE_PREFERENCE_CHARS,
  activeRuleSize,
} from "@t3tools/tasks-contracts/v1";
import { useEnvironmentSessionId } from "../../../../apps/web/src/state/session.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";
import { Switch } from "../../../../apps/web/src/components/ui/switch.tsx";
import {
  SettingsRow,
  SettingsSection,
} from "../../../../apps/web/src/components/settings/settingsLayout.tsx";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogDescription,
} from "../../../../apps/web/src/components/ui/dialog.tsx";
import { readTasksWebClient } from "../environmentApi.ts";
import { useBots } from "./botData.tsx";

interface Props {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly editable: boolean;
}

export function ProjectPreferences(props: Props) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const nonce = useEnvironmentSessionId(props.environmentId);
  return (
    <SettingsSection title={gt`Working preferences`} hideTitle>
      <SettingsRow
        title={gt`Working preferences`}
        description={gt`How this bot responds, checks sources and brings decisions to you in this project. Separate from its memory.`}
        control={
          <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
            <SlidersHorizontalIcon className="size-3.5" />
            {gt`Review preferences`}
          </Button>
        }
      />
      {open ? (
        <PreferencesDialog
          key={JSON.stringify([
            props.environmentId,
            props.bot.agent.id,
            props.bot.projectId,
            nonce,
          ])}
          {...props}
          close={() => setOpen(false)}
        />
      ) : null}
    </SettingsSection>
  );
}

const selectClass = "h-8 min-w-0 max-w-full truncate rounded-lg border bg-background px-2 text-sm";
function PreferencesDialog({ bot, environmentId, editable, close }: Props & { close: () => void }) {
  const gt = useGT();
  const [stored, setStored] = useState<WorkProfile>();
  const [draft, setDraft] = useState<WorkPreferences>();
  const [sending, setSending] = useState(false);
  const [conflict, setConflict] = useState<WorkProfile>();
  const [discard, setDiscard] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [from, setFrom] = useState("");
  const [source, setSource] = useState<WorkProfile>();
  const sourceRev = useRef(0);
  const saved = useRef(false);
  const { bots } = useBots(environmentId);
  const others = bots.filter(
    (b) =>
      b.agent.id !== bot.agent.id && b.projectId === bot.projectId && b.agent.archivedAt === null,
  );
  const readOnly = !editable || sending;
  const active = draft ? activeRuleSize(draft) : 0;
  const dirty = draft && stored && JSON.stringify(stored.preferences) !== JSON.stringify(draft);
  const kinds = {
    format: gt`Response format`,
    checking: gt`Verification`,
    process: gt`How to work`,
    context: gt`Context`,
    decisions: gt`When to ask`,
  };
  const hints = {
    format: gt`Lead with the decision. Put supporting numbers below it.`,
    checking: gt`For each total, link to the invoice and show the calculation.`,
    process: gt`Compare incoming orders with available stock before proposing delivery dates.`,
    context: gt`Use the project’s signed contract as the source for payment terms.`,
    decisions: gt`Ask me before agreeing to any change in payment terms.`,
  };
  const levels = {
    respond: gt`Answer the request`,
    remind: gt`Flag relevant commitments`,
    suggest: gt`Suggest a next step and explain why`,
  };
  useEffect(() => {
    let live = true;
    const client = readTasksWebClient(environmentId);
    void client.bots.preferences({ agentId: bot.agent.id, projectId: bot.projectId }).then(
      (profile) => {
        if (!live) return;
        setStored(profile);
        setDraft(profile.preferences);
        setError("");
        setConflict(undefined);
      },
      () => {
        if (live) setError(gt`Could not load preferences for this project.`);
      },
    );
    return () => {
      live = false;
    };
  }, [environmentId, bot.agent.id, bot.projectId, reload]);
  const patch = (part: Partial<WorkPreferences>) => {
    if (draft && !readOnly) {
      setDraft({ ...draft, ...part });
      setDiscard(false);
    }
  };
  const update = (id: string, part: Partial<WorkRule>) =>
    patch({ rules: (draft?.rules ?? []).map((r) => (r.id === id ? { ...r, ...part } : r)) });
  function add(rule?: WorkRule) {
    patch({
      enabled: true,
      rules: [
        ...(draft?.rules ?? []),
        {
          id: crypto.randomUUID(),
          kind: rule?.kind ?? "format",
          enabled: true,
          includeInJobs: false,
          text: rule?.text ?? "",
        },
      ],
    });
  }
  async function copyFrom(id: string) {
    const version = ++sourceRev.current;
    setFrom(id);
    setSource(undefined);
    setError("");
    const other = others.find((o) => o.agent.id === id);
    if (!other) return;
    try {
      const data = await readTasksWebClient(environmentId).bots.preferences({
        agentId: other.agent.id,
        projectId: other.projectId,
      });
      if (version === sourceRev.current) setSource(data);
    } catch {
      if (version === sourceRev.current) setError(gt`Could not load rules from this bot.`);
    }
  }
  const lines = draft?.rules.map((r) => r.text.trim()) ?? [];
  const valid =
    active <= MAX_ACTIVE_PREFERENCE_CHARS &&
    !lines.includes("") &&
    new Set(lines).size === lines.length;
  const save = async () => {
    if (!draft || !stored || !valid || !dirty || readOnly || conflict || saved.current) return;
    saved.current = true;
    setSending(true);
    setError("");
    const client = readTasksWebClient(environmentId);
    try {
      const result = await client.bots.setPreferences({
        agentId: stored.agentId,
        projectId: stored.projectId,
        expectedVersion: stored.version,
        preferences: { ...draft, rules: draft.rules.map((r) => ({ ...r, text: r.text.trim() })) },
      });
      setStored(result);
      setDraft(result.preferences);
      close();
    } catch {
      const newer = await client.bots
        .preferences({ agentId: stored.agentId, projectId: stored.projectId })
        .catch(() => undefined);
      if (newer && newer.version !== stored.version) setConflict(newer);
      else setError(gt`Your edits are still here. The preferences could not be saved.`);
    } finally {
      setSending(false);
      saved.current = false;
    }
  };
  const cancel = () => {
    if (!sending) {
      if (dirty) setDiscard(true);
      else close();
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) cancel();
      }}
    >
      <DialogPopup bottomStickOnMobile className="sm:max-w-xl" showCloseButton={!sending}>
        <DialogHeader>
          <DialogTitle className="pe-5">{gt`Working preferences`}</DialogTitle>
          <DialogDescription>
            {bot.agent.name} ·{" "}
            {gt`This project only. A one-time request can override these rules without changing them.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-4">
          {!draft && !error ? (
            <p className="text-sm text-muted-foreground">{gt`Loading preferences…`}</p>
          ) : null}
          {draft ? (
            <>
              <label className="flex items-center justify-between gap-4 text-sm font-medium">
                {gt`Apply these preferences`}
                <Switch
                  checked={draft.enabled}
                  aria-label={gt`Apply these preferences`}
                  disabled={readOnly}
                  onCheckedChange={(v) => patch({ enabled: Boolean(v) })}
                />
              </label>
              <label className="flex flex-wrap items-center justify-between gap-2 text-sm">
                {gt`In conversation`}
                <select
                  className={selectClass}
                  value={draft.initiative}
                  disabled={readOnly}
                  onChange={(e) =>
                    patch({
                      initiative: e.target.value as WorkPreferences["initiative"],
                      enabled: true,
                    })
                  }
                >
                  {Object.entries(levels).map(([v, label]) => (
                    <option key={v} value={v}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <p className="text-xs leading-relaxed text-muted-foreground">{gt`Rules guide replies. They cannot grant access, spend money or authorize sending. Background jobs use only the rules you select below.`}</p>
              <div className="space-y-2.5">
                {draft.rules.map((rule, i) => (
                  <div key={rule.id} className="space-y-2 rounded-xl border p-3">
                    <div className="flex items-center gap-2">
                      <select
                        aria-label={gt`Rule category`}
                        className={selectClass}
                        value={rule.kind}
                        disabled={readOnly}
                        onChange={(e) =>
                          update(rule.id, { kind: e.target.value as WorkRule["kind"] })
                        }
                      >
                        {Object.entries(kinds).map(([id, label]) => (
                          <option key={id} value={id}>
                            {label}
                          </option>
                        ))}
                      </select>
                      <Switch
                        className="ms-auto"
                        checked={rule.enabled}
                        aria-label={gt`Apply rule ${{ n: i + 1 }}`}
                        disabled={readOnly}
                        onCheckedChange={(v) => update(rule.id, { enabled: Boolean(v) })}
                      />
                      <Button
                        variant="ghost"
                        size="xs"
                        aria-label={gt`Delete rule ${{ n: i + 1 }}`}
                        disabled={readOnly}
                        onClick={() =>
                          patch({ rules: draft.rules.filter((r) => r.id !== rule.id) })
                        }
                      >
                        <Trash2Icon className="size-3.5" />
                      </Button>
                    </div>
                    {rule.origin && (
                      <p className="text-xs text-muted-foreground">
                        {rule.origin === "repeated"
                          ? gt`Saved from a repeated correction`
                          : gt`Saved from a task correction`}
                      </p>
                    )}
                    <Textarea
                      value={rule.text}
                      aria-label={gt`Preference ${{ n: i + 1 }}`}
                      onChange={(e) => update(rule.id, { text: e.target.value })}
                      maxLength={600}
                      disabled={readOnly}
                      placeholder={hints[rule.kind]}
                      className="min-h-16"
                    />
                    <label className="flex items-center gap-2 text-xs text-muted-foreground">
                      <input
                        type="checkbox"
                        className="accent-foreground"
                        checked={rule.includeInJobs}
                        disabled={readOnly}
                        onChange={(event) =>
                          update(rule.id, { includeInJobs: event.target.checked })
                        }
                      />
                      {gt`Also apply to background tasks`}
                    </label>
                  </div>
                ))}
              </div>
              {editable ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="outline" disabled={sending} onClick={() => add()}>
                    <PlusIcon className="size-3.5" />
                    {gt`Add a rule`}
                  </Button>
                  {others.length ? (
                    <select
                      className={selectClass}
                      value={from}
                      disabled={sending}
                      aria-label={gt`Copy from another bot`}
                      onChange={(event) => void copyFrom(event.target.value)}
                    >
                      <option value="">{gt`Copy from another bot`}</option>
                      {others.map((b) => (
                        <option key={b.agent.id} value={b.agent.id}>
                          {b.agent.name}
                        </option>
                      ))}
                    </select>
                  ) : null}
                  <span className="ms-auto text-xs tabular-nums text-muted-foreground">
                    {active} / {MAX_ACTIVE_PREFERENCE_CHARS}
                  </span>
                </div>
              ) : null}
              {source && others.some((b) => b.agent.id === source.agentId) ? (
                <section className="space-y-2 rounded-lg bg-muted/50 p-3 text-xs">
                  <p>
                    {source.preferences.rules.length
                      ? gt`Choose a rule to copy. Memory and background permissions stay with the original bot.`
                      : gt`This bot has no saved rules.`}
                  </p>
                  {source.preferences.rules.map((r) => (
                    <div key={r.id} className="flex items-center gap-3">
                      <p className="min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
                        {r.text}
                      </p>
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={readOnly || lines.includes(r.text)}
                        onClick={() => add(r)}
                      >
                        <CopyIcon className="size-3.5" />
                        {gt`Copy`}
                      </Button>
                    </div>
                  ))}
                </section>
              ) : null}
              {!valid ? (
                <p className="text-xs text-destructive">{gt`Give each rule distinct text and keep active rules within the character limit.`}</p>
              ) : null}
              {conflict ? (
                <div role="alert" className="space-y-2 rounded-lg border p-3 text-sm">
                  <p>{gt`Someone changed these preferences. Compare the saved version with your draft above before replacing either.`}</p>
                  <div className="select-text space-y-1 text-xs">
                    <b>
                      {conflict.preferences.enabled
                        ? levels[conflict.preferences.initiative]
                        : gt`Off`}
                    </b>
                    {conflict.preferences.rules.map((r) => (
                      <p key={r.id}>
                        {kinds[r.kind]} · {r.enabled ? gt`On` : gt`Off`} ·{" "}
                        {r.includeInJobs ? gt`Background tasks` : gt`Chat only`} · {r.text}
                      </p>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        setStored(conflict);
                        setDraft(conflict.preferences);
                        setConflict(undefined);
                      }}
                    >{gt`Load saved version`}</Button>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        setStored(conflict);
                        setConflict(undefined);
                      }}
                    >{gt`Keep my draft`}</Button>
                  </div>
                </div>
              ) : null}
            </>
          ) : null}
          {error ? (
            <div role="alert" className="text-xs text-destructive">
              {error}
              {!draft ? (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => setReload((n) => n + 1)}
                >{gt`Retry`}</Button>
              ) : null}
            </div>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          {discard ? (
            <>
              <span className="me-auto text-sm">{gt`Discard these edits?`}</span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setDiscard(false)}
              >{gt`Keep editing`}</Button>
              <Button size="sm" variant="destructive" onClick={close}>{gt`Discard`}</Button>
            </>
          ) : (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={sending}
                onClick={cancel}
              >{gt`Close`}</Button>
              {editable ? (
                <Button
                  disabled={sending || !valid || !dirty || Boolean(conflict)}
                  size="sm"
                  onClick={() => void save()}
                >{gt`Save preferences`}</Button>
              ) : null}
            </>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
