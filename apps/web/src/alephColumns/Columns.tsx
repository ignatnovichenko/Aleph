import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useChatBot } from "@t3tools/tasks-web/feature";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { ExpandIcon, XIcon } from "lucide-react";
import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { alephConversationTitle, isAlephPrincipal } from "../alephPrincipal";
import { useQuietThreadShell } from "../state/entities";
import { buildThreadRouteParams } from "../threadRoutes";
import { observeResize } from "../lib/observeResize";
import { EmbeddedThreadPane } from "../components/workflows/WorkflowThreadPane";
import { BotAvatar } from "../../../../packages/tasks-web/src/bots/botData";
import { ColumnButton } from "./ColumnButton";
import { leaveColumns, removeColumn, resizeColumns, type Layout } from "./layout";
import { LEAST, MOST, moveEdge, widthsOf } from "./geometry";

const gap = 9;
function Heading({ target }: { target: ScopedThreadRef }) {
  const m = useMessages();
  const gt = useGT();
  const thread = useQuietThreadShell(target);
  const bot = useChatBot(target);
  const principal = isAlephPrincipal(bot);
  const conversation = bot?.conversations?.find((c) => c.threadId === target.threadId);
  const title = alephConversationTitle(
    thread?.title || conversation?.title || gt`Conversation`,
    principal,
    m,
    conversation,
  );
  const name = principal ? gt`Aleph` : bot?.agent.name;
  return (
    <>
      {bot && (
        <span data-column-avatar="" aria-hidden="true">
          {principal ? (
            <span data-aleph-agent-mark="idle" />
          ) : (
            <BotAvatar id={bot.agent.id} appearance={bot.appearance} size={18} state="idle" />
          )}
        </span>
      )}
      <span data-column-title="">
        {name && name !== title && <small className="truncate">{name}</small>}
        <span className="truncate" dir="auto">
          {title}
        </span>
      </span>
    </>
  );
}

// The same native chat as a workflow step, with its own composer. A tool
// requiring a full drawer opens THIS thread, never the first column's shell.
export default function Columns({ origin, layout }: { origin: ScopedThreadRef; layout: Layout }) {
  const gt = useGT();
  const navigate = useNavigate();
  const box = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);
  const drag = useRef<{ start: number; initial: number[]; edge: number; pointer: number } | null>(
    null,
  );
  const [preview, setPreview] = useState<number[] | null>(null);
  const { keys, shares } = layout;
  const current = scopedThreadKey(origin);
  const count =
    available > 0
      ? Math.max(1, Math.min(keys.length, Math.floor((available + gap) / (LEAST + gap))))
      : keys.length;
  const crowded = count < keys.length;
  const [offset, setOffset] = useState(0);
  const position = keys.indexOf(current);
  const first = crowded
    ? Math.max(0, position - count + 1, Math.min(offset, keys.length - count, position))
    : 0;
  if (first !== offset) setOffset(first);
  const width = available > 0 ? available - gap * (count - 1) : LEAST * count;
  const widths = crowded
    ? keys.map(() => width / count)
    : preview?.length === keys.length
      ? preview
      : widthsOf(width, shares);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measure the chat area after sidebar, window or display zoom changes
  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return;
    const measure = () => setAvailable(node.clientWidth);
    measure();
    return observeResize(node, measure);
  }, []);
  // When the user switches panes without moving focus (Alt-click, the
  // sidebar or keyboard activation), do not keep editing a different chat.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- move keyboard focus to the selected column after the router commits.
  useLayoutEffect(() => {
    const host = box.current;
    if (!host || window.matchMedia("(pointer: coarse)").matches) return;
    const doc = host.ownerDocument;
    const old = doc.activeElement;
    const active = host.querySelector<HTMLElement>(
      `[data-current-column="${CSS.escape(current)}"]`,
    );
    if (!active || !old || active.contains(old) || !host.contains(old)) return;
    if (
      !old.closest("[data-chat-split-column] [contenteditable=true], [data-column-switch] button")
    )
      return;
    active
      .querySelector<HTMLElement>('[data-workspace-area="composer"] [contenteditable="true"]')
      ?.focus({ preventScroll: true });
  }, [current]);
  const focus = (thread: ScopedThreadRef) => {
    if (scopedThreadKey(thread) !== current)
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(thread),
        replace: true,
      });
  };
  return (
    <div
      ref={box}
      data-chat-split=""
      data-narrow={crowded ? "" : undefined}
      data-resizing={preview && !crowded ? "" : undefined}
    >
      {crowded && (
        <div data-column-switch="" className="drag-region">
          {keys.map((key, i) => {
            const target = parseScopedThreadKey(key)!;
            return (
              <button
                key={key}
                type="button"

                aria-pressed={key === current}
                onClick={() => focus(target)}
              >
                <strong>{i + 1}</strong>
                <Heading target={target} />
              </button>
            );
          })}
        </div>
      )}
      {keys.map((key, i) => {
        const ref = parseScopedThreadKey(key)!;
        const full = () => {
          leaveColumns();
          focus(ref);
        };
        const compactEnd =
          !crowded &&
          i === keys.length - 1 &&
          widths[i]! < 356 &&
          document.documentElement.classList.contains("wco");
        const title = gt`Open in main view`;
        const close = gt`Close this column`;
        return (
          <Fragment key={key}>
            <section
              data-chat-split-column=""
              style={{ width: widths[i] }}
              data-current-column={key === current ? key : undefined}
              inert={i < first || i >= first + count}
              onFocusCapture={(event) => {
                // A popover lives in a portal. Its search and controls must
                // not change which conversation owns the keyboard.
                if (
                  event.currentTarget.contains(event.target) &&
                  event.target.closest("[data-side-chat-pane]")
                )
                  focus(ref);
              }}
            >
              <div className="drag-region" data-column-bar="">
                <ColumnButton
                  origin={origin}
                  replace={key}
                  changed={focus}
                  {...(compactEnd ? { expand: full } : {})}
                >
                  <Heading target={ref} />
                </ColumnButton>
                {keys.length < MOST && i === keys.length - 1 && (
                  <ColumnButton origin={origin} inside changed={focus} />
                )}
                {!compactEnd && (
                  <SharedTooltipTrigger
                    label={title}
                    render={
                      <button
                        type="button"

                        data-column-expand=""
                        onClick={full}

                        aria-label={title}
                      >
                        <ExpandIcon />
                      </button>
                    }
                  />
                )}
                <SharedTooltipTrigger
                  label={close}
                  render={
                    <button
                      type="button"

                      data-column-close=""

                      aria-label={close}
                      onClick={() => {
                        const next = removeColumn(key, current);
                        if (next) focus(next);
                      }}
                    >
                      <XIcon />
                    </button>
                  }
                />
              </div>
              <EmbeddedThreadPane threadRef={ref} onOpenFull={full} />
            </section>
            {i < keys.length - 1 && !crowded && (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label={gt`Resize chats`}
                aria-valuenow={Math.round((widths[i]! / width) * 100)}
                tabIndex={0}
                style={{ width: gap }}
                data-column-edge=""
                onDoubleClick={() =>
                  resizeColumns(
                    layout,
                    keys.map(() => 1),
                  )
                }
                onKeyDown={(e) => {
                  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                    e.preventDefault();
                    resizeColumns(layout, moveEdge(widths, i, e.key === "ArrowLeft" ? -24 : 24));
                  } else if (e.key === "Enter")
                    resizeColumns(
                      layout,
                      keys.map(() => 1),
                    );
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0 || drag.current) return;
                  e.preventDefault();
                  drag.current = {
                    start: e.clientX,
                    initial: widths,
                    edge: i,
                    pointer: e.pointerId,
                  };
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerMove={(e) => {
                  const d = drag.current;
                  if (d?.pointer === e.pointerId)
                    setPreview(moveEdge(d.initial, d.edge, Math.round(e.clientX - d.start)));
                }}
                onPointerUp={(e) => {
                  const d = drag.current;
                  if (d?.pointer !== e.pointerId) return;
                  drag.current = null;
                  setPreview(null);
                  resizeColumns(
                    layout,
                    moveEdge(d.initial, d.edge, Math.round(e.clientX - d.start)),
                  );
                }}
                onLostPointerCapture={(e) => {
                  if (drag.current?.pointer === e.pointerId) {
                    drag.current = null;
                    setPreview(null);
                  }
                }}
              />
            )}
          </Fragment>
        );
      })}
    </div>
  );
}
