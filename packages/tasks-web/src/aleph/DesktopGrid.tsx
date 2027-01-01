import { PointerSwitch } from "./ActivityPointer.tsx";
import { useState } from "react";
import { useGT } from "gt-react";
import { CheckIcon, Maximize2Icon, MonitorIcon, XIcon, ShieldCheckIcon } from "lucide-react";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  Dialog,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogPanel,
  DialogPopup,
} from "../../../../apps/web/src/components/ui/dialog.tsx";
import { DesktopFeed, PinButton, type Display } from "./DesktopWatch.tsx";
import { holds } from "./ScreenHistory.tsx";
import type { HubProps } from "./DesktopHub.tsx";

function identity(s: Display) {
  return JSON.stringify([s.id, s.thread, s.worker?.taskId]);
}
export function DesktopGrid({ ctx, close }: { ctx: HubProps; close: () => void }) {
  const gt = useGT();
  const [chosen, set] = useState<Display[]>(() => ctx.live.slice(0, 4));
  // A desk can move to a new person. Never opt that person into an open grid.
  const visible = chosen.flatMap((old) => ctx.live.filter((cur) => holds(cur, old)));
  const [spot, focus] = useState<string>();
  const focused = visible.find((row) => identity(row) === spot);
  const shown = focused ? [focused] : visible;
  function toggle(display: Display) {
    focus(undefined);
    const next = visible.filter((d) => !holds(d, display));
    if (next.length === visible.length && next.length < 4) next.push(display);
    set(next);
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup className="w-[min(97vw,158dvh)] max-w-[1640px]">
        <DialogHeader className="pe-12">
          <DialogTitle className="flex items-center gap-2">
            <MonitorIcon className="size-4" />
            {gt`Multiview`}
            <PointerSwitch />
            <span className="text-xs font-normal tabular-nums text-muted-foreground">
              {visible.length}/4
            </span>
          </DialogTitle>
          <DialogDescription>{gt`Choose up to four live desktops. Click a screen to focus it. You can only watch from here.`}</DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-3">
          <div className="flex items-center gap-1 overflow-x-auto pb-1">
            {ctx.live.map((d) => {
              const active = visible.some((s) => holds(d, s));
              return (
                <Button
                  key={identity(d)}
                  size="sm"
                  variant={active ? "secondary" : "ghost"}
                  disabled={!active && visible.length >= 4}
                  onClick={() => toggle(d)}
                  aria-pressed={active}
                  title={d.name}
                >
                  {active ? <CheckIcon /> : <MonitorIcon />}
                  <span className="max-w-40 truncate">{d.name}</span>
                </Button>
              );
            })}
          </div>
          {!visible.length && (
            <p className="py-12 text-center text-sm text-muted-foreground">
              {ctx.live.length ? gt`Select a desktop above` : gt`No active desktops`}
            </p>
          )}
          <div
            className={
              "mx-auto grid gap-2 " +
              (shown.length > 1
                ? "grid-cols-1 sm:grid-cols-2 " +
                  (shown.length > 2 ? "max-w-[calc(160dvh-420px)]" : "")
                : "max-w-[calc(160dvh-350px)]")
            }
          >
            {shown.map((d) => {
              const key = identity(d);
              const worker = ctx.bots.find((b) =>
                d.worker ? d.worker.agentId === b.agent.id : d.thread === b.threadId,
              );
              const title =
                d.name + (worker && worker.agent.name !== d.name ? " · " + worker.agent.name : "");
              return (
                <section
                  key={key}
                  className="group relative min-w-0 overflow-hidden rounded-xl border bg-muted/20"
                >
                  <div className="flex h-9 items-center gap-1 px-2 text-xs">
                    <span
                      className={
                        "ms-0.5 me-1 size-1.5 shrink-0 rounded-full " +
                        (d.manual ? "bg-amber-500" : "bg-emerald-500")
                      }
                    />
                    <span className="min-w-0 flex-1 truncate font-medium" aria-label={title}>
                      {title}
                    </span>
                    {!!d.privacy?.regions.length && (
                      <ShieldCheckIcon
                        className="size-3.5 text-muted-foreground"
                        aria-label={gt`Private areas`}
                      />
                    )}
                    <span className="hidden text-[11px] text-muted-foreground lg:block">
                      {d.manual ? gt`You have control` : gt`Agent has control`}
                    </span>
                    <PinButton
                      display={d}
                      environmentId={ctx.environmentId}
                      projectId={ctx.projectId}
                    />
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      title={gt`Open desktop`}
                      aria-label={gt`Open desktop` + " · " + d.name}
                      onClick={() => {
                        close();
                        ctx.select(d.id);
                      }}
                    >
                      <Maximize2Icon />
                    </Button>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      title={gt`Remove from view`}
                      aria-label={gt`Remove from view` + " · " + d.name}
                      onClick={() => toggle(d)}
                    >
                      <XIcon />
                    </Button>
                  </div>
                  <button
                    type="button"
                    className="block aspect-[8/5] w-full overflow-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    aria-pressed={!!focused}
                    aria-label={(focused ? gt`Back to grid` : gt`Focus desktop`) + " · " + d.name}
                    onClick={() => focus(focused ? undefined : key)}
                  >
                    <DesktopFeed
                      environmentId={ctx.environmentId}
                      display={d}
                      actor={worker?.agent.name}
                      large
                      onEnd={() => set((old) => old.filter((row) => !holds(d, row)))}
                    />
                  </button>
                </section>
              );
            })}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
