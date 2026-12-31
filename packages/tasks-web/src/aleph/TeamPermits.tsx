import { useState, useRef } from "react";
import { useGT } from "gt-react";
import { SendIcon, Settings2Icon, CircleStopIcon, UsersRoundIcon } from "lucide-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  Bot,
  LeadDirection,
  LeadScope,
  TeamPermit,
  GrantTeam,
} from "@t3tools/tasks-contracts/v1";
import { randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";

type Shared = {
  environmentId: EnvironmentId;
  scope: LeadScope;
  reload: () => void;
  onOpen: (id: string) => void;
};
type Setup = Shared & { direction: LeadDirection; bots: readonly Bot[]; onClose: () => void };
const inputStyle =
  "w-full rounded-md border bg-background px-2.5 py-1.5 focus-visible:ring-2 focus-visible:ring-ring/40";

export function PermitEditor({ scope, environmentId, direction, bots, reload, onClose }: Setup) {
  const gt = useGT();
  const [purpose, setPurpose] = useState("");
  const [askBefore, setBoundary] = useState(
    gt`Ask me before changing an original, making a commitment, spending money or sending anything outside this project.`,
  );
  const [limit, setLimit] = useState(3);
  const [days, setDays] = useState(7);
  const [budget, setBudget] = useState(direction.brief.tokenBudget?.toString() ?? "");
  const [id] = useState(() => randomUUID());
  const [roles, setRoles] = useState(() => direction.brief.team?.members.map((m) => m.role) ?? []);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const lock = useRef(false);
  const team = direction.brief.team;
  if (!team) return null;
  const roster = new Map(bots.map((b) => [b.agent.id, b]));
  const available = team.members.every((m) => {
    const bot = roster.get(m.agentId);
    return (
      bot &&
      bot.projectId === scope.projectId &&
      bot.agent.runOn === null &&
      bot.agent.enabled &&
      !bot.agent.archivedAt &&
      bot.agent.config.runtimeMode === "approval-required"
    );
  });
  const valid =
    available &&
    purpose.trim() &&
    roles.every((s) => s.trim()) &&
    askBefore.trim() &&
    Number.isSafeInteger(limit) &&
    limit > 0 &&
    Number.isSafeInteger(days) &&
    days > 0 &&
    days <= 30 &&
    (!budget ||
      (Number.isSafeInteger(Number(budget)) &&
        Number(budget) > 0 &&
        Number(budget) <= 10_000_000_000));
  const save = async () => {
    if (!valid || lock.current) return;
    lock.current = true;
    setSaving(true);
    setFailed(false);
    const grant: GrantTeam = {
      ...scope,
      id,
      origin: direction.id,
      version: direction.version,
      days,
      limit,
      purpose: purpose.trim(),
      askBefore: askBefore.trim(),
      team: { ...team, members: team.members.map((m, i) => ({ ...m, role: roles[i]!.trim() })) },
      assignments: team.members.map(({ agentId }) => {
        const part = direction.run?.assignments.find((a) => a.agentId === agentId);
        return {
          agentId,
          agentUpdatedAt: roster.get(agentId)!.agent.updatedAt,
          after: part?.after ?? [],
          review: !!part?.review,
        };
      }),
      ...(budget ? { tokenBudget: Number(budget) } : {}),
    };
    try {
      await readTasksWebClient(environmentId).bots.grantTeam(grant);
      reload();
      onClose();
    } catch {
      setFailed(true);
    } finally {
      lock.current = false;
      setSaving(false);
    }
  };
  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-5 text-sm">
      <h3 className="font-medium">
        {gt`Authorize the lead to assign work`} · {team.name}
      </h3>
      <p className="text-muted-foreground">{gt`Your lead can send your next matching message to this team without another launch confirmation. The model decides whether it fits. Each member receives the whole message and their role. Prior conversations, files and results are not attached.`}</p>
      <label className="block space-y-1.5">
        <span>{gt`When should the lead use this team?`}</span>
        <Textarea
          maxLength={480}
          rows={2}
          placeholder={gt`For drafting replies about delivery dates when both dates are in my message`}
          value={purpose}
          onChange={(e) => setPurpose(e.target.value)}
        />
      </label>
      <div className="space-y-3">
        <p className="text-xs text-muted-foreground">{gt`Check what the team will reuse. Remove client details from the roles before continuing. Project permissions and model memory still apply.`}</p>
        {team.members.map((m, i) => {
          const bot = roster.get(m.agentId);
          return (
            <label key={m.agentId} className="block space-y-1">
              <span>
                {bot?.agent.name ?? gt`Unavailable`}
                {m.agentId === team.leadId ? " · " + gt`Team lead` : ""} ·{" "}
                {bot?.agent.config.modelSelection.model}
              </span>
              <Textarea
                rows={2}
                value={roles[i] ?? ""}
                maxLength={500}
                onChange={(e) => setRoles(roles.map((t, j) => (i === j ? e.target.value : t)))}
              />
            </label>
          );
        })}
      </div>
      <label className="block space-y-1">
        <span>{gt`Decisions reserved for me`}</span>
        <Textarea
          maxLength={1000}
          rows={2}
          value={askBefore}
          onChange={(e) => setBoundary(e.target.value)}
        />
      </label>
      <div className="grid gap-3 sm:grid-cols-3">
        <label>
          {gt`Number of launches`}
          <input
            className={inputStyle}
            type="number"
            min={1}
            value={limit || ""}
            onChange={(e) => setLimit(Number(e.target.value))}
          />
        </label>
        <label>
          {gt`Days of access`}
          <input
            className={inputStyle}
            type="number"
            min={1}
            max={30}
            value={days || ""}
            onChange={(e) => setDays(Number(e.target.value))}
          />
        </label>
        <label>
          {gt`Tokens per run`}
          <input
            className={inputStyle}
            type="number"
            min={1}
            placeholder={gt`Optional`}
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
          />
        </label>
      </div>
      <p className="text-xs text-muted-foreground">{gt`The token threshold pauses the next stage. Work in progress may exceed it. Saving replaces any previous permission for this direction.`}</p>
      {!available && (
        <p role="alert">{gt`Choose local specialists with approval required. Use a reviewed launch for remote or broader access.`}</p>
      )}
      {failed && (
        <p
          role="alert"
          className="text-destructive"
        >{gt`The team or its permissions changed. Reopen this direction.`}</p>
      )}
      <div className="flex items-center justify-end gap-2">
        <Button variant="ghost" onClick={onClose} disabled={saving}>{gt`Cancel`}</Button>
        <Button
          disabled={!valid || saving}
          onClick={() => void save()}
        >{gt`Allow delegation`}</Button>
      </div>
    </div>
  );
}

export function AuthorizedTeam({
  scope,
  environmentId,
  permit,
  reload,
  onOpen,
  onEdit,
}: Shared & { permit: TeamPermit; onEdit: () => void }) {
  const gt = useGT();
  const access = useTasksWebAccess(environmentId);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(false);
  const [requestId, setRequest] = useState(() => randomUUID());
  const lock = useRef(false);
  const operate = async (revoke: boolean) => {
    if (lock.current) return;
    lock.current = true;
    setSending(true);
    setError(false);
    try {
      const client = readTasksWebClient(environmentId).bots;
      if (revoke) await client.revokeTeam({ ...scope, id: permit.id });
      else {
        const ticket = await client.dispatchTeam({
          ...scope,
          id: permit.id,
          requestId,
          request: text.trim(),
        });
        setText("");
        setRequest(randomUUID());
        onOpen(ticket.direction);
      }
      reload();
    } catch {
      setError(true);
      reload();
    } finally {
      lock.current = false;
      setSending(false);
    }
  };
  const state = permit.status;
  return (
    <section className="space-y-3 rounded-xl border p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <UsersRoundIcon className="size-4" />
        <strong>{permit.team.name}</strong>
        <span className="text-xs text-muted-foreground">
          {state === "active"
            ? gt`Allowed`
            : state === "changed"
              ? gt`Team changed`
              : state === "spent"
                ? gt`Launch limit reached`
                : state === "revoked"
                  ? gt`Revoked`
                  : gt`Expired`}
        </span>
        <div className="ms-auto flex gap-1">
          {permit.lastDirection && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onOpen(permit.lastDirection!)}
            >{gt`Latest assignment`}</Button>
          )}
          {access.canMutateAgents && (
            <Button size="sm" variant="ghost" disabled={sending} onClick={onEdit}>
              <Settings2Icon />
              {gt`Edit`}
            </Button>
          )}
        </div>
      </div>
      <p className="whitespace-pre-wrap wrap-anywhere" dir="auto">
        {permit.purpose}
      </p>
      <p className="text-xs text-muted-foreground">
        {gt`Launches`} · {permit.used}/{permit.limit} · {gt`Until`}{" "}
        {new Date(permit.until).toLocaleString()}
      </p>
      <details>
        <summary className="cursor-pointer text-xs text-muted-foreground">{gt`Roles and boundaries`}</summary>
        <ul className="my-2 list-disc ps-4">
          {permit.team.members.map((m) => (
            <li key={m.agentId}>{m.role}</li>
          ))}
        </ul>
        <p>{permit.askBefore}</p>
      </details>
      {access.canMutateAgents && state === "active" && (
        <>
          <Textarea
            maxLength={1800}
            placeholder={gt`Assign a new task to this team now`}
            value={text}
            disabled={sending}
            onChange={(e) => {
              setText(e.target.value);
              setRequest(randomUUID());
              setError(false);
            }}
          />
          <div className="flex flex-wrap justify-between gap-2">
            <Button
              variant="ghost"
              size="sm"
              title={gt`Stop future launches. Current tasks stay in the queue.`}
              onClick={() => void operate(true)}
              disabled={sending}
            >
              <CircleStopIcon />
              {gt`Revoke access`}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={sending || !text.trim() || !access.canMutateTasks}
              onClick={() => void operate(false)}
            >
              <SendIcon />
              {gt`Start team`}
            </Button>
          </div>
        </>
      )}
      {error && (
        <p
          className="text-destructive"
          role="alert"
        >{gt`Check recent work before retrying. This request was not confirmed.`}</p>
      )}
    </section>
  );
}
