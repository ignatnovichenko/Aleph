import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { ChevronDownIcon, Columns2Icon, ExpandIcon, PlusIcon } from "lucide-react";
import { lazy, Suspense, useState, type ReactNode } from "react";
import { Popover, PopoverTrigger, PopoverPopup, PopoverTitle } from "../components/ui/popover";
import { isThreadPoppedOut } from "../threadPopoutStore";
import { joinColumn } from "./layout";

const Picker = lazy(() => import("./Picker"));

export function ColumnButton({
  origin,
  children,
  replace,
  changed,
  inside,
  expand,
}: {
  origin: ScopedThreadRef;
  children?: ReactNode;
  replace?: string;
  changed?: (thread: ScopedThreadRef) => void;
  inside?: boolean;
  expand?: () => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const label = replace ? gt`Change this conversation` : gt`Open another chat alongside`;
  if (isThreadPoppedOut(origin)) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <SharedTooltipTrigger
        label={label}
        render={
          <PopoverTrigger
            data-column-picker={replace ? "change" : "add"}

            aria-label={label}
            type="button"
          >
            {children ? (
              <>
                {children}
                <ChevronDownIcon />
              </>
            ) : inside ? (
              <PlusIcon />
            ) : (
              <Columns2Icon />
            )}
          </PopoverTrigger>
        }
      />
      <PopoverPopup
        data-column-menu=""
        padding="none"
        side="bottom"
        sideOffset={8}
        collisionPadding={14}
        align={replace ? "start" : "end"}
        initialFocus={false}
      >
        <PopoverTitle className="sr-only">{label}</PopoverTitle>
        {expand && (
          <button
            data-menu-expand=""
            type="button"
            onClick={() => {
              setOpen(false);
              expand();
            }}
          >
            <ExpandIcon />
            {gt`Open in main view`}
          </button>
        )}
        {open && (
          <Suspense fallback={<div className="p-3 text-sm">{gt`Loading…`}</div>}>
            <Picker
              origin={origin}
              choose={(next) => {
                if (joinColumn(origin, next, replace)) {
                  setOpen(false);
                  changed?.(next);
                }
              }}
            />
          </Suspense>
        )}
      </PopoverPopup>
    </Popover>
  );
}
