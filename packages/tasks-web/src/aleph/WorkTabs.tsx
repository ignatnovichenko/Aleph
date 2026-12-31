import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import {
  StoreIcon,
  MonitorIcon,
  InboxIcon,
  ChartNoAxesCombinedIcon,
  BotIcon,
  LayersIcon,
  KanbanIcon,
  UsersRoundIcon,
} from "lucide-react";
export function useWorkTabs() {
  const gt = useGT();
  return [
    { key: "inbox", Icon: InboxIcon, title: gt`Inbox` },
    { key: "board", Icon: KanbanIcon, title: gt`Board` },
    { key: "analytics", Icon: ChartNoAxesCombinedIcon, title: gt`Analytics` },
    { key: "workspaces", Icon: LayersIcon, title: gt`Workspaces` },
    { key: "agents", Icon: BotIcon, title: gt`Agents` },
    { key: "teams", Icon: UsersRoundIcon, title: gt`Teams` },
    { key: "screens", Icon: MonitorIcon, title: gt`Desktops` },
    { key: "store", Icon: StoreIcon, title: gt`Store` },
  ] as const;
}
export type WorkTab = ReturnType<typeof useWorkTabs>[number]["key"];

export function workPage(environment: EnvironmentId, view: WorkTab | "setup") {
  return { to: "/work", search: { view, environment } } as never;
}
