import { ComputerUseRpcGroup } from "@t3tools/computer-use-contracts/rpc";
import { lazy, Suspense } from "react";
import type { ExperimentalWebThreadAccessoryProps } from "../../../apps/web/src/product/WebFeature.ts";
import { Globe2Icon, MonitorCogIcon, MonitorIcon } from "lucide-react";
import { msg, useGT } from "gt-react";

// The pure host module: the product entry imports this file while the
// connection runtime is still initializing. The pages load on first visit.
import { defineExperimentalWebFeature } from "../../../apps/web/src/product/WebFeature.ts";

const Desktop = lazy(() => import("./desktop/DesktopCoordinator.tsx"));
function Coordinator() {
  return (
    <Suspense fallback={null}>
      <Desktop />
    </Suspense>
  );
}
function HeaderButton(props: ExperimentalWebThreadAccessoryProps) {
  const gt = useGT();
  return (
    <button
      type="button"
      className="pointer-events-auto rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
      title={gt`Work in an app`}
      aria-label={gt`Work in an app`}
      onClick={() =>
        void import("../../../apps/web/src/rightPanelStore.ts").then(({ useRightPanelStore }) => {
          useRightPanelStore
            .getState()
            .openFeature(
              { environmentId: props.environmentId, threadId: props.threadId },
              "aleph.computer",
            );
        })
      }
    >
      <MonitorIcon className="size-3.5" />
    </button>
  );
}

/** The Browser Use and Computer Use settings sections. */
export const COMPUTER_USE_WEB_FEATURE = defineExperimentalWebFeature({
  id: "upcomputer.computer-use.web",
  version: 1,
  rpcGroups: [ComputerUseRpcGroup],
  coordinator: Coordinator,
  chatHeaderAccessory: HeaderButton,
  rightPanelSurfaces: [
    {
      id: "aleph.computer",
      label: msg("Computer"),
      description: msg("Work in another application from this chat."),
      shortcut: "C",
      icon: MonitorIcon,
      load: () => import("./desktop/DesktopPanel.tsx"),
    },
  ],
  settings: [
    {
      id: "browser-use",
      label: msg("Browser Use"),
      path: "/settings/browser-use",
      order: 10,
      icon: Globe2Icon,
      load: () => import("./settings/BrowserUseSettingsPage.tsx"),
    },
    {
      id: "computer-use",
      label: msg("Computer Use"),
      path: "/settings/computer-use",
      order: 20,
      icon: MonitorCogIcon,
      load: () => import("./settings/ComputerUseSettingsPage.tsx"),
    },
  ],
});
