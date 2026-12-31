import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { PocketAction, PocketBoard } from "@t3tools/computer-use-contracts/rpc";
import { MessageId } from "@t3tools/contracts/baseSchemas";
import type { Bot } from "@t3tools/tasks-contracts/v1";
import { useGT, useLocale } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListSection } from "../../components/ui/ListSection";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { uuidv4 } from "../../lib/uuid";
import { useQuietThreadShell } from "../../state/entities";
import { botLists, useBotSections } from "../bots/botsData";
import type { Controls } from "./DesktopReview";

type Props = Controls & { readonly board: PocketBoard; readonly back: () => void };
type Start = Extract<PocketAction, { kind: "start" }>;
const current = (b: Bot) =>
  b.lead?.selected === true && b.agent.enabled && !b.agent.archivedAt && b.agent.runOn === null;

export function DesktopAssignment(props: Props) {
  const gt = useGT();
  const [section] = useBotSections([props.environmentId]);
  // A cached bot on an offline phone must never become the recipient.
  const lead =
    section?.state === "ready" && !section.saved && !botLists.read(props.environmentId).failed
      ? section.bots.find(current)
      : undefined;
  if (!lead || !lead.lead)
    return (
      <>
        <Text>
          {section?.state === "loading"
            ? gt`Loading bots…`
            : gt`Choose an active lead bot on this computer first. You can still review existing requests.`}
        </Text>
        <Button label={gt`Back`} onPress={props.back} />
      </>
    );
  return (
    <Compose
      key={JSON.stringify([lead.threadId, lead.agent.id, lead.agent.updatedAt, lead.lead.revision])}
      {...props}
      bot={lead}
    />
  );
}

function Compose({
  board,
  environmentId,
  act,
  busy,
  back,
  bot,
  openChat,
}: Props & { readonly bot: Bot }) {
  const gt = useGT();
  const locale = useLocale();
  const chat = useQuietThreadShell(scopeThreadRef(environmentId, bot.threadId));
  const [app, pick] = useState(board.apps.length === 1 ? (board.apps[0] ?? "") : "");
  const [anchor, setAnchor] = useState("");
  const [request, setRequest] = useState("");
  const [mode, setMode] = useState<Start["mode"]>("guide");
  const [review, prepare] = useState<Start | null>(null);
  const [changed, markChanged] = useState(false);
  const blocked =
    !chat ||
    chat.projectId !== bot.projectId ||
    chat.archivedAt ||
    chat.linkOrigin ||
    chat.delegatedFrom ||
    chat.workflowRun ||
    threadRuntimeIsActive(chat.runtime) ||
    chat.hasPendingApprovals ||
    chat.hasPendingUserInput ||
    chat.runningSubagentCount ||
    board.sessions.some((s) => s.thread === bot.threadId) ||
    board.pending.some((r) => r.thread === bot.threadId);
  const canInput = board.canInput && chat?.interactionMode === "default";
  const valid =
    !blocked &&
    board.enabled &&
    board.apps.includes(app) &&
    request.trim() &&
    (mode === "guide" || (canInput && anchor.trim()));
  const confirm = () => {
    if (!review || busy) return;
    const roster = botLists.read(environmentId);
    const still = roster.bots.find(current);
    if (
      !valid ||
      review.cursor !== board.cursor ||
      !roster.loaded ||
      roster.failed ||
      !still ||
      still.agent.id !== bot.agent.id ||
      still.threadId !== review.thread ||
      still.lead?.revision !== bot.lead?.revision ||
      still.agent.updatedAt !== bot.agent.updatedAt
    ) {
      markChanged(true);
      return;
    }
    void act(review);
  };
  const summary =
    mode === "guide"
      ? gt`Read this app for up to 5 minutes. Desktop input is blocked.`
      : gt`Up to 5 inputs in 5 minutes. Review each request, which may contain several steps.`;
  return (
    <>
      <View className="gap-1">
        <Text className="text-xs text-foreground-muted">{gt`Lead agent`}</Text>
        <Text className="text-lg font-t3-medium">{bot.agent.name}</Text>
        <Text className="text-sm text-foreground-muted">{chat?.title}</Text>
        {chat?.runtimeMode === "approval-required" ? (
          <Text className="text-sm text-foreground-muted">{gt`Review every app action, including reads and screenshots.`}</Text>
        ) : null}
      </View>
      {blocked ? (
        <>
          <Text>{gt`This chat is busy or its access mode prevents a new request.`}</Text>
          <Button label={gt`Open chat`} onPress={() => openChat(bot.threadId)} />
        </>
      ) : review ? (
        <>
          <ListSection title={gt`Review the request`}>
            <View className="gap-2 px-4 py-3">
              <Text className="font-t3-medium">{review.app}</Text>
              {review.anchor ? <Text>{review.anchor}</Text> : null}
              <Text>{review.request}</Text>
            </View>
          </ListSection>
          <Text className="text-sm">{summary}</Text>
          <Text className="text-sm text-foreground-muted">{gt`The bot receives this request in its usual chat. Its other permissions stay the same. A document label helps check the target but cannot lock the window.`}</Text>
          {!valid || changed || review.cursor !== board.cursor ? (
            <Text accessibilityRole="alert">{gt`The computer changed. Review again before sending.`}</Text>
          ) : null}
          <Button
            fullWidth
            disabled={busy || !valid || changed || review.cursor !== board.cursor}
            tone="contrast"
            label={gt`Send to this chat`}
            onPress={confirm}
          />
          <Button
            fullWidth
            disabled={busy}
            label={gt`Edit request`}
            onPress={() => prepare(null)}
          />
        </>
      ) : (
        <>
          <ListSection title={gt`Allowed app`} separated>
            {board.apps.map((name) => (
              <ListChoiceRow
                key={name}
                label={name}
                selected={name === app}
                onPress={() => {
                  if (name !== app) {
                    pick(name);
                    setAnchor("");
                  }
                }}
              />
            ))}
          </ListSection>
          <ListSection title={gt`Desktop access`} separated>
            <ListChoiceRow
              label={gt`Read only`}
              selected={mode === "guide"}
              onPress={() => setMode("guide")}
            />
            {canInput ? (
              <ListChoiceRow
                label={gt`Review each input`}
                selected={mode === "together"}
                onPress={() => setMode("together")}
              />
            ) : null}
          </ListSection>
          <Text className="text-sm text-foreground-secondary">{summary}</Text>
          <TextInput
            value={anchor}
            maxLength={256}
            autoCorrect={false}
            onChangeText={setAnchor}
            accessibilityLabel={gt`Visible document label`}
            placeholder={
              mode === "guide" ? gt`Visible document label (optional)` : gt`Visible document label`
            }
          />
          <TextInput
            value={request}
            maxLength={2000}
            onChangeText={setRequest}
            accessibilityLabel={gt`Request`}
            multiline
            placeholder={gt`What should the bot do in this app?`}
            className="min-h-28"
            style={{ textAlignVertical: "top" }}
          />
          <Button
            disabled={busy || !valid}
            label={gt`Review the request`}
            fullWidth
            tone="contrast"
            onPress={() => {
              if (!valid) return;
              markChanged(false);
              prepare({
                kind: "start",
                mode,
                thread: bot.threadId,
                app,
                request: request.trim(),
                anchor: anchor.trim(),
                cursor: board.cursor,
                messageId: MessageId.make(uuidv4()),
                language: locale.startsWith("ru") ? "ru" : "en",
              });
            }}
          />
        </>
      )}
      <Button fullWidth tone="text" disabled={busy} label={gt`Back`} onPress={back} />
    </>
  );
}
