import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { BrowserTab } from "@t3tools/client-runtime/aleph-browser";
import { useEffect, useRef, useState } from "react";
import { previewBridge } from "../components/preview/previewBridge";
import { acquireDesktopTab } from "../browser/desktopTabLifetime";
import {
  INITIAL_WEBVIEW_CRASH_RECOVERY_STATE,
  planWebviewCrashRecovery,
} from "../browser/webviewCrashRecovery";
import { ordinaryProfile, personal, privateProfile, type BrowserSession } from "./browserSession";

/**
 * A personal guest has no thread, server tab or agent subscription.
 * Like Up's HostedBrowserWebview and Pulse's guest, each lives in one
 * stationary host until it is closed. Moving a webview reloads its document.
 */
export function BrowserGuest({
  session,
  tab,
  group,
  shown,
}: {
  session: BrowserSession;
  tab: BrowserTab;
  group: EnvironmentId;
  shown: boolean;
}) {
  const { id, incognito } = tab;
  const host = useRef<HTMLDivElement>(null);
  const recovery = useRef(INITIAL_WEBVIEW_CRASH_RECOVERY_STATE);
  const [retryPage, restart] = useState<{ url: string } | null>(null);
  const environment = incognito ? group : personal;
  const profile = incognito ? privateProfile : ordinaryProfile;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- attach a single isolated Electron webContents and release its native lease when the tab closes
  useEffect(() => {
    const parent = host.current;
    const bridge = previewBridge;
    const initialUrl =
      retryPage?.url ?? session.read().desk.tabs.find((item) => item.id === id)?.url;
    if (!parent || !bridge || !initialUrl) return;
    let ended = false;
    let registered = false;
    let registering = false;
    let guestId: number | null = null;
    let retry: number | null = null;
    let timeout: number | null = null;
    const lease = acquireDesktopTab(id);
    const view = document.createElement("webview");
    const fail = () => {
      if (!ended) session.report(id, "failed");
    };
    const recover = () => {
      if (ended || retry !== null) return;
      const next = planWebviewCrashRecovery(recovery.current, Date.now());
      if (!next) return fail();
      recovery.current = next.state;
      registered = false;
      session.views.delete(id);
      session.report(id, undefined);
      retry = window.setTimeout(() => {
        const url = session.read().desk.tabs.find((item) => item.id === id)?.url;
        if (url && !ended) restart({ url });
      }, next.delayMs);
    };
    const disposeState = bridge.onStateChange((tabId, state) => {
      if (tabId !== id || ended || retry !== null) return;
      if (state.webContentsId === null) {
        if (registered) recover();
        return;
      }
      if (state.webContentsId !== guestId) return;
      registered = true;
      session.report(id, state);
    });

    const register = async () => {
      try {
        const contents = view.getWebContentsId();
        if (!Number.isInteger(contents) || contents < 1) return;
        guestId = contents;
        await bridge.registerWebview(id, contents);
        if (ended || retry !== null) return;
        registered = true;
        if (timeout !== null) clearTimeout(timeout);
        session.views.set(id, {
          element: view,
          open(url) {
            void bridge.navigate(id, url).catch(() => {
              const report = session.read().reports.get(id);
              // A network failure has its own Chromium error state and Back history.
              if (!ended && (!report || report === "failed" || report.navStatus.kind === "Idle"))
                fail();
            });
          },
        });
      } catch {
        if (!ended && view.isConnected && guestId !== null) fail();
      }
    };
    const attach = () => {
      if (ended || registering || registered) return;
      registering = true;
      void register().finally(() => {
        registering = false;
      });
    };
    const dismiss = () => {
      view.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
    };
    const pointerDown = (event: Event) => {
      if ((event as Event & { channel?: string }).channel === "preview:pointer-down") dismiss();
    };
    const release = () => {
      if (!ended) session.close(id);
    };

    void Promise.all([lease.ready, bridge.getPreviewConfig(environment, profile, false)])
      .then(([, config]) => {
        if (ended) return;
        view.addEventListener("did-attach", attach);
        view.addEventListener("dom-ready", attach);
        view.addEventListener("render-process-gone", recover);
        view.addEventListener("destroyed", recover);
        view.addEventListener("focus", dismiss);
        view.addEventListener("ipc-message", pointerDown);
        view.addEventListener("close", release);
        view.setAttribute("allowpopups", "true");
        view.setAttribute("partition", config.partition);
        view.setAttribute("webpreferences", config.webPreferences);
        if (config.preloadUrl) view.setAttribute("preload", config.preloadUrl);
        view.setAttribute("src", initialUrl);
        timeout = window.setTimeout(fail, 15000);
        parent.appendChild(view);
      })
      .catch(fail);
    return () => {
      ended = true;
      if (retry !== null) window.clearTimeout(retry);
      if (timeout !== null) window.clearTimeout(timeout);
      disposeState();
      if (session.views.get(id)?.element === view) session.views.delete(id);
      view.removeEventListener("did-attach", attach);
      view.removeEventListener("dom-ready", attach);
      view.removeEventListener("render-process-gone", recover);
      view.removeEventListener("destroyed", recover);
      view.removeEventListener("focus", dismiss);
      view.removeEventListener("ipc-message", pointerDown);
      view.removeEventListener("close", release);
      view.remove();
      lease.release();
    };
  }, [session, id, environment, profile, retryPage]);

  return <div ref={host} data-ab="guest" data-tab-id={id} aria-hidden={!shown} inert={!shown} />;
}
