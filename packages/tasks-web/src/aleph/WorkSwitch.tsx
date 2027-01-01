import { useState } from "react";
import { useGT } from "gt-react";
import { Grid2X2Icon, ListIcon, WaypointsIcon, type LucideIcon } from "lucide-react";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "../../../../apps/web/src/components/ui/toggle-group.tsx";
import { SharedTooltipTrigger } from "../../../../apps/web/src/components/ui/shared-tooltip.tsx";
import { usePageScope, useWorkChoice } from "./WorkPosition.tsx";
import { recallMap, leaveMap, showMap } from "./atlasState.ts";

type Part<K extends string> = readonly [K, string, LucideIcon];

// A single native roving tab stop. On narrow windows the full labels
// remain available to assistive technology and in Up's shared tooltip.
export function WorkSwitch<K extends string>({
  parts,
  value,
  change,
  title,
  inline,
}: {
  title?: string;
  inline?: boolean;
  parts: readonly [Part<K>, Part<K>] | readonly [Part<K>, Part<K>, Part<K>];
  value: K;
  change: (next: K) => void;
}) {
  const gt = useGT();
  return (
    <ToggleGroup
      data-aleph-switch="true"
      aria-label={title ?? gt`Layout`}
      variant="segmented-outline"
      value={[value]}
      onValueChange={([next]) => {
        const choice = parts.find(([id]) => id === next);
        if (choice) change(choice[0]);
      }}
    >
      {parts.map(([key, label, Icon]) => (
        <SharedTooltipTrigger
          key={key}
          label={label}
          side="bottom"
          render={
            <ToggleGroupItem value={key} aria-label={label}>
              <Icon className="size-3.5" />
              <span
                className={
                  inline
                    ? "@max-[29rem]:hidden"
                    : parts.length === 2
                      ? "@max-[37rem]/tasks-header:hidden"
                      : "@max-[42rem]/tasks-header:hidden"
                }
              >
                {label}
              </span>
            </ToggleGroupItem>
          }
        />
      ))}
    </ToggleGroup>
  );
}

export function useMonitorView(environment: string, project: string) {
  const stateKey = usePageScope() ?? JSON.stringify([environment, project, null]);
  const [spatial, set] = useState(() => !!recallMap(stateKey));
  const [matrix, showMatrix] = useWorkChoice("monitor:matrix", false);
  return {
    stateKey,
    spatial,
    matrix,
    change: (next: "map" | "activity" | "workload") => {
      if (next === "map") showMap(stateKey);
      else {
        leaveMap(stateKey);
        showMatrix(next === "workload");
      }
      set(next === "map");
    },
  };
}
export type MonitorView = ReturnType<typeof useMonitorView>;

export function MonitorSwitch({ view }: { view: MonitorView }) {
  const gt = useGT();
  return (
    <WorkSwitch
      parts={[
        ["activity", gt`Activity`, ListIcon],
        ["workload", gt`Workload`, Grid2X2Icon],
        ["map", gt`Work map`, WaypointsIcon],
      ]}
      value={view.spatial ? "map" : view.matrix ? "workload" : "activity"}
      change={view.change}
    />
  );
}
