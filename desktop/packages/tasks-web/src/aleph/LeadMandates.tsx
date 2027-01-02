import { useState, useRef } from "react";
import { useAlephDisplayName } from "../../../../apps/web/src/alephPrincipal.ts";
import { useGT } from "gt-react";
import { Repeat2Icon, PauseIcon, PlayIcon } from "lucide-react";
import {
  TaskAutomationId,
  TaskTag,
  canReceiveTeamTask,
  type Bot,
  type LeadMandate,
} from "@t3tools/tasks-contracts/v1";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Input } from "../../../../apps/web/src/components/ui/input.tsx";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "../../../../apps/web/src/components/ui/dialog.tsx";
import { randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { useAutomations, automationStoreFor } from "../planner/data/hooks.ts";
import { readTasksWebClient } from "../environmentApi.ts";
import { Field, Choice, Check } from "../workspaces/Fields.tsx";

export type MandateReview = { id: string; mandate: LeadMandate };
type Props = {
  environmentId: EnvironmentId;
  bot: Bot;
  proposal: MandateReview | null;
  close: () => void;
};
const blank = (): MandateReview => ({
  id: randomUUID(),
  mandate: {
    name: "",
    objective: "",
    steps: [""],
    deliverable: "",
    askBefore: "",
    cadence: "weekdays",
    hour: 9,
    minute: 0,
    weekday: 1,
  },
});
const pad = (n: number) => String(n).padStart(2, "0");

export function LeadMandates({ environmentId, bot, proposal, close }: Props) {
  const gt = useGT();
  const name = useAlephDisplayName(bot);
  const [shown, show] = useState(false);
  const [draft, setDraft] = useState<MandateReview | null>(null);
  const [error, warn] = useState("");
  const [busy, wait] = useState(false);
  const [agreed, confirm] = useState(false);
  const lock = useRef(false);
  const store = automationStoreFor(environmentId);
  const { automations, status } = useAutomations(store, shown || !!proposal);
  const mine = automations.filter(
    (a) =>
      a.projectId === bot.projectId &&
      a.sourceThreadId === bot.threadId &&
      a.id.startsWith("aleph-mandate-"),
  );
  const value = draft ?? proposal;
  const item = value?.mandate;
  const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const set = (change: Partial<LeadMandate>) => {
    if (!value || busy) return;
    setDraft({ ...value, mandate: { ...value.mandate, ...change } });
    confirm(false);
    warn("");
  };
  const labels = {
    hourly: gt`Hourly`,
    daily: gt`Daily`,
    weekdays: gt`Weekdays`,
    weekly: gt`Weekly`,
  };
  const weekdays = Array.from({ length: 7 }, (_, i) => ({
    id: String(i),
    name: new Date(2026, 1, 1 + i).toLocaleDateString(undefined, { weekday: "long" }),
  }));
  const lead = bot.lead;
  const ok =
    !!item &&
    item.name.trim() &&
    item.objective.trim() &&
    item.steps.some((s) => s.trim()) &&
    item.deliverable.trim() &&
    item.askBefore.trim() &&
    agreed &&
    lead?.selected &&
    canReceiveTeamTask(bot.agent, bot.projectId) &&
    bot.agent.runOn == null;
  const finish = () => {
    setDraft(null);
    warn("");
    confirm(false);
    show(false);
    close();
  };
  const approve = async () => {
    if (!ok || !lead || !value || !item || lock.current) return;
    lock.current = true;
    wait(true);
    warn("");
    try {
      const api = readTasksWebClient(environmentId).bots;
      const fresh = (await api.list({})).find((b) => b.agent.id === bot.agent.id);
      if (
        !fresh?.lead?.selected ||
        fresh.lead.revision !== lead.revision ||
        fresh.agent.updatedAt !== bot.agent.updatedAt ||
        !(
          fresh.threadId === bot.threadId ||
          fresh.conversations?.some((c) => c.threadId === bot.threadId && c.mode === "shared")
        )
      )
        throw Error();
      const id = TaskAutomationId.make("aleph-mandate-" + value.id);
      if (proposal) {
        const current = await api.workspaceOffer({
          projectId: bot.projectId,
          id: proposal.id,
          threadId: bot.threadId,
          action: "open",
        });
        if (!current || !("mandate" in current)) throw Error();
      }
      const days =
        item.cadence === "weekly" ? item.weekday : item.cadence === "weekdays" ? "1-5" : "*";
      const cron = [item.minute, item.cadence === "hourly" ? "*" : item.hour, "*", "*", days].join(
        " ",
      );
      const description = [
        item.objective.trim(),
        item.steps
          .map((s) => s.trim())
          .filter(Boolean)
          .map((s, i) => `${i + 1}. ${s}`)
          .join("\n"),
        gt`Expected result` + "\n" + item.deliverable.trim(),
        gt`When to ask me` + "\n" + item.askBefore.trim(),
        gt`Use only approved sources. Ask before changing original files, sending anything externally, paying or granting access. Return the result for review.`,
      ].join("\n\n");
      if (!mine.some((a) => a.id === id)) {
        const saved = await store.upsert({
          id,
          projectId: bot.projectId,
          name: item.name.trim(),
          status: "enabled",
          schedule: { cron, timezone: zone },
          sourceThreadId: bot.threadId,
          createdBy: "aleph-lead:" + lead.revision + ":" + bot.agent.updatedAt,
          template: {
            title: item.name.trim(),
            description,
            status: "To Do",
            tags: [TaskTag.make("bot:" + bot.agent.id)],
          },
          catchUpPolicy: "skip",
          skipIfOpen: true,
        });
        if (!saved) throw Error();
      }
      if (proposal)
        await api.workspaceOffer({
          projectId: bot.projectId,
          id: proposal.id,
          threadId: bot.threadId,
          action: "dismiss",
        });
      setDraft(null);
      show(true);
      confirm(false);
      close();
    } catch {
      warn(
        gt`Could not confirm the assignment. Check the lead and existing schedules before retrying.`,
      );
    } finally {
      lock.current = false;
      wait(false);
    }
  };
  return (
    <>
      <Button size="sm-pill" variant="ghost" onClick={() => show(true)}>
        <Repeat2Icon />
        {gt`Ongoing assignments`}
      </Button>
      <Dialog
        open={shown || !!proposal}
        onOpenChange={(v) => {
          if (!v && !busy) finish();
        }}
      >
        <DialogPopup bottomStickOnMobile className="sm:max-w-xl" showCloseButton={!busy}>
          <DialogHeader>
            <DialogTitle>
              {item ? gt`Review the ongoing assignment` : gt`Ongoing assignments`}
            </DialogTitle>
            <DialogDescription>
              {name} · {zone}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4 text-sm">
            {item ? (
              <>
                <Field
                  label={gt`Title`}
                  value={item.name}
                  limit={160}
                  rows={1}
                  onChange={(name) => set({ name })}
                />
                <Field
                  label={gt`Objective`}
                  value={item.objective}
                  limit={6000}
                  rows={2}
                  onChange={(objective) => set({ objective })}
                />
                <div className="flex flex-wrap items-end gap-2 rounded-xl bg-muted/60 p-3">
                  <Choice
                    label={gt`Repeat`}
                    options={Object.entries(labels).map(([id, name]) => ({ id, name }))}
                    value={item.cadence}
                    onChange={(v) => set({ cadence: v as LeadMandate["cadence"] })}
                  />
                  {item.cadence === "weekly" && (
                    <Choice
                      label={gt`Day of week`}
                      options={weekdays}
                      value={String(item.weekday)}
                      onChange={(v) => set({ weekday: Number(v) })}
                    />
                  )}
                  {item.cadence === "hourly" ? (
                    <label className="text-xs">
                      {gt`Minute of each hour`}
                      <Input
                        type="number"
                        min={0}
                        max={59}
                        value={item.minute}
                        onChange={(e) => {
                          const minute = Number(e.target.value);
                          if (Number.isInteger(minute) && minute >= 0 && minute < 60)
                            set({ minute });
                        }}
                      />
                    </label>
                  ) : (
                    <Input
                      aria-label={gt`Time`}
                      className="w-32"
                      type="time"
                      value={pad(item.hour) + ":" + pad(item.minute)}
                      onChange={(e) => {
                        const [hour, minute] = e.target.value.split(":").map(Number);
                        if (hour !== undefined && minute !== undefined) set({ hour, minute });
                      }}
                    />
                  )}
                </div>
                <Field
                  label={gt`Plan, one step per line`}
                  value={item.steps.join("\n")}
                  rows={4}
                  limit={6000}
                  onChange={(text) => set({ steps: text.split("\n") })}
                />
                <Field
                  label={gt`Expected result`}
                  value={item.deliverable}
                  rows={2}
                  onChange={(deliverable) => set({ deliverable })}
                />
                <Field
                  label={gt`When to ask me`}
                  value={item.askBefore}
                  rows={2}
                  onChange={(askBefore) => set({ askBefore })}
                />
                <p className="border-s-2 ps-3 text-xs leading-5 text-muted-foreground">{gt`Use only approved sources. Ask before changing original files, sending anything externally, paying or granting access. Return the result for review.`}</p>
                <p className="text-xs leading-5 text-muted-foreground">{gt`These instructions use the agent’s existing permissions. Each run may use model credits. Missed runs and overlapping work are skipped. The local server needs to be running.`}</p>
                <Check
                  value={agreed}
                  onChange={confirm}
                  label={gt`Allow future runs on this schedule`}
                />
              </>
            ) : (
              <>
                {mine.length === 0 && status === "ready" && (
                  <div className="py-4 text-sm text-muted-foreground">{gt`Tell your lead what to handle regularly and when. Review the proposed plan here before anything starts.`}</div>
                )}
                {mine.map((a) => (
                  <div key={a.id} className="space-y-1.5 border-b pb-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">{a.name}</span>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={async () => {
                          wait(true);
                          try {
                            await store.setStatus(
                              a.id,
                              a.status === "enabled" ? "disabled" : "enabled",
                            );
                          } finally {
                            wait(false);
                          }
                        }}
                      >
                        {a.status === "enabled" ? (
                          <>
                            <PauseIcon />
                            {gt`Pause`}
                          </>
                        ) : (
                          <>
                            <PlayIcon />
                            {gt`Resume`}
                          </>
                        )}
                      </Button>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {a.nextRunAt
                        ? gt`Next run` + " · " + new Date(a.nextRunAt).toLocaleString()
                        : gt`On hold`}{" "}
                      · {gt`Tasks`} {a.taskCount ?? 0}
                    </p>
                    {a.lastError && <p className="text-xs text-destructive">{a.lastError}</p>}
                    <details>
                      <summary className="cursor-pointer text-xs">{gt`View plan`}</summary>
                      <p className="mt-2 whitespace-pre-wrap text-[13px]">
                        {a.template.description}
                      </p>
                    </details>
                  </div>
                ))}
              </>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={finish}>{gt`Close`}</Button>
            {item ? (
              <Button
                disabled={!ok || busy || status !== "ready"}
                onClick={() => void approve()}
              >{gt`Enable assignment`}</Button>
            ) : (
              <Button onClick={() => setDraft(blank())}>{gt`New assignment`}</Button>
            )}
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
}
