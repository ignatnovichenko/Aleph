import { useState, useRef, useEffect, useMemo } from "react";
import { useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  ShieldCheckIcon,
  WandSparklesIcon,
} from "lucide-react";
import {
  BOTS_RPC_METHODS,
  canRunWorkspaceStage,
  type Bot,
  type DraftOutline,
} from "@t3tools/tasks-contracts/v1";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import { dropCapture, type ChatCapture } from "../../../../apps/web/src/lib/alephCapture.ts";
import { readThreadShell } from "../../../../apps/web/src/state/entities.ts";
import { WorkspacePageContainer } from "../../../../apps/web/src/components/WorkspacePageContainer.tsx";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { WorkspaceViewLayout } from "../ui/WorkspaceViewLayout.tsx";
import { readTasksWebClient, useTasksWebAccess } from "../environmentApi.ts";
import { saveWorkDraft, useDraftScope, type WorkDraft, type DraftRow } from "./drafts.ts";

// Deliberately conservative. These replacements help review, they are not a
// promise of anonymization. Names, contract details and business logic need human review.
function obscure(text: string) {
  return text
    .replace(
      /(?:https?:\/\/|www\.)\S+|[^@\s]{1,128}@[^@\s]{1,200}\.\S+|(?:[A-Za-z]:[\\/]|\/(?:home|Users|mnt|tmp)\/)\S+/giu,
      "[…]",
    )
    .replace(/\b(?:sk-|gh[pousr]_|github_pat_|xox[bpa]-)[\w-]{8,}/gu, "[…]")
    .replace(
      /((?:api[_ -]?key|token|password|authorization|пароль|токен)\s*[:=]\s*).+$/gimu,
      "$1[…]",
    )
    .replace(/(?:\+?\d[\s()./-]*){7,}/gu, "[…] ")
    .replace(
      /(?:№|#)\s*\d+|\d+(?:[., ]\d+)*\s?(?:€|₽|\$|руб(?!\p{L})|USD\b|EUR\b)|\d{1,4}[./-]\d{1,2}[./-]\d{1,4}/giu,
      "[…]",
    )
    .trim();
}
function reviewDraft(outline: DraftOutline, bots: readonly Bot[]): WorkDraft {
  const clean = (s: string) => obscure(s).normalize("NFKC").trim();
  const rows = outline.stages.map((s): DraftRow => {
    const candidates = bots.filter(
      (b) => b.agent.name.trim().toLocaleLowerCase() === s.role.trim().toLocaleLowerCase(),
    );
    return {
      key: randomUUID(),
      picks: [],
      step: {
        kind: "stage",
        name: clean(s.name).slice(0, 160),
        role: clean(s.role).slice(0, 160) || undefined,
        agentId: candidates.length === 1 ? candidates[0]!.agent.id : null,
        instruction: clean(s.instruction).slice(0, 6000),
        inputs: clean(s.inputs).slice(0, 4000),
        checks: clean(s.checks).slice(0, 6000),
        stopWhen: clean(s.stopWhen).slice(0, 4000),
        review: true,
        templates: [],
        skills: "",
        tools: "",
        example: "",
      },
    };
  });
  return {
    id: randomUUID(),
    revision: 0,
    baseVersion: 0,
    fromChat: true,
    name: clean(outline.name).slice(0, 160),
    rows,
  };
}

export function CaptureFromChat({
  capture,
  bots,
  back,
  open,
}: {
  capture: ChatCapture;
  bots: readonly Bot[];
  back: () => void;
  open: (draft: WorkDraft) => void;
}) {
  const gt = useGT();
  const { environmentId, projectId, threadId } = capture;
  const scope = useDraftScope(environmentId, projectId);
  const canGenerate = useExperimentalFeatureRpcPermission(
    environmentId,
    BOTS_RPC_METHODS.draftFromChat,
  );
  const canSave = useExperimentalFeatureRpcPermission(
    environmentId,
    BOTS_RPC_METHODS.saveWorkspace,
  );
  const access = useTasksWebAccess(environmentId);
  const allowed =
    scope && canSave && access.canMutateAgents && access.canReadAgents && access.canReadTasks;
  const [lines, edit] = useState(() =>
    capture.lines.map((line) => ({ ...line, text: obscure(line.text) })),
  );
  const [busy, working] = useState(false);
  const [error, setError] = useState("");
  const live = useRef(false);
  const locked = useRef(false);
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    live.current = true;
    const node = bottom.current;
    if (node) node.scrollTop = node.scrollHeight;
    return () => {
      live.current = false;
    };
  }, []);
  const picked = useMemo(() => lines.filter((line) => line.picked), [lines]);
  const selected = picked.map((l) => l.text.trim());
  const valid =
    allowed &&
    selected.length > 0 &&
    selected.length <= 24 &&
    selected.every((s) => s.length > 0 && s.length <= 6000) &&
    selected.join("\n").length <= 32000;
  const active = () => {
    const source = readThreadShell(capture);
    return (
      live.current &&
      source &&
      !source.archivedAt &&
      !source.deletedAt &&
      !source.delegatedFrom &&
      !source.linkOrigin &&
      source.projectId === projectId &&
      source.modelSelection.instanceId === capture.model.instanceId &&
      source.modelSelection.model === capture.model.model
    );
  };
  const submit = async (generate: boolean) => {
    if (!valid || !scope || locked.current || (generate && !canGenerate)) return;
    if (!active()) {
      setError(gt`This chat or its model changed. Reopen it before saving.`);
      return;
    }
    working(true);
    locked.current = true;
    setError("");
    try {
      let outline: DraftOutline;
      if (generate) {
        try {
          outline = await readTasksWebClient(environmentId).bots.draftFromChat({
            projectId,
            threadId,
            instanceId: capture.model.instanceId,
            model: capture.model.model,
            excerpts: selected,
          });
        } catch {
          if (live.current)
            setError(
              gt`The selected model could not prepare a draft. You can keep editing these excerpts or save them as steps without a model.`,
            );
          return;
        }
      } else {
        outline = {
          name: selected[0]!.split("\n")[0]!.slice(0, 90),
          stages: selected.map((s) => ({
            name: s
              .split("\n")[0]!
              .replace(/^[-*\d.\s]+/u, "")
              .slice(0, 90),
            role: "",
            instruction: s,
            inputs: "",
            checks: "",
            stopWhen: "",
          })),
        };
      }
      if (!active()) {
        if (live.current) setError(gt`This chat or its model changed. Reopen it before saving.`);
        return;
      }
      const available = bots.filter(
        (b) => b.projectId === projectId && canRunWorkspaceStage(b.agent, projectId),
      );
      const saved = await saveWorkDraft(scope, reviewDraft(outline, available));
      dropCapture(capture.token);
      if (live.current) open(saved);
    } catch {
      if (live.current)
        setError(gt`Could not save this draft on this device. Check available storage.`);
    } finally {
      locked.current = false;
      if (live.current) working(false);
    }
  };
  return (
    <WorkspaceViewLayout
      title={gt`Save as workspace`}
      inset={false}
      onNavigateBack={back}
      navigateOnEscape={false}
      leadingAction={{
        ariaLabel: gt`Back`,
        onClick: back,
        icon: <ArrowLeftIcon className="size-4" />,
        disabled: busy,
      }}
    >
      <div className="@container flex min-h-0 flex-1">
        <div className="grid min-h-0 min-w-0 flex-1 grid-rows-[minmax(12rem,1fr)_auto] @3xl:grid-rows-1 @3xl:grid-cols-[minmax(0,1.35fr)_minmax(310px,1fr)]">
          <div ref={bottom} className="min-w-0 overflow-auto">
            <WorkspacePageContainer className="max-w-3xl gap-5 pt-4">
              {lines.map((l, i) => (
                <div key={l.id} className="flex items-start gap-2">
                  <button
                    type="button"
                    className="group flex min-w-0 flex-1 items-start gap-3 text-left"
                    aria-pressed={l.picked}
                    disabled={busy}
                    onClick={() =>
                      edit(lines.map((q, n) => (i === n ? { ...q, picked: !q.picked } : q)))
                    }
                  >
                    <span
                      className={
                        "mt-1 flex size-4 shrink-0 items-center justify-center rounded-full " +
                        (l.picked
                          ? "bg-foreground text-background"
                          : "border border-muted-foreground/40 group-hover:border-foreground")
                      }
                    >
                      {l.picked && <CheckIcon className="size-3 stroke-[2.4]" />}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="text-xs text-muted-foreground">
                        {l.author === "owner" ? gt`You` : gt`Agent`}
                      </span>
                      <span
                        className={
                          "line-clamp-6 whitespace-pre-wrap text-sm leading-relaxed wrap-anywhere " +
                          (l.author === "owner" ? "rounded-2xl bg-muted/70 px-4 py-2.5" : "")
                        }
                      >
                        {l.text}
                      </span>
                    </span>
                  </button>
                </div>
              ))}
            </WorkspacePageContainer>
          </div>
          <section className="flex min-h-0 max-h-[60dvh] flex-col border-t @3xl:max-h-none @3xl:border-s @3xl:border-t-0">
            <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-5 pb-2">
              <h2 className="text-sm font-medium">{gt`Keep the useful steps`}</h2>
              <p className="mt-1 mb-4 text-[13px] leading-relaxed text-muted-foreground">{gt`Select the parts that should carry over. Edit out names, prices and client details here. The original conversation stays intact.`}</p>
              {picked.map((l, i) => (
                <label key={l.id} className="mb-3 block">
                  <span className="text-xs text-muted-foreground">
                    {i + 1} · {l.author === "owner" ? gt`You` : gt`Agent`}
                  </span>
                  <textarea
                    disabled={busy}
                    className="mt-1 block max-h-56 min-h-16 w-full resize-y rounded-xl bg-muted/60 px-3 py-2 text-sm leading-relaxed outline-none focus:ring-1 focus:ring-border [field-sizing:content]"
                    rows={3}
                    value={l.text}
                    onChange={(e) =>
                      edit(lines.map((q) => (q.id === l.id ? { ...q, text: e.target.value } : q)))
                    }
                  />
                  {l.text.trim().length > 6000 && (
                    <span className="text-xs text-destructive">{gt`Shorten this excerpt to 6,000 characters.`}</span>
                  )}
                </label>
              ))}
              {!picked.length && (
                <p className="text-sm text-muted-foreground">{gt`Choose a message to begin.`}</p>
              )}
            </div>
            <div className="flex shrink-0 flex-col gap-2 border-t px-5 py-4">
              <p className="text-xs leading-relaxed text-muted-foreground">
                <ShieldCheckIcon className="me-1 inline size-3.5" />
                {gt`Only these excerpts go to ${{ model: capture.model.model }} when you ask for a draft. No attachments or permissions transfer. Review the result before using it.`}
              </p>
              {!allowed && (
                <p className="text-xs text-destructive">{gt`You need permission to edit workspaces in this project.`}</p>
              )}
              {selected.length > 24 || selected.join("\n").length > 32000 ? (
                <p className="text-xs text-destructive">{gt`Select up to 24 excerpts and 32,000 characters in total.`}</p>
              ) : null}
              {error && (
                <p role="alert" className="text-xs text-destructive">
                  {error}
                </p>
              )}
              {canGenerate && (
                <Button disabled={busy || !valid} onClick={() => void submit(true)}>
                  <WandSparklesIcon />
                  {busy ? gt`Preparing…` : gt`Draft with ${{ model: capture.model.model }}`}
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                disabled={busy || !valid}
                onClick={() => void submit(false)}
              >
                {gt`Save excerpts as steps without a model`}
                <ArrowRightIcon />
              </Button>
            </div>
          </section>
        </div>
      </div>
    </WorkspaceViewLayout>
  );
}
