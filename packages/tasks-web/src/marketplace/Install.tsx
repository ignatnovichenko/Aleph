import { namedRows } from "../aleph/namedRows.ts";
import { useState, useRef, useEffect } from "react";
import { useGT } from "gt-react";
import { useNavigate } from "@tanstack/react-router";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  BOTS_RPC_METHODS,
  TaskAgentId,
  canReceiveTeamTask,
  canRunWorkspaceStage,
  type Bot,
  type LeadScope,
  type LeadDirection,
  type WorkspaceIndex,
} from "@t3tools/tasks-contracts/v1";
import { botWriteInput, randomBotAppearance } from "@t3tools/tasks-client/bots/botForm";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { useMcpServerDialog } from "../../../../apps/web/src/components/settings/McpServerDialog.tsx";
import { readProject } from "../../../../apps/web/src/state/entities.ts";
import { randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Input } from "../../../../apps/web/src/components/ui/input.tsx";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";
import { useDefaultBotModel } from "../bots/addReadyBots.ts";
import { botsChanged } from "../bots/botData.tsx";
import { Choice, Check } from "../workspaces/Fields.tsx";
import { useDraftScope, saveWorkDraft, type WorkDraft } from "../workspaces/drafts.ts";
import type { View } from "../workspaces/WorkspaceHome.tsx";
import { workPage } from "../aleph/WorkTabs.tsx";
import type { Product, Member } from "./offers.ts";

export type StoreContext = {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  projectName: string;
  scope: LeadScope | null;
  bots: readonly Bot[];
  teams: readonly LeadDirection[];
  index: WorkspaceIndex | null;
  open: (view: View) => void;
  chat: (bot: Bot) => void;
  team: (id: string) => void;
};
export function Contents({ product }: { product: Product }) {
  const gt = useGT();
  const member = (agent: Member, i: number) => (
    <div className="space-y-1 py-3" key={i}>
      <h4 className="font-medium">
        {agent.name}
        {i === 0 && product.kind === "team" && (
          <span className="ms-2 text-xs text-muted-foreground">{gt`Coordinator`}</span>
        )}
      </h4>
      <div className="text-xs text-muted-foreground">{agent.role}</div>
      <p className="whitespace-pre-wrap">{agent.instructions}</p>
    </div>
  );
  return (
    <div className="divide-y border-y text-sm leading-relaxed wrap-anywhere">
      {product.kind === "mcp" ? (
        <div className="py-3">
          <p className="font-medium">{product.name}</p>
          <code className="select-text">{product.url}</code>
          <p className="mt-1 text-[13px] text-muted-foreground">{gt`Review the host and permissions in Tools. This connection may be available to every agent in this environment. No credentials are included.`}</p>
        </div>
      ) : product.kind === "agent" ? (
        member(product.member, 0)
      ) : product.kind === "team" ? (
        <>
          <div className="space-y-1 py-3">
            <p className="font-medium">{product.goal}</p>
            <p>{product.outcome}</p>
            <p className="text-muted-foreground">{product.askBefore}</p>
          </div>
          {product.members.map(member)}
        </>
      ) : (
        <>
          {product.crew && (
            <div className="divide-y border-b">
              <h4 className="py-2 font-medium">{gt`Team included`}</h4>
              {product.crew.members.map(member)}
            </div>
          )}
          {namedRows(product.steps).map(({ value: s, key }, i) => (
            <div className="space-y-1.5 py-3" key={key}>
              <h4 className="font-medium">
                {i + 1}. {s.name}{" "}
                <span className="ms-1 text-xs text-muted-foreground">
                  {product.crew?.members[product.crew.assignments[i]!]?.name ?? s.role}
                </span>
              </h4>
              <p className="whitespace-pre-wrap">{s.instruction}</p>
              {product.crew?.parallel
                ?.filter((p) => p.step === i)
                .map((p) => (
                  <p className="border-l ps-3 text-[13px]" key={p.member}>
                    {product.crew?.members[p.member]?.name} · {p.instruction}
                  </p>
                ))}
              {s.inputs && (
                <p>
                  <span className="text-muted-foreground">{gt`For each new case`} · </span>
                  {s.inputs}
                </p>
              )}
              <p>
                <span className="text-muted-foreground">{gt`Required checks`} · </span>
                {s.checks}
              </p>
              {s.stopWhen && (
                <p>
                  <span className="text-muted-foreground">{gt`When to stop and ask you`} · </span>
                  {s.stopWhen}
                </p>
              )}
            </div>
          ))}
        </>
      )}
    </div>
  );
}
export function Install({
  context: c,
  title,
  product,
}: {
  context: StoreContext;
  title: string;
  product: Product;
}) {
  const gt = useGT(),
    nav = useNavigate();
  const { environmentId, projectId, scope } = c;
  const draftScope = useDraftScope(environmentId, projectId);
  const model = useDefaultBotModel(environmentId);
  const selection = model?.selectionFor(readProject({ environmentId, projectId })) ?? undefined;
  const write = useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.save);
  const change = useExperimentalFeatureRpcPermission(
    environmentId,
    BOTS_RPC_METHODS.changeDirection,
  );
  const save = useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.saveWorkspace);
  const canEdit = useTasksWebAccess(environmentId).canMutateAgents;
  const [approved, accept] = useState(false),
    [busy, working] = useState(false),
    [failed, error] = useState(false),
    [done, added] = useState(false);
  const roster = c.bots.filter(
    (b) =>
      b.projectId === projectId &&
      b.agent.id !== scope?.agentId &&
      (product.kind === "workspace" ? canRunWorkspaceStage : canReceiveTeamTask)(
        b.agent,
        projectId,
      ),
  );

  const profiles =
    product.kind === "team"
      ? product.members
      : product.kind === "agent"
        ? [product.member]
        : product.kind === "workspace"
          ? (product.crew?.members ?? [])
          : [];
  const [linkTeam, includeTeam] = useState(true);
  const members = linkTeam ? profiles : [];
  const [ids, setIds] = useState<Record<number, string>>(() => {
    const suggested: Record<number, string> = {};
    if (product.kind !== "agent") {
      for (const [i, profile] of profiles.entries()) {
        const match = roster.filter(
          (b) => b.agent.name.trim().toLowerCase() === profile.name.trim().toLowerCase(),
        );
        if (match.length === 1) suggested[i] = match[0]!.agent.id;
      }
    }
    return suggested;
  });
  const [names, rename] = useState(() => members.map((m) => m.name));
  const [identity] = useState(() => ({
    direction: randomUUID(),
    agents: members.map(() => TaskAgentId.make("bot:" + randomUUID())),
  }));
  const [created, mark] = useState<Record<number, Bot>>({});
  const saving = useRef(false),
    active = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- avoid applying a completed install to a project the user just left.
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const mcp = useMcpServerDialog({ environmentId, onAdded: () => added(true) });
  const chosen = members.map((_, i) => created[i] ?? roster.find((b) => b.agent.id === ids[i]));
  const newNames = members.flatMap((_, i) => (chosen[i] ? [] : [names[i]!.trim().toLowerCase()]));
  const conflict =
    new Set(newNames).size !== newNames.length ||
    newNames.some(
      (n) =>
        !n || c.bots.some((b) => !b.agent.archivedAt && n === b.agent.name.trim().toLowerCase()),
    );
  const selected = chosen.flatMap((b) => (b ? [b.agent.id] : []));
  const duplicate = new Set(selected).size !== selected.length;
  const missing = members.some((_, i) => !!ids[i] && ids[i] !== "new" && !chosen[i]);
  const needLead = product.kind === "team" && !scope;
  const needModel = newNames.length > 0 && (!selection || !write);
  const allowed =
    product.kind === "mcp" ||
    (canEdit &&
      (product.kind !== "workspace" || (draftScope && save)) &&
      (product.kind !== "team" || (change && !needLead)) &&
      !missing &&
      !conflict &&
      !duplicate &&
      !needModel);
  async function install() {
    if (!approved || !allowed || saving.current) return;
    saving.current = true;
    working(true);
    error(false);
    try {
      if (product.kind === "mcp") {
        mcp.importServer(
          {
            name: product.name,
            transport: { type: "http", url: product.url, headers: [] },
            sources: [],
            valuesToEnter: [],
            dropped: [],
          },
          product.name,
        );
        return;
      }
      const client = readTasksWebClient(environmentId).bots;
      const before = members.length ? await client.list({}) : [];
      if (
        product.kind === "team" &&
        (!scope ||
          !before.some(
            (b) =>
              b.lead?.selected &&
              b.agent.id === scope.agentId &&
              b.lead.revision === scope.leadRevision,
          ))
      )
        throw Error();
      const bots: Bot[] = [];
      for (const [i, profile] of members.entries()) {
        if (!active.current) throw Error();
        const picked = chosen[i];
        if (picked) {
          if (
            !before.some(
              (b) =>
                b.agent.id === picked.agent.id &&
                b.agent.updatedAt === picked.agent.updatedAt &&
                b.projectId === projectId &&
                (product.kind === "workspace" ? canRunWorkspaceStage : canReceiveTeamTask)(
                  b.agent,
                  projectId,
                ) &&
                b.agent.id !== scope?.agentId,
            )
          )
            throw Error();
          bots.push(picked);
          continue;
        }
        const name = names[i]!.trim();
        if (
          before.some(
            (b) =>
              b.projectId === projectId &&
              !b.agent.archivedAt &&
              b.agent.name.trim().toLowerCase() === name.toLowerCase(),
          )
        )
          throw Error();
        const input = botWriteInput({
          name,
          id: identity.agents[i]!,
          appearance: randomBotAppearance(Math.random),
          projectId,
          selection,
          runtimeMode: "approval-required",
          memoryMode: "upcomputer",
          instructions: profile.instructions,
        });
        if (!input) throw Error();
        const b = await client.save({ ...input, config: { ...input.config, role: profile.role } });
        mark((prev) => ({ ...prev, [i]: b }));
        bots.push(b);
      }
      if (!active.current) return;
      if (product.kind === "workspace") {
        if (!draftScope) throw Error();
        const draft: WorkDraft = {
          id: randomUUID(),
          name: title,
          baseVersion: 0,
          fromChat: false,
          revision: 0,
          rows: product.steps.map((step, index) => ({
            key: randomUUID(),
            picks: [],
            step: {
              ...step,
              kind: "stage",
              role: step.role || undefined,
              agentId:
                linkTeam && product.crew ? bots[product.crew.assignments[index]!]!.agent.id : null,
              specialists: linkTeam
                ? product.crew?.parallel
                    ?.filter((p) => p.step === index)
                    .map((p) => {
                      const worker = bots[p.member]!.agent;
                      return {
                        agentId: worker.id,
                        agentUpdatedAt: worker.updatedAt,
                        agentName: worker.name,
                        instruction: p.instruction,
                      };
                    })
                : undefined,
              review: true,
              templates: [],
              skills: "",
              tools: "",
              example: "",
            },
          })),
        };
        const stored = await saveWorkDraft(draftScope, draft);
        if (bots.length) botsChanged();
        if (active.current) c.open({ kind: "edit", original: null, draft: stored });
        return;
      }
      if (product.kind === "team" && scope) {
        await client.changeDirection({
          ...scope,
          id: identity.direction,
          expectedVersion: 0,
          action: "assign",
          brief: {
            goal: product.goal,
            outcome: product.outcome,
            askBefore: product.askBefore,
            tasks: [],
            team: {
              name: title,
              leadId: bots[0]!.agent.id,
              members: bots.map((b, i) => ({ agentId: b.agent.id, role: members[i]!.role })),
            },
          },
        });
        botsChanged();
        if (active.current) c.team(identity.direction);
      } else if (bots[0]) {
        botsChanged();
        c.chat(bots[0]);
      }
    } catch {
      botsChanged();
      if (active.current) error(true);
    } finally {
      saving.current = false;
      if (active.current) working(false);
    }
  }
  return (
    <div className="space-y-4 pb-6">
      <Contents product={product} />
      <div className="text-[13px] leading-relaxed text-muted-foreground">
        {product.kind === "workspace" && !members.length
          ? gt`This becomes an editable draft. Assign your own agents and files before saving it.`
          : product.kind === "mcp"
            ? gt`A separate confirmation is required in Tools.`
            : gt`New agents use your model and ask for approval. Existing agents keep their own instructions. Nothing starts automatically.`}
      </div>
      {product.kind === "workspace" && product.crew && (
        <div className="space-y-1.5">
          <Check
            value={linkTeam}
            onChange={(v) => {
              if (busy || Object.keys(created).length > 0) return;
              includeTeam(v);
              accept(false);
            }}
            label={gt`Assign this team to the draft`}
          />
          <p className="text-[13px] text-muted-foreground">{gt`Check the proposed matches. An agent assigned to several steps is added only once. You can change any step and attach your own files in the draft.`}</p>
        </div>
      )}
      {members.length > 0 && (
        <div className="divide-y">
          {members.map((m, i) => (
            <div key={identity.agents[i]} className="flex flex-wrap items-center gap-2 py-2.5">
              <div className="min-w-32 flex-1 text-sm">
                <div className="font-medium wrap-anywhere">{m.name}</div>
                {product.kind === "workspace" && product.crew && (
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    {product.steps
                      .flatMap((step, j) =>
                        product.crew!.assignments[j] === i ||
                        product.crew!.parallel?.some((p) => p.step === j && p.member === i)
                          ? [step.name]
                          : [],
                      )
                      .join(" · ")}
                  </div>
                )}
              </div>
              {created[i] ? (
                <span className="text-sm">{created[i]?.agent.name}</span>
              ) : (
                product.kind !== "agent" && (
                  <Choice
                    value={ids[i] ?? "new"}
                    label={m.name}
                    options={[
                      { id: "new", name: gt`New agent` },
                      ...roster.map((b) => ({ id: b.agent.id, name: b.agent.name })),
                    ]}
                    onChange={(id) => {
                      if (created[i] || busy) return;
                      setIds((old) => ({ ...old, [i]: id }));
                      accept(false);
                    }}
                  />
                )
              )}
              {!chosen[i] && (
                <Input
                  disabled={busy}
                  className="max-w-[42%]"
                  value={names[i]}
                  maxLength={64}
                  aria-label={m.name}
                  onChange={(e) => {
                    rename(names.map((n, j) => (i === j ? e.target.value : n)));
                    accept(false);
                  }}
                />
              )}
            </div>
          ))}
        </div>
      )}
      {needLead && (
        <Button
          variant="outline"
          onClick={() => void nav(workPage(environmentId, "setup", projectId))}
        >{gt`Set up a lead agent`}</Button>
      )}
      {!allowed && !needLead && (
        <p className="text-sm text-destructive">
          {missing
            ? gt`A selected agent is no longer available. Choose another agent.`
            : conflict || duplicate
              ? gt`Give new agents unique names and choose a different agent for each role.`
              : needModel
                ? gt`Choose a default model and check permission to create agents.`
                : gt`You need permission to edit workspaces in this project.`}
        </p>
      )}
      {failed && (
        <p
          role="alert"
          className="text-sm text-destructive"
        >{gt`Check your agents and access before trying again. Agents already created are still in your project.`}</p>
      )}
      {members.length > 0 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <span>
            {gt`Create agents`} · {newNames.length}
          </span>
          {product.kind !== "agent" && (
            <span>
              {gt`Use existing agents`} · {selected.length}
            </span>
          )}
        </div>
      )}
      <Check
        value={approved}
        onChange={accept}
        label={gt`I reviewed these instructions and the access they need.`}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={!allowed || !approved || busy || done} onClick={() => void install()}>
          {done
            ? gt`Connected`
            : busy
              ? gt`Saving…`
              : product.kind === "mcp"
                ? gt`Review connection`
                : product.kind === "workspace"
                  ? gt`Add as draft`
                  : product.kind === "team"
                    ? gt`Add team`
                    : gt`Add agent`}
        </Button>
        <span className="text-xs text-muted-foreground">
          {product.kind !== "mcp" && c.projectName}{" "}
          {newNames.length > 0 && selection ? " · " + selection.model : ""}
        </span>
      </div>
      {mcp.dialog}
    </div>
  );
}
