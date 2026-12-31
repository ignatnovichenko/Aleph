import { useNavigation } from "@react-navigation/native";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { Pressable } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { UpIcon } from "../../components/up-icons/UpIcon";
import { useEnvironmentsWithScope, useEnvironmentScope } from "../../state/session";
import type { AppBarMenu } from "../../components/ui/AppBar.types";
import type { SidebarComputer } from "../home/sidebar/SidebarPickGroups";

/** Reopen the current app handoff right from a conversation's existing menu. */
export function useDesktopMenu(
  menu: AppBarMenu | null | undefined,
  environmentId: EnvironmentId,
  threadId: string,
) {
  const navigation = useNavigation();
  const gt = useGT();
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  if (!menu || !canOperate || !canRead) return menu ?? null;
  return {
    ...menu,
    items: [
      ...menu.items,
      {
        id: "desktop-work",
        title: gt`Work in an app`,
        icon: "desktopcomputer",
        onPress: () => navigation.navigate("DesktopPocket", { environmentId, threadId }),
      },
    ],
  };
}

// No connection or monitoring is started by displaying the Chats sidebar.
export function DesktopEntry({
  computers,
  selected,
}: {
  readonly computers: readonly SidebarComputer[];
  readonly selected: EnvironmentId | null;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const operated = useEnvironmentsWithScope(computers, AuthOrchestrationOperateScope);
  const readable = useEnvironmentsWithScope(computers, AuthOrchestrationReadScope);
  const shown = computers.filter(
    (c) =>
      c.connected &&
      (!selected || c.environmentId === selected) &&
      operated.has(c.environmentId) &&
      readable.has(c.environmentId),
  );
  if (!shown.length) return null;
  const only = shown.length === 1 ? shown[0] : undefined;
  return (
    <Pressable
      accessibilityRole="button"
      className="mx-2 min-h-[48px] flex-row items-center gap-3 rounded-xl px-3 py-2.5 active:bg-row-hover"
      onPress={() =>
        navigation.navigate("DesktopPocket", { environmentId: only?.environmentId ?? null })
      }
    >
      <UpIcon name="monitor" size={22} tintColorClassName="accent-icon-muted" />
      <Text className="min-w-0 flex-1 text-base">{gt`Work in an app`}</Text>
      {only && computers.length > 1 ? (
        <Text className="max-w-[42%] text-xs text-foreground-muted" numberOfLines={1}>
          {only.label}
        </Text>
      ) : null}
    </Pressable>
  );
}
