import { useGT } from "gt-react";
import type { Bot, Roster } from "@t3tools/tasks-contracts/v1";
import { randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { useDraftScope, saveWorkDraft, type WorkDraft } from "../workspaces/drafts.ts";
import type { Place } from "./Station.tsx";

// A permanent team can become a reusable process without creating another
// set of agents. Nothing starts and no files or access grants are inherited.
export function useRosterDraft({ environmentId, projectId }: Place) {
  const gt = useGT();
  const draftScope = useDraftScope(environmentId, projectId);
  return async (r: Roster, people: readonly Bot[]) => {
    const person = (id: string) => people.find((b) => b.agent.id === id);
    if (r.members.some((m) => person(m.worker.id)?.agent.updatedAt !== m.worker.version))
      throw Error();
    if (!draftScope) throw Error();
    const m = r.members[0]!;
    const peers = r.members.slice(1).map((member) => {
      const who = person(member.worker.id);
      if (!who || who.agent.updatedAt !== member.worker.version) throw Error();
      return {
        agentId: who.agent.id,
        agentName: who.agent.name,
        agentUpdatedAt: who.agent.updatedAt,
        station: member.app,
        instruction: member.responsibility + "\n" + member.deliverable,
      };
    });
    const draft: WorkDraft = {
      id: randomUUID(),
      baseVersion: 0,
      revision: 0,
      fromChat: false,
      name: r.name,
      rows: [
        {
          key: randomUUID(),
          picks: [],
          step: {
            kind: "stage" as const,
            agentId: m.worker.id,
            station: m.app,
            specialists: peers,
            name: m.responsibility,
            role: m.responsibility,
            instruction: [r.purpose, m.deliverable].join("\n\n").slice(0, 6000),
            checks: m.deliverable,
            review: true,
            stopWhen: gt`Ask before any external action or if two sources disagree.`,
            templates: [],
            example: "",
            skills: "",
            tools: "",
          },
        },
      ],
    };

    return saveWorkDraft(draftScope, draft);
  };
}
