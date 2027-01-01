import { createContext, use, type ReactNode } from "react";
import { useGT } from "gt-react";
import {
  WorkflowIcon,
  Columns2Icon,
  CombineIcon,
  ArrowRightLeftIcon,
  EllipsisIcon,
  ScanEyeIcon,
} from "lucide-react";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  Menu,
  MenuTrigger,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuShortcut,
} from "../../../../apps/web/src/components/ui/menu.tsx";
import { deliver, type Parcel } from "./relay.ts";
import type { Row } from "./workCenterModel.ts";

export type WorkTool =
  | { kind: "impact"; row?: Row }
  | { kind: "variants"; row?: Row }
  | { kind: "map"; row: Row };
export const Tools = createContext<{
  launch: (tool: WorkTool) => void;
  create: boolean;
  impact?: boolean;
} | null>(null);
export function WorkActions({
  row,
  before,
  labels = false,
  menu,
}: {
  row: Row;
  before?: () => void;
  labels?: boolean;
  menu?: { parcel: Parcel | null; preview: () => void; related?: ReactNode };
}) {
  const gt = useGT();
  const tools = use(Tools);
  if (!tools) return null;
  const map = gt`Dependency map`;
  const compare = row.variants ? gt`Compare results` : gt`Get several variants`;
  const actions: readonly { Icon: typeof WorkflowIcon; name: string; tool: WorkTool }[] = [
    { Icon: WorkflowIcon, name: map, tool: { kind: "map", row } },
    ...(tools.impact
      ? [{ Icon: CombineIcon, name: gt`Decision impact`, tool: { kind: "impact" as const, row } }]
      : []),
    ...(tools.create || row.variants
      ? [{ Icon: Columns2Icon, name: compare, tool: { kind: "variants" as const, row } }]
      : []),
  ] as const;
  const launch = (tool: WorkTool) => {
    before?.();
    tools.launch(tool);
  };
  if (menu)
    return (
      <Menu>
        <MenuTrigger
          data-card-tools=""
          render={
            <Button
              size="icon-xs"
              variant="ghost"
              title={gt`More actions`}
              aria-label={gt`More actions` + " · " + row.title}
            />
          }
        >
          <EllipsisIcon />
        </MenuTrigger>
        <MenuPopup align="end" className="min-w-52">
          <MenuItem onClick={menu.preview}>
            <ScanEyeIcon />
            {gt`Preview`}
            <MenuShortcut>{gt`Space`}</MenuShortcut>
          </MenuItem>
          {menu.parcel && (
            <MenuItem
              onClick={() => {
                if (menu.parcel) deliver(menu.parcel);
              }}
            >
              <ArrowRightLeftIcon />
              {gt`Choose a recipient`}
            </MenuItem>
          )}
          {menu.related}
          <MenuSeparator />
          {actions.map(({ Icon, name, tool }) => (
            <MenuItem key={tool.kind} onClick={() => launch(tool)}>
              <Icon />
              {name}
            </MenuItem>
          ))}
        </MenuPopup>
      </Menu>
    );
  return (
    <>
      {actions.map(({ Icon, name, tool }) => (
        <Button
          key={tool.kind}
          size={labels ? "sm" : "icon-xs"}
          variant="ghost"
          title={name}
          aria-label={name}
          onClick={() => launch(tool)}
        >
          <Icon />
          {labels && name}
        </Button>
      ))}
    </>
  );
}
