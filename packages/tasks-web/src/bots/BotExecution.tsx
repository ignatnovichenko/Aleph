import { lazy, Suspense, useState } from "react";
import { useGT } from "gt-react";
import { CloudIcon, MonitorIcon, ServerIcon, Settings2Icon } from "lucide-react";
import { CLOUD_DRIVER, CLOUD_MODEL } from "@t3tools/client-runtime/provider-clients";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { defaultInstanceIdForDriver } from "@t3tools/contracts/providerInstance";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import {
  Dialog,
  DialogTitle,
  DialogPopup,
  DialogPanel,
  DialogFooter,
} from "../../../../apps/web/src/components/ui/dialog.tsx";
import { SettingsRow } from "../../../../apps/web/src/components/settings/settingsLayout.tsx";
import type { ProviderInstanceEntry } from "../../../../apps/web/src/providerInstances.ts";
import { usePrimaryEnvironmentId } from "../../../../apps/web/src/state/environments.ts";

// The ordinary provider settings, in place. A new bot may still have unsaved instructions.
const CloudSettings = lazy(() =>
  import("../../../../apps/web/src/components/settings/ProviderSettingsPanel.tsx").then((m) => ({
    default: m.EnvironmentProviderSettings,
  })),
);

export function BotExecution({
  environmentId,
  providers,
  selection,
  select,
  editable,
}: {
  environmentId: EnvironmentId;
  providers: readonly ProviderInstanceEntry[];
  selection: ModelSelection | undefined;
  select: (selection: ModelSelection) => void;
  editable: boolean;
}) {
  const gt = useGT();
  const remote = usePrimaryEnvironmentId() !== environmentId;
  const [dialog, open] = useState(false);
  const [previous, remember] = useState<ModelSelection>();
  const ready = (p: ProviderInstanceEntry) =>
    p.enabled && p.installed && p.isAvailable && p.status === "ready" && !p.snapshot.statusPending;
  const connected = providers.find((p) => p.instanceId === selection?.instanceId);
  const cloudSelected =
    connected?.driverKind === CLOUD_DRIVER || (!connected && selection?.model === CLOUD_MODEL);
  const cloud =
    (connected?.driverKind === CLOUD_DRIVER ? connected : undefined) ??
    providers.find((p) => p.driverKind === CLOUD_DRIVER && ready(p)) ??
    providers.find((p) => p.driverKind === CLOUD_DRIVER);
  const cloudId = cloud?.instanceId ?? defaultInstanceIdForDriver(CLOUD_DRIVER);
  const nearby = providers.filter((p) => p.driverKind !== CLOUD_DRIVER && ready(p));
  const local =
    nearby.find((p) => p.instanceId === previous?.instanceId) ??
    nearby.find((p) => p.driverKind === "codex") ??
    nearby[0];
  const localModel = local?.models.find((model) => model.isDefault)?.slug ?? local?.models[0]?.slug;
  const pickLocal = () => {
    if (!local || !localModel || !cloudSelected) return;
    select(
      previous?.instanceId === local.instanceId &&
        local.models.some((model) => model.slug === previous.model)
        ? previous
        : { instanceId: local.instanceId, model: localModel },
    );
  };
  const pickCloud = () => {
    if (!cloud || !ready(cloud)) {
      open(true);
      return;
    }
    if (!cloudSelected) remember(selection);
    select({ instanceId: cloud.instanceId, model: CLOUD_MODEL });
    open(false);
  };
  const HostIcon = remote ? ServerIcon : MonitorIcon;
  const host = remote ? gt`Connected computer` : gt`This computer`;
  const label = gt`Run on`;
  const segment =
    "flex h-7 shrink-0 items-center gap-1.5 rounded-[7px] px-2.5 text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50 aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs";
  return (
    <SettingsRow
      title={label}
      description={
        cloudSelected
          ? gt`Chat and assigned tasks run in Codex Cloud. Chat history, bot instructions and attached files are sent with the request.`
          : gt`The bot uses the tools and files available on the selected computer.`
      }
      control={
        <div className="flex items-center gap-1">
          <div
            role="group"
            aria-label={label}
            className="flex flex-wrap gap-0.5 rounded-[10px] bg-foreground/[0.055] p-[3px]"
          >
            <button
              type="button"
              className={segment}
              disabled={!editable || (cloudSelected && !localModel)}
              aria-pressed={!cloudSelected}
              onClick={pickLocal}
            >
              <HostIcon className="size-3.5" />
              {host}
            </button>
            <button
              type="button"
              className={segment}
              disabled={!editable}
              aria-pressed={cloudSelected}
              onClick={pickCloud}
            >
              <CloudIcon className="size-3.5" />
              Codex Cloud
            </button>
          </div>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Codex Cloud settings`}
            onClick={() => open(true)}
          >
            <Settings2Icon className="size-3.5" />
          </Button>
          {dialog && (
            <Dialog open={dialog} onOpenChange={open}>
              <DialogPopup className="sm:max-w-2xl">
                <DialogTitle className="px-5 pt-4">{gt`Codex Cloud settings`}</DialogTitle>
                <DialogPanel className="max-h-[65dvh] overflow-y-auto">
                  <Suspense fallback={<p>{gt`Checking connection…`}</p>}>
                    <CloudSettings
                      environmentId={environmentId}
                      environmentLabel={host}
                      focusInstanceOnly
                      targetInstanceId={cloudId}
                    />
                  </Suspense>
                </DialogPanel>
                <DialogFooter>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => open(false)}
                  >{gt`Close`}</Button>
                  <Button
                    type="button"
                    disabled={!editable || !cloud || !ready(cloud)}
                    onClick={pickCloud}
                  >
                    <CloudIcon />
                    {gt`Use Codex Cloud`}
                  </Button>
                </DialogFooter>
              </DialogPopup>
            </Dialog>
          )}
        </div>
      }
    />
  );
}
