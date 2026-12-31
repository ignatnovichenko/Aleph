import { useState } from "react";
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
  ChevronDownIcon,
  ChevronRightIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import {
  resolveWorkspace,
  type WorkspaceStage,
  type WorkspaceStep,
  type WorkspaceMethod,
  type WorkspaceFile,
  type TaskAgentId,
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

type DraftStage = Omit<WorkspaceStage, "agentId"> & { agentId: TaskAgentId | null };
type DraftStep = DraftStage | Extract<WorkspaceStep, { kind: "include" }>;
type Row = { key: string; step: DraftStep; picks: readonly FilePick[] };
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
    <div className="space-y-3 pb-3 ps-1">
      <Field
        label={gt`Stage name`}
        value={stage.name}
        onChange={(name) => onChange({ name })}
        rows={1}
        limit={160}
      />
      <div className="space-y-1">
        <Field
          label={gt`Role (optional)`}
          value={stage.role ?? ""}
          onChange={(role) => onChange({ role })}
          rows={1}
          limit={160}
        />
        <Choice
          label={gt`Choose a bot`}
          options={options}
          value={stage.agentId}
          onChange={(id) => {
            const bot = options.find((o) => o.id === id);
            if (bot && bot.id !== stage.agentId)
              onChange({ agentId: bot.id, skill: bot.exactSkill ? stage.skill : undefined });
          }}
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
        {!roster.size ? (
          <p className="text-xs text-muted-foreground">{gt`Add an active bot in this project with local execution and a To Do trigger.`}</p>
        ) : null}
      </div>
      <Field
        label={gt`Instructions`}
        value={stage.instruction}
        onChange={(instruction) => onChange({ instruction })}
        rows={3}
        limit={6000}
        placeholder={gt`What should the bot deliver?`}
      />
      <Field
        label={gt`Required checks`}
        value={stage.checks}
        onChange={(checks) => onChange({ checks })}
        limit={6000}
        placeholder={gt`What evidence must accompany the result?`}
      />
      <Field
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
      <details className="group">
        <summary className="cursor-pointer text-sm">{gt`Skills, tools and templates`}</summary>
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
          <FileButton
            label={gt`Add shared templates`}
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
      </details>
    </div>
  );
}

export function WorkspaceEditor({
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
  readonly original: WorkspaceMethod | null;
  readonly starter: WorkspaceStarter | null;
  readonly methods: readonly WorkspaceMethod[];
  readonly roster: Roster;
  readonly busy: boolean;
  readonly back: () => void;
  readonly save: (
    picks: readonly FilePick[],
    compose: (files: readonly WorkspaceFile[]) => WorkspaceMethod,
  ) => void;
}) {
  const gt = useGT();
  const [id] = useState(() => original?.id ?? randomUUID());
  const [name, setName] = useState(original?.name ?? starter?.name ?? "");
  const [rows, setRows] = useState<Row[]>(
    () =>
      (original ?? starter)?.steps.map((step) => ({ key: randomUUID(), step, picks: [] })) ?? [
        fresh(),
      ],
  );
  const [open, setOpen] = useState<string | null>(() => rows[0]?.key ?? null);
  const [including, setIncluding] = useState(false);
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
  const complete = rows.length > 0 && !!name.trim() && rows.every(valid);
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
    return { name: name.trim(), id, version: original?.version ?? 0, steps };
  };
  return (
    <>
      <DialogPanel className="space-y-3 text-sm">
        <p className="text-xs text-muted-foreground">{gt`This shared method applies to new cases, including those started from a parent workspace. Saving it starts no tasks.`}</p>
        <Field label={gt`Workspace name`} value={name} onChange={setName} limit={160} rows={1} />
        <ol className="divide-y border-y">
          {rows.map(({ key, step, picks }, index) => {
            const showing = open === key;
            const nested = step.kind === "include" ? methods.find((m) => m.id === step.id) : null;
            return (
              <li key={key} className="space-y-2 py-2">
                <div className="flex items-center gap-1">
                  <Button
                    className="min-w-0 flex-1 justify-start"
                    variant="ghost"
                    size="sm"
                    aria-expanded={showing}
                    onClick={() => setOpen(showing ? null : key)}
                  >
                    {showing ? <ChevronDownIcon /> : <ChevronRightIcon />}
                    <span className="tabular-nums text-muted-foreground">{index + 1}.</span>
                    <bdi className="truncate">
                      {step.kind === "include"
                        ? (nested?.name ?? gt`Unavailable`)
                        : step.name || gt`New stage`}
                    </bdi>
                  </Button>
                  {!showing && !valid({ key, step, picks }) ? (
                    <span className="text-xs text-destructive">{gt`Incomplete`}</span>
                  ) : null}
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={gt`Move up`}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUpIcon />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={gt`Move down`}
                    disabled={index === rows.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDownIcon />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={gt`Remove step`}
                    onClick={() => setRows(rows.filter((r) => r.key !== key))}
                  >
                    <XIcon />
                  </Button>
                </div>
                {showing ? (
                  step.kind === "include" ? (
                    <div className="space-y-2 pb-2">
                      <Choice
                        label={gt`Nested workspace`}
                        value={step.id}
                        options={options}
                        onChange={(next) => edit(key, { step: { kind: "include", id: next } })}
                      />
                      <p className="text-xs text-muted-foreground">{gt`New cases use the latest saved version. Cases already running keep their original steps.`}</p>
                      {nested ? (
                        <p className="text-xs wrap-anywhere">
                          {nested.steps
                            .map((s) =>
                              s.kind === "stage"
                                ? s.name
                                : methods.find((m) => m.id === s.id)?.name,
                            )
                            .join(" → ")}
                        </p>
                      ) : null}
                    </div>
                  ) : (
                    <StageForm
                      project={project}
                      stage={step}
                      picks={picks}
                      roster={roster}
                      onChange={(delta) => edit(key, { step: { ...step, ...delta } })}
                      onFiles={(next) => edit(key, { picks: next })}
                    />
                  )
                ) : null}
              </li>
            );
          })}
        </ol>
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="outline" onClick={() => append(fresh())}>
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
                  append({ key: randomUUID(), picks: [], step: { kind: "include", id: value } })
                }
              />
            ) : (
              <Button size="sm" variant="outline" onClick={() => setIncluding(true)}>
                <PlusIcon />
                {gt`Include workspace`}
              </Button>
            )
          ) : null}
        </div>
        {!complete ? (
          <p className="text-xs text-muted-foreground">{gt`Name the workspace and add a stage or another workspace. Each stage needs a name, bot, instructions, checks and unique file names.`}</p>
        ) : null}
      </DialogPanel>
      <DialogFooter>
        <Button variant="outline" disabled={busy} onClick={back}>{gt`Cancel`}</Button>
        <Button
          disabled={busy || !complete}
          onClick={() =>
            save(
              rows.flatMap((r) => r.picks),
              compose,
            )
          }
        >
          {busy ? gt`Saving…` : gt`Save workspace`}
        </Button>
      </DialogFooter>
    </>
  );
}
