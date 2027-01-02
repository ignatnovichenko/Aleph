import { useState, useEffect, useRef } from "react";
import { useGT } from "gt-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  type WorkProfile,
  type WorkRule,
  MAX_ACTIVE_PREFERENCE_CHARS,
  activeRuleSize,
  BOTS_RPC_METHODS,
} from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";
import { useEnvironmentSessionId } from "../../../../apps/web/src/state/session.ts";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { useTasksWebAccess, readTasksWebClient } from "../environmentApi.ts";
import { noticeCorrections, type Candidate } from "./correctionPattern.ts";

interface Props {
  environmentId: EnvironmentId;
  candidates: readonly Candidate[];
  text: string;
}

// Only the owner sees this suggestion after a delivered correction. A bot
// cannot promote its own input, and closing the receipt never saves a rule.
export function CorrectionRule({ environmentId, candidates, text }: Props) {
  const gt = useGT();
  const access = useTasksWebAccess(environmentId);
  const nonce = useEnvironmentSessionId(environmentId);
  const allowed =
    useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.setPreferences) &&
    access.canReadAgents &&
    access.canMutateAgents;
  const [rows, setRows] = useState<readonly Candidate[]>([]);
  const [chosen, setChosen] = useState(0);
  const [opened, setOpen] = useState(false);
  const start = useRef<Promise<readonly Candidate[]> | null>(null);
  useEffect(() => {
    if (!allowed || !candidates.length) return;
    let live = true;
    start.current ??= readTasksWebClient(environmentId)
      .bots.list({})
      .then((bots) => {
        const eligible = candidates.filter((r) =>
          bots.some(
            (b) =>
              b.agent.id === r.address.agentId &&
              b.agent.enabled &&
              !b.agent.archivedAt &&
              b.projectId === r.address.projectId,
          ),
        );
        return noticeCorrections(environmentId, String(nonce), text, eligible);
      });
    void start.current.then(
      (list) => {
        if (live) setRows([...list].sort((a, b) => Number(!!b.repeated) - Number(!!a.repeated)));
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [environmentId, allowed, candidates, text, nonce]);
  const selected = rows[chosen];
  if (!allowed || !selected) return null;
  return (
    <section className="space-y-2 border-t pt-3 text-sm">
      <p className="text-muted-foreground text-xs">
        {rows.some((row) => row.repeated)
          ? gt`You made the same correction in another task this session. Keep it as a rule for one bot?`
          : gt`This update only applies to the selected tasks. You can save a reusable rule separately.`}
      </p>
      {!opened ? (
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>{gt`Make a rule`}</Button>
      ) : (
        <>
          {rows.length > 1 && (
            <select
              className="w-full rounded-md border bg-background p-2"
              aria-label={gt`Choose one bot`}
              value={chosen}
              onChange={(event) => setChosen(Number(event.target.value))}
            >
              {rows.map((r, i) => (
                <option key={r.address.taskId} value={i}>
                  {r.worker} · {r.project ?? r.address.projectId}
                </option>
              ))}
            </select>
          )}
          <SaveRule
            key={selected.address.taskId}
            environmentId={environmentId}
            selected={selected}
            text={text}
          />
        </>
      )}
    </section>
  );
}

function SaveRule({
  environmentId,
  selected,
  text,
}: {
  environmentId: EnvironmentId;
  selected: Candidate;
  text: string;
}) {
  const gt = useGT();
  const [value, setValue] = useState(text);
  const [jobs, setJobs] = useState(false);
  const [original, setOriginal] = useState<WorkProfile>();
  const [saved, setSaved] = useState<WorkProfile>();
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const { agentId, projectId } = selected.address;
  const { worker } = selected;
  useEffect(() => {
    let live = true;
    void readTasksWebClient(environmentId)
      .bots.preferences({ agentId, projectId })
      .then(
        (profile) => {
          if (live) setOriginal(profile);
        },
        () => {
          if (live) setError(true);
        },
      );
    return () => {
      live = false;
    };
  }, [agentId, projectId, environmentId]);
  const trimmed = value.trim();
  const already = original?.preferences.rules.some((r) => r.text === trimmed);
  const suspended =
    !!original &&
    !original.preferences.enabled &&
    original.preferences.rules.some((r) => r.enabled);
  const lengthOK =
    !!original &&
    trimmed.length > 0 &&
    trimmed.length <= 600 &&
    activeRuleSize(original.preferences) + trimmed.length <= MAX_ACTIVE_PREFERENCE_CHARS;
  const apply = async () => {
    if (!original || busy || error) return;
    setBusy(true);
    try {
      const rule: WorkRule = {
        id: crypto.randomUUID(),
        kind: "process",
        text: trimmed,
        includeInJobs: jobs,
        enabled: true,
        origin: selected.repeated ? "repeated" : "correction",
      };
      const result = await readTasksWebClient(environmentId).bots.setPreferences({
        agentId,
        projectId,
        expectedVersion: saved?.version ?? original.version,
        preferences: saved
          ? original.preferences
          : {
              ...original.preferences,
              enabled: true,
              rules: [...original.preferences.rules, rule],
            },
      });
      if (saved) {
        setSaved(undefined);
        setOriginal(result);
      } else setSaved(result);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2">
      <p className="font-medium">
        {worker} · {selected.project ?? projectId}
      </p>
      {saved ? (
        <p>{gt`Rule saved. You can edit or remove it in this bot’s preferences.`}</p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">{gt`Keep only what should apply next time. Remove client data, secrets and one-off instructions.`}</p>
          <Textarea
            aria-label={gt`Reusable rule`}
            rows={3}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              className="accent-foreground"
              checked={jobs}
              onChange={(e) => setJobs(e.target.checked)}
            />
            {gt`Also apply to background tasks`}
          </label>
          {suspended ? (
            <p>{gt`The bot’s rules are paused. Review them in preferences before enabling them again.`}</p>
          ) : already ? (
            <p>{gt`This rule is already saved.`}</p>
          ) : original && !lengthOK ? (
            <p>{gt`Shorten the rule to fit your preferences. Each rule can have up to 600 characters.`}</p>
          ) : null}
        </>
      )}
      {error ? (
        <p role="alert">{gt`Open the bot’s current preferences to check what was saved. No changes were retried.`}</p>
      ) : (
        <Button
          size="sm"
          variant={saved ? "outline" : "default"}
          disabled={busy || (!saved && (!lengthOK || already || suspended))}
          onClick={() => void apply()}
        >
          {saved ? gt`Undo rule` : gt`Save for this bot`}
        </Button>
      )}
    </div>
  );
}
