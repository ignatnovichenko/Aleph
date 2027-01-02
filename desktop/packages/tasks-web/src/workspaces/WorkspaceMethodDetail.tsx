import { useState, type ReactNode } from "react";
import { useGT } from "gt-react";
import {
  PanelsTopLeftIcon,
  MessageCircleIcon,
  PencilIcon,
  PlusIcon,
  UserPlusIcon,
} from "lucide-react";
import {
  needsWorkspaceReview,
  resolveWorkspace,
  type WorkspaceMethod,
  type WorkspaceIndex,
  type WorkspaceAccessRequest,
  type ExpandedStage,
} from "@t3tools/tasks-contracts/v1";
import { DialogPanel } from "../../../../apps/web/src/components/ui/dialog.tsx";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Choice, type Roster } from "./Fields.tsx";
import { WorkspaceLab } from "./WorkspaceLab.tsx";
import { StandingList } from "./StandingWorkspaces.tsx";

export function WorkspaceMethodDetail({
  methodId,
  dashboard,
  renderActions,
  lab,
  chat,
  index,
  roster,
  busy,
  back,
  open,
  edit,
  start,
  send,
}: {
  readonly methodId: string;
  readonly dashboard: () => void;
  readonly renderActions?: (method: WorkspaceMethod, stages: readonly ExpandedStage[]) => ReactNode;
  readonly lab: Pick<
    import("react").ComponentProps<typeof WorkspaceLab>,
    "projectId" | "environmentId" | "refresh"
  > | null;
  readonly chat: (() => void) | null;
  readonly index: WorkspaceIndex;
  readonly roster: Roster;
  readonly busy: boolean;
  readonly back: () => void;
  readonly open: ((id: string) => void) | null;
  readonly edit: ((method: WorkspaceMethod) => void) | null;
  readonly start: ((method: WorkspaceMethod, steps: readonly ExpandedStage[]) => void) | null;
  readonly send: ((command: WorkspaceAccessRequest["command"]) => Promise<boolean>) | null;
}) {
  const gt = useGT();
  const [picked, setPicked] = useState<string | null>(null);
  const [revoke, setRevoke] = useState<string | null>(null);
  const method = index.methods.find((item) => item.id === methodId);
  const plan = resolveWorkspace(index.methods, methodId);
  if (!method || !plan.ok)
    return (
      <DialogPanel className="space-y-2 text-sm">
        <p>{gt`This method is no longer available. Review the library.`}</p>
        <Button size="sm" variant="outline" onClick={back}>{gt`Back to workspaces`}</Button>
      </DialogPanel>
    );
  const assignments = plan.stages;
  const ready = assignments.every(
    (s) =>
      roster.has(s.agentId) &&
      !s.specialists?.some((p) => roster.get(p.agentId)?.agent.updatedAt !== p.agentUpdatedAt),
  );
  const grants = (index.access ?? []).filter((g) => g.methodId === method.id);
  const nested = new Map<string, number>();
  for (const stage of assignments) for (const ref of stage.path) nested.set(ref.id, ref.version);
  const versions = Array.from(nested, ([id, version]) => ({ id, version }));
  const candidates = Array.from(roster.values())
    .filter((bot) => !bot.lead?.selected && !grants.some((g) => g.agentId === bot.agent.id))
    .map(({ agent }) => ({
      id: JSON.stringify([agent.id, agent.updatedAt, versions]),
      name: agent.name,
      agent,
    }));
  const bot = candidates.find((candidate) => candidate.id === picked)?.agent;
  return (
    <DialogPanel className="space-y-5 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="w-full font-medium wrap-anywhere">
          <bdi>{method.name}</bdi> · v{method.version}
        </h3>
        <Button size="sm" variant="outline" onClick={dashboard}>
          <PanelsTopLeftIcon />
          {gt`Dashboard`}
        </Button>
        {chat ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={chat}>
            <MessageCircleIcon />
            {gt`Ask specialists`}
          </Button>
        ) : null}
        {edit ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => edit(method)}>
            <PencilIcon />
            {gt`Edit steps and bots`}
          </Button>
        ) : null}
        {start ? (
          <Button size="sm" disabled={busy || !ready} onClick={() => start(method, assignments)}>
            <PlusIcon />
            {gt`New case`}
          </Button>
        ) : null}
      </div>
      {renderActions?.(method, assignments)}
      {lab && (
        <WorkspaceLab
          key={`${lab.projectId}:${method.id}`}
          {...lab}
          roster={roster}
          disabled={busy}
          method={method}
        />
      )}
      <div>
        <h3 className="font-medium">{gt`Who does the work`}</h3>
        <ol className="divide-y">
          {assignments.map((s, i) => (
            <li key={`${method.id}:${method.version}:${s.agentId}:${i + 1}`} className="py-2">
              <details>
                <summary className="cursor-pointer wrap-anywhere">
                  {i + 1}. <bdi>{s.name}</bdi> ·{" "}
                  <bdi>{roster.get(s.agentId)?.agent.name ?? gt`Unavailable`}</bdi>
                  {!!s.specialists?.length && (
                    <span className="text-xs text-muted-foreground">
                      {" "}
                      · {gt`Parallel work`} · {s.specialists.length}
                    </span>
                  )}
                  {needsWorkspaceReview(s) ? (
                    <span className="text-xs text-muted-foreground"> · {gt`Owner review`}</span>
                  ) : null}
                </summary>
                <div className="mt-1 space-y-1 text-xs whitespace-pre-wrap text-muted-foreground wrap-anywhere">
                  {s.specialists?.map((p) => (
                    <p key={p.agentId}>
                      <bdi className="font-medium text-foreground">{p.agentName}</bdi> ·{" "}
                      {p.instruction}
                    </p>
                  ))}
                  <p>{s.path.map((part) => `${part.name} v${part.version}`).join(" → ")}</p>
                  <p>{s.instruction}</p>
                  <p>{s.checks}</p>
                  {s.stopWhen ? <p>{s.stopWhen}</p> : null}
                  {s.templates.length ? <p>{s.templates.map((t) => t.name).join(" · ")}</p> : null}
                </div>
              </details>
            </li>
          ))}
        </ol>
      </div>
      {send ? (
        <div className="space-y-2">
          <h3 className="font-medium">{gt`Workspace access`}</h3>
          <p className="text-xs text-muted-foreground">{gt`A specialist can propose a case in its own chat and answer questions you address to it here. It cannot see case history. You select the materials and confirm each start. The lead can already propose cases.`}</p>
          <ul className="divide-y">
            {grants.map((g) => (
              <li key={g.id} className="py-1">
                <div className="flex items-center gap-2">
                  <bdi className="min-w-0 flex-1 truncate">
                    {roster.get(g.agentId)?.agent.name ?? gt`Unavailable`}
                  </bdi>
                  {!g.current ? (
                    <span className="text-xs text-destructive">{gt`Method or bot changed`}</span>
                  ) : null}
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setRevoke(g.id)}
                  >{gt`Revoke`}</Button>
                </div>
                {revoke === g.id ? (
                  <div className="space-y-2 text-xs">
                    <p>{gt`This will also disable outstanding proposals from this grant. Assigned work and active cases stay in place.`}</p>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => setRevoke(null)}
                    >{gt`Cancel`}</Button>{" "}
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => {
                        void send({ kind: "revoke", grantId: g.id }).then((ok) => {
                          if (ok) setRevoke(null);
                        });
                      }}
                    >{gt`Revoke access`}</Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          {candidates.length ? (
            <div className="flex flex-wrap items-center gap-2">
              <Choice
                label={gt`Choose a specialist`}
                value={picked}
                options={candidates}
                onChange={setPicked}
              />
              <Button
                size="sm"
                variant="outline"
                disabled={!bot || busy}
                onClick={() => {
                  if (bot)
                    void send({
                      kind: "grant",
                      agentId: bot.id,
                      agentUpdatedAt: bot.updatedAt,
                      versions,
                    }).then((ok) => {
                      if (ok) setPicked(null);
                    });
                }}
              >
                <UserPlusIcon />
                {gt`Grant access`}
              </Button>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">{gt`No other eligible specialists in this project.`}</p>
          )}
        </div>
      ) : null}
      {open ? (
        <StandingList
          rules={(index.standing ?? []).filter((r) => r.method.id === methodId)}
          open={open}
        />
      ) : null}
      {start && !index.cases.some((c) => c.method.id === methodId && c.phase === "done") ? (
        <p className="text-xs text-muted-foreground">{gt`After completing a case, you can have this process run automatically on new requests.`}</p>
      ) : null}
    </DialogPanel>
  );
}
