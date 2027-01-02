import { useGT } from "gt-react";
import { GlobeIcon } from "lucide-react";
import { lazy, Suspense, useEffect } from "react";
import { SidebarCompactTooltip } from "../adaptiveSidebar/adaptiveSidebar";
import { SidebarMenuButton, SidebarMenuItem } from "../components/ui/sidebar";
import { toggleBrowser, minimizeBrowser, useBrowserVisibility } from "./visibility";
import { browserShortcut } from "@t3tools/shared/aleph-browser-keys";

const BrowserPane = lazy(() => import("./BrowserPane"));

export function BrowserEntry() {
  const gt = useGT();
  const open = useBrowserVisibility();
  if (!window.desktopBridge?.preview) return null;
  const title = gt`Browser`;
  return (
    <SidebarMenuItem>
      <SidebarCompactTooltip label={title}>
        <SidebarMenuButton
          data-aleph-browser-toggle=""
          isActive={open === "visible"}
          aria-expanded={open === "visible"}
          aria-keyshortcuts="Control+Shift+U"
          title={title + "  Ctrl+Shift+U"}
          onClick={toggleBrowser}
        >
          <GlobeIcon />
          <span className="flex-1 truncate">{title}</span>
          {open === "hidden" && (
            <span className="size-1.5 rounded-full bg-current opacity-50" aria-hidden />
          )}
        </SidebarMenuButton>
      </SidebarCompactTooltip>
    </SidebarMenuItem>
  );
}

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
