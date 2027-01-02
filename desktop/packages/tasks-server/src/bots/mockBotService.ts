import type * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import { BotService } from "./BotService.ts";

type Service = Context.Service.Shape<typeof BotService>;

// Layer.mock stubs individual effects. Keep nested operations just as strict.
function unconfigured<A extends object>(group: string): A {
  return new Proxy({} as A, {
    get(_target, prop): never {
      throw new Error(`Unexpected BotService call: ${group}.${String(prop)}`);
    },
  });
}

export function mockBotService(overrides: Partial<Service> = {}) {
  return Layer.mock(BotService)({
    teamDecisions: unconfigured<Service["teamDecisions"]>("teamDecisions"),
    swarm: unconfigured<Service["swarm"]>("swarm"),
    staff: unconfigured<Service["staff"]>("staff"),
    teamPermits: unconfigured<Service["teamPermits"]>("teamPermits"),
    teamProposal: unconfigured<Service["teamProposal"]>("teamProposal"),
    workspaces: unconfigured<Service["workspaces"]>("workspaces"),
    preferences: unconfigured<Service["preferences"]>("preferences"),
    ...overrides,
  });
}
