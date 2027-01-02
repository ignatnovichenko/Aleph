import { lazy, Suspense, useEffect } from "react";
import { toggleBrowser, minimizeBrowser, useBrowserVisibility } from "./visibility";
import { browserShortcut } from "@t3tools/shared/aleph-browser-keys";

const BrowserPane = lazy(() => import("./BrowserPane"));

export function BrowserDock() {
  const open = useBrowserVisibility();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a persistent shortcut also opens the first tab before the browser chunk is loaded
  useEffect(() => {
    if (!window.desktopBridge?.preview) return;
    function openBrowser(event: KeyboardEvent) {
      if (
        event.isComposing ||
        event.defaultPrevented ||
        event.repeat ||
        browserShortcut(event, navigator.platform.startsWith("Mac")) !== "toggle" ||
        document.querySelector('[aria-modal="true"]:not([hidden])')
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      toggleBrowser();
    }
    window.addEventListener("keydown", openBrowser, true);
    return () => window.removeEventListener("keydown", openBrowser, true);
  }, []);
  return open === "cold" || !window.desktopBridge?.preview ? null : (
    <Suspense fallback={null}>
      <BrowserPane visible={open === "visible"} toggle={minimizeBrowser} />
    </Suspense>
  );
}
