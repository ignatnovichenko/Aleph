import type { AgentPlanView } from "@t3tools/client-runtime/state/thread-execution";
import { useGT } from "gt-react";
import { ChevronUpIcon, ListTodoIcon } from "lucide-react";

import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { PlanCount, PlanDetails, PlanSummary } from "./ThreadDetailsTasks";

/** The same steps as in thread details, reachable without opening a second panel.
 * Keep the trigger in the measured composer stack, never over the last message. */
export function AgentPlan({ view }: { readonly view: AgentPlanView }) {
  const gt = useGT();
  const title = gt`Agent plan`;
  return (
    <div className="mb-1.5 flex min-w-0 px-1" data-agent-plan>
      <Popover>
        <PopoverTrigger
          render={
            <Button
              variant="glass"
              size="sm-pill"
              className="group/plan h-8 max-w-full justify-start gap-2 text-xs font-normal sm:h-8 sm:text-xs"
            />
          }
        >
          <ListTodoIcon className="size-3.5" aria-hidden />
          <span className="sr-only sm:not-sr-only">{title}</span>
          <PlanCount view={view} />
          <span className="h-3 w-px shrink-0 bg-border" aria-hidden />
          <PlanSummary view={view} />
          <ChevronUpIcon
            className="size-3 transition-transform group-data-popup-open/plan:rotate-180 motion-reduce:transition-none"
            aria-hidden
          />
        </PopoverTrigger>
        <PopoverPopup side="top" align="start" width="lg" padding="none" touchBackdrop>
          <div className="max-h-[min(60dvh,var(--available-height))] overflow-y-auto overscroll-contain px-1.5 pb-3">
            <div className="flex items-center justify-between gap-2 px-2.5 py-3">
              <PopoverTitle>{title}</PopoverTitle>
              <PlanCount view={view} />
            </div>
            <PlanDetails view={view} />
          </div>
        </PopoverPopup>
      </Popover>
    </div>
  );
}
