import { useState, useRef, useMemo, useEffect, useEffectEvent, useSyncExternalStore } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useAlephDisplayName } from "../../../../apps/web/src/alephPrincipal.ts";
import { useGT, useLocale } from "gt-react";
import { PanelTopOpenIcon, PanelTopCloseIcon } from "lucide-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { AlephPulse, AlephPulseAction } from "@t3tools/contracts/ipc";
import { BOTS_RPC_METHODS, type Bot } from "@t3tools/tasks-contracts/v1";
import { MenuItem } from "../../../../apps/web/src/components/ui/menu.tsx";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { readThreadShell } from "../../../../apps/web/src/state/entities.ts";
import { threadEnvironment } from "../../../../apps/web/src/state/threads.ts";
import { useOrchestrationCommand } from "../../../../apps/web/src/state/use-orchestration-command.ts";
import { useEnvironmentSessionId } from "../../../../apps/web/src/state/session.ts";
import { usePrimaryEnvironmentId } from "../../../../apps/web/src/state/environments.ts";
import { newMessageId, randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { useEnvironmentSpeechInput } from "../../../../apps/web/src/speech/useEnvironmentSpeechInput.ts";
import { TextFieldSpeechControls } from "../../../../apps/web/src/speech/useTextFieldSpeech.tsx";
import { useTasksWebAccess } from "../environmentApi.ts";
import { useOpenTask } from "../ui/openTask.ts";
import { useBots } from "../bots/botData.tsx";
import { useTheme } from "../../../../apps/web/src/hooks/useTheme.ts";
import { useIssueDiscussion } from "./IssueDiscussion.ts";
import { usePulseQuestion } from "./PulseQuestion.ts";
import { requestVersion, sourceNotice } from "./workCenterModel.ts";
import { useOrigin } from "./WorkBoard.tsx";
import { usePauseStatus } from "./GlobalPause.tsx";
import type { Place } from "./Station.tsx";
import { usePulseFeed } from "./pulseFeed.ts";

type Pin = Place & { name: string; session: string | null; token: string };
let pin: Pin | null = null;
const snapshot = () => pin;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function change(value: Pin | null) {
  pin = value;
  for (const signal of listeners) signal();
}
export function PulseToggle(place: Place & { name: string }) {
  const gt = useGT();
  const primary = usePrimaryEnvironmentId();
  const session = useEnvironmentSessionId(place.environmentId);
  const selected = useSyncExternalStore(subscribe, snapshot, snapshot);
  if (!window.desktopBridge?.setAlephPulse || primary !== place.environmentId) return null;
  const active = selected?.projectId === place.projectId && selected.session === session;
  const label = active ? gt`Hide the floating panel` : gt`Pin project above other apps`;
  return (
    <MenuItem onClick={() => change(active ? null : { ...place, session, token: randomUUID() })}>
      {active ? <PanelTopCloseIcon /> : <PanelTopOpenIcon />} {label}
    </MenuItem>
  );
}
export function PulseHost() {
  const primary = usePrimaryEnvironmentId();
  const selected = useSyncExternalStore(subscribe, snapshot, snapshot);
  return selected && primary === selected.environmentId ? (
    <Bound key={selected.token} pin={selected} />
  ) : null;
}
function Bound({ pin: target }: { pin: Pin }) {
  const { environmentId, projectId } = target;
  const access = useTasksWebAccess(environmentId);
  const session = useEnvironmentSessionId(environmentId);
  const { bots, loaded, failed } = useBots(environmentId);
  const local = useMemo(
    () => bots.filter((b) => b.projectId === projectId && !b.agent.archivedAt),
    [bots, projectId],
  );
  const [host, setHost] = useState(false);
  const allowed = access.canReadAgents && access.canReadTasks && session === target.session;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opt in per local environment and sign-in only.
  useEffect(() => {
    let active = true;
    if (!allowed) {
      if (pin === target) change(null);
      return;
    }
    void window.desktopBridge
      ?.getHostEnvironmentId?.()
      .then((id) => {
        if (!active) return;
        if (id === environmentId) setHost(true);
        else if (pin === target) change(null);
      })
      .catch(() => {
        if (active && pin === target) change(null);
      });
    return () => {
      active = false;
    };
  }, [allowed, environmentId, target]);
  const lead = local.find((b) => b.lead?.selected && b.agent.enabled);
  return host && allowed && loaded && !failed ? (
    <Strip target={target} bots={local} lead={lead} />
  ) : null;
}
function Strip({
  target,
  bots,
  lead,
}: {
  target: Pin;
  bots: readonly Bot[];
  lead: Bot | undefined;
}) {
  const { environmentId, projectId, token } = target;
  const gt = useGT(),
    ru = useLocale().startsWith("ru");
  const bridge = window.desktopBridge;
  const leadName = useAlephDisplayName(lead);
  const feed = usePulseFeed(target, bots, lead);
  const { row, waiting, working } = feed;
  const question = usePulseQuestion(target, row);
  const discussion = useIssueDiscussion(target);
  const origin = useOrigin();
  const theme = useTheme();
  const openTask = useOpenTask();
  const navigate = useNavigate();
  const paused = usePauseStatus();
  const allowPause = useExperimentalFeatureRpcPermission(
    environmentId,
    BOTS_RPC_METHODS.workControl,
  );
  const start = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [busy, wait] = useState(false),
    [note, notify] = useState("");
  const lock = useRef(false);
  const draft = useRef({ address: "", text: "" });
  const [update, set] = useState<AlephPulse["update"]>();
  const sequence = useRef(0);
  const last = useRef("");
  const item = row ? JSON.stringify(["issue", requestVersion(row), question?.id]) : "";
  const issue: AlephPulse["issue"] = !row
    ? "none"
    : row.request === "input"
      ? question?.allow
        ? "answer"
        : "original"
      : "discussion";
  const leadAddress = lead
    ? JSON.stringify(["lead", lead.agent.id, lead.lead?.revision, lead.threadId])
    : "";
  const respond = (address: string, note: string, text?: string) => {
    notify("");
    set({ id: ++sequence.current, address, note, ...(text === undefined ? {} : { text }) });
  };
  const ownerKey = "aleph-pulse:" + token;
  const speech = useEnvironmentSpeechInput({
    environmentId,
    projectId,
    ownerKey,
    label: "Aleph · " + target.name,
    disabled: !lead && !row,
    offerSetup: false,
    readsActivity: false,
    readsLevel: true,
    readDraft: () => ({
      text: draft.current.text,
      selection: { start: draft.current.text.length, end: draft.current.text.length },
    }),
    commitDraft: (value) => {
      const address = draft.current.address;
      if (pin !== target || !address) return;
      if (value.length > 8000)
        respond(address, gt`The transcript is too long. Open chat to continue.`);
      else respond(address, gt`Review the text before sending.`, value);
      draft.current = { address: "", text: "" };
    },
  });
  const { phase } = speech.state;
  const [voicePress, record] = useState<{ address: string; text: string }>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- release the native editor when a blocked microphone, grant cancellation or empty recording produces no transcript.
  useEffect(() => {
    if (voicePress && draft.current === voicePress && !speech.blocksSubmission) {
      draft.current = { address: "", text: "" };
      set({
        id: ++sequence.current,
        address: voicePress.address,
        note: gt`Your draft is still here.`,
      });
    }
  }, [voicePress, speech.blocksSubmission, gt]);
  const action = useEffectEvent(async (cmd: AlephPulseAction) => {
    if (pin !== target || cmd.scope !== token) return;
    if (cmd.action === "close") {
      speech.cancel();
      change(null);
      return;
    }
    if (cmd.action === "pause" && allowPause) {
      window.dispatchEvent(new Event("aleph-pause-work"));
      return;
    }
    const chat = (threadId: Bot["threadId"]) =>
      void navigate({ to: "/$environmentId/$threadId", params: { environmentId, threadId } });
    if (cmd.action === "lead" && lead) {
      chat(lead.threadId);
      return;
    }
    if (cmd.action === "next" || cmd.action === "previous") {
      if (row && item === cmd.item) feed.move(cmd.action === "next" ? 1 : -1);
      return;
    }
    if (cmd.action === "view" && item === cmd.item && row) {
      const t = row.target;
      if (t.kind === "bot") {
        chat(t.threadId);
        return;
      }
      if (t.kind === "task") {
        openTask.open(environmentId, t.task.id);
        return;
      }
      if (t.kind === "case" || (t.kind === "chat" && t.caseId)) {
        void navigate({
          to: "/work",
          search: {
            environment: environmentId,
            view: "workspaces",
            deskProject: projectId,
            followCase: t.kind === "case" ? t.id : t.caseId,
          },
        } as never);
        return;
      }
    }
    if (cmd.action === "inbox" || cmd.action === "view") {
      void navigate({
        to: "/work",
        search: { environment: environmentId, view: "inbox", deskProject: projectId },
      } as never);
      return;
    }
    if (cmd.action === "cancel") {
      draft.current = { address: "", text: "" };
      speech.cancel();
      notify("");
      return;
    }
    if (cmd.action !== "voice" && cmd.action !== "message") return;
    if (lock.current) {
      respond(cmd.address, gt`Your draft is still here.`);
      return;
    }
    if (cmd.action === "voice" && phase === "recording") {
      await speech.stop();
      return;
    }
    const address = cmd.address;
    const direct = !!lead && address === leadAddress;
    if (
      !address ||
      (!direct &&
        (!row || item !== cmd.item || address !== item || issue === "original" || feed.offline))
    ) {
      respond(
        address,
        gt`This request changed. Your draft is still attached to its earlier version.`,
      );
      return;
    }
    if (cmd.action === "voice") {
      notify("");
      if (!speech.blocksSubmission && speech.available) {
        const press = { address, text: cmd.text };
        draft.current = press;
        try {
          await speech.start();
        } finally {
          record(press);
        }
      } else respond(address, gt`Voice input failed. Check voice settings.`);
      return;
    }
    if (!cmd.text.trim() || speech.blocksSubmission || (direct && paused)) {
      respond(address, gt`Your draft is still here.`);
      return;
    }
    if (!direct) {
      if (!row) return;
      let saved = false;
      try {
        if (issue === "answer" && question && row.target.kind === "bot") {
          saved = question.draft(cmd.text);
          chat(row.target.threadId);
        } else if (issue === "discussion") {
          saved = discussion(row, {
            source: origin(row),
            comment: cmd.text,
            excerpt: sourceNotice(row)
              ? gt`Sources changed`
              : feed.preview || row.team?.brief.outcome || row.step || "",
          });
        }
      } catch {
        respond(address, gt`Your draft is still here.`);
        return;
      }
      if (saved) respond(address, gt`Draft opened in Aleph. Review it there.`, "");
      else respond(address, gt`The chat already has a draft or changed. Your text is still here.`);
      return;
    }
    if (!lead) return;
    lock.current = true;
    wait(true);
    notify("");
    try {
      const thread = readThreadShell(scopeThreadRef(environmentId, lead.threadId));
      if (
        !thread ||
        thread.archivedAt ||
        thread.deletedAt ||
        thread.projectId !== projectId ||
        thread.linkOrigin ||
        thread.delegatedFrom ||
        thread.hasPendingApprovals ||
        thread.hasPendingUserInput
      )
        throw Error();
      const result = await start({
        environmentId,
        input: {
          threadId: lead.threadId,
          message: {
            messageId: newMessageId(),
            role: "user",
            text: cmd.text.trim(),
            attachments: [],
          },
          runtimeMode: thread.runtimeMode,
          interactionMode: thread.interactionMode,
          waitForSession: true,
        },
      });
      if (result._tag !== "Success") throw Error();
      respond(address, gt`Sent to the lead agent`, "");
    } catch {
      respond(address, gt`Check the chat before retrying. Your text is still here.`);
    } finally {
      lock.current = false;
      wait(false);
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a desktop-only channel while this project is pinned.
  useEffect(() => {
    const stop = bridge?.onAlephPulse?.((cmd) => void action(cmd));
    return () => {
      stop?.();
      last.current = "";
      bridge?.setAlephPulse?.(null);
    };
  }, [bridge]);
  const state: AlephPulse = {
    scope: token,
    issue,
    leadAddress,
    dark: theme.resolvedTheme === "dark",
    ru,
    project: target.name.slice(0, 100),
    lead: leadName,
    working,
    waiting,
    position: feed.position,
    total: feed.total,
    item,
    allowPause,
    paused,
    title: feed.offline
      ? gt`Reconnecting…`
      : (question?.title.slice(0, 200) ??
        row?.title.slice(0, 200) ??
        (feed.ready ? gt`Nothing needs your attention` : gt`Connecting…`)),
    preview:
      question?.text.slice(0, 420) ||
      (row?.team?.inputHold
        ? gt`Sources changed`
        : row?.process?.inputNotice
          ? gt`Sources changed` + " · " + gt`Step` + " " + (row.process.inputNotice.from + 1)
          : "") ||
      feed.preview ||
      [row?.bot?.agent.name, row?.step, row?.team?.brief.outcome]
        .filter(Boolean)
        .join(" · ")
        .slice(0, 320) ||
      (feed.offline
        ? gt`Check the connection in Aleph.`
        : row
          ? gt`Open details`
          : gt`New results and requests will appear here.`),
    voice:
      phase === "recording"
        ? "recording"
        : speech.blocksSubmission
          ? "busy"
          : speech.available
            ? "ready"
            : "off",
    note: speech.setup.open
      ? gt`Finish voice setup in Aleph.`
      : phase === "error"
        ? gt`Voice input failed. Check voice settings.`
        : note,
    busy,
    update,
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- send text only when changed. No microphone audio leaves the existing voice service.
  useEffect(() => {
    const stamp = JSON.stringify(state);
    if (last.current !== stamp) {
      last.current = stamp;
      bridge?.setAlephPulse?.(state);
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- live microphone magnitude for the isolated window.
  useEffect(() => {
    if (phase === "recording") bridge?.meterAlephPulse?.(speech.level);
  }, [bridge, phase, speech.level]);
  return speech.setup.open ? (
    <span hidden>
      <TextFieldSpeechControls speech={{ ...speech, ownerKey, shortcutLabel: null }} />
    </span>
  ) : null;
}
