import { useStationNames } from "../aleph/Station.tsx";
import { useState } from "react";
import { useGT } from "gt-react";
import { stageWarning, useProjectConnections } from "../bots/ConnectionDetails.tsx";
import type { TasksWebProject } from "../ui/shared.ts";
import {
  type WorkspaceMethod,
  type WorkspaceStart as Start,
  type ExpandedStage,
  type WorkspaceFile,
  type WorkspaceOffer,
  needsWorkspaceReview,
} from "@t3tools/tasks-contracts/v1";
import { randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { DialogFooter, DialogPanel } from "../../../../apps/web/src/components/ui/dialog.tsx";
import {
  AgentMode,
  Check,
  Field,
  FileButton,
  FileLine,
  type FilePick,
  type Roster,
  StageDetails,
  validPick,
} from "./Fields.tsx";

export type CaseInput = Omit<Start, "projectId">;
export function WorkspaceStart({
  project,
  method,
  offer,
  seed,
  repeated,
  stages,
  roster,
  busy,
  back,
  start,
}: {
  readonly project: TasksWebProject;
  readonly method: WorkspaceMethod;
  readonly offer: WorkspaceOffer | null;
  readonly seed?: { name: string; instructions: string; files?: readonly File[] } | undefined;
  readonly repeated: "same" | "changed" | null;
  readonly stages: readonly ExpandedStage[];
  readonly roster: Roster;
  readonly busy: boolean;
  readonly back: () => void;
  readonly start: (
    files: readonly FilePick[],
    compose: (files: readonly WorkspaceFile[]) => CaseInput,
  ) => void;
}) {
  const gt = useGT(),
    apps = useStationNames();
  const connections = useProjectConnections(project);
  const [id] = useState(randomUUID);
  const [name, setName] = useState(offer?.name ?? seed?.name ?? "");
  const [instructions, setInstructions] = useState(offer?.instructions ?? seed?.instructions ?? "");
  const [picks, setPicks] = useState<readonly FilePick[]>(
    () => seed?.files?.map((file) => ({ key: randomUUID(), file })) ?? [],
  );
  const [grants, setGrants] = useState(() =>
    stages.map((_, index) => ({
      id: randomUUID(),
      keys: new Set<string>(),
      receivePrevious: index > 0,
    })),
  );
  const [review, setReview] = useState<Roster | null>(offer ? roster : null);
  const reviewed = review ?? roster;
  const recipients = stages.map((_, i) => picks.filter((f) => grants[i]!.keys.has(f.key)));
  const issue = () => {
    if (
      stages.some(
        (s) =>
          !roster.has(s.agentId) ||
          s.specialists?.some((p) => roster.get(p.agentId)?.agent.updatedAt !== p.agentUpdatedAt),
      )
    )
      return gt`Replace unavailable bots before starting.`;
    if (
      stages.some(
        (s) =>
          s.skill &&
          s.skill.instanceId !== roster.get(s.agentId)?.agent.config.modelSelection.instanceId,
      )
    )
      return gt`The bot changed providers. Reconnect its skill.`;
    if (
      review &&
      stages.some(
        (s) => review.get(s.agentId)?.agent.updatedAt !== roster.get(s.agentId)?.agent.updatedAt,
      )
    )
      return gt`Bot settings changed. Go back and review permissions again.`;
    if (picks.some((p) => !validPick(p))) return gt`Choose a nonempty file up to 50 MB.`;
    if (picks.some((p) => !grants.some((g) => g.keys.has(p.key))))
      return gt`Select a recipient for each file or remove it.`;
    if (
      stages.some((stage, i) => {
        const names = [
          ...stage.templates.map((f) => f.name),
          ...recipients[i]!.map((p) => p.file.name),
        ];
        return names.length !== new Set(names).size;
      })
    )
      return gt`File names must be distinct within a stage, including templates.`;
    return null;
  };
  const reason = issue();
  const disabled = busy || !name.trim() || !!reason;
  function select(index: number, key: string | undefined, checked: boolean) {
    setGrants(
      grants.map((grant, i) => {
        if (i !== index) return grant;
        if (key === undefined) return { ...grant, receivePrevious: checked };
        const keys = new Set(grant.keys);
        if (checked) keys.add(key);
        else keys.delete(key);
        return { ...grant, keys };
      }),
    );
  }
  const compose = (files: readonly WorkspaceFile[]): CaseInput => ({
    id,
    ...(offer ? { offerId: offer.id } : {}),
    name: name.trim(),
    methodId: method.id,
    instructions: instructions.trim(),
    files,
    versions: [
      ...new Map(
        stages.flatMap((stage) =>
          stage.path.map((p) => [p.id, { id: p.id, version: p.version }] as const),
        ),
      ).values(),
    ],
    assignments: stages.map(({ agentId }, index) => ({
      agentId,
      agentUpdatedAt: reviewed.get(agentId)!.agent.updatedAt,
      files: picks.flatMap((f, i) => (grants[index]!.keys.has(f.key) ? [i] : [])),
      receivePrevious: grants[index]!.receivePrevious,
    })),
  });
  return (
    <>
      <DialogPanel key={review ? "review" : "edit"} className="space-y-3 text-sm">
        <div>
          <h3 className="font-medium">{review ? gt`Confirm case launch` : gt`New case`}</h3>
          {offer ? (
            <p className="text-xs text-muted-foreground">{gt`Review the bot’s proposed brief for all stages. Choose files separately. Proposing this case does not give the bot its results.`}</p>
          ) : null}
          <p className="text-xs text-muted-foreground">
            <bdi>{method.name}</bdi> · v{method.version}
          </p>
          {repeated ? (
            <p className="mt-2 text-xs text-muted-foreground">{gt`New case. No previous documents, decisions or file permissions were copied.`}</p>
          ) : null}
          {repeated === "changed" ? (
            <p className="mt-1 text-xs font-medium">{gt`The method or one of its nested workspaces changed. Review all stages before launching.`}</p>
          ) : null}
        </div>
        {review ? (
          <div className="space-y-1">
            <p className="font-medium wrap-anywhere" dir="auto">
              {name}
            </p>
            {instructions ? (
              <p className="whitespace-pre-wrap wrap-anywhere" dir="auto">
                {instructions}
              </p>
            ) : null}
            <p className="text-xs text-muted-foreground">{gt`The first bot will start now. Later stages start after the previous result, subject to your approval settings.`}</p>
          </div>
        ) : (
          <>
            <Field label={gt`Case name`} rows={1} value={name} onChange={setName} limit={160} />
            <Field
              label={gt`Brief for all stages`}
              rows={3}
              value={instructions}
              onChange={setInstructions}
              placeholder={gt`Add details specific to this case`}
            />
            <FileButton
              label={gt`Choose case files`}
              onPick={(items) => setPicks([...picks, ...items])}
            />
            {picks.length ? (
              <div>
                {picks.map((f) => (
                  <FileLine
                    key={f.key}
                    name={f.file.name}
                    invalid={!validPick(f)}
                    onRemove={() => setPicks(picks.filter((p) => p.key !== f.key))}
                  />
                ))}
              </div>
            ) : null}
          </>
        )}
        <p className="text-xs text-muted-foreground">{gt`Files go to selected stages as copies. The project and model permissions of each bot still apply. Use a separate project for a different access boundary.`}</p>
        <ol className="divide-y border-y">
          {stages.map((stage, index) => {
            const grant = grants[index]!;
            const bot = reviewed.get(stage.agentId);
            const warning = bot
              ? stageWarning(
                  gt,
                  connections.get(bot.agent.config.modelSelection.instanceId),
                  project,
                  bot,
                  stage.skill,
                )
              : null;
            return (
              <li key={grant.id} className="space-y-2 py-3">
                {stage.path.length > 1 ? (
                  <p className="text-xs text-muted-foreground wrap-anywhere">
                    {stage.path
                      .slice(1)
                      .map((p) => `${p.name} · v${p.version}`)
                      .join(" / ")}
                  </p>
                ) : null}
                <div className="space-y-1">
                  <h4 className="font-medium wrap-anywhere">
                    {index + 1}. <bdi>{stage.name}</bdi>
                  </h4>
                  {!!stage.specialists?.length && (
                    <div className="my-2 space-y-1.5 border-l-2 ps-3 text-sm">
                      <div className="font-medium">
                        {gt`Parallel work`} · {stage.specialists.length}
                      </div>
                      {stage.specialists.map((p) => (
                        <div key={p.agentId}>
                          <bdi>{p.agentName}</bdi> · {p.instruction}
                          <div className="text-xs text-muted-foreground">
                            {apps[p.station ?? stage.station ?? "none"]}
                          </div>
                          <AgentMode bot={reviewed.get(p.agentId)} />
                        </div>
                      ))}
                      <p className="text-xs text-muted-foreground">{gt`All listed specialists receive this step’s files, brief and any previous result you share.`}</p>
                      <div>
                        {gt`Combines the results`} · {bot?.agent.name}
                      </div>
                    </div>
                  )}
                  {stage.station && stage.station !== "none" && (
                    <div className="text-xs text-muted-foreground">
                      {stage.specialists?.length
                        ? gt`Coordinator desktop`
                        : gt`Desktop for this step`}{" "}
                      · {apps[stage.station]}
                    </div>
                  )}
                  {stage.inputs?.trim() && (
                    <p className="text-sm leading-relaxed wrap-anywhere">
                      <span className="text-muted-foreground">{gt`For each new case`} · </span>
                      {stage.inputs}
                    </p>
                  )}
                  <AgentMode bot={bot} />
                  {warning ? <p className="text-xs font-medium wrap-anywhere">{warning}</p> : null}
                  {stage.skill ? (
                    <p className="text-xs wrap-anywhere">
                      {gt`Connected skill`} · <bdi>{stage.skill.name}</bdi>
                    </p>
                  ) : null}
                  <p className="text-xs">
                    {needsWorkspaceReview(stage)
                      ? gt`Your approval required`
                      : gt`Continues after Done with a result`}
                  </p>
                  <StageDetails stage={stage} />
                </div>
                {stage.templates.length ? (
                  <p className="wrap-anywhere text-xs">
                    {gt`Shared templates`} · {stage.templates.map((f) => f.name).join(", ")}
                  </p>
                ) : null}
                {review ? (
                  <>
                    <p className="text-xs wrap-anywhere">
                      {gt`Case files`} ·{" "}
                      {recipients[index]!.map((f) => f.file.name).join(", ") || gt`None`}
                    </p>
                    {index > 0 ? (
                      <p className="text-xs">
                        {grant.receivePrevious
                          ? gt`Includes the previous result and decision`
                          : gt`No previous result or decision`}
                      </p>
                    ) : null}
                  </>
                ) : (
                  <>
                    {index > 0 ? (
                      <Check
                        label={gt`Pass on the previous result and decision`}
                        value={grant.receivePrevious}
                        onChange={(v) => select(index, undefined, v)}
                      />
                    ) : null}
                    {picks.map((f) => (
                      <Check
                        key={f.key}
                        value={grant.keys.has(f.key)}
                        label={f.file.name}
                        onChange={(value) => select(index, f.key, value)}
                      />
                    ))}
                  </>
                )}
              </li>
            );
          })}
        </ol>
        {reason ? (
          <p role="alert" className="text-destructive text-xs">
            {reason}
          </p>
        ) : null}
      </DialogPanel>
      <DialogFooter>
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => (review ? setReview(null) : back())}
        >
          {review && offer ? gt`Edit or add files` : gt`Back`}
        </Button>
        <Button
          disabled={disabled}
          onClick={() => (review ? start(picks, compose) : setReview(roster))}
        >
          {busy ? gt`Starting…` : review ? gt`Start case` : gt`Review recipients`}
        </Button>
      </DialogFooter>
    </>
  );
}
