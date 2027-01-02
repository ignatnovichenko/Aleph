import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { PocketAction, PocketBoard } from "@t3tools/computer-use-contracts/rpc";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useGT, useLocale } from "gt-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { useQuietThreadShell } from "../../state/entities";

export interface Controls {
  readonly environmentId: EnvironmentId;
  readonly busy: boolean;
  readonly act: (action: PocketAction) => Promise<void>;
  readonly openChat: (threadId: string) => void;
}
type Entry = PocketBoard["pending"][number];
type Access = PocketBoard["sessions"][number];
type Review = NonNullable<PocketBoard["review"]>;

function useActionName() {
  const gt = useGT();
  const labels: Record<string, string> = {
    computer_get_app_state: gt`Read the window`,
    computer_screenshot: gt`Capture this window`,
    computer_type_text: gt`Type text`,
    type: gt`Type text`,
    computer_click: gt`Click`,
    click: gt`Click`,
    computer_secondary_action: gt`Use a context action`,
    computer_scroll: gt`Scroll`,
    scroll: gt`Scroll`,
    computer_drag: gt`Drag`,
    computer_press_key: gt`Press key`,
    key: gt`Press key`,
    computer_set_value: gt`Set a field`,
    wait: gt`Wait for text`,
    computer_desktop_sequence: gt`Run a series of actions`,
  };
  return (action: string) => (Object.hasOwn(labels, action) ? labels[action] : action);
}

function useChat(environmentId: EnvironmentId, thread: string) {
  const gt = useGT();
  const chat = useQuietThreadShell(
    thread ? scopeThreadRef(environmentId, ThreadId.make(thread)) : null,
  );
  return chat?.title ?? gt`Conversation`;
}

export function WaitingInput({
  item,
  environmentId,
  act,
  busy,
}: Controls & { readonly item: Entry }) {
  const gt = useGT();
  const action = useActionName();
  const title = useChat(environmentId, item.thread);
  return (
    <ListActionRow
      label={item.app + " · " + action(item.action)}
      description={title}
      detail={gt`Review input`}
      disabled={busy}
      onPress={() => void act({ kind: "inspect", id: item.id })}
    />
  );
}

export function DesktopAccess({
  environmentId,
  openChat,
  act,
  busy,
  session,
}: Controls & { readonly session: Access }) {
  const gt = useGT();
  const locale = useLocale();
  const title = useChat(environmentId, session.thread);
  const mode =
    session.mode === "guide"
      ? gt`Read only`
      : session.mode === "together"
        ? gt`Review each input`
        : gt`Delegated`;
  return (
    <View className="gap-1 px-4 py-3">
      <Text className="text-base font-t3-medium">{session.app}</Text>
      <Text className="text-sm text-foreground-secondary">{title}</Text>
      <Text className="text-sm text-foreground-muted">
        {mode} ·{" "}
        {gt`Until ${{ time: new Date(session.until).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }) }}`}
      </Text>
      {session.mode !== "guide" ? (
        <Text className="text-sm text-foreground-muted">{gt`Inputs left ${{ count: session.remaining }}`}</Text>
      ) : null}
      <View className="mt-1 flex-row flex-wrap gap-2">
        <Button
          size="compact"
          disabled={busy}
          tone="danger"
          label={gt`Take over`}
          onPress={() =>
            void act({
              kind: "pause",
              thread: session.thread,
              until: session.until,
              assignmentId: session.assignmentId,
            })
          }
        />
        <Button
          disabled={busy}
          size="compact"
          label={gt`Open chat`}
          onPress={() => openChat(session.thread)}
        />
      </View>
    </View>
  );
}

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const literal = (value: unknown) =>
  JSON.stringify(value).replace(
    /[\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g,
    (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
  );

// No rich text, link detection, omission of optional parameters, or raw
// response from an application. Strings, controls and line breaks stay quoted.
function Arguments({ fields }: { readonly fields: Record<string, unknown> }) {
  const gt = useGT();
  const labels: Record<string, string> = {
    before: gt`In the document containing`,
    expected: gt`Check for`,
    text: gt`Text`,
    value: gt`Value`,
    elementIndex: gt`Element`,
    key: gt`Key`,
    modifiers: gt`Modifiers`,
    action: gt`Action`,
    direction: gt`Direction`,
  };
  return (
    <>
      {Object.entries(fields).map(([field, value]) => (
        <View key={field} className="gap-0.5">
          <Text className="text-xs text-foreground-muted">
            {Object.hasOwn(labels, field) ? labels[field] : field}
          </Text>
          <Text className="font-mono text-sm">{literal(value)}</Text>
        </View>
      ))}
    </>
  );
}

function Parameters({
  item,
  values,
}: {
  readonly item: Review;
  readonly values: Record<string, unknown>;
}) {
  const action = useActionName();
  const { steps, ...rest } = values;
  return (
    <ListSection title={action(item.action)}>
      <View className="gap-3 px-4 py-3">
        <Arguments fields={rest} />
        {Array.isArray(steps) ? (
          steps.map((step: unknown, index: number) => {
            if (!object(step) || typeof step.kind !== "string")
              return <Text key={index}>{literal(step)}</Text>;
            const { kind, ...fields } = step;
            return (
              <View key={index} className="gap-1 border-t border-border-subtle pt-2">
                <Text className="font-t3-medium">
                  {index + 1}. {action(kind)}
                </Text>
                <Arguments fields={fields} />
              </View>
            );
          })
        ) : steps !== undefined ? (
          <Text>{literal(steps)}</Text>
        ) : null}
      </View>
    </ListSection>
  );
}

function parse(request: string) {
  try {
    const args: unknown = JSON.parse(request);
    return object(args) && Object.keys(args).length ? args : null;
  } catch {
    return null;
  }
}

export function DesktopReview({
  item,
  environmentId,
  busy,
  act,
  openChat,
  back,
  expires,
}: Controls & {
  readonly item: Review;
  readonly expires: number;
  readonly back: () => void;
}) {
  const gt = useGT();
  const title = useChat(environmentId, item.thread);
  const [now, tick] = useState(Date.now);
  const remaining = Math.max(0, Math.ceil((expires - now) / 1000));
  const fields = parse(item.preview);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only the currently open 45 second review needs a visible countdown
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <>
      <View className="gap-1">
        <Text className="text-lg font-t3-medium">{item.app}</Text>
        <Text className="text-sm text-foreground-muted">{title}</Text>
        {item.anchor ? <Text className="text-sm">{literal(item.anchor)}</Text> : null}
      </View>
      <View className="flex-row flex-wrap gap-2">
        <Button
          size="compact"
          tone="danger"
          disabled={busy}
          label={gt`Take over`}
          onPress={() => void act({ kind: "take", thread: item.thread, id: item.id })}
        />
        <Button
          size="compact"
          disabled={busy}
          label={gt`Open chat`}
          onPress={() => openChat(item.thread)}
        />
      </View>
      {fields ? (
        <Parameters item={item} values={fields} />
      ) : (
        <Text>{gt`This input cannot be reviewed here. Check the computer.`}</Text>
      )}
      <Text className="text-sm text-foreground-muted">{gt`Allow once applies to the whole request. Taking over stops new input and pauses this chat’s scheduled app checks. It does not undo changes.`}</Text>
      <Button
        fullWidth
        disabled={busy || !fields || remaining === 0}
        tone="contrast"
        label={remaining ? gt`Allow once · ${{ seconds: remaining }} s` : gt`Expired`}
        onPress={() => {
          if (fields && Date.now() < expires)
            void act({ kind: "respond", id: item.id, allow: true });
        }}
      />
      <Button
        fullWidth
        disabled={busy}
        label={gt`Decline input`}
        onPress={() => void act({ kind: "respond", id: item.id, allow: false })}
      />
      <Button fullWidth tone="text" disabled={busy} label={gt`Back`} onPress={back} />
    </>
  );
}
