import { useState } from "react";
import { useGT } from "gt-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  BOTS_RPC_METHODS,
  type TeamUsage,
  type DirectionRun,
  type LeadScope,
} from "@t3tools/tasks-contracts/v1";
import { useEnvironmentSettings } from "../../../../apps/web/src/hooks/useSettings.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Input } from "../../../../apps/web/src/components/ui/input.tsx";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";

interface Props {
  usage: TeamUsage | undefined;
  environmentId: EnvironmentId;
  scope: LeadScope;
  run: DirectionRun;
  reload: () => void;
  reloadDirection: () => void;
}
const fmt = (n: number) => n.toLocaleString();

export function TeamSpending({ usage, environmentId, scope, run, reload, reloadDirection }: Props) {
  const gt = useGT();
  const prices = useEnvironmentSettings(environmentId, (s) => s.usagePriceOverrides);
  const access = useTasksWebAccess(environmentId);
  const canApprove =
    useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.raiseTeamBudget) &&
    access.canMutateAgents;
  const [next, setNext] = useState("");
  const [remove, setRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const { tokenBudget: limit, budgetHold: hold } = run;
  if (!usage?.attempts && !limit) return null;
  const known = usage ? usage.input + usage.output + usage.extra : 0;
  let usd = 0,
    priced = 0;
  for (const row of usage?.rates ?? []) {
    const p = Object.hasOwn(prices, row.model) ? prices[row.model] : null;
    if (!p) continue;
    const input = p.inputCostPerMillionTokens;
    usd +=
      ((row.input - row.cached - row.written) * input +
        row.cached * (p.cacheReadCostPerMillionTokens ?? input) +
        row.written * (p.cacheWriteCostPerMillionTokens ?? input) +
        row.output * p.outputCostPerMillionTokens) /
      1000000;
    priced += row.input + row.output;
  }
  const offer = hold && canApprove && limit;
  const allowed =
    remove ||
    (!!usage &&
      !usage.incomplete &&
      /^[1-9]\d{0,10}$/.test(next) &&
      Number(next) > Math.max(limit ?? 0, known) &&
      Number(next) <= 10000000000);
  const approve = async () => {
    if (!limit || !offer || !allowed || busy) return;
    setBusy(true);
    setError(false);
    try {
      await readTasksWebClient(environmentId).bots.raiseTeamBudget({
        ...scope,
        teamRun: run.id,
        current: limit,
        next: remove ? null : Number(next),
      });
      setNext("");
      setRemove(false);
      reload();
      reloadDirection();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2 text-xs">
      <details className="group space-y-2 text-muted-foreground" open={hold ? true : undefined}>
        <summary className="cursor-pointer rounded-sm text-foreground tabular-nums">
          {gt`Team usage`} ·{" "}
          {usage && (!usage.incomplete || known > 0) ? (
            <>
              {usage.incomplete ? "≥ " : ""}
              {fmt(known)}
              {limit ? " / " + fmt(limit) : ""} {gt`tokens`}
            </>
          ) : (
            gt`Waiting for token counts`
          )}
          {priced > 0 && (
            <>
              {" "}
              · {priced < known || usage?.incomplete ? gt`Partial estimate` : gt`Estimate`}{" "}
              {usd.toLocaleString(undefined, {
                style: "currency",
                currency: "USD",
                maximumFractionDigits: 4,
              })}
            </>
          )}
        </summary>
        {usage && (
          <>
            <div className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
              <span>
                {gt`Attempts`} {fmt(usage.attempts)}
              </span>
              <span>
                {gt`Follow-ups and retries`} {fmt(usage.followUps)}
              </span>
              <span>
                {gt`Failed`} {fmt(usage.failures)}
              </span>
              <span>
                {gt`Running`} {fmt(usage.running)}
              </span>
            </div>
            {!!known && (
              <p>
                {gt`Input`} {fmt(usage.input)} · {gt`Output`} {fmt(usage.output)} ·{" "}
                {gt`Additional usage`} {fmt(usage.extra)}
              </p>
            )}
            {usage.rates.map((row) => (
              <div key={row.model} className="flex justify-between gap-3">
                <span className="wrap-anywhere">{row.model}</span>
                <span>{fmt(row.input + row.output)}</span>
              </div>
            ))}
            {usage.incomplete && (
              <p>{gt`Some tasks did not report complete usage. Missing data does not mean zero cost.`}</p>
            )}
            <p>
              {priced > 0
                ? gt`Uses your current model prices, including cached input where reported. This is not an invoice.`
                : gt`To estimate cost, add model prices in Usage. Prices require a reported model and token counts.`}
            </p>
          </>
        )}
        <Button size="sm" variant="outline" onClick={reload}>{gt`Update usage`}</Button>
      </details>
      {hold && (
        <div className="space-y-2 rounded-lg bg-muted/50 p-3" role="status">
          <h4 className="font-medium">{gt`Next stage paused`}</h4>
          <p>
            {hold === "spent"
              ? gt`The team reached your token checkpoint. Work already started can finish.`
              : gt`The provider left gaps in its usage report. New stages will wait for your decision.`}
          </p>
          {offer && (
            <>
              {!usage?.incomplete && !remove && (
                <label>
                  {gt`New total token threshold`}
                  <Input
                    type="number"
                    value={next}
                    min={Math.max(limit, known) + 1}
                    max={10000000000}
                    onChange={(e) => setNext(e.target.value)}
                  />
                </label>
              )}
              <label className="flex items-start gap-2">
                <input
                  className="accent-foreground"
                  type="checkbox"
                  checked={remove}
                  onChange={(e) => setRemove(e.target.checked)}
                />
                {gt`Remove the checkpoint for the rest of this assignment`}
              </label>
              <Button size="sm" disabled={!allowed || busy} onClick={() => void approve()}>
                {remove ? gt`Remove and continue` : gt`Raise and continue`}
              </Button>
              {error && (
                <p role="alert">{gt`Check the latest usage and team status before trying again.`}</p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
