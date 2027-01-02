import { useState } from "react";
import { useGT } from "gt-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { Bot } from "@t3tools/tasks-contracts/v1";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../../../apps/web/src/components/ui/alert-dialog.tsx";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { toastManager } from "../../../../apps/web/src/components/ui/toast.tsx";
import { readTasksWebClient } from "../environmentApi.ts";
import { botsChanged, useBots } from "./botData.tsx";

export function LeadSettings({
  environmentId,
  selection,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly selection: Bot;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { bots } = useBots(environmentId);
  const [saving, setSaving] = useState(false);
  const previous = bots.find((item) => item.lead?.selected);
  const current = bots.find((item) => item.agent.id === selection.agent.id);
  const stale =
    selection.lead === undefined ||
    current?.lead?.revision !== selection.lead.revision ||
    current.agent.archivedAt !== null ||
    !current.agent.enabled;
  const remove = selection.lead?.selected === true;
  const submit = async () => {
    if (stale || saving || !selection.lead) return;
    setSaving(true);
    try {
      await readTasksWebClient(environmentId).bots.setLead({
        agentId: remove ? null : selection.agent.id,
        expectedRevision: selection.lead.revision,
      });
      botsChanged();
      onClose();
    } catch {
      botsChanged();
      toastManager.add({
        type: "error",
        title: gt`Could not change the lead. Check the current selection.`,
      });
      setSaving(false);
    }
  };
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{remove ? gt`Remove lead role` : gt`Make lead agent`}</AlertDialogTitle>
          <AlertDialogDescription>
            {stale ? (
              gt`The selection changed. Reopen this menu to review it.`
            ) : (
              <>
                <span className="mb-2 block font-medium text-foreground">
                  {!remove && previous ? (
                    <>
                      <bdi>{previous.agent.name}</bdi> →{" "}
                    </>
                  ) : null}
                  <bdi>{selection.agent.name}</bdi>
                </span>
                {remove
                  ? gt`The bot keeps its chat and tasks. You take back responsibility for its directions. Running work continues.`
                  : gt`Use this bot’s current chat to manage your work on this computer. Access stays the same. Work from a previous lead stays with you until you assign it again.`}
              </>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose
            disabled={saving}
            render={<Button variant="outline" />}
          >{gt`Cancel`}</AlertDialogClose>
          <Button disabled={stale || saving} onClick={() => void submit()}>
            {remove ? gt`Remove lead role` : gt`Make lead agent`}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
