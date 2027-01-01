import { TurnItemId } from "@t3tools/contracts/baseSchemas";
import { TaskError } from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as McpSchema from "effect/ai/McpSchema";
// oxlint-disable-next-line t3code/no-raw-mcp-registration -- registers nothing: only hides memory tools and sends tools/list_changed
import * as McpServer from "effect/ai/McpServer";
import {
  McpInvocationContext,
  McpToolAccess,
  noteToolFailure,
  registerToolSearchFilter,
  resultToolkitRegistration,
  ThreadManagementService,
} from "../../../../apps/server/src/extensionApi.ts";
import { toolFailureCode } from "../mcp/toolFailureCode.ts";
import { agentRunModes, broaderRunMode } from "../agents/runModes.ts";
import { BotService } from "./BotService.ts";
import { BotToolkit } from "./BotToolDefinitions.ts";
import { TaskRepository } from "../persistence/TaskRepository.ts";

const isTaskError = Schema.is(TaskError);

const handlers = McpToolAccess.toLayer(
  BotToolkit,
  Effect.gen(function* () {
    const bots = yield* BotService;
    const repository = yield* TaskRepository;
    const threads = yield* ThreadManagementService;
    const caller = Effect.fn("BotMcpTools.caller")(function* (write: boolean) {
      const invocation = yield* McpInvocationContext;
      if (!invocation.thread)
        return yield* new TaskError({ message: "This tool needs a bot's calling thread." });
      const { threadId } = invocation.thread;
      const bot = yield* bots.forThread(threadId);
      if (!bot) return yield* new TaskError({ message: "This chat does not belong to a bot." });
      const { thread } = yield* threads.getThreadRecords(threadId, []);
      if (write && thread.interactionMode === "plan")
        return yield* new TaskError({
          message: "Memory and task writes are unavailable in plan mode.",
        });
      if (thread.projectId !== bot.projectId)
        return yield* new TaskError({
          message: `This chat is in a project ${bot.agent.name} isn't set up for, so its memory and tasks are unavailable here. Ask the user to open the bot's settings and choose its working project again.`,
        });
      return { bot, thread };
    });
    const result = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.tapError((cause) => noteToolFailure(toolFailureCode(cause))),
        Effect.match({
          onFailure: (cause) =>
            new McpSchema.CallToolResult({
              isError: true,
              content: [
                {
                  type: "text",
                  // Agents read the plain sentence first, then the exact reason.
                  text: isTaskError(cause)
                    ? cause.message
                    : `Up.computer couldn't read or save the bot's data. Try again.${cause instanceof Error ? `\nDetails: ${cause.message}` : ""}`,
                },
              ],
            }),
          onSuccess: (value) =>
            new McpSchema.CallToolResult({
              content: [{ type: "text", text: JSON.stringify(value) }],
            }),
        }),
      );
    const leadCaller = Effect.fn("BotMcpTools.leadCaller")(function* (
      write: boolean,
      workspace = false,
    ) {
      const { thread: source, client } = yield* McpInvocationContext;
      const { bot, thread } = yield* caller(write);
      if (
        !source?.orchestrationSessionId ||
        client ||
        source.subagent ||
        !bot.lead ||
        (!bot.lead.selected && !workspace) ||
        !bot.agent.enabled ||
        bot.agent.archivedAt ||
        bot.threadId !== thread.id ||
        bot.projectId !== thread.projectId ||
        thread.archivedAt ||
        thread.deletedAt ||
        thread.delegatedFrom ||
        thread.linkOrigin ||
        thread.workflowRun
      )
        return yield* new TaskError({
          message: "Only the current lead's own chat can prepare work in this project.",
        });
      return {
        ...source,
        providerSessionId: source.orchestrationSessionId,
        projectId: bot.projectId,
        agentId: bot.agent.id,
        revision: bot.lead.revision,
        specialist: !bot.lead.selected,
      };
    });
    return {
      bot_team_inquiry: McpToolAccess.readsAsCaller((input) =>
        result(
          Effect.flatMap(leadCaller(false), (lead) =>
            bots.teamDecisions.inquiry(lead, input.taskId),
          ),
        ),
      ),
      bot_team_relay: McpToolAccess.writes((input) =>
        result(Effect.flatMap(leadCaller(true), (lead) => bots.teamDecisions.relay(lead, input))),
      ),
      bot_team_permissions: McpToolAccess.readsAsCaller((input) =>
        result(
          Effect.flatMap(leadCaller(false), (lead) =>
            bots.teamPermits.options(lead, input.teamName),
          ),
        ),
      ),
      bot_team_delegate: McpToolAccess.writes((input) =>
        result(
          Effect.flatMap(leadCaller(true), (lead) =>
            bots.teamPermits.dispatch({ lead, id: input.id }),
          ),
        ),
      ),
      bot_team_list: McpToolAccess.readsAsCaller((input) =>
        result(
          Effect.flatMap(leadCaller(false), (lead) =>
            bots.teamProposal.roster(lead, input.offset ?? 0),
          ),
        ),
      ),
      bot_staff_prepare: McpToolAccess.writes((input) =>
        result(Effect.flatMap(leadCaller(true), (lead) => bots.staff.propose(lead, input))),
      ),
      bot_work_checkpoint: McpToolAccess.writes((input) =>
        result(
          Effect.gen(function* () {
            const { thread, client } = yield* McpInvocationContext;
            if (!thread?.orchestrationSessionId || thread.subagent || client)
              return yield* new TaskError({
                message: "A checkpoint requires an active staff assignment.",
              });
            return yield* bots.staff.checkpoint(
              { ...thread, providerSessionId: thread.orchestrationSessionId },
              input,
            );
          }),
        ),
      ),
      bot_team_prepare: McpToolAccess.writes((input) =>
        result(Effect.flatMap(leadCaller(true), (lead) => bots.teamProposal.prepare(lead, input))),
      ),
      bot_workspace_list: McpToolAccess.readsAsCaller((input) =>
        result(
          Effect.flatMap(leadCaller(false, true), (scope) =>
            bots.workspaces.offers.catalog(scope, input.offset ?? 0),
          ),
        ),
      ),
      bot_workspace_members: McpToolAccess.readsAsCaller((input) =>
        result(
          Effect.flatMap(leadCaller(false), (lead) =>
            bots.workspaces.consultations.members(lead, input.methodId, input.offset ?? 0),
          ),
        ),
      ),
      bot_workspace_consult: McpToolAccess.writes((input) =>
        result(
          Effect.flatMap(leadCaller(true), (lead) =>
            bots.workspaces.consultations.prepare(lead, input),
          ),
        ),
      ),
      bot_workspace_reply: McpToolAccess.readsAsCaller((input) =>
        result(
          Effect.flatMap(leadCaller(false), (lead) =>
            bots.workspaces.consultations.reply(lead, input.offerId),
          ),
        ),
      ),
      bot_mandate_prepare: McpToolAccess.writes((mandate) =>
        result(
          Effect.flatMap(leadCaller(true), (scope) =>
            bots.workspaces.offers.prepare(scope, { mandate }),
          ),
        ),
      ),
      bot_workspace_design: McpToolAccess.writes((design) =>
        result(
          Effect.flatMap(leadCaller(true), (scope) =>
            bots.workspaces.offers.prepare(scope, { design }),
          ),
        ),
      ),
      bot_workspace_prepare: McpToolAccess.writes((input) =>
        result(
          Effect.flatMap(leadCaller(true, true), (scope) =>
            bots.workspaces.offers.prepare(scope, input),
          ),
        ),
      ),
      bot_plan: McpToolAccess.writes((report) =>
        result(
          Effect.gen(function* () {
            const invocation = yield* McpInvocationContext;
            const source = invocation.thread;
            if (!source?.orchestrationSessionId || invocation.client || source.subagent) {
              return yield* new TaskError({
                message: "Only the bot working in this thread can publish its plan.",
              });
            }
            const { bot, thread } = yield* caller(false);
            return yield* threads.publishAgentPlan({
              report,
              author: bot.agent.name,
              threadId: thread.id,
              providerSessionId: source.orchestrationSessionId,
              providerInstanceId: source.providerInstanceId,
            });
          }),
        ),
      ),
      bot_memory: McpToolAccess.readsAsCaller((input) =>
        result(
          Effect.gen(function* () {
            const { bot } = yield* caller(false);
            return yield* bots.memoryPage(bot.agent.id, input.offset ?? 0);
          }),
        ),
      ),
      bot_remember: McpToolAccess.writes((input) =>
        result(
          Effect.gen(function* () {
            const { bot, thread } = yield* caller(true);
            // Task runs read untrusted pages and repositories; the bot's chat decides what stays.
            if (
              Option.isSome(yield* repository.findLatestAgentRunByThreadId({ threadId: thread.id }))
            )
              return yield* new TaskError({
                message:
                  "Background task runs cannot save memories. Put what is worth remembering in the run's result; the bot decides in its chat.",
              });
            return yield* bots.remember(
              {
                agentId: bot.agent.id,
                id: input.id,
                text: input.text,
                projectId: null,
                source: `chat:${thread.id}`,
              },
              "bot",
            );
          }),
        ),
      ),
      bot_forget: McpToolAccess.writes((input) =>
        result(
          Effect.gen(function* () {
            const { bot, thread } = yield* caller(true);
            if (
              Option.isSome(yield* repository.findLatestAgentRunByThreadId({ threadId: thread.id }))
            )
              return yield* new TaskError({
                message:
                  "Background task runs cannot remove memories. Ask the user in the bot's chat.",
              });
            yield* bots.forget(bot.agent.id, input.id, "bot");
            return { forgotten: input.id };
          }),
        ),
      ),
      bot_history_search: McpToolAccess.readsAsCaller((input) =>
        result(
          Effect.gen(function* () {
            const { bot, thread } = yield* caller(false);
            const related = yield* bots.conversationHistory(
              bot,
              thread.id,
              input.query,
              input.index ?? 0,
            );
            const found = yield* threads.searchThread({
              threadId: bot.threadId,
              query: input.query,
              ...(input.index == null ? {} : { index: input.index }),
            });
            return {
              ...found,
              ...(related.length ? { otherConversations: related } : {}),
              ...(found.match === null
                ? {}
                : {
                    page: yield* threads.getTimelinePage(bot.threadId, {
                      itemId: TurnItemId.make(found.match.entryId),
                      view: "messages",
                      limit: 20,
                    }),
                  }),
            };
          }),
        ),
      ),
      bot_assign: McpToolAccess.writes((input) =>
        result(
          Effect.gen(function* () {
            const { bot, thread } = yield* caller(true);
            if (thread.id !== bot.threadId)
              return yield* new TaskError({
                message: "Assign work from the bot's permanent chat.",
              });
            if (broaderRunMode(agentRunModes(bot.agent.config), thread) !== null)
              return yield* new TaskError({
                message: "The task would run in broader modes than this chat.",
              });
            return yield* bots.assign({
              ...input,
              agentId: bot.agent.id,
              sourceThreadId: thread.id,
            });
          }),
        ),
      ),
    };
  }),
);
const memoryTools = new Set(["bot_memory", "bot_remember", "bot_forget"]);

/**
 * A bot whose agent keeps its own memory gets no memory tools, in its chat or its task runs: they
 * are hidden from lists and `tool_search`, and refused when called. Product tools take no local
 * middleware, so the check is global and passes every other tool at once.
 */
const memoryToolShown = (bots: BotService["Service"]) =>
  // Untraced: it runs once per tool on every list request.
  Effect.fnUntraced(function* (target: string) {
    if (!memoryTools.has(target)) return true;
    const scope = yield* Effect.serviceOption(McpInvocationContext);
    const thread = Option.getOrUndefined(scope)?.thread;
    if (thread === undefined) return true;
    return yield* bots.forThread(thread.threadId).pipe(
      Effect.map((bot) => bot?.memoryMode !== "agent"),
      Effect.orElseSucceed(() => true),
    );
  });

const MemoryToolVisibility = Layer.mergeAll(
  McpServer.visibility(
    Effect.map(BotService, (bots) => {
      const shown = memoryToolShown(bots);
      return ({ target }: McpServer.MiddlewareOptions) => shown(target);
    }),
    { global: true },
  ),
  Layer.effectDiscard(
    Effect.flatMap(BotService, (bots) => registerToolSearchFilter(memoryToolShown(bots))),
  ),
  // A switch applies on the bot's next turn: open sessions list their tools again.
  Layer.effectDiscard(
    Effect.gen(function* () {
      const bots = yield* BotService;
      const server = yield* McpServer.McpServer;
      yield* bots.memoryModeChanges.pipe(
        Stream.runForEach(() =>
          server.notifications["notifications/tools/list_changed"]({}).pipe(Effect.ignore),
        ),
        Effect.forkScoped,
      );
    }),
  ),
);

export const BotMcpToolsLive = Layer.merge(
  resultToolkitRegistration(BotToolkit, handlers),
  MemoryToolVisibility,
);
