import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { canKeepPage, type BrowserTab } from "@t3tools/client-runtime/aleph-browser";
import { PROVIDER_SEND_TURN_MAX_FILE_BYTES } from "@t3tools/contracts/chatAttachment";
import { alephAgentName } from "@t3tools/tasks-contracts/v1";
import { readChatBot } from "@t3tools/tasks-web/feature";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react";
import { CameraIcon, CheckIcon, LinkIcon, PanelRightOpenIcon, QuoteIcon } from "lucide-react";
import { useRef, useState } from "react";
import { openUrlInPreview } from "../browser/openFileInPreview";
import { previewBridge } from "../components/preview/previewBridge";
import { readAlephConversationTitle } from "../alephPrincipal";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { previewEnvironment } from "../state/preview";
import { browserTargets, targetComposer, type BrowserTarget } from "./targets";
import { desktopState, type BrowserSession } from "./browserSession";
import { SheetFrame } from "./Library";

type Content = "link" | "quote" | "image" | "open";

// One explicit gesture. No page HTML, form fields, cookies or scripts are sent
// to the chat. Bound the text before it crosses the renderer boundary.
const readSelection = `(() => {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed ||
      document.activeElement?.matches("input,textarea,[contenteditable=true]")) return "";
  return selection.toString().trim().slice(0, 4001);
})()`;

async function attachCapture(target: BrowserTarget, tab: BrowserTab, valid: () => boolean) {
  const handle = targetComposer(target);
  if (!handle?.acceptsNewAttachments || !previewBridge || !valid()) return false;
  const capture = await previewBridge.captureScreenshot(tab.id);
  if (!valid()) return false;
  const name = "Aleph - " + new URL(tab.url).hostname + ".png";
  const limit = targetComposer(target)?.attachmentLimitFor(target.ref, {
    name,
    type: capture.mimeType,
  });
  if (!limit || "error" in limit) return false;
  const maxBytes = Math.min(limit.maxBytes, PROVIDER_SEND_TURN_MAX_FILE_BYTES);
  if (capture.sizeBytes > maxBytes) return false;
  const bytes = await previewBridge.readArtifact(capture.id, maxBytes);
  if (!valid()) return false;
  const file = new File([bytes as Uint8Array<ArrayBuffer>], name, { type: capture.mimeType });
  return (await targetComposer(target)?.attachFilesToThread(target.ref, [file])) === true;
}

export function Share({
  session,
  tab,
  close,
  done,
}: {
  session: BrowserSession;
  tab: BrowserTab;
  close: () => void;
  done: (open: boolean) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [recipients] = useState(browserTargets);
  const [choice, choose] = useState<BrowserTarget | null>(
    recipients.length === 1 ? recipients[0]! : null,
  );
  const [kind, select] = useState<Content>("link");
  const [quote, setQuote] = useState("");
  const [error, fail] = useState("");
  const [working, setWorking] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const stale = gt`The page or chat changed. Open the sharing panel again.`;
  const connection = session.views.get(tab.id);
  function valid() {
    const current = session.current;
    const state = desktopState(session.read().reports.get(tab.id));
    return (
      !!connection &&
      !!panel.current?.isConnected &&
      !panel.current.closest("[hidden],[inert]") &&
      connection === session.views.get(tab.id) &&
      current.id === tab.id &&
      !current.incognito &&
      current.url === tab.url &&
      canKeepPage(tab.url) &&
      state?.navStatus.kind === "Success" &&
      state.navStatus.url === tab.url
    );
  }
  async function pick(content: Content) {
    fail("");
    select(content);
    setQuote("");
    if (content !== "quote") return;
    if (!connection || !valid()) return fail(stale);
    setWorking(true);
    try {
      const result = await connection.element.executeJavaScript(readSelection);
      if (!valid()) fail(stale);
      else if (!result || typeof result !== "string") {
        fail(gt`Select some text on the page first, then choose Quote.`);
      } else {
        setQuote(result.slice(0, 4000));
        if (result.length > 4000) fail(gt`Only the first 4,000 characters are included.`);
      }
    } catch {
      fail(gt`This page does not allow reading the selection.`);
    }
    setWorking(false);
  }
  async function submit() {
    if (!choice || working) return;
    const handle = targetComposer(choice);
    if (!handle || !valid()) return fail(stale);
    setWorking(true);
    fail("");
    await send(handle, choice).finally(() => setWorking(false));
  }
  async function send(
    handle: NonNullable<ReturnType<typeof targetComposer>>,
    choice: BrowserTarget,
  ) {
    try {
      if (kind === "open") {
        if (!choice.preview) return fail(stale);
        const result = await openUrlInPreview({
          threadRef: choice.ref,
          url: tab.url,
          openPreview: (input) => runAtomCommand(appAtomRegistry, previewEnvironment.open, input),
        });
        if (!AsyncResult.isSuccess(result))
          return fail(gt`Unable to open the browser for this chat.`);
      } else if (kind === "image") {
        if (!(await attachCapture(choice, tab, valid))) {
          return fail(
            gt`Could not attach a screenshot. Check the page and the chat's attachment limits.`,
          );
        }
      } else {
        const excerpt = kind === "quote" ? quote.trim() : "";
        if (kind === "quote" && !excerpt) return;
        const text = excerpt
          ? excerpt
              .split("\n")
              .map((line) => "> " + line)
              .join("\n") +
            "\n" +
            tab.url
          : tab.url;
        if (!handle.insertTextAtEnd(text + "\n", { ensureLeadingBoundary: true }))
          return fail(stale);
      }
      if (panel.current) done(kind === "open");
    } catch {
      fail(gt`Could not share this page. Try again.`);
    }
  }

  return (
    <SheetFrame title={gt`Share with a chat`} close={close}>
      <div ref={panel} data-ab="share">
        <bdi data-ab="page-name">{tab.title}</bdi>
        <span data-ab="source" dir="ltr">
          {tab.url}
        </span>
        <div data-ab="choices">
          {(
            [
              ["link", gt`Link`, LinkIcon],
              ["quote", gt`Quote`, QuoteIcon],
              ["image", gt`Screenshot`, CameraIcon],
              ["open", gt`Open in chat browser`, PanelRightOpenIcon],
            ] as const
          ).map(([type, label, Icon]) => (
            <button
              key={type}
              type="button"
              data-ab="action"
              data-ab-content={type}
              disabled={
                working || (type === "open" && !recipients.some((target) => target.preview))
              }
              aria-pressed={kind === type}
              onClick={() => void pick(type)}
            >
              <Icon />
              {label}
            </button>
          ))}
        </div>
        {kind === "quote" && quote && <blockquote>{quote}</blockquote>}
        <p>
          {kind === "open"
            ? gt`Opens a separate tab using the chat's own profile and permissions. The agent may see that page.`
            : kind === "image"
              ? gt`The visible page will be saved locally and attached to your draft. Check for private details first.`
              : gt`This adds to your draft. You decide when to send it.`}
        </p>
        {recipients.length === 0 && (
          <p>{gt`Open a chat that can accept a new message, then try again.`}</p>
        )}
        <div data-ab="recipients">
          {recipients.map((target, i) => {
            const bot = readChatBot(target.ref);
            const title =
              readAlephConversationTitle(target.ref, target.title, messages) ||
              gt`New conversation`;
            const name = bot ? alephAgentName(bot) : "";
            return (
              <button
                type="button"
                key={JSON.stringify([
                  target.ref.environmentId,
                  target.ref.threadId,
                  target.draftKey,
                ])}
                disabled={working || (kind === "open" && !target.preview)}
                onClick={() => choose(target)}
                aria-pressed={choice === target}
              >
                <span data-ab="monogram">{i + 1}</span>
                <span>
                  <bdi>{name || title}</bdi>
                  {name && name !== title && <small>{title}</small>}
                </span>
                {choice === target && <CheckIcon />}
              </button>
            );
          })}
        </div>
        {error && <p role="alert">{error}</p>}
        <div data-ab="buttons">
          <button type="button" data-ab="action" onClick={close}>{gt`Cancel`}</button>
          <button
            type="button"
            data-ab="action"
            data-primary=""
            disabled={
              working ||
              !choice ||
              (kind === "quote" && !quote) ||
              (kind === "open" && !choice.preview)
            }
            onClick={() => void submit()}
          >
            {kind === "open" ? gt`Open in chat browser` : gt`Add to draft`}
          </button>
        </div>
      </div>
    </SheetFrame>
  );
}
