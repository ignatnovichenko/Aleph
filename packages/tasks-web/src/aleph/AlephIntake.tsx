import { useState, useEffect, useRef } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  resolveWorkspace,
  BOTS_RPC_METHODS,
  type WorkspaceMethod,
} from "@t3tools/tasks-contracts/v1";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { useEnvironmentSessionId } from "../../../../apps/web/src/state/session.ts";
import { useThreadShell } from "../../../../apps/web/src/state/entities.ts";
import type { WorkIntake } from "../../../../apps/web/src/lib/alephDesktop.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Input } from "../../../../apps/web/src/components/ui/input.tsx";
import { Textarea } from "../../../../apps/web/src/components/ui/textarea.tsx";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogFooter,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../../../apps/web/src/components/ui/dialog.tsx";
import { useBots } from "../bots/botData.tsx";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";
import { useSidebarProjectSnapshots } from "../ui/useWorkspaceData.ts";
import { taskProjectsOf } from "../ui/taskProjects.ts";
import { WorkspaceHome, type View } from "../workspaces/WorkspaceHome.tsx";
import { LeadDirections } from "./LeadDirections.tsx";

export default function AlephIntake({
  input,
  onClose,
}: {
  input: WorkIntake;
  onClose: () => void;
}) {
  const gt = useGT();
  const { environmentId: env, threadId } = input;
  const session = useEnvironmentSessionId(env);
  const started = useRef(session);
  const origin = useThreadShell(scopeThreadRef(env, threadId));
  const projectId = origin?.projectId;
  const firstProject = useRef(projectId);
  const navigate = useNavigate();
  const project = taskProjectsOf(useSidebarProjectSnapshots(false)).find(
    (p) => p.environmentId === env && p.id === projectId,
  );
  const { bots } = useBots(env);
  const lead = bots.find(
    (b) => b.lead?.selected && b.projectId === projectId && b.agent.enabled && !b.agent.archivedAt,
  );
  const allowed = useExperimentalFeatureRpcPermission(env, BOTS_RPC_METHODS.workspaces);
  const access = useTasksWebAccess(env);
  const safe =
    allowed &&
    !!origin &&
    !origin.deletedAt &&
    !origin.archivedAt &&
    !origin.linkOrigin &&
    !origin.delegatedFrom &&
    firstProject.current === projectId &&
    session === started.current &&
    access.canReadAgents &&
    access.canReadTasks &&
    access.canMutateAgents &&
    access.canMutateTasks;
  const [methods, setMethods] = useState<readonly WorkspaceMethod[]>();
  const [failed, setFailed] = useState(false);
  const [chosen, setChosen] = useState("");
  const [view, setView] = useState<View>();
  const [team, setTeam] = useState<string>();
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const [excerpt, setExcerpt] = useState("");
  const picker = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!projectId || !safe) return;
    let live = true;
    void readTasksWebClient(env)
      .bots.workspaces({ projectId })
      .then(
        (result) => {
          if (live) setMethods(result.methods);
        },
        () => {
          if (live) setFailed(true);
        },
      );
    return () => {
      live = false;
    };
  }, [env, projectId, safe]);
  const method = methods?.find((m) => m.id === chosen);
  const plan = method && methods ? resolveWorkspace(methods, method.id) : null;
  const ref = excerpt.trim()
    ? gt`Excerpt from a reply about ${{ app: input.app }}. Check against the original before relying on it.` +
      "\n" +
      excerpt.trim()
    : "";
  const instructions = [goal.trim(), ref].filter(Boolean).join("\n\n");
  const valid = safe && project && name.trim() && goal.trim();
  if (view && project && safe)
    return (
      <WorkspaceHome
        project={project}
        projects={[project]}
        initial={view}
        choose={() => {}}
        close={onClose}
      />
    );
  if (team && lead && team === lead.agent.id && safe)
    return (
      <LeadDirections
        environmentId={env}
        bot={lead}
        onClose={onClose}
        seed={{
          goal: name.trim(),
          outcome: instructions,
          askBefore: gt`Ask me before changing the source or sending anything outside this project.`,
        }}
        openChat={() =>
          void navigate({
            to: "/$environmentId/$threadId",
            params: { environmentId: env, threadId: lead.threadId },
          })
        }
      />
    );
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) onClose();
      }}
    >
      <DialogPopup bottomStickOnMobile>
        <DialogHeader>
          <DialogTitle>{gt`Use in a workspace or team`}</DialogTitle>
          <DialogDescription>
            {project?.name} ·{" "}
            {gt`Only the title, goal and excerpt you choose will go into the draft. No chat, window access or permissions are transferred.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-3">
          {!safe || !project ? (
            <p role="alert">{gt`Return to the original project to prepare this assignment.`}</p>
          ) : (
            <>
              <details className="space-y-2" open>
                <summary className="cursor-pointer text-xs font-medium">
                  {gt`Original reply`} · {input.app}
                </summary>
                <textarea
                  className="h-28 w-full resize-y rounded-md bg-muted/50 p-2 text-sm"
                  aria-label={gt`Original reply`}
                  value={input.answer}
                  readOnly
                  ref={picker}
                />
                <div className="flex flex-wrap gap-1">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const el = picker.current;
                      if (el && el.selectionEnd > el.selectionStart)
                        setExcerpt(el.value.slice(el.selectionStart, el.selectionEnd));
                      else el?.focus();
                    }}
                  >{gt`Use selected text`}</Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setGoal(input.request)}
                  >{gt`Use original request`}</Button>
                </div>
              </details>
              <label className="block space-y-1 text-sm">
                {gt`Assignment name`}
                <Input
                  maxLength={160}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              <label className="block space-y-1 text-sm">
                {gt`What should happen next?`}
                <Textarea rows={2} value={goal} onChange={(event) => setGoal(event.target.value)} />
              </label>
              <label className="block space-y-1 text-sm">
                {gt`Approved excerpt (optional)`}
                <Textarea
                  rows={2}
                  value={excerpt}
                  onChange={(event) => setExcerpt(event.target.value)}
                  placeholder={gt`Remove any confidential or irrelevant details`}
                />
              </label>
              <label className="block space-y-1 text-sm">
                {gt`How to proceed`}
                <select
                  className="block w-full rounded-md border bg-background p-2"
                  value={chosen}
                  onChange={(e) => setChosen(e.target.value)}
                >
                  <option value="" disabled={!lead}>
                    {lead
                      ? gt`Choose a team with your lead`
                      : gt`Appoint a lead in this project for team work`}
                  </option>
                  {methods?.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>
              {plan && !plan.ok && (
                <p role="alert">{gt`Fix unavailable or recursive stages in this workspace first.`}</p>
              )}
              {failed && <p>{gt`Could not load workspaces for this project.`}</p>}
              <p className="text-xs text-muted-foreground">
                {instructions.length} / {method ? 4000 : 1800} ·{" "}
                {gt`You will review the actual work before starting.`}
              </p>
            </>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{gt`Close`}</Button>
          <Button
            disabled={
              !valid ||
              (chosen
                ? !plan?.ok || instructions.length > 4000
                : !lead || instructions.length > 1800)
            }
            onClick={() => {
              if (method && plan?.ok)
                setView({
                  kind: "start",
                  method,
                  stages: plan.stages,
                  seed: { name: name.trim(), instructions },
                });
              else if (!chosen && lead) setTeam(lead.agent.id);
            }}
          >{gt`Review draft`}</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
