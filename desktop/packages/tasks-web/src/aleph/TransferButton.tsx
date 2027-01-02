import { ArrowRightLeftIcon } from "lucide-react";
import { useGT } from "gt-react";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { deliver, type Parcel } from "./relay.ts";
export function TransferButton({ parcel }: { parcel: Parcel }) {
  const gt = useGT();
  const label =
    parcel.kind === "method"
      ? gt`Start with a document`
      : parcel.kind === "agent"
        ? gt`Give this agent a document or task, or form a team`
        : gt`Choose a recipient`;
  return (
    <Button
      size="icon-sm"
      variant="ghost"
      title={label}
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation();
        deliver(parcel);
      }}
    >
      <ArrowRightLeftIcon className="size-3.5" />
    </Button>
  );
}
