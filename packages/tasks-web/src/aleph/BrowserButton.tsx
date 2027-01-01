import { useState, lazy, Suspense } from "react";
import { useGT } from "gt-react";
import { PanelsTopLeftIcon } from "lucide-react";
import type { Bot } from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { useTabBridge } from "./tabsSession.ts";
import type { Place } from "./Station.tsx";
const BrowserTabs = lazy(() => import("./BrowserTabs.tsx"));
export function BrowserButton(props: Place & { name: string; bots: readonly Bot[] }) {
  const gt = useGT();
  const state = useTabBridge(props);
  const [open, show] = useState(false);
  const title = gt`Browser tabs`;
  if (!state.local) return null;
  return (
    <>
      <Button
        size="icon-sm"
        className="relative"
        variant="ghost"
        title={title}
        aria-label={title}
        onClick={() => show(true)}
      >
        <PanelsTopLeftIcon />
        {state.here && (
          <span className="absolute -end-0.5 -top-0.5 grid min-h-2 min-w-2 place-content-center rounded-lg bg-emerald-600 px-0.5 text-[10px] leading-3 text-white tabular-nums">
            {state.tabs.length || ""}
          </span>
        )}
      </Button>
      {open && (
        <Suspense fallback={null}>
          <BrowserTabs {...props} close={() => show(false)} />
        </Suspense>
      )}
    </>
  );
}
