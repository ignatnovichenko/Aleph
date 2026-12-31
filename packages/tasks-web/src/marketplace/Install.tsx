import { useState, useRef, useEffect } from "react";
import { useGT } from "gt-react";
import { useNavigate } from "@tanstack/react-router";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  BOTS_RPC_METHODS,
  TaskAgentId,
  canReceiveTeamTask,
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
        product.steps.map((s, i) => (
          <div className="space-y-1.5 py-3" key={i}>
            <h4 className="font-medium">
              {i + 1}. {s.name} <span className="ms-1 text-xs text-muted-foreground">{s.role}</span>
            </h4>
            <p className="whitespace-pre-wrap">{s.instruction}</p>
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
        ))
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
  const [ids, setIds] = useState<Record<number, string>>({});
  const members =
    product.kind === "team" ? product.members : product.kind === "agent" ? [product.member] : [];
  const [names, rename] = useState(() => members.map((m) => m.name));
  const [identity] = useState(() => ({
    direction: randomUUID(),
    agents: members.map(() => TaskAgentId.make("bot:" + randomUUID())),
  }));
  const [created, mark] = useState<Record<number, Bot>>({});
  const saving = useRef(false),
    active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const mcp = useMcpServerDialog({ environmentId, onAdded: () => added(true) });
  const roster = c.bots.filter(
    (b) =>
      b.projectId === projectId &&
      b.agent.id !== scope?.agentId &&
      canReceiveTeamTask(b.agent, projectId),
  );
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
  const needLead = product.kind === "team" && !scope;
  const needModel = newNames.length > 0 && (!selection || !write);
  const allowed =
    product.kind === "mcp" ||
    (canEdit &&
      (product.kind !== "workspace" || (draftScope && save)) &&
      (product.kind !== "team" || (change && !needLead)) &&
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
      if (product.kind === "workspace") {
        if (!draftScope) throw Error();
        const draft: WorkDraft = {
          id: randomUUID(),
          name: title,
          baseVersion: 0,
          fromChat: false,
          revision: 0,
          rows: product.steps.map((step) => ({
            key: randomUUID(),
            picks: [],
            step: {
              ...step,
              kind: "stage",
              role: step.role || undefined,
              agentId: null,
              review: true,
              templates: [],
              skills: "",
              tools: "",
              example: "",
            },
          })),
        };
        const stored = await saveWorkDraft(draftScope, draft);
        if (active.current) c.open({ kind: "edit", original: null, draft: stored });
        return;
      }
      const client = readTasksWebClient(environmentId).bots;
      const before = await client.list({});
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
                canReceiveTeamTask(b.agent, projectId) &&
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
        {product.kind === "workspace"
          ? gt`This becomes an editable draft. Assign your own agents and files before saving it.`
          : product.kind === "mcp"
            ? gt`A separate confirmation is required in Tools.`
            : gt`New agents use your model and ask for approval. Existing agents keep their own instructions. Nothing starts automatically.`}
      </div>
      {members.length > 0 && (
        <div className="divide-y">
          {members.map((m, i) => (
            <div key={i} className="flex items-center gap-2 py-2">
              <div className="min-w-0 flex-1 truncate text-sm">{m.name}</div>
              {product.kind === "team" && (
                <Choice
                  value={chosen[i]?.agent.id ?? "new"}
                  label={m.name}
                  options={[
                    { id: "new", name: gt`New agent` },
                    ...roster.map((b) => ({ id: b.agent.id, name: b.agent.name })),
                  ]}
                  onChange={(id) => {
                    if (!created[i] && !busy) setIds((old) => ({ ...old, [i]: id }));
                  }}
                />
              )}
              {!chosen[i] && (
                <Input
                  disabled={busy}
                  className="max-w-[42%]"
                  value={names[i]}
                  maxLength={64}
                  aria-label={m.name}
                  onChange={(e) => rename(names.map((n, j) => (i === j ? e.target.value : n)))}
                />
              )}
            </div>
          ))}
        </div>
      )}
      {needLead && (
        <Button
          variant="outline"
          onClick={() => void nav(workPage(environmentId, "setup"))}
        >{gt`Set up a lead agent`}</Button>
      )}
      {!allowed && !needLead && (
        <p className="text-sm text-destructive">
          {conflict || duplicate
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
