import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import {
  BOTS_RPC_METHODS as M,
  BOTS_RPC_NAMESPACE,
  BotsRpcGroup,
  TaskError,
} from "@t3tools/tasks-contracts/v1";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import {
  defineNamespacedRpcContribution,
  forkParked,
  registerThreadProjectMoveGate,
  registerTurnContextResolver,
} from "../../../../apps/server/src/extensionApi.ts";
import { retryOperational } from "../retryOperational.ts";
import { BotMentions, withMentionNote } from "./BotMentions.ts";
import { BotService } from "./BotService.ts";

export const BotContextLive = Layer.effectDiscard(
  Effect.gen(function* () {
    const bots = yield* BotService;
    const mentions = yield* BotMentions;
    yield* forkParked(retryOperational(bots.followTeamRuns, { operation: "aleph-team-runs" }));
    yield* forkParked(retryOperational(bots.workspaces.follow, { operation: "aleph-workspaces" }));
    yield* registerTurnContextResolver((input) =>
      input.threadId.startsWith("aleph-swarm:")
        ? bots.swarm.assignment(input)
        : Effect.zipWith(bots.context(input), mentions.note(input), withMentionNote),
    );
    yield* forkParked(retryOperational(bots.swarm.follow, { operation: "aleph-swarm" }));
    yield* registerThreadProjectMoveGate(bots.projectMoveRefusal);
    yield* forkParked(
      bots.recover.pipe(
        Effect.catch((cause) => Effect.logError("Bot chat recovery failed", { cause })),
        Effect.andThen(retryOperational(bots.followChats, { operation: "bot-chats" })),
      ),
    );
    // A reply's command id names the mention and run, so both posting one records it once.
    yield* forkParked(retryOperational(mentions.relay, { operation: "bot-mention-replies" }));
    yield* forkParked(
      mentions.recover.pipe(
        Effect.catch((cause) => Effect.logError("Bot mention recovery failed", { cause })),
      ),
    );
  }),
);

export const BOTS_RPC_CONTRIBUTION = defineNamespacedRpcContribution({
  id: "bots-rpc-v1",
  ownerId: "upcomputer.tasks",
  version: 1,
  namespace: BOTS_RPC_NAMESPACE,
  group: BotsRpcGroup,
  requiredScopes: {
    [M.list]: AuthOrchestrationReadScope,
    [M.memory]: AuthOrchestrationReadScope,
    [M.save]: AuthOrchestrationOperateScope,
    [M.remove]: AuthOrchestrationOperateScope,
    [M.setArchived]: AuthOrchestrationOperateScope,
    [M.directions]: AuthOrchestrationReadScope,
    [M.preferences]: AuthOrchestrationReadScope,
    [M.telegram]: AuthOrchestrationOperateScope,
    [M.setPreferences]: AuthOrchestrationOperateScope,
    [M.changeDirection]: AuthOrchestrationOperateScope,
    [M.teamDecisions]: AuthOrchestrationReadScope,
    [M.answerTeam]: AuthOrchestrationOperateScope,
    [M.refreshDirection]: AuthOrchestrationOperateScope,
    [M.changeTeamQueue]: AuthOrchestrationOperateScope,
    [M.raiseTeamBudget]: AuthOrchestrationOperateScope,
    [M.reviewResult]: AuthOrchestrationOperateScope,
    [M.staff]: AuthOrchestrationOperateScope,
    [M.workControl]: AuthOrchestrationOperateScope,
    [M.workspaceLab]: AuthOrchestrationOperateScope,
    [M.decisionImpact]: AuthOrchestrationOperateScope,
    [M.changeStaff]: AuthOrchestrationOperateScope,
    [M.teamPermits]: AuthOrchestrationReadScope,
    [M.grantTeam]: AuthOrchestrationOperateScope,
    [M.revokeTeam]: AuthOrchestrationOperateScope,
    [M.dispatchTeam]: AuthOrchestrationOperateScope,
    [M.startDirection]: AuthOrchestrationOperateScope,
    [M.workspaces]: AuthOrchestrationReadScope,
    [M.workspaceCase]: AuthOrchestrationReadScope,
    [M.draftFromChat]: AuthOrchestrationOperateScope,
    [M.saveWorkspace]: AuthOrchestrationOperateScope,
    [M.startWorkspace]: AuthOrchestrationOperateScope,
    [M.decideWorkspace]: AuthOrchestrationOperateScope,
    [M.workspaceCheck]: AuthOrchestrationOperateScope,
    [M.workspaceOffer]: AuthOrchestrationOperateScope,
    [M.workspaceAccess]: AuthOrchestrationOperateScope,
    [M.workspaceChat]: AuthOrchestrationOperateScope,
    [M.workspaceBatch]: AuthOrchestrationOperateScope,
    [M.workspaceResults]: AuthOrchestrationOperateScope,
    [M.standingWorkspace]: AuthOrchestrationOperateScope,
    [M.setLead]: AuthOrchestrationOperateScope,
    [M.conversationOrigin]: AuthOrchestrationReadScope,
    [M.swarmPreferences]: AuthOrchestrationReadScope,
    [M.saveSwarm]: AuthOrchestrationOperateScope,
    [M.askSwarm]: AuthOrchestrationOperateScope,
    [M.swarmResult]: AuthOrchestrationReadScope,
    [M.stopSwarm]: AuthOrchestrationOperateScope,
    [M.openConversation]: AuthOrchestrationOperateScope,
    [M.setOrder]: AuthOrchestrationOperateScope,
    [M.remember]: AuthOrchestrationOperateScope,
    [M.forget]: AuthOrchestrationOperateScope,
    [M.proposals]: AuthOrchestrationReadScope,
    [M.acceptProposal]: AuthOrchestrationOperateScope,
    [M.rejectProposal]: AuthOrchestrationOperateScope,
    [M.assign]: AuthOrchestrationOperateScope,
    [M.extract]: AuthOrchestrationOperateScope,
    [M.mention]: AuthOrchestrationOperateScope,
  },
  handlers: ({ currentSessionId }) =>
    BotsRpcGroup.toLayer(
      BotsRpcGroup.of({
        [M.list]: () => Effect.flatMap(BotService, (bots) => bots.list),
        [M.save]: (input) => Effect.flatMap(BotService, (bots) => bots.save(input)),
        [M.remove]: (input) => Effect.flatMap(BotService, (bots) => bots.remove(input.agentId)),
        [M.setArchived]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.setArchived(input.agentId, input.archived)),
        [M.directions]: (input) => Effect.flatMap(BotService, (bots) => bots.listDirections(input)),
        [M.preferences]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.preferences.get(input)),
        [M.telegram]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.telegram(currentSessionId, input)),
        [M.setPreferences]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.preferences.save(input)),
        [M.changeDirection]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.changeDirection(input)),
        [M.teamDecisions]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.teamDecisions.list(input)),
        [M.answerTeam]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.teamDecisions.answer(input)),
        [M.refreshDirection]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.refreshDirection(input)),
        [M.changeTeamQueue]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.changeTeamQueue(input)),
        [M.raiseTeamBudget]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.raiseTeamBudget(input)),
        [M.reviewResult]: (input) => Effect.flatMap(BotService, (bots) => bots.reviewResult(input)),
        [M.staff]: (input) => Effect.flatMap(BotService, (bots) => bots.staff.list(input)),
        [M.workControl]: (input) => Effect.flatMap(BotService, (bots) => bots.staff.control(input)),
        [M.workspaceLab]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.workspaces.lab(input)),
        [M.decisionImpact]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.workspaces.impact(input, currentSessionId)),
        [M.changeStaff]: (input) => Effect.flatMap(BotService, (bots) => bots.staff.change(input)),
        [M.teamPermits]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.teamPermits.list(input)),
        [M.grantTeam]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.teamPermits.grant(input)),
        [M.revokeTeam]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.teamPermits.revoke(input)),
        [M.dispatchTeam]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.teamPermits.dispatch(input)),
        [M.startDirection]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.startDirection(input)),
        [M.workspaces]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.workspaces.list(input)),
        [M.workspaceCase]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.workspaces.lookup(input)),
        [M.draftFromChat]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.draftFromChat(input)),
        [M.saveWorkspace]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.workspaces.save(input)),
        [M.startWorkspace]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.workspaces.start(input)),
        [M.decideWorkspace]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.workspaces.decide(input)),
        [M.workspaceCheck]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.workspaces.check(input)),
        [M.workspaceOffer]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.workspaces.offers.handle(input)),
        [M.workspaceAccess]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.workspaces.access.handle(input)),
        [M.workspaceChat]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.workspaces.chat.handle(input)),
        [M.workspaceBatch]: (input) =>
          Effect.flatMap(BotService, (bots) =>
            bots.workspaces.batch.handle(input, currentSessionId),
          ),
        [M.workspaceResults]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.workspaces.results(input, currentSessionId)),
        [M.standingWorkspace]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.workspaces.standing.handle(input)),
        [M.setLead]: (input) => Effect.flatMap(BotService, (bots) => bots.setLead(input)),
        [M.conversationOrigin]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.conversationOrigin(input.threadId)),
        [M.swarmPreferences]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.swarm.preferences(input)),
        [M.saveSwarm]: (input) => Effect.flatMap(BotService, (bots) => bots.swarm.save(input)),
        [M.askSwarm]: (input) => Effect.flatMap(BotService, (bots) => bots.swarm.ask(input)),
        [M.swarmResult]: (input) => Effect.flatMap(BotService, (bots) => bots.swarm.result(input)),
        [M.stopSwarm]: (input) => Effect.flatMap(BotService, (bots) => bots.swarm.stop(input)),
        [M.openConversation]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.openConversation(input)),
        [M.setOrder]: (input) => Effect.flatMap(BotService, (bots) => bots.setOrder(input)),
        [M.memory]: (input) => Effect.flatMap(BotService, (bots) => bots.memory(input.agentId)),
        [M.remember]: (input) =>
          Effect.flatMap(BotService, (bots) =>
            bots.remember(input, "user").pipe(
              Effect.filterOrFail(
                (entry) => entry !== null,
                () => new TaskError({ message: "This entry was deleted. Create a new memory." }),
              ),
            ),
          ),
        [M.forget]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.forget(input.agentId, input.id, "user")),
        [M.proposals]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.proposals(input.agentId)),
        [M.acceptProposal]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.acceptProposal(input.agentId, input.id)),
        [M.rejectProposal]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.rejectProposal(input.agentId, input.id)),
        [M.assign]: (input) => Effect.flatMap(BotService, (bots) => bots.assign(input)),
        [M.extract]: (input) =>
          Effect.flatMap(BotService, (bots) => bots.extract(input.agentId, input.requestId)),
        [M.mention]: (input) => Effect.flatMap(BotMentions, (mentions) => mentions.mention(input)),
      }),
    ),
});
