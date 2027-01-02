import { useEffect, useState } from "react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { Screens } from "../../../computer-use-contracts/src/screens.ts";
import { createComputerUseWebRpcClient } from "../../../computer-use-web/src/rpc/computerUseRpcClient.ts";

export function useDeskIndex(environmentId: EnvironmentId, enabled: boolean) {
  const [result, set] = useState<{ key: EnvironmentId; items: Screens["items"] | null }>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Local display ownership changes outside the task stream. Never request screenshots for the index.
  useEffect(() => {
    if (!enabled) return;
    const api = createComputerUseWebRpcClient(environmentId);
    let stop = false,
      timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (!document.hidden) {
        const snapshot = await api.screen({ kind: "list" }).catch(() => null);
        if (stop) return;
        set({ key: environmentId, items: snapshot?.items ?? null });
      }
      timer = setTimeout(() => void tick(), 4800);
    };
    void tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [environmentId, enabled]);
  return enabled && result?.key === environmentId ? result.items : undefined;
}
