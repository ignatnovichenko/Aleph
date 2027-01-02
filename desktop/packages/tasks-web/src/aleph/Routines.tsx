import { useState, useRef, useMemo, useEffect } from "react";
import { useGT } from "gt-react";
import { useNavigate } from "@tanstack/react-router";
import { CodeXmlIcon, PlayIcon, Trash2Icon, CircleCheckIcon, ArrowUpRightIcon } from "lucide-react";
import * as Schema from "effect/Schema";
import { compileRoutine, repeatedFields } from "@t3tools/client-runtime/desktop-routines";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useComposerDraftStore } from "../../../../apps/web/src/composerDraftStore.ts";
import { Button } from "../../../../apps/web/src/components/ui/button.tsx";
import { Input } from "../../../../apps/web/src/components/ui/input.tsx";
import {
  FieldAddress,
  type ScreenAction,
  type Screens,
  type RecipeResult,
} from "../../../computer-use-contracts/src/screens.ts";
import { createComputerUseWebRpcClient } from "../../../computer-use-web/src/rpc/computerUseRpcClient.ts";
import { useDraftScope } from "../workspaces/drafts.ts";
import { holds } from "./ScreenHistory.tsx";
import type { Place } from "./Station.tsx";
import type { Display } from "./DesktopWatch.tsx";

const stored = Schema.Array(
  Schema.Struct({
    name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(70)),
    fields: Schema.Array(FieldAddress).check(Schema.isMinLength(1), Schema.isMaxLength(8)),
  }),
);
const validLibrary = Schema.is(stored);
type Saved = typeof stored.Type;
type Routine = Saved[number];
const read = (scope: string | null): Saved => {
  if (!scope) return [];
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(scope) ?? "[]");
    return validLibrary(rows) ? rows.slice(-40) : [];
  } catch {
    return [];
  }
};
const code = (r: Routine) => r.fields.map((f) => f.signature).join(".");
type Props = Place & {
  display: Display;
  samples: Screens["observations"];
  disabled: boolean;
  act: (a: ScreenAction) => Promise<boolean>;
};
export function Routines(props: Props) {
  const scope = useDraftScope(props.environmentId, props.projectId);
  if (!scope || props.display.privacy?.regions.length) return null;
  return (
    <ScopedRoutines
      key={JSON.stringify([scope, props.display.privacy?.revision, props.display.worker?.taskId])}
      {...props}
      scope={"aleph-routines:" + scope}
    />
  );
}
function ScopedRoutines({
  scope,
  display,
  samples,
  disabled,
  act,
  environmentId,
  projectId,
}: Props & { scope: string }) {
  const gt = useGT();
  const [library, set] = useState(() => read(scope));
  const [expanded, show] = useState(false);
  const [chosen, select] = useState<Routine>();
  const [error, warn] = useState(false);
  const suggestions = useMemo(
    () => repeatedFields(samples ?? []).filter((g) => !library.some((r) => code(r) === g.key)),
    [samples, library],
  );
  const change = (mode: "start" | "stop" | "clear") =>
    void act({ kind: "learn", id: display.id, expectedThread: display.thread, mode });
  function save(list: Saved) {
    if (!scope) return;
    try {
      if (list.length > 40) throw new Error();
      localStorage.setItem(scope, JSON.stringify(list));
      set(list);
      select(undefined);
      warn(false);
    } catch {
      warn(true);
    }
  }
  return (
    <section className="space-y-2 text-[13px]">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={expanded ? "secondary" : "ghost"}
          onClick={() => show(!expanded)}
          aria-expanded={expanded}
        >
          <CodeXmlIcon />
          {gt`Local routines`}
          {library.length > 0 && " · " + library.length}
        </Button>
        {!!suggestions.length && (
          <button
            className="rounded-full bg-primary/10 px-2 py-1 text-xs text-primary"
            onClick={() => show(true)}
          >
            {gt`Repeated patterns`} · {suggestions.length}
          </button>
        )}
        {display.learning && (
          <Button size="sm" disabled={disabled} variant="outline" onClick={() => change("stop")}>
            <span className="size-1.5 rounded-full bg-red-500" />
            {gt`Stop learning`} · {samples?.length ?? 0}
          </Button>
        )}
      </div>
      {expanded && (
        <div className="space-y-3 rounded-xl border p-3">
          <p className="max-w-[84ch] text-xs leading-relaxed text-muted-foreground">{gt`Show the same fields twice with Insert text, or let the agent type with Computer Use. Aleph remembers field locations for this desktop, never their contents. Review the generated steps and enter fresh values each time.`}</p>
          <div className="flex flex-wrap gap-1">
            {!display.learning && (
              <Button
                size="sm"
                variant="outline"
                disabled={disabled}
                onClick={() => change("start")}
              >{gt`Learn repeated inputs`}</Button>
            )}
            {!!samples?.length && (
              <Button
                size="sm"
                variant="ghost"
                disabled={disabled}
                onClick={() => change("clear")}
              >{gt`Clear observations`}</Button>
            )}
          </div>
          {samples?.includes(null) && (
            <p className="text-xs text-muted-foreground">{gt`Some fields could not be identified safely and were skipped. Try an empty text document in Mousepad.`}</p>
          )}
          {suggestions.map((g) => (
            <div key={g.key} className="flex flex-wrap items-center gap-2">
              <p className="flex-1">
                {g.fields[0]!.app} · {gt`Fields`} {g.fields.length} · {gt`Repeated`} {g.count}×
              </p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => select({ fields: g.fields, name: "" })}
              >{gt`Review code`}</Button>
            </div>
          ))}
          {library.map((row) => (
            <div className="flex items-center gap-2" key={code(row)}>
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-2 text-start hover:underline"
                onClick={() => select(row)}
              >
                <PlayIcon className="size-3.5" />
                <span className="truncate">{row.name}</span>
                <span className="text-xs text-muted-foreground">
                  {row.fields[0]!.app} · {row.fields.length}
                </span>
              </button>
              <Button
                size="icon-xs"
                variant="ghost"
                title={gt`Delete local routine`}
                aria-label={gt`Delete local routine` + " · " + row.name}
                onClick={() => save(library.filter((r) => r !== row))}
              >
                <Trash2Icon />
              </Button>
            </div>
          ))}
          {chosen && (
            <RunRoutine
              key={code(chosen) + ":" + display.manual}
              routine={chosen}
              display={display}
              environmentId={environmentId}
              projectId={projectId}
              disabled={disabled}
              cancel={() => select(undefined)}
              save={(name) =>
                save([...library.filter((r) => code(r) !== code(chosen)), { ...chosen, name }])
              }
            />
          )}
          {error && (
            <p
              role="alert"
              className="text-xs text-destructive"
            >{gt`Could not save this routine. Check local storage or remove an old routine.`}</p>
          )}
        </div>
      )}
    </section>
  );
}

function RunRoutine({
  routine,
  display,
  environmentId,
  disabled,
  cancel,
  save,
}: Place & {
  routine: Routine;
  display: Display;
  disabled: boolean;
  cancel: () => void;
  save: (name: string) => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const [values, change] = useState<string[]>(() => routine.fields.map(() => ""));
  const [name, rename] = useState(routine.name);
  const [report, set] = useState<RecipeResult>();
  const [snapshot, paint] = useState<string>();
  const [pending, wait] = useState(false);
  const [error, warn] = useState("");
  const lock = useRef(false);
  const form = useRef<HTMLDivElement>(null);
  const program = compileRoutine(routine.fields);
  const copy: Record<RecipeResult["status"], string> = {
    ready: gt`All fields are empty. Check the active window and confirm within one minute.`,
    done: gt`Values inserted and verified. Nothing was submitted by Aleph.`,
    "not-empty": gt`A field already contains data. Nothing was overwritten.`,
    "wrong-window": gt`This is a different window or field. Check the application.`,
    stale: gt`The preview expired. Check the fields again.`,
    unsupported: gt`This operation is not supported.`,
    unverified: gt`An input could not be verified. Inspect the screen before continuing.`,
    partial: gt`The form changed. Only some values were entered. Do not retry the whole form.`,
  };
  const token = report?.status === "ready" ? report.token : undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- expire the preview before the helper's single-use approval runs out.
  useEffect(() => {
    if (!token || pending) return;
    const timer = setTimeout(() => {
      set({ status: "stale", written: 0, position: 0 });
      paint(undefined);
    }, 59000);
    return () => clearTimeout(timer);
  }, [token, pending]);
  const failed = report && report.status !== "ready" && report.status !== "done";
  async function run() {
    if (lock.current || !display.manual || values.some((v) => !v) || disabled) return;
    wait(true);
    lock.current = true;
    warn("");
    try {
      const data = await createComputerUseWebRpcClient(environmentId).screen({
        kind: "recipe",
        id: display.id,
        expectedThread: display.thread,
        ...(display.controlVersion !== undefined
          ? { expectedControl: display.controlVersion }
          : {}),
        steps: program.steps.map(({ op, target }, i) => ({ op, target, value: values[i]! })),
        ...(token ? { token } : {}),
      });
      if (!data.recipe || !data.items.some((d) => holds(d, display) && d.manual)) throw new Error();
      if (
        data.recipe.status === "ready" &&
        (!data.frame || !data.recipe.token || data.recipe.boxes?.length !== program.steps.length)
      )
        throw new Error();
      paint(data.recipe.status === "ready" ? data.frame : undefined);
      set(data.recipe);
      if (data.recipe.status === "done") change(values.map(() => ""));
    } catch {
      paint(undefined);
      if (token) set({ status: "unverified", written: 0, position: 0 });
      else {
        set(undefined);
        warn(gt`The desktop changed or work is paused. Check the screen before trying again.`);
      }
    } finally {
      wait(false);
      lock.current = false;
    }
  }
  async function askAgent() {
    if (!report || lock.current) return;
    lock.current = true;
    wait(true);
    try {
      const response = await createComputerUseWebRpcClient(environmentId).screen({ kind: "list" });
      if (!form.current || !response.items.some((d) => holds(d, display))) throw new Error();
      const target = scopeThreadRef(environmentId, ThreadId.make(display.thread));
      const store = useComposerDraftStore.getState(),
        draft = store.getComposerDraft(target);
      if (
        draft &&
        (draft.prompt.trim() ||
          draft.files.length ||
          draft.images.length ||
          draft.reviewComments.length ||
          draft.persistedAttachments.length ||
          draft.previewAnnotations.length ||
          draft.threadContexts.length ||
          draft.terminalContexts.length ||
          draft.environmentContexts.length)
      ) {
        warn(gt`Your existing draft is still in the chat. Finish it first.`);
        return;
      }
      store.setPrompt(
        target,
        [
          gt`Help me handle an exception in a local routine. Check the current state and suggest the next step. Do not repeat writes or submit anything.`,
          routine.fields[0]!.app,
          copy[report.status],
          gt`Verified fields` + " · " + report.written + "/" + routine.fields.length,
        ].join("\n"),
      );
      void navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId, threadId: target.threadId },
      });
    } catch {
      warn(gt`Desktop ownership changed. Check the current screen before sharing.`);
    } finally {
      lock.current = false;
      wait(false);
    }
  }
  return (
    <div ref={form} className="space-y-3 border-t pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={name}
          onChange={(e) => rename(e.target.value)}
          placeholder={gt`Name this routine`}
          aria-label={gt`Name this routine`}
          maxLength={70}
          className="min-w-40 flex-1"
        />
        <Button
          size="sm"
          variant="outline"
          disabled={pending || !name.trim() || routine.name === name.trim()}
          onClick={() => save(name.trim())}
        >{gt`Save on this device`}</Button>
        <Button size="sm" variant="ghost" disabled={pending} onClick={cancel}>{gt`Close`}</Button>
      </div>
      <details open={!routine.name || undefined}>
        <summary className="cursor-pointer text-xs text-muted-foreground">
          {gt`Generated code`} · {routine.fields[0]!.app}
        </summary>
        <pre className="mt-1 max-h-40 overflow-auto rounded-lg bg-muted p-2 text-[11px]">
          {JSON.stringify(program, null, 2)}
        </pre>
      </details>
      <p className="text-xs leading-relaxed text-muted-foreground">{gt`Only fills matched empty fields. No model or recorded clicks. The application may autosave. Do not use for secrets.`}</p>
      {!display.manual || display.worker?.supervised ? (
        <p className="text-xs text-amber-600">{gt`Run this from a desktop under your control without supervised assignment restrictions.`}</p>
      ) : (
        <>
          <div className="grid gap-2 md:grid-cols-2">
            {program.steps.map((step, i) => (
              <label key={step.parameter} className="grid gap-1">
                <span className="text-xs text-muted-foreground">
                  {gt`Field`} {i + 1} · {step.parameter}
                </span>
                <textarea
                  className="resize-y rounded-md border bg-background p-2"
                  disabled={pending}
                  rows={2}
                  maxLength={2000}
                  autoComplete="off"
                  value={values[i]}
                  onChange={(e) => {
                    const next = [...values];
                    next[i] = e.target.value;
                    paint(undefined);
                    change(next);
                    warn("");
                    set(undefined);
                  }}
                />
              </label>
            ))}
          </div>
          {snapshot && token && (
            <div className="relative mx-auto aspect-[8/5] max-w-lg overflow-hidden rounded-lg border">
              <img
                className="pointer-events-none size-full select-none object-cover"
                alt={gt`Preview of the exact destination fields`}
                src={"data:image/jpeg;base64," + snapshot}
                draggable={false}
              />
              {report?.boxes?.map((b, i) => (
                <div
                  key={program.steps[i]?.target.signature}
                  className="pointer-events-none absolute rounded-sm bg-blue-500/10 ring-2 ring-blue-500 ring-inset"
                  style={{
                    left: b.x / 12.8 + "%",
                    top: b.y / 8 + "%",
                    width: b.width / 12.8 + "%",
                    height: b.height / 8 + "%",
                  }}
                >
                  <span className="absolute left-0 top-0 rounded bg-blue-600 px-1.5 py-0.5 text-xs font-medium text-white">
                    {i + 1}
                  </span>
                </div>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              disabled={
                pending ||
                disabled ||
                values.some((v) => !v) ||
                report?.status === "unverified" ||
                report?.status === "partial"
              }
              onClick={() => void run()}
            >
              {token ? <PlayIcon /> : <CircleCheckIcon />}
              {token ? gt`Fill and verify` : gt`Check without writing`}
            </Button>
            {failed && (
              <Button
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() => void askAgent()}
              >
                {gt`Discuss exception in chat`}
                <ArrowUpRightIcon />
              </Button>
            )}
            {report && (
              <span
                role="status"
                className={failed ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"}
              >
                {copy[report.status]} {failed && gt`Field` + " " + (report.position + 1) + ". "}
                {report.status !== "ready" &&
                  gt`Verified fields` + " · " + report.written + "/" + routine.fields.length}
              </span>
            )}
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
