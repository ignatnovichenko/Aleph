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

declare module "@tanstack/react-router" {
  interface HistoryState {
    alephTabActivation?: number;
  }
}

// A detail panel and the tab root share the URL. A repeated click must run
// the router blockers too, then return to the tab without adding a Back stop.
export function workPage(environment: EnvironmentId, view: WorkTab | "setup", project?: string, reselect = false) {
  return {
    to: "/work",
    ...(reselect && {
      replace: true,
      state: (previous: { alephTabActivation?: number }) => ({
        alephTabActivation: (previous.alephTabActivation ?? 0) + 1,
      }),
    }),
    search: { view, environment, ...(project ? { deskProject: project } : {}) },
  } as never;
}
