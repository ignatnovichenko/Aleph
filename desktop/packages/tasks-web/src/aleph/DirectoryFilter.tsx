import { useGT } from "gt-react";
import { ListIcon, CircleDotIcon, CirclePauseIcon } from "lucide-react";
import { WorkSwitch } from "./WorkSwitch.tsx";
import type { Row } from "./workCenterModel.ts";

type Status = "all" | "live" | "attention";
export function filterEntities<T>(
  items: readonly T[],
  assigned: (item: T) => readonly Row[],
  running: (item: T) => boolean,
  choice: Status,
) {
  const working = new Set<T>(),
    attention = new Set<T>();
  for (const item of items) {
    if (running(item)) working.add(item);
    for (const row of assigned(item)) {
      if (row.lane === "running") working.add(item);
      if (row.lane === "review" || row.lane === "blocked") attention.add(item);
    }
  }
  return {
    all: items.length,
    live: working.size,
    attention: attention.size,
    show:
      choice === "all"
        ? items
        : items.filter((i) => (choice === "live" ? working : attention).has(i)),
  };
}
export function DirectoryFilter({
  counts,
  value,
  onChange,
}: {
  counts: Record<Status, number>;
  value: Status;
  onChange: (status: Status) => void;
}) {
  const gt = useGT();
  return (
    <div className="me-auto">
      <WorkSwitch<Status>
        inline
        title={gt`Filter by activity`}
        value={value}
        change={onChange}
        parts={[
          ["all", gt`All` + " " + counts.all, ListIcon],
          ["live", gt`In progress` + " " + counts.live, CircleDotIcon],
          ["attention", gt`Needs you` + " " + counts.attention, CirclePauseIcon],
        ]}
      />
    </div>
  );
}
