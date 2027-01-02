import { SharedTooltipTrigger } from "../../../../apps/web/src/components/ui/shared-tooltip.tsx";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ownsConversation } from "@t3tools/tasks-client/bots/bots";
import {
  alephAgentName,
  BOTS_RPC_METHODS,
  swarmCallCount,
  swarmSeatKey,
  validSwarm,
  type Bot,
  type SwarmPlan,
  type SwarmPreferences,
  type SwarmSeat,
} from "@t3tools/tasks-contracts/v1";
import { useGT } from "gt-react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  CrownIcon,
  OrbitIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, type Ref, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { AppModelOption } from "../../../../apps/web/src/modelSelection.ts";
import {
  isProviderInstancePickerReady,
  type ProviderInstanceEntry,
} from "../../../../apps/web/src/providerInstances.ts";
import { useComposerMenuProps } from "../../../../apps/web/src/components/chat/composerEventScope.ts";
import { readExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Switch } from "../../../../apps/web/src/components/ui/switch.tsx";
import {
  Popover,
  PopoverTrigger,
  PopoverTitle,
  PopoverPopup,
  PopoverClose,
} from "../../../../apps/web/src/components/ui/popover.tsx";
import { randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";
import { BotAvatar, useBots } from "./botData.tsx";

export type SwarmSend = {
  readonly threadId: ThreadId;
  readonly environmentId: EnvironmentId;
  readonly submit: (question: string) => Promise<void>;
};

export type SwarmHandle = { readonly send: SwarmSend | null; readonly consumedSingle?: () => void };

export type SwarmChooserProps = {
  handle: Ref<SwarmHandle>;
  environmentId: EnvironmentId;
  projectId: ProjectId;
  threadId: ThreadId;
  entries: readonly ProviderInstanceEntry[];
  options: ReadonlyMap<ProviderInstanceId, readonly AppModelOption[]>;
  current: ModelSelection;
  busy: boolean;
  normal: ReactNode;
};
type Candidate = { seat: SwarmSeat; name: string; hint: string; bot?: Bot; disabled?: boolean };
const blank: SwarmPlan = { members: [], coordinator: null, mode: "parallel", history: false };
const single: SwarmPreferences = { revision: 0, plan: null };

function Face({ candidate }: { candidate: Candidate }) {
  const { bot } = candidate;
  return (
    <span data-swarm-face="" aria-hidden>
      {bot?.lead?.selected ? (
        <span data-aleph-agent-mark="idle" />
      ) : bot ? (
        <BotAvatar id={bot.agent.id} appearance={bot.appearance} state="idle" size={26} />
      ) : (
        <span data-swarm-initial="">{candidate.hint.slice(0, 1).toUpperCase()}</span>
      )}
    </span>
  );
}

function catalog(props: SwarmChooserProps, bots: readonly Bot[]) {
  const ready = props.entries.filter(isProviderInstancePickerReady);
  const people: Candidate[] = bots
    .filter(
      (b) =>
        b.projectId === props.projectId && b.agent.enabled && !b.agent.archivedAt && !b.agent.runOn,
    )
    .map((bot) => ({
      seat: { kind: "bot", agentId: bot.agent.id },
      bot,
      name: alephAgentName(bot),
      hint: bot.agent.config.modelSelection.model,
      disabled: !ready.some((e) => e.instanceId === bot.agent.config.modelSelection.instanceId),
    }));
  const models: Candidate[] = [];
  for (const entry of ready) {
    for (const option of props.options.get(entry.instanceId) ?? []) {
      if (option.isUnavailable) continue;
      const selection =
        entry.instanceId === props.current.instanceId && option.slug === props.current.model
          ? props.current
          : { instanceId: entry.instanceId, model: option.slug };
      models.push({
        seat: { kind: "model", selection },
        name: option.name || option.slug,
        hint: entry.displayName,
      });
    }
  }
  return [...people, ...models];
}

function Editor({
  items,
  initial,
  saved,
  owner,
  pending,
  error,
  choose,
  reset,
}: {
  items: Candidate[];
  initial: SwarmPlan | null;
  saved: boolean;
  owner: string | null;
  pending: boolean;
  error: string;
  choose: (plan: SwarmPlan | null, save: boolean) => void;
  reset: () => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState(initial ?? blank);
  const [filter, setFilter] = useState("");
  const roster = useRef<HTMLDivElement>(null);
  const byKey = new Map(items.map((item) => [swarmSeatKey(item.seat), item]));
  const selected = draft.coordinator ? [draft.coordinator, ...draft.members] : draft.members;
  const keys = new Set(selected.map(swarmSeatKey));
  const options = items.filter(
    (item) =>
      !keys.has(swarmSeatKey(item.seat)) &&
      (item.name + " " + item.hint).toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const available = selected.every((seat) => {
    const item = byKey.get(swarmSeatKey(seat));
    return item && !item.disabled;
  });
  const remove = (seat: SwarmSeat) =>
    setDraft({
      ...draft,
      coordinator: draft.coordinator === seat ? null : draft.coordinator,
      members: draft.members.filter((m) => m !== seat),
    });
  const promote = (seat: SwarmSeat) =>
    setDraft({
      ...draft,
      coordinator: draft.coordinator === seat ? null : seat,
      members: [
        ...(draft.coordinator ? [draft.coordinator] : []),
        ...draft.members.filter((m) => m !== seat),
      ],
    });
  const move = (index: number, delta: number) => {
    const members = [...draft.members];
    const [item] = members.splice(index, 1);
    if (!item) return;
    members.splice(index + delta, 0, item);
    setDraft({ ...draft, members });
  };
  const submitDisabled = pending || !available || !validSwarm(draft);
  const modes = {
    parallel: [gt`Parallel`, gt`Everyone answers the same question independently.`],
    review: [gt`Peer review`, gt`Everyone answers, then checks one colleague’s answer.`],
    relay: [gt`Relay`, gt`Each participant builds on the previous result, in order.`],
  } as const;
  const coordinatorName = draft.coordinator
    ? byKey.get(swarmSeatKey(draft.coordinator))?.name
    : null;
  return (
    <div data-swarm-editor="">
      <div data-swarm-heading="">
        <OrbitIcon aria-hidden />
        <PopoverTitle>{gt`Swarm`}</PopoverTitle>
        {initial && (
          <SharedTooltipTrigger
            label={saved ? gt`Use one model for the next message` : gt`Single model`}
            render={
              <button
                type="button"
                disabled={pending}
                onClick={reset}

                data-swarm-single=""
              >{gt`Single model`}</button>
            }
          />
        )}
        <PopoverClose aria-label={gt`Close`}>
          <XIcon />
        </PopoverClose>
      </div>
      <div role="group" data-swarm-modes="" aria-label={gt`How to collaborate`}>
        {(["parallel", "review", "relay"] as const).map((mode) => (
          <button
            type="button"
            key={mode}
            aria-pressed={draft.mode === mode}
            onClick={() => setDraft({ ...draft, mode })}
          >
            {modes[mode][0]}
          </button>
        ))}
      </div>
      <p data-swarm-hint="">{modes[draft.mode][1]}</p>
      <div data-swarm-roster="" ref={roster}>
        {selected.map((seat) => {
          const key = swarmSeatKey(seat);
          const item = byKey.get(key);
          const name =
            item?.name ?? (seat.kind === "model" ? seat.selection.model : gt`Unavailable agent`);
          const index = draft.members.indexOf(seat);
          const lead = seat === draft.coordinator;
          const crown = lead ? gt`Work without a coordinator` : gt`Make ${{ name }} coordinator`;
          return (
            <div key={key} data-swarm-member="" data-coordinator={lead ? "" : undefined}>
              {draft.mode === "relay" && !lead ? (
                <span data-swarm-position="">{index + 1}</span>
              ) : item ? (
                <Face candidate={item} />
              ) : (
                <span />
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate">{name}</div>
                {lead && <small>{gt`Coordinator`}</small>}
                {(!item || item.disabled) && (
                  <small className="text-destructive">{gt`Unavailable`}</small>
                )}
              </div>
              {draft.mode === "relay" && !lead && draft.members.length > 1 && (
                <>
                  <button
                    type="button"
                    disabled={index === 0}
                    aria-label={gt`Move ${{ name }} up`}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUpIcon />
                  </button>
                  <button
                    type="button"
                    disabled={index === draft.members.length - 1}
                    aria-label={gt`Move ${{ name }} down`}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDownIcon />
                  </button>
                </>
              )}
              <SharedTooltipTrigger
                label={crown}
                render={
                  <button
                    type="button"

                    aria-label={crown}
                    aria-pressed={lead}
                    onClick={() => promote(seat)}
                  >
                    <CrownIcon />
                  </button>
                }
              />
              <button
                type="button"
                aria-label={gt`Remove ${{ name }}`}
                onClick={() => remove(seat)}
              >
                <XIcon />
              </button>
            </div>
          );
        })}
        <p data-swarm-coordinator-hint="">
          <CrownIcon aria-hidden />
          {coordinatorName
            ? gt`${{ name: coordinatorName }} divides the work and combines the answers.`
            : gt`Choose a coordinator or keep each answer separate.`}
        </p>
        {items.length > 6 && (
          <label data-swarm-filter="">
            <SearchIcon aria-hidden />
            <input
              aria-label={gt`Find agents and models`}
              placeholder={gt`Find agents and models`}
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
          </label>
        )}
        {options.map((item) => (
          <SharedTooltipTrigger
            key={swarmSeatKey(item.seat)}
            label={item.name + " · " + item.hint}
            render={
              <button
                type="button"
                data-swarm-candidate={item.seat.kind}

                disabled={item.disabled}
                onClick={() => {
                  setDraft({ ...draft, members: [...draft.members, item.seat] });
                  setFilter("");
                  if (roster.current) roster.current.scrollTop = 0;
                }}
              >
                <Face candidate={item} />
                <span className="truncate">{item.name}</span>
                <small className="truncate">{item.hint}</small>
                <PlusIcon aria-hidden />
              </button>
            }
          />
        ))}
        {!options.length && filter.trim() && <p data-swarm-hint="">{gt`No matches`}</p>}
        {items.filter((item) => !item.disabled).length < 2 && (
          <p data-swarm-hint="">{gt`Connect another model or create an agent in this project.`}</p>
        )}
      </div>
      <div data-swarm-confirm="">
        <label>
          {gt`Include recent chat messages`}
          <Switch
            size="sm"
            checked={!!draft.history}
            onCheckedChange={(history) => setDraft({ ...draft, history })}
          />
        </label>
        <p data-swarm-hint="" aria-live="polite" data-alert={error || !available ? "" : undefined}>
          {error ||
            (!available
              ? gt`Remove unavailable members to continue.`
              : !validSwarm(draft)
                ? !draft.coordinator || draft.mode === "parallel"
                  ? gt`Select at least two participants.`
                  : gt`Select at least two participants besides the coordinator.`
                : gt`Model turns: ${{ count: swarmCallCount(draft) }} · Approval mode`)}
        </p>
        <div data-swarm-actions="">
          {saved && (
            <button
              type="button"
              data-swarm-single=""
              disabled={pending}
              onClick={() => choose(null, true)}
            >{gt`Clear default`}</button>
          )}
          <Button
            type="button"
            variant={owner ? "outline" : "default"}
            size="sm"
            disabled={submitDisabled}
            onClick={() => choose(draft, false)}
          >
            {gt`Use once`}
          </Button>
          {owner && (
            <Button
              type="button"
              size="sm"
              disabled={submitDisabled}
              onClick={() => choose(draft, true)}
              title={gt`Use this swarm in all shared conversations with ${{ name: owner }}`}
            >
              <CheckIcon />
              {saved ? gt`Save` : gt`Save for agent`}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

// Temporary choices follow the draft when switching conversations. Keep only the
// chosen lineup (never the question) in memory, scoped to this window and project.
const overrides = new Map<string, { plan: SwarmPlan | null }>();
const preferencesChanged = new EventTarget();

export default function SwarmChooser(props: SwarmChooserProps) {
  const { environmentId, threadId } = props;
  const access = useTasksWebAccess(environmentId);
  const { bots, loaded, failed } = useBots(environmentId);
  if (
    !access.canMutateAgents ||
    !readExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.askSwarm)
  )
    return props.normal;
  const found = bots.find((b) => ownsConversation(b, threadId));
  const owner = found?.conversations?.some((c) => c.threadId === threadId && c.mode === "isolated")
    ? undefined
    : found;
  const scope = JSON.stringify([environmentId, threadId, props.projectId, owner?.agent.id]);
  return (
    <Control
      key={scope}
      scope={scope}
      {...props}
      bots={bots}
      owner={owner ?? null}
      loading={!loaded && !failed}
    />
  );
}

function Control(
  props: SwarmChooserProps & {
    bots: readonly Bot[];
    owner: Bot | null;
    loading: boolean;
    scope: string;
  },
) {
  const { environmentId, threadId, projectId, owner, handle } = props;
  const agentId = owner?.agent.id ?? null;
  const gt = useGT();
  const [preference, setPreference] = useState<SwarmPreferences | null>(agentId ? null : single);
  const [override, updateOnce] = useState(() => overrides.get(props.scope));
  const once = override?.plan;
  const setOnce = (value: SwarmPlan | null | undefined) => {
    const changed = value === undefined ? undefined : { plan: value };
    if (!changed) overrides.delete(props.scope);
    else overrides.set(props.scope, changed);
    updateOnce(changed);
  };
  const consumed = () => {
    if (override && overrides.get(props.scope) === override) setOnce(undefined);
  };
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const current = once === undefined ? preference?.plan : once;
  const retry = useRef<{ request: string; key: string } | null>(null);
  const submitting = useRef(false);
  const menu = useComposerMenuProps();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribe to preference updates from other open columns and desktop windows.
  useEffect(() => {
    if (!agentId) return;
    const token = JSON.stringify([environmentId, projectId, agentId]);
    const refresh = () => setReload((n) => n + 1);
    preferencesChanged.addEventListener(token, refresh);
    window.addEventListener("focus", refresh);
    let disposed = false;
    void readTasksWebClient(environmentId)
      .bots.swarmPreferences({ threadId, projectId, agentId })
      .then(
        (result) => {
          if (!disposed) {
            setPreference((old) => (old && old.revision >= result.revision ? old : result));
          }
        },
        () => {
          if (!disposed) setError(gt`Could not load this bot’s swarm.`);
        },
      );
    return () => {
      disposed = true;
      preferencesChanged.removeEventListener(token, refresh);
      window.removeEventListener("focus", refresh);
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- reload is the explicit refresh signal for the same conversation.
  }, [environmentId, threadId, agentId, projectId, reload, gt]);
  useImperativeHandle(handle, () => ({
    ...(once === null ? { consumedSingle: consumed } : {}),
    send:
      !current && preference && !props.loading && !saving
        ? null
        : {
            threadId,
            environmentId,
            submit: async (question: string) => {
              if (!current || !preference || saving || props.loading || submitting.current)
                throw new Error(error || gt`Wait for the swarm settings to load.`);
              const key = JSON.stringify([
                question,
                current,
                once === undefined ? preference.revision : null,
              ]);
              if (retry.current?.key !== key) retry.current = { key, request: randomUUID() };
              submitting.current = true;
              try {
                await readTasksWebClient(environmentId).bots.askSwarm({
                  threadId,
                  agentId,
                  projectId,
                  requestId: retry.current.request,
                  question,
                  plan: current,
                  revision: once === undefined ? preference.revision : null,
                });
                retry.current = null;
                consumed();
              } catch {
                setReload((n) => n + 1);
                throw new Error(
                  gt`Check the swarm, its project and connected models. Your message is still here.`,
                );
              } finally {
                submitting.current = false;
              }
            },
          },
  }));
  const choose = async (plan: SwarmPlan | null, save: boolean) => {
    if (!preference || saving) return;
    setError("");
    if (!save) {
      setOnce(plan);
      setOpen(false);
      return;
    }
    setSaving(true);
    try {
      const updated = await readTasksWebClient(environmentId).bots.saveSwarm({
        threadId,
        agentId,
        projectId,
        plan,
        revision: preference.revision,
      });
      setPreference(updated);
      setOnce(undefined);
      setOpen(false);
      preferencesChanged.dispatchEvent(
        new Event(JSON.stringify([environmentId, projectId, agentId])),
      );
    } catch {
      setError(gt`Check the members and try saving again.`);
      setReload((n) => n + 1);
    } finally {
      setSaving(false);
    }
  };
  const count = (current?.members.length ?? 0) + (current?.coordinator ? 1 : 0);
  const title = current
    ? gt`Swarm` +
      " · " +
      (current.mode === "parallel"
        ? gt`Parallel`
        : current.mode === "review"
          ? gt`Peer review`
          : gt`Relay`) +
      " · " +
      (once ? gt`Use once` : owner ? alephAgentName(owner) : "")
    : once === null
      ? gt`Use one model for the next message`
      : gt`Swarm`;
  return (
    <>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next && preference) setError("");
        }}
      >
        <PopoverTrigger
          data-swarm-trigger=""
          data-active={current ? "" : undefined}
          type="button"
          disabled={props.busy || saving}
          title={title}
          aria-label={title}
          data-once={once !== undefined ? "" : undefined}
        >
          <OrbitIcon aria-hidden />
          <span>{once === null ? gt`Single model` : gt`Swarm`}</span>
          {current && (
            <>
              {count}
              <ChevronDownIcon aria-hidden />
            </>
          )}
        </PopoverTrigger>
        <PopoverPopup
          {...menu}
          data-swarm-popover=""
          align={current ? "end" : "start"}
          side="top"
          sideOffset={10}
          padding="none"
          collisionPadding={14}
          initialFocus={(type) => type === "keyboard"}
          collisionAvoidance={{ side: "flip", align: "shift", fallbackAxisSide: "none" }}
        >
          {preference ? (
            <Editor
              initial={current ?? preference.plan}
              items={catalog(props, props.bots)}
              saved={!!preference.plan}
              owner={owner ? alephAgentName(owner) : null}
              pending={saving}
              error={error}
              choose={choose}
              reset={() => {
                setOnce(preference.plan ? null : undefined);
                setOpen(false);
              }}
            />
          ) : (
            <div className="p-4 text-sm">
              {error || gt`Loading…`}
              {error && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setReload((n) => n + 1)}
                >{gt`Retry`}</Button>
              )}
            </div>
          )}
        </PopoverPopup>
      </Popover>
      {!current && props.normal}
    </>
  );
}
