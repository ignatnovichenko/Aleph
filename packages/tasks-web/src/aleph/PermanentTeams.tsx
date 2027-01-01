import { useRef, useState, type ReactNode } from "react";
import { useGT } from "gt-react";
import { readTasksWebClient } from "../environmentApi.ts";
import { useWorkspaceLeave, Unwritten, useUnwritten } from "../workspaces/useWorkspaceLeave.ts";
import type { WorkDraft } from "../workspaces/drafts.ts";
import { useWorkChoice } from "./WorkPosition.tsx";
import type { DirectoryProps } from "./ProcessDirectory.tsx";
import { RosterEditor, type Change, type RosterOrigin } from "./RosterEditor.tsx";
import { Dispatch, type DispatchOrigin } from "./Dispatch.tsx";
import { StaffDirectory } from "./StaffDirectory.tsx";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";

type Editor = { kind: "edit"; origin: RosterOrigin } | { kind: "dispatch"; origin: DispatchOrigin };
function TrackEdits({ children }: { children: ReactNode }) {
  const [dirty, set] = useState(false);
  useUnwritten(dirty);
  return <div onChangeCapture={() => set(true)}>{children}</div>;
}

export default function PermanentTeams({
  directory: d,
  children,
}: {
  directory: DirectoryProps;
  children: ReactNode;
}) {
  const gt = useGT();
  const data = d.data.personnel;
  const [view, setView] = useState<Editor | null>(null);
  const [selected, select] = useWorkChoice("selected-roster", "");
  // Routing to the board follows the mutation in the same event. Keep the
  // navigation guard in sync with its lifetime even before React re-renders.
  const pending = useRef(0);
  const { guard, unwritten } = useWorkspaceLeave(() => pending.current > 0);
  if (!data) return children;
  const place = { environmentId: d.environmentId, projectId: d.projectId };
  const send: Change = async (change) => {
    pending.current++;
    try {
      await readTasksWebClient(d.environmentId).bots.changeStaff({
        projectId: d.projectId,
        change,
      });
    } finally {
      pending.current--;
      d.refresh();
    }
  };
  const shared = { ...place, bots: d.bots, send };
  const openDraft = (draft: WorkDraft) => d.workspace({ kind: "edit", original: null, draft });
  const close = guard(() => setView(null));
  if (view)
    return (
      <Unwritten value={unwritten}>
        <TrackEdits>
          {view.kind === "edit" ? (
            <RosterEditor
              {...shared}
              origin={view.origin}
              openDraft={openDraft}
              close={(id) => {
                if (!id) {
                  close();
                  return;
                }
                select(id);
                d.clearSearch();
                setView(null);
              }}
            />
          ) : (
            <Dispatch
              {...shared}
              origin={view.origin}
              data={data}
              close={close}
              launched={() => {
                unwritten.clear();
                setView(null);
                d.navigate("board");
              }}
            />
          )}
        </TrackEdits>
      </Unwritten>
    );
  return (
    <>
      <StaffDirectory
        {...shared}
        data={data}
        initial={selected}
        onSelected={select}
        teamSearch={d.search}
        lead={d.bots.find((b) => b.agent.id === d.scope?.agentId)}
        edit={(origin) => setView({ kind: "edit", origin })}
        dispatch={(origin) => setView({ kind: "dispatch", origin })}
        chat={d.chat}
        openDraft={openDraft}
        openTeam={d.team}
      />
      {children}
      {!d.data.teams.some((t) => t.assigned && t.brief.team) && d.scope && (
        <div className="flex items-center justify-start border-t pt-2">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => d.team()}
          >{gt`Manage assignments`}</Button>
        </div>
      )}
    </>
  );
}
