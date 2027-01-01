import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { TextGeneration } from "../../../../apps/server/src/extensionApi.ts";
import {
  TaskError,
  type LabPreview,
  type LabRequest,
  type LabTrial,
  type LabVariant,
  type TaskAgent,
  type TrialActor,
  type TrialAnswer,
  type WorkspaceStage,
} from "@t3tools/tasks-contracts/v1";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { workPaused } from "../../../../apps/server/src/agentPause.ts";
import { changed, type makeWorkspaceLibrary } from "./WorkspaceLibrary.ts";

type Library = Pick<ReturnType<typeof makeWorkspaceLibrary>, "localAgent">;
type Host = {
  readonly path: string | undefined;
  readonly canAttempt?: TextGeneration["Service"]["canAttemptWorkspaceTrial"];
  readonly generate: TextGeneration["Service"]["generateWorkspaceTrial"];
  readonly fs: FileSystem.FileSystem;
  readonly uuid: Effect.Effect<string>;
};
const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const unavailable = () =>
  new TaskError({
    code: "workspace_trial",
    message: "Could not complete the isolated comparison. No workspace was changed.",
  });

export const trialActors = Effect.fn("WorkspaceTrial.actors")(function* (
  library: Library,
  projectId: ProjectId,
  stage: WorkspaceStage,
  v: LabVariant,
  worker: TaskAgent | null,
) {
  const actors: TrialActor[] = [];
  if (
    !worker ||
    v.kind === "earlier" ||
    (stage.specialists?.length ?? 0) + (v.kind === "review" ? 1 : 0) > 4
  )
    return actors;
  const owner = yield* library.localAgent(projectId, stage.agentId);
  if (!owner) return actors;
  const prompt = (bot: TaskAgent, assignment: string) =>
    [
      bot.config.role,
      bot.config.instructions,
      stage.role,
      stage.name,
      assignment,
      stage.inputs,
      stage.checks,
      stage.example,
      stage.stopWhen,
    ]
      .filter(Boolean)
      .join("\n\n");
  const add = (bot: TaskAgent, side: TrialActor["side"], assignment: string) => {
    const selection = bot.config.modelSelection;
    actors.push({
      id: bot.id,
      at: bot.updatedAt,
      name: bot.name,
      instance: selection.instanceId,
      model: selection.model,
      side,
      prompt: prompt(bot, assignment),
    });
  };
  add(owner, "before", stage.instruction);
  add(v.kind === "swap" ? worker : owner, "after", stage.instruction);
  for (const specialist of stage.specialists ?? []) {
    const actor = yield* library.localAgent(projectId, specialist.agentId);
    if (!actor || actor.updatedAt !== specialist.agentUpdatedAt) return [];
    add(actor, "shared", specialist.instruction);
  }
  if (v.kind === "review" && v.instruction) add(worker, "extra", v.instruction);
  // Never send a specialist's answer across provider accounts. Do not silently
  // shorten the instructions the user will inspect.
  if (actors.some((a) => a.instance !== actors[0]?.instance || a.prompt.length > 12000)) return [];
  return actors;
});

function cost(inputs: readonly TrialAnswer[]) {
  return inputs.some((t) => t.tokens === null)
    ? null
    : inputs.reduce((n, x) => n + (x.tokens ?? 0), 0);
}

// A text trial never starts a workspace, claims files or creates an agent thread.
// It is a single-use, opt-in action. In-flight work is cancelled on global pause.
export function makeTrials(library: Library, host: Host) {
  const tickets = new Map<string, { receipt: string; expires: number }>();
  let active = false;
  const allowed = () => !!host.path && !workPaused(host.path);
  const grant = Effect.fn("WorkspaceTrial.grant")(function* (
    projectId: ProjectId,
    instance: TrialActor["instance"],
    receipt: string,
  ) {
    if (
      !host.generate ||
      !host.path ||
      !host.canAttempt ||
      !(yield* host.canAttempt(projectId, instance))
    )
      return null;
    const now = yield* Clock.currentTimeMillis;
    for (const [id, ticket] of tickets)
      if (ticket.expires <= now || tickets.size >= 64) tickets.delete(id);
    const ticket = yield* host.uuid;
    tickets.set(ticket, { receipt, expires: now + 600000 });
    return ticket;
  });
  const issue = Effect.fn("WorkspaceTrial.issue")(function* (p: LabPreview, projectId: ProjectId) {
    const first = p.actors[0];
    if (!first) return p;
    const ticket = yield* grant(projectId, first.instance, p.receipt);
    return ticket ? { ...p, ticket } : { ...p, actors: [] };
  });
  const invoke = Effect.fn("WorkspaceTrial.invoke")(function* (
    projectId: ProjectId,
    a: TrialActor,
    input: unknown,
    notes: readonly string[],
  ) {
    const current = yield* library.localAgent(projectId, a.id);
    if (
      !current ||
      current.updatedAt !== a.at ||
      current.config.modelSelection.model !== a.model ||
      current.config.modelSelection.instanceId !== a.instance
    )
      return yield* changed();
    const cwd = yield* host.fs.makeTempDirectoryScoped({ prefix: "aleph-case-copy-" });
    const text = yield* encode({ assignment: a.prompt, case: input, notes });
    if (!allowed() || !host.generate) return yield* unavailable();
    const start = yield* Clock.currentTimeMillis;
    const result = yield* host.generate({
      projectId,
      cwd,
      modelSelection: current.config.modelSelection,
      text,
    });
    return { ...result, millis: Math.max(0, (yield* Clock.currentTimeMillis) - start) };
  }, Effect.scoped);
  const redeem = Effect.fn("WorkspaceTrial.redeem")(function* <A, E>(
    key: string,
    receipt: string,
    work: Effect.Effect<A, E>,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const ticket = tickets.get(key);
    if (!ticket || ticket.expires <= now || ticket.receipt !== receipt) return yield* changed();
    const pause = Effect.forever(
      Effect.gen(function* () {
        if (!allowed()) return yield* unavailable();
        yield* Effect.sleep("200 millis");
      }),
    );
    return yield* Effect.acquireUseRelease(
      Effect.suspend(() => {
        if (active || !allowed() || !tickets.delete(key)) return Effect.fail(unavailable());
        active = true;
        return Effect.void;
      }),
      () =>
        Effect.raceFirst(work, pause).pipe(
          Effect.timeout("150 seconds"),
          Effect.filterOrFail(allowed, unavailable),
        ),
      () =>
        Effect.sync(() => {
          active = false;
        }),
    );
  }, Effect.mapError(unavailable));
  const review = Effect.fn("WorkspaceTrial.review")(function* (
    projectId: ProjectId,
    ticket: string,
    receipt: string,
    actor: TrialActor,
    input: unknown,
  ) {
    return yield* redeem(ticket, receipt, invoke(projectId, actor, input, []));
  });
  const run = Effect.fn("WorkspaceTrial.run")(function* (req: LabRequest, p: LabPreview) {
    const trial = req.trial;
    if (
      !trial ||
      req.receipt !== p.receipt ||
      !p.samples.some((s) => s.id === trial.caseId) ||
      !p.actors.length
    )
      return yield* changed();
    const before = p.actors.find((a) => a.side === "before");
    const after = p.actors.find((a) => a.side === "after");
    if (!before || !after) return yield* changed();
    const draft = (a: TrialActor, notes: readonly string[]) =>
      invoke(req.projectId, a, trial.text, notes);
    const compare = Effect.gen(function* () {
      const start = yield* Clock.currentTimeMillis;
      const helpers = p.actors.filter((a) => a.side === "shared" || a.side === "extra");
      const reports = yield* Effect.forEach(helpers, (a) => draft(a, []), { concurrency: 4 });
      const unchanged = reports.filter((_, i) => helpers[i]?.side === "shared");
      const longest = (items: readonly TrialAnswer[]) => Math.max(0, ...items.map((r) => r.millis));
      const [x, y] = yield* Effect.all(
        [
          draft(
            before,
            unchanged.map((r) => r.answer),
          ),
          draft(
            after,
            reports.map((r) => r.answer),
          ),
        ],
        { concurrency: 2 },
      );
      const combine = (answer: TrialAnswer, inputs: readonly TrialAnswer[]) => ({
        ...answer,
        millis: answer.millis + longest(inputs),
        tokens: cost([...inputs, answer]),
      });
      if (!allowed() || (yield* Clock.currentTimeMillis) < start) return yield* unavailable();
      return {
        before: combine(x, unchanged),
        after: combine(y, reports),
        shared: cost(unchanged),
        calls: p.actors.length,
      } satisfies LabTrial;
    });
    return yield* redeem(trial.ticket, p.receipt, compare);
  }, Effect.mapError(unavailable));
  return { issue, run, grant, review };
}
