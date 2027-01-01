import { createContext, use } from "react";
import { useGT } from "gt-react";
import { WorkflowIcon, Columns2Icon, CombineIcon } from "lucide-react";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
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
}: {
  row: Row;
  before?: () => void;
  labels?: boolean;
}) {
  const gt = useGT();
  const tools = use(Tools);
  if (!tools) return null;
  const map = gt`Dependency map`;
  const compare = row.variants ? gt`Compare results` : gt`Get several variants`;
  return (
    <>
      <Button
        size={labels ? "sm" : "icon-xs"}
        variant="ghost"
        title={map}
        aria-label={map}
        onClick={() => {
          before?.();
          tools.launch({ kind: "map", row });
        }}
      >
        <WorkflowIcon />
        {labels && map}
      </Button>
      {tools.impact && (
        <Button
          size={labels ? "sm" : "icon-xs"}
          variant="ghost"
          title={gt`Decision impact`}
          aria-label={gt`Decision impact`}
          onClick={() => {
            before?.();
            tools.launch({ kind: "impact", row });
          }}
        >
          <CombineIcon />
          {labels && gt`Decision impact`}
        </Button>
      )}
      {(tools.create || row.variants) && (
        <Button
          size={labels ? "sm" : "icon-xs"}
          variant="ghost"
          title={compare}
          aria-label={compare}
          onClick={() => {
            before?.();
            tools.launch({ kind: "variants", row });
          }}
        >
          <Columns2Icon />
          {labels && compare}
        </Button>
      )}
    </>
  );
}
