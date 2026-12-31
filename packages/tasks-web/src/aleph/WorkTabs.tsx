import { useGT } from "gt-react";
import {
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
  ] as const;
}
export type WorkTab = ReturnType<typeof useWorkTabs>[number]["key"];
