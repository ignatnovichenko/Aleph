import { useIsFocused, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { PocketAction, PocketBoard } from "@t3tools/computer-use-contracts/rpc";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListSection } from "../../components/ui/ListSection";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { isAppActive, useAppActive } from "../../lib/appState";
import { useEnvironmentsWithScope, useEnvironmentSessionId } from "../../state/session";
import { useWorkspaceState } from "../../state/workspace";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { PullRequestSheetContent } from "../pull-requests/PullRequestSheetContent";
import { desktopRpc, type Device } from "./desktopRpc";
import { DesktopAssignment } from "./DesktopAssignment";
import { DesktopReview, DesktopAccess, WaitingInput } from "./DesktopReview";

type Params = { readonly environmentId: string | null; readonly threadId?: string };

export function DesktopSheet({ route }: StaticScreenProps<Params>) {
  const gt = useGT();
  const active = useAppActive();
  const focused = useIsFocused();
  const { environments } = useWorkspaceState();
  const read = useEnvironmentsWithScope(environments, AuthOrchestrationReadScope);
  const operate = useEnvironmentsWithScope(environments, AuthOrchestrationOperateScope);
  const choices = environments.filter(
    (e) =>
      e.isEnabled &&
      e.connectionState === "connected" &&
      read.has(e.environmentId) &&
      operate.has(e.environmentId),
  );
  const [selected, pick] = useState<EnvironmentId | null>(() =>
    route.params.environmentId ? EnvironmentId.make(route.params.environmentId) : null,
  );
  const computer = choices.find((e) => e.environmentId === selected);
  const sessionId = useEnvironmentSessionId(selected);
  // Never switch to a different host if this one drops out. Remove all
  // previews and cancel the watch when the sheet loses focus or authority.
  return (
    <PullRequestSheetContent title={gt`Work in an app`} subtitle={computer?.environmentLabel ?? ""}>
      {active && focused ? (
        selected === null ? (
          choices.length ? (
            <ListSection title={gt`Choose a computer`} separated>
              {choices.map(({ environmentId, environmentLabel }) => (
                <ListActionRow
                  key={environmentId}
                  label={environmentLabel}
                  onPress={() => pick(environmentId)}
                />
              ))}
            </ListSection>
          ) : (
            <Text>{gt`Connect to a computer with permission to operate it.`}</Text>
          )
        ) : !sessionId || !computer ? (
          <Text>{gt`Reconnect to this computer with permission to operate it.`}</Text>
        ) : (
          <Desk
            key={JSON.stringify([selected, sessionId, route.params.threadId])}
            environmentId={selected}
            sessionId={sessionId}
            source={route.params.threadId ?? null}
          />
        )
      ) : null}
    </PullRequestSheetContent>
  );
}

interface Reading {
  readonly board: PocketBoard;
  readonly received: number;
}

function Desk({ environmentId, sessionId, source }: Device & { readonly source: string | null }) {
  const gt = useGT();
  const nav = useNavigation();
  const select = useSelectWorkspaceDetail();
  const lock = useRef(false);
  const mounted = useRef(false);
  const [refresh, reload] = useState(0);
  const [view, setView] = useState<"board" | "new" | "review">("board");
  const [onlySource, restrict] = useState(!!source);
  const [state, display] = useState<Reading | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [receipt, setReceipt] = useState<string | null>(null);
  const generation = useRef(0);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // A single held request wakes on desktop events. The host can return
  // unchanged cursors on timeout. No work is queued while the app is hidden.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors the currently selected computer only while the sheet is visible
  useEffect(() => {
    if (busy || error) return;
    const controller = new AbortController();
    const token = ++generation.current;
    const current = () => !controller.signal.aborted && token === generation.current;
    const watch = async () => {
      let cursor: string | undefined;
      while (current()) {
        const sent = Date.now();
        const board = await desktopRpc(
          { environmentId, sessionId },
          { kind: "list", cursor },
          controller.signal,
        );
        if (!current()) return;
        const received = Date.now();
        // If the host's watch queue is full, stop instead of turning its
        // immediate response into a busy polling loop.
        if (cursor === board.cursor && received - sent < 1000)
          throw new Error("Desktop watch unavailable.");
        setReading(board, received);
        cursor = board.cursor;
      }
    };
    function setReading(board: PocketBoard, received: number) {
      display((previous) => {
        const item = previous?.board.review;
        const keep =
          item &&
          board.pending.some(
            (row) => row.id === item.id && row.until === item.until && row.thread === item.thread,
          );
        return { board: keep ? { ...board, review: item } : board, received };
      });
    }
    void watch().catch(() => {
      if (current()) {
        display(null);
        setView("board");
        setError(true);
      }
    });
    return () => controller.abort();
  }, [environmentId, sessionId, busy, error, refresh]);

  const openChat = (threadId: string) => {
    if (!threadId || lock.current || !isAppActive() || !nav.isFocused()) return;
    nav.goBack();
    if (threadId === source) return;
    select({ name: "Thread", params: { environmentId: String(environmentId), threadId } });
  };
  const back = () => {
    if (lock.current) return;
    display((prev) =>
      prev?.board.review ? { ...prev, board: { ...prev.board, review: undefined } } : prev,
    );
    setView("board");
    setNotice("");
  };
  const act = async (action: PocketAction) => {
    if (lock.current || !mounted.current || !nav.isFocused() || !isAppActive()) return;
    lock.current = true;
    setBusy(true);
    setNotice("");
    setReceipt(
      action.kind === "respond"
        ? (state?.board.review?.thread ?? null)
        : action.kind === "inspect"
          ? (state?.board.pending.find((p) => p.id === action.id)?.thread ?? null)
          : "thread" in action
            ? action.thread
            : null,
    );
    generation.current++;
    try {
      const board = await desktopRpc({ environmentId, sessionId }, action);
      if (!mounted.current) return;
      display({ board, received: Date.now() });
      setView(action.kind === "inspect" ? "review" : "board");
      switch (action.kind) {
        case "respond":
          setNotice(
            action.allow
              ? gt`Input allowed once. Check the result in the chat.`
              : gt`Input declined.`,
          );
          break;
        case "pause":
        case "take":
          setNotice(
            gt`Desktop access and checks for this chat are paused. An action already sent may have taken effect.`,
          );
          break;
        case "start":
          if (action.thread !== source) restrict(false);
          setNotice(gt`Sent to the selected chat. Stay here to review new input.`);
          break;
      }
    } catch {
      if (mounted.current) {
        display(null);
        setView("board");
        setError(true);
        if (action.kind !== "inspect")
          setNotice(
            gt`The computer did not confirm this action. Check the chat before trying again.`,
          );
      }
    } finally {
      if (mounted.current) {
        lock.current = false;
        setBusy(false);
        reload((v) => v + 1);
      }
    }
  };
  const board = state?.board;
  const retry = () => {
    setError(false);
    reload((v) => v + 1);
  };
  const controls = { environmentId, busy, openChat, act };
  const pending = board?.pending.filter((p) => !onlySource || p.thread === source) ?? [];
  const sessions = board?.sessions.filter((s) => !onlySource || s.thread === source) ?? [];
  return (
    <>
      {notice ? (
        <Text accessibilityLiveRegion="polite" className="text-sm text-foreground-secondary">
          {notice}
        </Text>
      ) : null}
      {notice && receipt && !board?.sessions.some((s) => s.thread === receipt) ? (
        <Button label={gt`Open chat`} size="compact" onPress={() => openChat(receipt)} />
      ) : null}
      {error ? (
        <View className="gap-3">
          <Text>{gt`Check your connection and update Aleph on this computer if needed.`}</Text>
          <Button label={gt`Reload`} onPress={retry} />
        </View>
      ) : !board || !state ? (
        <AppActivityIndicator className="my-8" colorClassName="accent-icon" />
      ) : view === "review" ? (
        board.review ? (
          <DesktopReview
            key={board.review.id}
            {...controls}
            item={board.review}
            expires={state.received + board.review.until - board.now}
            back={back}
          />
        ) : (
          <>
            <Text>{gt`This request is no longer waiting for you.`}</Text>
            {receipt ? <Button label={gt`Open chat`} onPress={() => openChat(receipt)} /> : null}
            <Button label={gt`Back`} onPress={back} />
          </>
        )
      ) : view === "new" ? (
        <DesktopAssignment {...controls} board={board} back={back} />
      ) : (
        <>
          {onlySource ? (
            <Text className="text-sm text-foreground-secondary">{gt`Only this conversation`}</Text>
          ) : null}
          {pending.length ? (
            <ListSection title={gt`Waiting for you`} separated>
              {pending.map((item) => (
                <WaitingInput key={item.id} item={item} {...controls} />
              ))}
            </ListSection>
          ) : null}
          {sessions.length ? (
            <ListSection
              title={gt`Current app access`}
              separated
              footer={gt`Taking over pauses input and scheduled app checks for that chat. It does not undo changes.`}
            >
              {sessions.map((session) => (
                <DesktopAccess
                  key={JSON.stringify([session.thread, session.until])}
                  session={session}
                  {...controls}
                />
              ))}
            </ListSection>
          ) : null}
          {!pending.length && !sessions.length ? (
            <Text className="my-3 text-center text-base text-foreground-muted">{gt`No active app access or input to approve.`}</Text>
          ) : null}
          {onlySource ? (
            <Button
              fullWidth
              label={gt`All requests on this computer`}
              disabled={busy}
              onPress={() => restrict(false)}
            />
          ) : null}
          {board.apps.length ? (
            <Button
              fullWidth
              label={gt`New request to the lead`}
              disabled={busy}
              onPress={() => {
                setNotice("");
                setView("new");
              }}
            />
          ) : (
            <Text className="text-sm text-foreground-muted">
              {board.enabled
                ? gt`To start here, add an allowed app in the computer’s settings.`
                : gt`Enable computer use on the computer to start a request.`}
            </Text>
          )}
        </>
      )}
    </>
  );
}
