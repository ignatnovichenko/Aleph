import { useUnwritten } from "./useWorkspaceLeave.ts";
import { useStationNames } from "../aleph/Station.tsx";
import { useState } from "react";
import {
  ArrowDownIcon,
  CheckIcon,
  FileIcon,
  Link2Icon,
  Unlink2Icon,
  GitCommitHorizontalIcon,
} from "lucide-react";
import { BotAvatar } from "../bots/botData.tsx";
import { WorkspaceLinks, linkKey, linkTitle, type SourceChoice } from "./WorkspaceLinks.tsx";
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
  linkedInputs,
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
  readonly linkedInputs: boolean;
  readonly method: WorkspaceMethod;
  readonly offer: WorkspaceOffer | null;
  readonly seed?:
    | {
        name: string;
        instructions: string;
        files?: readonly File[];
        links?: readonly SourceChoice[];
      }
    | undefined;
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
  const [links, setLinks] = useState<readonly SourceChoice[]>(() => seed?.links ?? []);
  const materials = [
    ...picks.map((p) => ({ key: p.key, name: p.file.name, linked: false })),
    ...links.map((entry) => ({ key: linkKey(entry), name: linkTitle(entry), linked: true })),
  ];
  const [grants, setGrants] = useState(() =>
    stages.map((_, index) => ({
      id: randomUUID(),
      keys: new Set<string>(),
      receivePrevious: index > 0,
    })),
  );
  const [review, setReview] = useState<Roster | null>(offer ? roster : null);
  const [initial] = useState({ name, instructions, picks, links, grants });
  useUnwritten(
    initial.name !== name ||
      initial.instructions !== instructions ||
      picks !== initial.picks ||
      links !== initial.links ||
      grants !== initial.grants,
  );
  const reviewed = review ?? roster;
  const recipients = stages.map((_, i) => materials.filter((f) => grants[i]!.keys.has(f.key)));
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
    if (materials.some((p) => !grants.some((g) => g.keys.has(p.key))))
      return gt`Select a recipient for each file or remove it.`;
    if (
      stages.some((stage, i) => {
        const names = [...stage.templates.map((f) => f.name), ...recipients[i]!.map((p) => p.name)];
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
    ...(links.length ? { links: links.map((l) => l.link) } : {}),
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
      files: materials.flatMap((f, i) => (grants[index]!.keys.has(f.key) ? [i] : [])),
      receivePrevious: grants[index]!.receivePrevious,
    })),
  });
  return (
    <>
      <DialogPanel key={review ? "review" : "edit"} className="@container space-y-4 text-sm">
        <div>
          <h3 className="sr-only">{review ? gt`Confirm case launch` : gt`New case`}</h3>
          {offer ? (
            <p className="text-xs text-muted-foreground">{gt`Review the bot’s proposed brief for all stages. Choose files separately. Proposing this case does not give the bot its results.`}</p>
          ) : null}
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <GitCommitHorizontalIcon className="size-4" />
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
            <p className="text-xl font-semibold tracking-tight wrap-anywhere" dir="auto">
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
            <div className="space-y-2">
              <input
                aria-label={gt`Case name`}
                placeholder={gt`Case name`}
                dir="auto"
                className="w-full min-w-0 bg-transparent text-xl font-semibold tracking-tight outline-none placeholder:text-muted-foreground/60 focus-visible:underline focus-visible:decoration-primary/30 focus-visible:underline-offset-4"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={160}
              />
              <textarea
                aria-label={gt`Brief for all stages`}
                rows={2}
                placeholder={gt`What should the team deliver? Add details for this case.`}
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                maxLength={4000}
                className="block max-h-48 min-h-14 w-full resize-none bg-transparent leading-relaxed outline-none [field-sizing:content] placeholder:text-muted-foreground/75 focus-visible:shadow-[inset_0_-1px_var(--color-border)]"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <FileButton
                label={gt`Choose case files`}
                onPick={(items) => setPicks([...picks, ...items])}
              />
              {linkedInputs && (
                <WorkspaceLinks
                  project={project}
                  links={links}
                  onChange={(next) => {
                    const kept = new Set(next.map(linkKey));
                    // Removing and re-adding a source must never restore a grant silently.
                    const removed = links.map(linkKey).filter((key) => !kept.has(key));
                    if (removed.length)
                      setGrants(
                        grants.map((grant) => {
                          const keys = new Set(grant.keys);
                          for (const key of removed) keys.delete(key);
                          return { ...grant, keys };
                        }),
                      );
                    setLinks(next);
                  }}
                />
              )}
            </div>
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
        {review && links.length > 0 && (
          <p className="flex gap-2 text-xs leading-relaxed text-muted-foreground">
            <Link2Icon className="size-4 shrink-0 text-primary" />
            {gt`Linked sources send a copy of the selected text version. Further changes will require a decision.`}
          </p>
        )}
        <div className="border-t pt-4">
          <p className="font-medium">
            {review
              ? gt`Review the handoffs`
              : materials.length
                ? gt`Choose which steps can use each file`
                : gt`Who works on this case`}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{gt`Each step receives its own copies. The existing project and model permissions of each agent still apply.`}</p>
        </div>
        <ol className="space-y-0.5">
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
              <li
                key={grant.id}
                className="group/step relative space-y-1.5 ps-10 pt-1.5 pb-5 last:pb-1"
              >
                <span
                  aria-hidden
                  className="absolute start-0 top-1 flex size-7 items-center justify-center rounded-full bg-muted/60"
                >
                  {bot ? (
                    <BotAvatar
                      id={bot.agent.id}
                      appearance={bot.appearance}
                      state="idle"
                      size={18}
                    />
                  ) : (
                    index + 1
                  )}
                </span>
                {index < stages.length - 1 && (
                  <span
                    aria-hidden
                    className={
                      "absolute start-3.5 top-9 bottom-0 border-s " +
                      (grants[index + 1]?.receivePrevious
                        ? "border-border"
                        : "border-dashed border-border/45")
                    }
                  />
                )}

                {stage.path.length > 1 ? (
                  <p className="text-xs text-muted-foreground wrap-anywhere">
                    {stage.path
                      .slice(1)
                      .map((p) => `${p.name} · v${p.version}`)
                      .join(" / ")}
                  </p>
                ) : null}
                <div className="space-y-1">
                  <h4 className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium wrap-anywhere">
                    <bdi>{stage.name}</bdi>
                    {needsWorkspaceReview(stage) ? (
                      <span className="text-xs font-normal text-amber-700 dark:text-amber-300">{gt`Your approval required`}</span>
                    ) : null}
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
                  {!needsWorkspaceReview(stage) && (
                    <p className="text-xs text-muted-foreground">{gt`Continues after Done with a result`}</p>
                  )}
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
                      {recipients[index]!.map((f) => f.name).join(", ") || gt`None`}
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
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      {index > 0 && (
                        <button
                          type="button"
                          aria-pressed={grant.receivePrevious}
                          onClick={() => select(index, undefined, !grant.receivePrevious)}
                          className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-dashed px-2 py-1.5 text-start text-xs text-muted-foreground transition-colors hover:bg-accent aria-pressed:border-solid aria-pressed:bg-muted/50 aria-pressed:text-foreground"
                        >
                          {grant.receivePrevious ? (
                            <ArrowDownIcon className="size-3.5 shrink-0" />
                          ) : (
                            <Unlink2Icon className="size-3.5 shrink-0" />
                          )}
                          {grant.receivePrevious
                            ? gt`Includes the previous result and decision`
                            : gt`No previous result or decision`}
                        </button>
                      )}
                      {materials.map((f) => {
                        const granted = grant.keys.has(f.key);
                        const Icon = granted ? CheckIcon : f.linked ? Link2Icon : FileIcon;
                        return (
                          <button
                            type="button"
                            key={f.key}
                            aria-pressed={granted}
                            aria-label={stage.name + " · " + f.name}
                            onClick={() => select(index, f.key, !granted)}
                            className="inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2 py-1.5 text-start text-xs text-muted-foreground transition-colors hover:bg-accent aria-pressed:border-primary/20 aria-pressed:bg-primary/6 aria-pressed:text-foreground"
                          >
                            <Icon
                              className={"size-3.5 shrink-0 " + (granted ? "text-primary" : "")}
                            />
                            <bdi className="min-w-0 wrap-anywhere">{f.name}</bdi>
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ol>
        {reason ? (
          <p role="status" className="text-xs text-muted-foreground">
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
