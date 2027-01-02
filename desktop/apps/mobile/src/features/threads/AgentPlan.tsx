import {
  deriveAgentPlan,
  PLAN_PHASE,
  PLAN_STEP,
  planStepState,
  type AgentPlanView,
} from "@t3tools/client-runtime/state/thread-execution";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Keyboard, Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ListSection } from "../../components/ui/ListSection";
import { Sheet } from "../../components/ui/Sheet";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useThreadOutline } from "../../state/use-thread-detail";

const STEP_SYMBOL = {
  running: "play.circle",
  completed: "checkmark.circle",
  last: "pause.circle",
  waiting: "clock",
  pending: "circle",
} as const;

export function AgentPlan(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly stale: boolean;
}) {
  const projection = useThreadOutline(props.threadRef)?.projection;
  if (!projection || !props.threadRef || props.threadRef.threadId !== projection.thread.id)
    return null;
  const view = deriveAgentPlan(projection, props.stale);
  return view ? (
    <AgentPlanRow key={props.threadRef.environmentId + ":" + view.key} view={view} />
  ) : null;
}

function AgentPlanRow({ view }: { readonly view: AgentPlanView }) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const [open, setOpen] = useState(false);
  const [updatesOpen, setUpdatesOpen] = useState(view.plan.steps.length <= 6);
  const title = gt`Agent plan`;
  const phase = m(PLAN_PHASE[view.phase]);
  const { details, steps } = view.plan;
  const total = steps.length;
  const headline = view.focus?.text ?? details?.goal;
  const updated = details?.updatedAt ? Date.parse(details.updatedAt) : NaN;
  const summary = gt`Steps marked done` + " " + view.done + "/" + total;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[title, phase, headline, summary].filter(Boolean).join(". ")}
        accessibilityState={{ expanded: open }}
        onPress={() => {
          Keyboard.dismiss();
          setOpen(true);
        }}
        className="min-h-11 flex-row items-center gap-2 bg-thread-canvas px-4 py-1.5 active:opacity-70"
      >
        <SymbolView name="list.bullet" size={14} tintColorClassName="accent-foreground-muted" />
        <View className="min-w-0 flex-1">
          <Text numberOfLines={1} className="text-xs text-foreground-muted">
            {title} · {phase}
            {view.active > 1 ? " " + view.active : ""}
          </Text>
          {headline ? (
            <Text numberOfLines={1} className="text-sm">
              {headline}
            </Text>
          ) : null}
        </View>
        <Text className="text-xs text-foreground-muted tabular-nums">
          {view.done}/{total}
        </Text>
        <SymbolView name="chevron.up" size={12} tintColorClassName="accent-foreground-muted" />
      </Pressable>
      {open ? (
        <Sheet title={title} onClose={() => setOpen(false)}>
          <SheetScrollView
            contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, gap: 16 }}
          >
            <View className="gap-1">
              {details?.goal ? (
                <Text textRole="body" selectable className="font-t3-medium">
                  {details.goal}
                </Text>
              ) : null}
              {details?.author || details?.revision || Number.isFinite(updated) ? (
                <Text textRole="footnote" className="text-foreground-muted">
                  {[
                    details?.author,
                    details?.revision ? gt`Version` + " " + details.revision : null,
                    Number.isFinite(updated)
                      ? new Date(updated).toLocaleString(locale, {
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              ) : null}
              <Text textRole="footnote" accessibilityLiveRegion="polite">
                {phase}
                {view.active > 1 ? " " + view.active : ""}
              </Text>
              {total > 6 && view.focus ? <Text textRole="body">{view.focus.text}</Text> : null}
              {total > 6 && view.next ? (
                <Text textRole="footnote" className="text-foreground-muted">
                  {gt`Up next`} · {view.next.text}
                </Text>
              ) : null}
            </View>
            {view.notes.length ? (
              <View className="gap-2">
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: updatesOpen }}
                  onPress={() => setUpdatesOpen((previous) => !previous)}
                  className="min-h-11 flex-row items-center gap-2 active:opacity-70"
                >
                  <SymbolView
                    name={updatesOpen ? "chevron.down" : "chevron.right"}
                    size={12}
                    tintColorClassName="accent-foreground-muted"
                  />
                  <Text textRole="footnote" className="font-t3-medium">{gt`Plan updates`}</Text>
                  {!updatesOpen ? (
                    <Text
                      numberOfLines={1}
                      className="min-w-0 flex-1 text-xs text-foreground-muted"
                    >
                      {details?.lastChange ?? m(view.notes[0]!.label)}
                    </Text>
                  ) : null}
                </Pressable>
                {updatesOpen
                  ? view.notes.map(({ label, lines }) => (
                      <View key={m(label)} className="gap-1">
                        <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
                          {m(label)}
                        </Text>
                        {lines.map((text, index) => (
                          <Text textRole="body" key={index} selectable>
                            {text}
                          </Text>
                        ))}
                      </View>
                    ))
                  : null}
              </View>
            ) : null}
            <ListSection title={summary} separated>
              {steps.map((step, index) => {
                const state = planStepState(view, step);
                return (
                  <View
                    key={step.id + ":" + index}
                    className="flex-row items-start gap-2 px-4 py-3"
                  >
                    <View className="mt-1">
                      <SymbolView
                        name={STEP_SYMBOL[state]}
                        size={15}
                        tintColorClassName="accent-foreground-muted"
                      />
                    </View>
                    <View className="min-w-0 flex-1 gap-1">
                      <Text
                        selectable
                        textRole="body"
                        accessibilityLabel={m(PLAN_STEP[state]) + ". " + step.text}
                        className={
                          state === "completed"
                            ? "text-foreground-muted"
                            : state === "running"
                              ? "font-t3-medium"
                              : "text-foreground"
                        }
                      >
                        {step.text}
                      </Text>
                      {step.waitingReason && state !== "completed" ? (
                        <Text textRole="footnote" className="text-foreground-muted">
                          {step.waitingReason}
                        </Text>
                      ) : null}
                    </View>
                    {step.durationMs !== undefined ? (
                      <Text textRole="footnote" className="text-foreground-muted">
                        {formatDuration(step.durationMs, m)}
                      </Text>
                    ) : null}
                  </View>
                );
              })}
            </ListSection>
          </SheetScrollView>
        </Sheet>
      ) : null}
    </>
  );
}
