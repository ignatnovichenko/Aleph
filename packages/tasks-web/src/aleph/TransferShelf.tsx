import { useState, useEffect } from "react";
import { useGT } from "gt-react";
import { FileTextIcon, LayersIcon, UsersRoundIcon } from "lucide-react";
import type { Bot, WorkspaceMethod, StaffSnapshot } from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { BotAvatar } from "../bots/botData.tsx";
import { useArtifacts } from "../artifacts/artifactData.ts";
import { readTasksWebClient } from "../environmentApi.ts";
import {
  agentParcel,
  deliver,
  documentParcel,
  sourceProps,
  targetProps,
  type Parcel,
  parcelKey,
} from "./relay.ts";
import type { Place } from "./Station.tsx";

export default function TransferShelf({
  environmentId,
  projectId,
  staff,
  bots,
  methods,
}: { staff: boolean; bots: readonly Bot[]; methods: readonly WorkspaceMethod[] } & Place) {
  const gt = useGT();
  const [crews, change] = useState<StaffSnapshot["crews"] | null>();
  const { artifacts } = useArtifacts([environmentId]);
  const [type, select] = useState<"agent" | "team" | "document" | "method">("agent");
  const [query, filter] = useState("");
  const q = query.toLocaleLowerCase().trim();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Read only while the picker is in use, then verify the roster revision again at drop.
  useEffect(() => {
    if (!staff || type !== "team") return;
    let live = true;
    void readTasksWebClient(environmentId)
      .bots.staff({ projectId })
      .then(
        (result) => {
          if (live) change(result.crews);
        },
        () => {
          if (live) change(null);
        },
      );
    return () => {
      live = false;
    };
  }, [environmentId, projectId, staff, type]);
  const choices: { label: string; parcel: Parcel }[] = [];
  const labels = {
    agent: gt`Agents`,
    team: gt`Teams`,
    document: gt`Artifacts`,
    method: gt`Workspaces`,
  };
  const add = (label: string, parcel: Parcel) => {
    if (label.toLocaleLowerCase().includes(q)) choices.push({ label, parcel });
  };
  if (type === "agent")
    for (const bot of bots)
      if (bot.agent.enabled && !bot.agent.archivedAt && bot.projectId === projectId)
        add(bot.agent.name, agentParcel(environmentId, bot));
  if (type === "team" && staff)
    for (const crew of crews ?? [])
      if (!crew.archived) add(crew.roster.name, { kind: "team", crew, environmentId, projectId });
  if (type === "document")
    for (const a of artifacts)
      if (!a.archivedAt && a.projectId === projectId && a.environmentId === environmentId)
        add(a.title, documentParcel(a));
  if (type === "method")
    for (const method of methods)
      add(method.name, { kind: "method", method, environmentId, projectId });
  const hint =
    type === "method"
      ? gt`Drop a file here to prepare a case.`
      : type === "team"
        ? gt`Drag a team onto a task, or select a team.`
        : type === "document"
          ? gt`Drop a document on a workspace or an agent.`
          : gt`Drag a portrait to a task, document or another agent. You can also click it.`;
  return (
    <div className="mx-4 mb-2 space-y-1.5 border-b pb-2">
      <div className="flex flex-wrap items-center gap-1">
        {(["agent", "team", "document", "method"] as const).map(
          (v) =>
            (v !== "team" || staff) && (
              <Button
                key={v}
                size="xs"
                variant={type === v ? "secondary" : "ghost"}
                aria-pressed={type === v}
                onClick={() => {
                  select(v);
                  filter("");
                }}
              >
                {labels[v]}
              </Button>
            ),
        )}
        <input
          type="search"
          className="ms-auto h-6 w-40 rounded-md bg-muted/60 px-2 text-xs"
          aria-label={gt`Search handoff items`}
          placeholder={gt`Search`}
          value={query}
          onChange={(e) => filter(e.target.value)}
        />
      </div>
      <div className="flex min-h-8 items-center gap-1.5 overflow-x-auto py-0.5">
        {choices.slice(0, 100).map(({ label, parcel }) => {
          const Icon =
            parcel.kind === "team"
              ? UsersRoundIcon
              : parcel.kind === "method"
                ? LayersIcon
                : FileTextIcon;
          return (
            <button
              key={parcelKey(parcel)}
              aria-label={label}
              className="flex max-w-48 shrink-0 cursor-grab items-center gap-1.5 rounded-full bg-muted/65 px-2.5 py-1.5 text-xs hover:bg-muted active:cursor-grabbing"
              {...(parcel.kind === "method" ? {} : sourceProps(parcel))}
              {...targetProps(parcel)}
              onClick={() => deliver(parcel)}
            >
              {parcel.kind === "agent" ? (
                <BotAvatar
                  id={parcel.bot.agent.id}
                  appearance={parcel.bot.appearance}
                  state="idle"
                  size={18}
                />
              ) : (
                <Icon className="size-3.5 shrink-0 text-muted-foreground" />
              )}
              <span className="truncate">{label}</span>
            </button>
          );
        })}
        {!choices.length && (
          <p className="px-1 text-xs text-muted-foreground">
            {type === "team" && !crews
              ? crews === null
                ? gt`Teams are unavailable.`
                : gt`Loading…`
              : gt`Nothing found`}
          </p>
        )}
      </div>
      <p className="px-1 text-[11px] text-muted-foreground">
        {hint}
        {choices.length > 100 ? " · " + gt`Showing the first 100. Search to narrow the list.` : ""}
      </p>
    </div>
  );
}
