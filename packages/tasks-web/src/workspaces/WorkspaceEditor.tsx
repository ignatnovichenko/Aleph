import { StationChoice } from "../aleph/Station.tsx";
import { useState, useMemo, useRef } from "react";
import { useGT } from "gt-react";
import { DEFAULT_RUNTIME_MODE } from "@t3tools/contracts/providerPolicy";
import {
  canConnectSkill,
  ConnectionDetails,
  useBotModes,
  useBotOptions,
} from "../bots/ConnectionDetails.tsx";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  PlusIcon,
  XIcon,
  CheckIcon,
  CopyIcon,
  PaperclipIcon,
} from "lucide-react";
import { BotAvatar } from "../bots/botData.tsx";
import {
  resolveWorkspace,
  type WorkspaceStep,
  type WorkspaceMethod,
  type WorkspaceFile,
} from "@t3tools/tasks-contracts/v1";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { DialogFooter, DialogPanel } from "../../../../apps/web/src/components/ui/dialog.tsx";
import { randomUUID } from "../../../../apps/web/src/lib/utils.ts";
import type { WorkspaceStarter } from "./WorkspaceStarters.tsx";
import type { TasksWebProject } from "../ui/shared.ts";
import { WorkspaceSkillPicker } from "./WorkspaceSkillPicker.tsx";
import {
  AgentMode,
  Check,
  Choice,
  Field,
  FileButton,
  FileLine,
  type FilePick,
  type Roster,
  validPick,
} from "./Fields.tsx";

import type { DraftStage, DraftRow as Row, WorkDraft } from "./drafts.ts";
import { useDraftBackup } from "./useDraftBackup.ts";
const fresh = (): Row => ({
  key: randomUUID(),
  picks: [],
  step: {
    kind: "stage",
    name: "",
    instruction: "",
    agentId: null,
    checks: "",
    stopWhen: "",
    review: true,
    skills: "",
    tools: "",
    example: "",
    templates: [],
  },
});

// Keep the method readable as a short document. Each paragraph edits in place.
function StepNote({
  label,
  value,
  onChange,
  limit = 4000,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  limit?: number;
  placeholder: string;
}) {
  return (
    <label className="block">
      <span className="block text-xs font-medium text-muted-foreground">{label}</span>
      <textarea
        className="-mx-1.5 mt-0.5 block max-h-56 min-h-7 w-[calc(100%+0.75rem)] resize-none rounded-md border border-transparent bg-transparent px-1.5 py-1 text-sm leading-relaxed outline-none transition-colors [field-sizing:content] placeholder:text-muted-foreground/75 hover:bg-muted/50 focus:border-border focus:bg-background focus:shadow-xs"
        rows={Math.min(5, Math.max(1, Math.ceil(value.length / 52)))}
        maxLength={limit}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
      />
    </label>
  );
}

function StageForm({
  project,
  stage,
  picks,
  roster,
  onChange,
  onFiles,
}: {
  readonly project: TasksWebProject | null;
  readonly stage: DraftStage;
  readonly picks: readonly FilePick[];
  readonly roster: Roster;
  readonly onChange: (delta: Partial<DraftStage>) => void;
  readonly onFiles: (picks: readonly FilePick[]) => void;
}) {
  const gt = useGT();
  const { options, entries } = useBotOptions(project, roster, stage.skill);
  const member = stage.agentId ? roster.get(stage.agentId) : undefined;
  const group = stage.specialists ?? [];
  const available = options.filter(
    (o) => o.id !== stage.agentId && !group.some((w) => w.agentId === o.id),
  );
  const config = member?.agent.config;
  const entry = config ? entries.get(config.modelSelection.instanceId) : undefined;
  const mode = config?.runtimeMode ?? DEFAULT_RUNTIME_MODE;
  const modes = useBotModes(project, entry, mode);
  const toolSuggestions = () => {
    const available = [...new Set(config?.tools ?? [])].filter(
      (item) => !stage.tools.split(",").some((part) => part.trim() === item),
    );
    if (!available.length) return null;
    return (
      <div className="flex flex-wrap items-center gap-1">
        <span className="text-xs text-muted-foreground">{gt`From the bot settings`}</span>
        {available.map((item) => {
          const value = [stage.tools, item].filter(Boolean).join(", ");
          return (
            <Button
              key={item}
              size="sm"
              variant="outline"
              onClick={() => onChange({ tools: value })}
              disabled={value.length > 4000}
            >
              <PlusIcon />
              <bdi className="truncate">{item}</bdi>
            </Button>
          );
        })}
      </div>
    );
  };
  return (
    <div className="space-y-4 pb-3">
      <div>
        <input
          aria-label={gt`Stage name`}
          placeholder={gt`Stage name`}
          maxLength={160}
          value={stage.name}
          className="-ms-1 w-full min-w-0 rounded-md px-1 py-1 text-[17px] font-semibold tracking-tight outline-none hover:bg-muted/50 focus:bg-muted/60 placeholder:font-normal placeholder:text-muted-foreground"
          onChange={(event) => onChange({ name: event.target.value })}
        />
        <div className="mt-1 flex min-w-0 items-center gap-1">
          {member && (
            <BotAvatar id={member.agent.id} appearance={member.appearance} state="idle" size={18} />
          )}
          <Choice
            quiet={!!member}
            label={gt`Choose a bot`}
            options={options}
            value={stage.agentId}
            onChange={(id) => {
              const bot = options.find((o) => o.id === id);
              if (bot && bot.id !== stage.agentId)
                onChange({
                  agentId: bot.id,
                  skill: bot.exactSkill ? stage.skill : undefined,
                  specialists: group.filter((w) => w.agentId !== bot.id),
                });
            }}
          />
        </div>
        {!roster.size ? (
          <p className="text-xs text-muted-foreground">{gt`Add an active bot in this project with local execution and a To Do trigger.`}</p>
        ) : null}
      </div>
      <StepNote
        label={gt`Instructions`}
        value={stage.instruction}
        onChange={(instruction) => onChange({ instruction })}
        limit={6000}
        placeholder={gt`What should the bot deliver?`}
      />
      <div className="space-y-2 border-y py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-medium">
            {gt`Parallel work`}
            {group.length > 0 && " · " + group.length}
          </div>
          {available.length > 0 && group.length < 48 && (
            <Choice
              label={gt`Add a specialist`}
              value={null}
              options={available}
              onChange={(v) => {
                const id = available.find((o) => o.id === v)?.id;
                const bot = id ? roster.get(id)?.agent : undefined;
                if (bot)
                  onChange({
                    specialists: [
                      ...group,
                      {
                        agentId: bot.id,
                        agentName: bot.name,
                        agentUpdatedAt: bot.updatedAt,
                        instruction: "",
                      },
                    ],
                  });
              }}
            />
          )}
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">{gt`Specialists work independently on the same stage materials. The assigned bot combines their findings and flags conflicts.`}</p>
        {group.map((role, i) => (
          <div key={role.agentId} className="space-y-1.5 border-t pt-2">
            <div className="flex items-center justify-between text-sm">
              <span className="min-w-0 flex-1 truncate">{role.agentName}</span>
              <StationChoice
                label={gt`Desktop app` + " · " + role.agentName}
                value={role.station ?? stage.station ?? "none"}
                quiet
                onChange={(station) =>
                  onChange({ specialists: group.map((a, j) => (j === i ? { ...a, station } : a)) })
                }
              />
              <Button
                size="xs"
                variant="ghost"
                onClick={() => onChange({ specialists: group.filter((a) => a !== role) })}
              >{gt`Remove`}</Button>
            </div>
            {roster.get(role.agentId)?.agent.updatedAt !== role.agentUpdatedAt && (
              <p className="text-xs text-destructive">{gt`The agent changed. Remove it and review the new settings before adding it again.`}</p>
            )}
            <StepNote
              label={gt`Individual assignment`}
              value={role.instruction}
              limit={6000}
              placeholder={gt`What should this specialist check or prepare?`}
              onChange={(instruction) =>
                onChange({
                  specialists: group.map((a, j) => (j === i ? { ...a, instruction } : a)),
                })
              }
            />
          </div>
        ))}
      </div>
      <StepNote
        label={gt`For each new case`}
        value={stage.inputs ?? ""}
        onChange={(inputs) => onChange({ inputs })}
        placeholder={gt`Which information or documents do you need each time?`}
      />
      <StepNote
        label={gt`Required checks`}
        value={stage.checks}
        onChange={(checks) => onChange({ checks })}
        limit={6000}
        placeholder={gt`What evidence must accompany the result?`}
      />
      <StepNote
        label={gt`When to stop and ask you`}
        value={stage.stopWhen}
        onChange={(stopWhen) => onChange({ stopWhen })}
        placeholder={gt`For example, if two sources disagree`}
      />
      {stage.stopWhen.trim() ? (
        <p className="text-xs text-muted-foreground">{gt`You will review every result of this stage, even when the bot reports no conflict.`}</p>
      ) : (
        <Check
          value={stage.review}
          label={gt`Require my approval before continuing`}
          onChange={(review) => onChange({ review })}
        />
      )}
      <div className="space-y-2 border-t pt-4">
        <FileButton
          label={gt`Attach files to this step`}
          onPick={(files) => onFiles([...picks, ...files])}
        />
        {stage.templates.map((f) => (
          <FileLine
            key={f.id}
            name={f.name}
            onRemove={() => onChange({ templates: stage.templates.filter((t) => t.id !== f.id) })}
          />
        ))}
        {picks.map((f) => (
          <FileLine
            key={f.key}
            name={f.file.name}
            invalid={!validPick(f)}
            onRemove={() => onFiles(picks.filter((t) => t !== f))}
          />
        ))}
        <p className="text-xs text-muted-foreground">{gt`Only use blank forms or shared reference files here. Attach a client's documents when starting a case.`}</p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
        <div className="max-w-sm text-[13px]">
          <div className="font-medium">
            {group.length ? gt`Coordinator desktop` : gt`Desktop for this step`}
          </div>
          <div className="text-xs leading-relaxed text-muted-foreground">
            {stage.station && stage.station !== "none"
              ? gt`Each selected app gets a temporary Linux desktop. Save results outside the temporary profile.`
              : gt`Allocate a screen only for work inside an app.`}
          </div>
        </div>
        <StationChoice
          label={gt`Desktop for this step`}
          value={stage.station ?? "none"}
          onChange={(station) => onChange({ station })}
        />
      </div>
      <details className="group border-t pt-4">
        <summary className="cursor-pointer text-sm">{gt`Role, skills and tools`}</summary>
        <div className="mt-2 space-y-2">
          <p className="text-xs text-muted-foreground">{gt`These instructions grant no new permissions. The bot keeps its existing access.`}</p>
          <Field
            rows={1}
            label={gt`Skill guidance only`}
            value={stage.skills}
            onChange={(skills) => onChange({ skills })}
          />
          <Field
            rows={1}
            label={gt`Tools`}
            value={stage.tools}
            onChange={(tools) => onChange({ tools })}
          />
          {toolSuggestions()}
          <Field
            label={gt`Sample result`}
            value={stage.example}
            onChange={(example) => onChange({ example })}
          />

          <Field
            label={gt`Role (optional)`}
            value={stage.role ?? ""}
            onChange={(role) => onChange({ role })}
            rows={1}
            limit={160}
          />

          {stage.skill && options.length > 1 ? (
            <p className="text-xs text-muted-foreground">{gt`Switching bots disconnects the skill unless the new bot can use the same verified project skill.`}</p>
          ) : null}
          {stage.agentId ? <AgentMode bot={roster.get(stage.agentId)} /> : null}
          {project && member && config ? (
            <ConnectionDetails
              project={project}
              bot={member}
              model={config.modelSelection}
              mode={mode}
              entry={entry}
              restriction={modes.find((option) => option.mode === mode)?.disabledReason}
            />
          ) : null}
          {project && member && (stage.skill || canConnectSkill(entry)) ? (
            <WorkspaceSkillPicker
              key={member.agent.id}
              project={project}
              bot={member}
              current={stage.skill}
              onPick={(skill) => onChange({ skill })}
            />
          ) : project && member && entry ? (
            <p className="text-xs text-muted-foreground">{gt`Choose a bot using Codex or Claude Code to connect a skill.`}</p>
          ) : null}
        </div>
      </details>
    </div>
  );
}

export function WorkspaceEditor({
  draftScope,
  openedDraft,
  onSavedDraft,
  project,
  original,
  starter,
  methods,
  roster,
  busy,
  back,
  save,
}: {
  readonly project: TasksWebProject | null;
  readonly draftScope: string | null;
  readonly openedDraft: WorkDraft | null;
  readonly onSavedDraft: () => void;
  readonly original: WorkspaceMethod | null;
  readonly starter: WorkspaceStarter | null;
  readonly methods: readonly WorkspaceMethod[];
  readonly roster: Roster;
  readonly busy: boolean;
  readonly back: () => void;
  readonly save: (
    picks: readonly FilePick[],
    compose: (files: readonly WorkspaceFile[]) => WorkspaceMethod,
    draft: WorkDraft | null,
  ) => void;
}) {
  const gt = useGT();
  const [id] = useState(() => openedDraft?.id ?? original?.id ?? randomUUID());
  const [name, setName] = useState(openedDraft?.name ?? original?.name ?? starter?.name ?? "");
  const [rows, setRows] = useState<Row[]>(
    () =>
      (openedDraft ? [...openedDraft.rows] : undefined) ??
      (original ?? starter)?.steps.map((step) => ({ key: randomUUID(), step, picks: [] })) ?? [
        fresh(),
      ],
  );
  const [open, setOpen] = useState<string | null>(() => rows[0]?.key ?? null);
  const [including, setIncluding] = useState(false);
  const [remove, setRemove] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const version = openedDraft?.baseVersion ?? original?.version ?? 0;
  const draft = useMemo(
    () => ({
      id,
      name,
      rows,
      revision: openedDraft?.revision ?? 0,
      baseVersion: version,
      fromChat: !!openedDraft?.fromChat,
    }),
    [id, name, rows, openedDraft, version],
  );
  const backup = useDraftBackup(draftScope, openedDraft, draft);
  const outdated = version > 0 && methods.find((m) => m.id === id)?.version !== version;
  const choices = methods.filter((m) => m.id !== id);
  const options = choices.filter((m) => {
    const linked = resolveWorkspace(methods, m.id);
    return linked.ok && !linked.stages.some((s) => s.path.some((p) => p.id === id));
  });
  const append = (row: Row) => {
    setRows([...rows, row]);
    setOpen(row.key);
    setIncluding(false);
  };
  const edit = (key: string, delta: Partial<Row>) =>
    setRows(rows.map((row) => (row.key === key ? { ...row, ...delta } : row)));
  const move = (index: number, delta: number) => {
    const copy = rows.slice();
    const [item] = copy.splice(index, 1);
    if (item) {
      copy.splice(index + delta, 0, item);
      setRows(copy);
    }
  };
  const valid = (row: Row) => {
    const step = row.step;
    if (step.kind === "include") return options.some((m) => m.id === step.id);
    const names = [...step.templates.map((t) => t.name), ...row.picks.map((p) => p.file.name)];
    return !!(
      step.agentId &&
      roster.has(step.agentId) &&
      (step.specialists ?? []).every(
        (r) =>
          r.instruction.trim() &&
          r.agentId !== step.agentId &&
          roster.get(r.agentId)?.agent.updatedAt === r.agentUpdatedAt,
      ) &&
      (!step.skill ||
        step.skill.instanceId ===
          roster.get(step.agentId)?.agent.config.modelSelection.instanceId) &&
      step.name.trim() &&
      step.instruction.trim() &&
      step.checks.trim() &&
      row.picks.every(validPick) &&
      names.length === new Set(names).size
    );
  };
  const complete = rows.length > 0 && !!name.trim() && rows.every(valid) && !outdated;
  const compose = (uploads: readonly WorkspaceFile[]): WorkspaceMethod => {
    let cursor = 0;
    const steps = rows.map(({ step, picks }): WorkspaceStep => {
      if (step.kind === "include") return step;
      return {
        ...step,
        name: step.name.trim(),
        role: step.role?.trim() || undefined,
        instruction: step.instruction.trim(),
        checks: step.checks.trim(),
        agentId: step.agentId!,
        templates: [...step.templates, ...picks.map(() => uploads[cursor++]!)],
      };
    });
    return { name: name.trim(), id, version, steps };
  };
  const focused = rows.find((row) => row.key === open) ?? rows[0];
  const index = focused ? rows.indexOf(focused) : -1;
  const step = focused?.step;
  const nested = step?.kind === "include" ? methods.find((m) => m.id === step.id) : null;
  const stateText = {
    saved: gt`Draft saved on this device`,
    saving: gt`Saving…`,
    changed: gt`Draft`,
    invalid: gt`Check the size and name of each attached file.`,
    failed: gt`Could not save this draft on this device. Check available storage.`,
    conflict: gt`This draft changed in another window. Reopen it before making more changes.`,
  };
  const failed =
    backup.state === "failed" || backup.state === "conflict" || backup.state === "invalid";
  const finish = async (publish: boolean) => {
    if (lock.current || busy || saving || (publish && !complete)) return;
    lock.current = true;
    setSaving(true);
    try {
      const local = openedDraft || !publish ? await backup.flush() : null;
      if (!local && (openedDraft || !publish)) return;
      if (!publish) {
        onSavedDraft();
        return;
      }
      save(
        rows.flatMap((r) => r.picks),
        compose,
        local,
      );
    } finally {
      setSaving(false);
      lock.current = false;
    }
  };
  return (
    <>
      <DialogPanel className="@container space-y-4 text-sm">
        <fieldset disabled={busy || saving} className="min-w-0 space-y-5">
          <div className="space-y-1">
            <input
              aria-label={gt`Workspace name`}
              placeholder={gt`Workspace name`}
              className="w-full min-w-0 rounded-sm bg-transparent py-1 text-[21px] font-semibold tracking-tight outline-none placeholder:text-muted-foreground/70 focus-visible:ring-1 focus-visible:ring-border"
              maxLength={160}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <p className="text-[13px] leading-relaxed text-muted-foreground">
              {openedDraft?.fromChat
                ? gt`Check for client details before publishing. Original messages and attachments are not linked to this process.`
                : gt`This shared method applies to new cases, including those started from a parent workspace. Saving it starts no tasks.`}
            </p>
          </div>
          <div className="grid min-w-0 gap-5 @xl:grid-cols-[minmax(160px,0.82fr)_minmax(0,1.8fr)]">
            <aside className="@xl:sticky @xl:top-0 @xl:max-h-[65vh] @xl:self-start @xl:overflow-auto min-w-0">
              <div className="@xl:sticky @xl:top-1">
                <ol className="space-y-1">
                  {rows.map((row, i) => {
                    const st = row.step;
                    const who =
                      st.kind === "stage" && st.agentId ? roster.get(st.agentId) : undefined;
                    const title =
                      st.kind === "include"
                        ? (methods.find((m) => m.id === st.id)?.name ?? gt`Unavailable`)
                        : st.name || gt`New stage`;
                    return (
                      <li key={row.key}>
                        <button
                          type="button"
                          aria-current={row.key === focused?.key ? "step" : undefined}
                          className={
                            "flex w-full items-start gap-2 rounded-lg px-2.5 py-2.5 text-start " +
                            (row.key === focused?.key ? "bg-muted" : "hover:bg-muted/60")
                          }
                          onClick={() => {
                            setOpen(row.key);
                            setRemove(null);
                          }}
                        >
                          <span className="w-4 shrink-0 pt-0.5 text-xs tabular-nums text-muted-foreground">
                            {i + 1}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="line-clamp-2 text-[13px] font-medium leading-5 wrap-anywhere">
                              {title}
                            </span>
                            <span className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                              {who ? (
                                <BotAvatar
                                  id={who.agent.id}
                                  appearance={who.appearance}
                                  state="idle"
                                  size={14}
                                />
                              ) : null}
                              <span className="truncate">
                                {who?.agent.name ||
                                  (st.kind === "include"
                                    ? gt`Nested workspace`
                                    : st.role || gt`Choose a bot`)}
                              </span>
                              {st.kind === "stage" && !!st.specialists?.length && (
                                <span className="text-[11px] tabular-nums">
                                  +{st.specialists.length}
                                </span>
                              )}
                              {valid(row) ? <CheckIcon className="size-3 shrink-0" /> : null}
                              {row.picks.length || (st.kind === "stage" && st.templates.length) ? (
                                <PaperclipIcon className="size-3 shrink-0" />
                              ) : null}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
                <div className="mt-2 flex flex-wrap gap-1 @xl:flex-col @xl:items-start">
                  <Button size="sm" variant="ghost" onClick={() => append(fresh())}>
                    <PlusIcon />
                    {gt`Add stage`}
                  </Button>
                  {options.length ? (
                    including ? (
                      <Choice
                        label={gt`Choose a workspace`}
                        options={options}
                        value={null}
                        onChange={(value) =>
                          append({
                            key: randomUUID(),
                            picks: [],
                            step: { kind: "include", id: value },
                          })
                        }
                      />
                    ) : (
                      <Button size="sm" variant="ghost" onClick={() => setIncluding(true)}>
                        <PlusIcon />
                        {gt`Include workspace`}
                      </Button>
                    )
                  ) : null}
                </div>
              </div>
            </aside>
            {focused && step ? (
              <div
                key={focused.key}
                className="min-w-0 space-y-1 border-t pt-3 @xl:border-t-0 @xl:border-s @xl:pt-0 @xl:ps-5"
              >
                <div className="flex items-center gap-1">
                  <span className="me-auto text-xs text-muted-foreground">
                    {index + 1} / {rows.length}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    title={gt`Move up`}
                    aria-label={gt`Move up`}
                    disabled={index <= 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUpIcon />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    title={gt`Move down`}
                    aria-label={gt`Move down`}
                    disabled={index >= rows.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDownIcon />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    title={gt`Duplicate step`}
                    aria-label={gt`Duplicate step`}
                    onClick={() => {
                      const key = randomUUID();
                      const copy: Row = {
                        key,
                        step: step.kind === "stage" ? { ...step, templates: [] } : step,
                        picks: [],
                      };
                      setRows([...rows.slice(0, index + 1), copy, ...rows.slice(index + 1)]);
                      setOpen(key);
                    }}
                  >
                    <CopyIcon />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={gt`Remove step`}
                    title={gt`Remove step`}
                    onClick={() => setRemove(focused.key)}
                  >
                    <XIcon />
                  </Button>
                </div>
                {remove === focused.key && (
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setRemove(null)}
                    >{gt`Cancel`}</Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-destructive"
                      onClick={() => {
                        setRows(rows.filter((r) => r !== focused));
                        setOpen(rows[index + 1]?.key ?? rows[index - 1]?.key ?? null);
                        setRemove(null);
                      }}
                    >{gt`Remove step`}</Button>
                  </div>
                )}
                {step.kind === "include" ? (
                  <div className="space-y-2 pb-2">
                    <Choice
                      label={gt`Nested workspace`}
                      value={step.id}
                      options={options}
                      onChange={(next) =>
                        edit(focused.key, { step: { kind: "include", id: next } })
                      }
                    />
                    <p className="text-xs text-muted-foreground">{gt`New cases use the latest saved version. Cases already running keep their original steps.`}</p>
                    {nested && (
                      <p className="text-xs wrap-anywhere">
                        {nested.steps
                          .map((s) =>
                            s.kind === "stage" ? s.name : methods.find((m) => m.id === s.id)?.name,
                          )
                          .join(" → ")}
                      </p>
                    )}
                  </div>
                ) : (
                  <StageForm
                    project={project}
                    stage={step}
                    picks={focused.picks}
                    roster={roster}
                    onChange={(delta) => edit(focused.key, { step: { ...step, ...delta } })}
                    onFiles={(picks) => edit(focused.key, { picks })}
                  />
                )}
              </div>
            ) : null}
          </div>
        </fieldset>
        {outdated ? (
          <p
            role="alert"
            className="text-sm text-destructive"
          >{gt`The workspace, bot or case changed. Review the current version.`}</p>
        ) : !complete ? (
          <p className="text-xs text-muted-foreground">{gt`Name the workspace and add a stage or another workspace. Each stage needs a name, bot, instructions, checks and unique file names.`}</p>
        ) : null}
      </DialogPanel>
      <DialogFooter className="flex-wrap gap-y-2">
        {(openedDraft || failed) && (
          <span
            role="status"
            className={
              "me-auto self-center text-xs " +
              (failed ? "text-destructive" : "text-muted-foreground")
            }
          >
            {stateText[backup.state]}
          </span>
        )}
        {!openedDraft && (
          <Button variant="ghost" disabled={busy || saving} onClick={back}>{gt`Cancel`}</Button>
        )}
        {draftScope && (
          <Button
            variant="outline"
            disabled={busy || saving}
            onClick={() => void finish(false)}
          >{gt`Save draft`}</Button>
        )}
        <Button disabled={busy || saving || !complete || failed} onClick={() => void finish(true)}>
          {busy ? gt`Saving…` : gt`Save workspace`}
        </Button>
      </DialogFooter>
    </>
  );
}
