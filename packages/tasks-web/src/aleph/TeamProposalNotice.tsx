import { lazy, Suspense, useState } from "react";
import { useGT } from "gt-react";
import { UsersRoundIcon } from "lucide-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { Bot } from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { useTasksWebAccess } from "../environmentApi.ts";
const Directions = lazy(() =>
  import("./LeadDirections.tsx").then((m) => ({ default: m.LeadDirections })),
);
export function TeamProposalNotice({
  environmentId,
  bot,
}: {
  environmentId: EnvironmentId;
  bot: Bot;
}) {
  const gt = useGT();
  const access = useTasksWebAccess(environmentId);
  const [dialog, setDialog] = useState<{ id: string | undefined } | null>(null);
  if (!access.canReadAgents || !access.canReadTasks || !bot.lead?.selected) return null;
  const proposal = bot.lead.teamProposalId;
  return (
    <>
      <Button
        size="xs-pill"
        variant={proposal ? "default" : "outline"}
        onClick={() => setDialog({ id: proposal })}
      >
        <UsersRoundIcon />
        {proposal ? gt`Review proposed team` : gt`My directions`}
      </Button>
      {dialog ? (
        <Suspense fallback={null}>
          <Directions
            environmentId={environmentId}
            initialId={dialog.id}
            bot={bot}
            onClose={() => setDialog(null)}
            openChat={() => setDialog(null)}
          />
        </Suspense>
      ) : null}
    </>
  );
}
