import { useWorkChoice } from "./WorkPosition.tsx";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { Columns3Icon, ListIcon, ListFilterIcon, PlusIcon } from "lucide-react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { WorkSwitch } from "./WorkSwitch.tsx";
import {
  Menu,
  MenuTrigger,
  MenuPopup,
  MenuCheckboxItem,
  MenuSeparator,
} from "../../../../apps/web/src/components/ui/menu.tsx";
import { useLocalStorage } from "../../../../apps/web/src/hooks/useLocalStorage.ts";
import { windowStoreFor } from "../planner/windows/windowStore.ts";
import type { BoardSlice } from "./BoardSlice.tsx";
import type { Row } from "./workCenterModel.ts";

type Filter = "all" | "me" | "attention" | "open" | "changed";
export function useBoardView(environmentId: EnvironmentId, projectId: ProjectId) {
  const [list, setList] = useLocalStorage("aleph.board.list", false, Schema.Boolean);
  const [empty, setEmpty] = useLocalStorage("aleph.board.empty", false, Schema.Boolean);
  const [filter, setFilter] = useWorkChoice<Filter>("board:filter", "all");
  const [slice, focus] = useWorkChoice<BoardSlice | null>("board:slice", null);
  const windows = windowStoreFor(environmentId, `board:${projectId}`);
  return {
    list,
    setList,
    empty,
    setEmpty,
    filter,
    setFilter,
    slice,
    focus,
    windows,
    matches: (r: Row) =>
      filter === "all" ||
      (filter === "changed"
        ? !!r.team?.inputHold ||
          !!r.process?.inputNotice ||
          r.team?.run?.phase === "stale" ||
          r.process?.phase === "changed"
        : filter === "me"
          ? r.task?.audience === "person"
          : filter === "attention"
            ? r.lane === "blocked" || r.lane === "review"
            : r.lane !== "done"),
    create: (agentId?: string) => {
      setFilter("all");
      focus(null);
      windows.openCreate({ projectId, ...(agentId ? { agentId } : {}) });
    },
  };
}
export type BoardView = ReturnType<typeof useBoardView>;
export function BoardSwitch({ view }: { view: BoardView }) {
  const gt = useGT();
  return (
    <WorkSwitch
      parts={[
        ["board", gt`Board`, Columns3Icon],
        ["list", gt`List`, ListIcon],
      ]}
      value={view.list ? "list" : "board"}
      change={(v) => view.setList(v === "list")}
    />
  );
}
export function BoardTools({ view, canCreate }: { view: BoardView; canCreate: boolean }) {
  const gt = useGT();
  const labels = {
    all: gt`All tasks`,
    me: gt`My tasks`,
    attention: gt`Needs my attention`,
    open: gt`Hide completed`,
    changed: gt`Sources changed`,
  };
  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <Button
              variant={view.filter === "all" && !view.slice ? "ghost" : "secondary"}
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
          {view.slice && (
            <>
              <MenuCheckboxItem
                checked
                onCheckedChange={() => view.focus(null)}
              >{gt`Back to board`}</MenuCheckboxItem>
              <MenuSeparator />
            </>
          )}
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
          variant="default"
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
