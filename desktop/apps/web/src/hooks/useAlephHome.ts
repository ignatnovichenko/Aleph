import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useChatBot } from "@t3tools/tasks-web/feature";
import { useLayoutEffect } from "react";
import { isAlephPrincipal } from "../alephPrincipal";
import { useShownProductRightPanelSurfaces } from "../product/ProductSlots";
import { useRightPanelStore } from "../rightPanelStore";

/** Only the principal's own conversation gets the opening desk. A nested
 * chat, a pop-out or a narrow window must never steal the active panel. */
export function useAlephHome(ref: ScopedThreadRef | null, inline: boolean | null) {
  const bot = useChatBot(import.meta.env.VITE_ALEPH_DISTRIBUTION === "1" ? ref : null);
  const principal = isAlephPrincipal(bot);
  const available = useShownProductRightPanelSurfaces();
  const artifacts = available.some((surface) => surface.id === "artifacts");
  const tasks = available.some((surface) => surface.id === "tasks.workers");
  // Use the thread identity, not a new ref object on every update. The user
  // can still open the gallery as a sheet when they explicitly ask for it.
  const environmentId = ref?.environmentId;
  const threadId = ref?.threadId;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- size the principal's existing per-thread panel before paint, once permissions have arrived
  useLayoutEffect(() => {
    if (!environmentId || !threadId || !principal || inline === null || !artifacts) return;
    useRightPanelStore
      .getState()
      .layoutHomeTabs(
        scopeThreadRef(environmentId, threadId),
        tasks ? ["tasks.workers", "artifacts"] : ["artifacts"],
        inline,
      );
  }, [environmentId, threadId, principal, inline, tasks, artifacts]);
  return principal;
}
