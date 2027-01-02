import { useGT } from "gt-react";
import { MessagesSquareIcon } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { SidebarCompactTooltip } from "../adaptiveSidebar/adaptiveSidebar";
import { SidebarMenuButton, SidebarMenuItem } from "../components/ui/sidebar";
import { Dialog, DialogPopup, DialogTitle } from "../components/ui/dialog";

const Conversations = lazy(() => import("./Conversations"));

export function ConversationEntry() {
  const gt = useGT();
  const [open, show] = useState(false);
  const title = gt`All conversations`;
  return (
    <SidebarMenuItem>
      <SidebarCompactTooltip label={title}>
        <SidebarMenuButton data-local-open="" isActive={open} onClick={() => show(true)}>
          <MessagesSquareIcon />
          <span className="flex-1 truncate">{title}</span>
        </SidebarMenuButton>
      </SidebarCompactTooltip>
      <Dialog open={open} onOpenChange={show}>
        <DialogPopup className="max-w-[42rem]" data-all-conversations="">
          <DialogTitle className="sr-only">{title}</DialogTitle>
          {open && (
            <Suspense fallback={<div className="p-6">{gt`Loading…`}</div>}>
              <Conversations close={() => show(false)} />
            </Suspense>
          )}
        </DialogPopup>
      </Dialog>
    </SidebarMenuItem>
  );
}
