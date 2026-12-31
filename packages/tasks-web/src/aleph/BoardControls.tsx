import { useState } from "react";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { Columns3Icon, ListIcon, ListFilterIcon, PlusIcon } from "lucide-react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "../../../../apps/web/src/components/ui/toggle-group.tsx";
import {
  Menu,
  MenuTrigger,
  MenuPopup,
  MenuCheckboxItem,
  MenuSeparator,
} from "../../../../apps/web/src/components/ui/menu.tsx";
import { useLocalStorage } from "../../../../apps/web/src/hooks/useLocalStorage.ts";
import { windowStoreFor } from "../planner/windows/windowStore.ts";
import type { Row } from "./workCenterModel.ts";

type Filter = "all" | "me" | "attention" | "open";
export function useBoardView(environmentId: EnvironmentId, projectId: ProjectId) {
  const [list, setList] = useLocalStorage("aleph.board.list", false, Schema.Boolean);
  const [empty, setEmpty] = useLocalStorage("aleph.board.empty", false, Schema.Boolean);
  const [filter, setFilter] = useState<Filter>("all");
  const windows = windowStoreFor(environmentId, `board:${projectId}`);
  return {
    list,
    setList,
    empty,
    setEmpty,
    filter,
    setFilter,
    windows,
    matches: (r: Row) =>
      filter === "all" ||
      (filter === "me"
        ? r.task?.audience === "person"
        : filter === "attention"
          ? r.lane === "blocked" || r.lane === "review"
          : r.lane !== "done"),
    create: (agentId?: string) => {
      setFilter("all");
      windows.openCreate({ projectId, ...(agentId ? { agentId } : {}) });
    },
  };
}
export type BoardView = ReturnType<typeof useBoardView>;
export function BoardSwitch({ view }: { view: BoardView }) {
  const gt = useGT();
  return (
    <ToggleGroup
      aria-label={gt`Layout`}
      variant="segmented-outline"
      value={[view.list ? "list" : "board"]}
      onValueChange={([v]) => {
        if (v) view.setList(v === "list");
      }}
    >
      <ToggleGroupItem value="board" aria-label={gt`Board`} title={gt`Board`}>
        <Columns3Icon className="size-3.5" />
        {gt`Board`}
      </ToggleGroupItem>
      <ToggleGroupItem value="list" aria-label={gt`List`} title={gt`List`}>
        <ListIcon className="size-3.5" />
        {gt`List`}
      </ToggleGroupItem>
    </ToggleGroup>
  );
}
export function BoardTools({ view, canCreate }: { view: BoardView; canCreate: boolean }) {
  const gt = useGT();
  const labels = {
    all: gt`All tasks`,
    me: gt`My tasks`,
    attention: gt`Needs my attention`,
    open: gt`Hide completed`,
  };
  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <Button
              variant={view.filter === "all" ? "outline" : "secondary"}
              size="icon-sm"
              className={view.filter !== "all" ? "text-primary" : ""}
              title={gt`Filter`}
              aria-label={gt`Filter`}
            />
          }
        >
          <ListFilterIcon />
        </MenuTrigger>
        <MenuPopup align="end">
          {(Object.keys(labels) as Filter[]).map((key) => (
            <MenuCheckboxItem
              key={key}
              checked={view.filter === key}
              onCheckedChange={(v) => view.setFilter(v ? key : "all")}
            >
              {labels[key]}
            </MenuCheckboxItem>
          ))}
          {!view.list && (
            <>
              <MenuSeparator />
              <MenuCheckboxItem checked={view.empty} onCheckedChange={(v) => view.setEmpty(v)}>
                {gt`Show empty columns`}
              </MenuCheckboxItem>
            </>
          )}
        </MenuPopup>
      </Menu>
      {canCreate && (
        <Button
          variant="outline"
          aria-label={gt`New task`}
          title={gt`New task`}
          size="icon-sm"
          onClick={() => view.create()}
        >
          <PlusIcon />
        </Button>
      )}
    </>
  );
}
