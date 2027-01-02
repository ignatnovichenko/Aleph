import { useRef, useState } from "react";
import { useGT } from "gt-react";
import { CheckIcon, ChevronRightIcon, FileUpIcon } from "lucide-react";
import type { WorkspaceSave } from "@t3tools/tasks-contracts/v1";
import { DEFAULT_RUNTIME_MODE } from "@t3tools/contracts/providerPolicy";
import { ConnectionDetails, useBotOptions } from "../bots/ConnectionDetails.tsx";
import type { TasksWebProject } from "../ui/shared.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { DialogFooter, DialogPanel } from "../../../../apps/web/src/components/ui/dialog.tsx";
import { AgentMode, Choice, Field, type Roster } from "./Fields.tsx";
import {
  downloadTemplate,
  localMethods,
  prepareTemplate,
  readTemplate,
  validEntry,
  validTitle,
  type EntryDraft,
  type TemplateDraft,
  type TemplateOrigin,
} from "./WorkspaceTransfer.ts";

export function ImportTemplate({
  open,
  disabled,
}: {
  readonly open: (draft: TemplateDraft) => void;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const picker = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [invalid, setInvalid] = useState(false);
  return (
    <div>
      <input
        ref={picker}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file || reading) return;
          setReading(true);
          setInvalid(false);
          const draft = await readTemplate(file);
          if (!picker.current) return;
          setReading(false);
          if (draft) open(draft);
          else setInvalid(true);
        }}
      />
      <Button
        variant="ghost"
        size="sm"
        disabled={disabled || reading}
        onClick={() => picker.current?.click()}
      >
        <FileUpIcon />
        {gt`Import`}
      </Button>
      {invalid ? (
        <p
          role="alert"
          className="max-w-56 text-xs text-destructive"
        >{gt`Choose an Aleph template up to 2 MB without extra fields, links or paths.`}</p>
      ) : null}
    </div>
  );
}

export function WorkspaceTemplate({
  project,
  origin,
  roster,
  busy,
  back,
  save,
}: {
  readonly project: TasksWebProject;
  readonly origin: TemplateOrigin;
  readonly roster: Roster;
  readonly busy: boolean;
  readonly back: () => void;
  readonly save: (input: Omit<WorkspaceSave, "projectId">) => void;
}) {
  const gt = useGT();
  const exporting = origin.kind === "export";
  const [draft, setDraft] = useState(() => prepareTemplate(origin, gt`Role`));
  const [preview, setPreview] = useState(false);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(0);
  const [reviewed, setReviewed] = useState<ReadonlySet<string>>(new Set());
  const { options, entries } = useBotOptions(exporting ? null : project, roster);
  const current = (row: EntryDraft) =>
    row.kind === "group" ||
    exporting ||
    (!!row.instruction.trim() &&
      !!row.assignment &&
      roster.get(row.assignment.agentId)?.agent.updatedAt === row.assignment.agentUpdatedAt);
  const ready = (row: EntryDraft) => reviewed.has(row.localId) && current(row);
  const done = !!draft.rows.length && validTitle(draft.name) && draft.rows.every(ready);
  const groups = draft.rows.filter((row) => row.kind === "group").length;
  if (!draft.rows.length || groups > 512)
    return (
      <DialogPanel>{gt`This path is too large to share. Export a nested workspace instead.`}</DialogPanel>
    );
  const update = (i: number, row: EntryDraft) => {
    setReviewed((before) => {
      const next = new Set(before);
      next.delete(row.localId);
      return next;
    });
    setDraft((before) => ({ ...before, rows: before.rows.map((r, j) => (i === j ? row : r)) }));
  };
  const approve = (i: number, row: EntryDraft) => {
    const next = new Set(reviewed);
    next.add(row.localId);
    setReviewed(next);
    const needsReview = (r: EntryDraft) => !next.has(r.localId) || !current(r);
    const remaining = draft.rows.findIndex((r, j) => j > i && needsReview(r));
    setOpen(remaining >= 0 ? remaining : draft.rows.findIndex(needsReview));
  };
  const submit = () => {
    if (!done || busy) return;
    if (!preview) {
      setPreview(true);
      setFailed(false);
      return;
    }
    if (exporting) {
      if (downloadTemplate(draft)) back();
      else setFailed(true);
      return;
    }
    const input = localMethods(draft, origin.kind === "design" ? origin.proposal : undefined);
    if (input) save(input);
    else setFailed(true);
  };
  return (
    <>
      <DialogPanel key={preview ? "preview" : "edit"} className="space-y-3 text-sm">
        <p className="text-xs text-muted-foreground">
          {exporting
            ? gt`Only the outline, roles, checks and stop conditions below enter the file. Remove private details. Review fields left blank for safety.`
            : origin.kind === "file"
              ? gt`Check the template text before using it. Write your own instructions and choose local bots. Files, permissions and skills are never imported.`
              : gt`The lead proposed this outline. Check the steps and choose the bots. Saving it starts no tasks.`}
        </p>
        {!exporting && !options.length ? (
          <p className="text-xs text-destructive">{gt`Add an active bot in this project with local execution and a To Do trigger.`}</p>
        ) : null}
        {groups ? (
          <p className="text-xs text-muted-foreground">{gt`Each nested workspace becomes a separate copy in the destination library.`}</p>
        ) : null}
        {preview ? (
          <h3 className="font-semibold wrap-anywhere">
            <bdi>{draft.name}</bdi>
          </h3>
        ) : (
          <Field
            label={gt`Workspace name`}
            value={draft.name}
            rows={1}
            limit={160}
            onChange={(name) => setDraft({ ...draft, name })}
          />
        )}
        {!validTitle(draft.name) ? (
          <p className="text-xs text-destructive">{gt`Enter a plain name without links or file paths.`}</p>
        ) : null}
        <ol className="divide-y border-y">
          {draft.rows.map((row, i) => {
            const stage = row.kind === "stage";
            const bot = row.assignment ? roster.get(row.assignment.agentId) : undefined;
            const changed =
              row.assignment && bot?.agent.updatedAt !== row.assignment.agentUpdatedAt;
            const edit = (
              delta: Partial<Pick<EntryDraft, "name" | "assignment" | "instruction">>,
            ) => update(i, { ...row, ...delta });
            const label = stage ? gt`Stage name` : gt`Nested workspace`;
            return (
              <li
                key={row.localId}
                style={{ paddingInlineStart: Math.min(row.depth, 5) * 10 }}
                className="py-2"
              >
                {preview ? (
                  <div className="space-y-1 whitespace-pre-wrap wrap-anywhere">
                    <p className="font-medium">
                      {i + 1}. {!stage ? gt`Nested workspace` + " · " : ""}
                      <bdi>{row.name}</bdi>
                    </p>
                    {stage ? (
                      <>
                        <p className="text-xs">
                          <bdi>{row.role}</bdi>
                        </p>
                        {!exporting ? (
                          <>
                            <AgentMode bot={bot} />
                            <p>
                              <bdi>{row.instruction}</bdi>
                            </p>
                          </>
                        ) : null}
                        <p>
                          <span className="text-xs text-muted-foreground">
                            {gt`Required checks`} ·{" "}
                          </span>
                          <bdi>{row.checks}</bdi>
                        </p>
                        {row.stopWhen ? (
                          <p>
                            <span className="text-xs text-muted-foreground">
                              {gt`Stop conditions`} ·{" "}
                            </span>
                            <bdi>{row.stopWhen}</bdi>
                          </p>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      aria-expanded={open === i}
                      onClick={() => setOpen(open === i ? -1 : i)}
                      className="flex w-full items-center gap-2 rounded-md p-1 text-start hover:bg-accent focus-visible:outline-ring"
                    >
                      {ready(row) ? (
                        <CheckIcon
                          className="size-4 shrink-0 text-muted-foreground"
                          aria-label={gt`Reviewed`}
                        />
                      ) : (
                        <ChevronRightIcon
                          className={open === i ? "size-4 shrink-0 rotate-90" : "size-4 shrink-0"}
                        />
                      )}
                      <span className="min-w-0 flex-1 truncate">
                        {i + 1}. <bdi>{row.name || label}</bdi>
                      </span>
                      <span className="max-w-40 truncate text-xs text-muted-foreground">
                        {stage ? (bot?.agent.name ?? row.role) : label}
                      </span>
                    </button>
                    {open === i ? (
                      <div className="space-y-2 py-2">
                        <Field
                          label={label}
                          rows={1}
                          limit={160}
                          value={row.name}
                          onChange={(name) => edit({ name })}
                        />
                        {stage ? (
                          <>
                            <Field
                              label={gt`Role`}
                              rows={1}
                              limit={160}
                              value={row.role}
                              onChange={(role) => update(i, { ...row, role })}
                            />
                            {!exporting ? (
                              <>
                                <Choice
                                  label={gt`Choose a bot`}
                                  options={options}
                                  value={changed ? null : (row.assignment?.agentId ?? null)}
                                  onChange={(id) => {
                                    const agent = options.find((o) => o.id === id);
                                    const selected = agent ? roster.get(agent.id)?.agent : null;
                                    if (selected)
                                      edit({
                                        assignment: {
                                          agentId: selected.id,
                                          agentUpdatedAt: selected.updatedAt,
                                        },
                                      });
                                  }}
                                />
                                {bot && !changed ? <AgentMode bot={bot} /> : null}
                                {bot && !changed ? (
                                  <ConnectionDetails
                                    project={project}
                                    bot={bot}
                                    entry={entries.get(bot.agent.config.modelSelection.instanceId)}
                                    mode={bot.agent.config.runtimeMode ?? DEFAULT_RUNTIME_MODE}
                                    model={bot.agent.config.modelSelection}
                                  />
                                ) : null}
                                <Field
                                  label={gt`Instructions`}
                                  limit={6000}
                                  value={row.instruction}
                                  placeholder={gt`What should the bot deliver?`}
                                  onChange={(instruction) => edit({ instruction })}
                                />
                              </>
                            ) : null}
                            <Field
                              label={gt`Required checks`}
                              limit={6000}
                              value={row.checks}
                              onChange={(checks) => update(i, { ...row, checks })}
                            />
                            <Field
                              label={gt`When to stop and ask you`}
                              value={row.stopWhen}
                              onChange={(stopWhen) => update(i, { ...row, stopWhen })}
                            />
                          </>
                        ) : null}
                        {!validEntry(row) ? (
                          <p className="text-xs text-destructive">{gt`Check names, roles and required checks. Remove links, identifiers and paths.`}</p>
                        ) : null}
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!validEntry(row) || !current(row)}
                          onClick={() => approve(i, row)}
                        >
                          <CheckIcon />
                          {stage ? gt`Confirm step` : gt`Confirm name`}
                        </Button>
                      </div>
                    ) : null}
                  </>
                )}
                {changed ? (
                  <p
                    role="alert"
                    className="text-xs text-destructive"
                  >{gt`The bot changed. Select it again to review its access.`}</p>
                ) : null}
              </li>
            );
          })}
        </ol>
        {!exporting ? (
          <p className="text-xs text-muted-foreground">{gt`Each stage will pause for review. Bots keep their existing access. Start a case separately when you are ready.`}</p>
        ) : null}
        {failed ? (
          <p
            role="alert"
            className="text-xs text-destructive"
          >{gt`The template is too large. Shorten it before continuing.`}</p>
        ) : null}
      </DialogPanel>
      <DialogFooter>
        <Button
          variant="outline"
          disabled={busy}
          onClick={
            preview
              ? () => {
                  setPreview(false);
                  setFailed(false);
                  setOpen(draft.rows.findIndex((r) => !ready(r)));
                }
              : back
          }
        >
          {preview ? gt`Edit` : gt`Cancel`}
        </Button>
        <Button disabled={busy || !done} onClick={submit}>
          {!preview ? gt`Preview` : exporting ? gt`Download template` : gt`Save to library`}
        </Button>
      </DialogFooter>
    </>
  );
}
