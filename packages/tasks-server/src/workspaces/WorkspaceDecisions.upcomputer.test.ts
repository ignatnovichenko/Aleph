import { describe, expect, it } from "vite-plus/test";
import { IsoDateTime } from "@t3tools/contracts/baseSchemas";
import {
  TaskAgentId,
  TaskId,
  type WorkspaceMethod,
  type WorkspaceStage,
} from "@t3tools/tasks-contracts/v1";
import { buildDecisionGraph, literalPhrase, type ImpactTask } from "./DecisionGraph.ts";
import {
  activeTime,
  scoreSamples,
  studyMethod,
  sameRestoredPlan,
  stageProfile,
  type StageTrace,
} from "./WorkspaceReplay.ts";

const agent = TaskAgentId.make("analyst");
const other = TaskAgentId.make("reviewer");
const time = IsoDateTime.make("2027-01-01T00:00:00.000Z");
const stage: WorkspaceStage = {
  kind: "stage",
  name: "Pricing",
  agentId: agent,
  instruction: "Тариф 10, сбор 10,50. Ещё 10.",
  review: true,
  templates: [],
  checks: "Verify tax",
  example: "",
  skills: "",
  tools: "",
  stopWhen: "",
};
const method: WorkspaceMethod = {
  id: "price_plan",
  version: 2,
  name: "Price list",
  steps: [stage],
};
const change = { previous: "10", next: "$& 12" };
const task = (id: string, parent: string | null, title: string): ImpactTask => ({
  id: TaskId.make(id),
  parent,
  title,
  description: "",
  output: null,
  state: "To Do",
  assignee: null,
  revision: time,
  trigger: time,
  predecessor: null,
  owner: null,
  caseId: null,
  worker: "Analyst",
  agent: null,
  agentVersion: null,
  run: null,
  environment: null,
  thread: null,
  duty: null,
  dutyVersion: null,
  operation: null,
  effect: null,
  risk: null,
  status: null,
});
describe("Workspace corrections", () => {
  it("uses whole values and literal replacements, including punctuation, dates and dollar signs", () => {
    const r = literalPhrase(change.previous);
    expect("110 10,50 10.1 12/10/27 10.02.2027 id_10 10 000 10 000".match(r)).toBeNull();
    const [target] = buildDecisionGraph(change, [method], [], [], []).targets;
    expect(target?.node.occurrences).toBe(2);
    expect(target?.method?.steps[0]).toMatchObject({
      instruction: "Тариф $& 12, сбор 10,50. Ещё $& 12.",
    });
    expect("235 000 и 000".match(literalPhrase("000"))).toEqual(["000"]);
    expect("10 000 и 10".match(literalPhrase("10"))).toEqual(["10"]);
    expect("Пример".match(literalPhrase(" ")) ?? []).toHaveLength(0);
    expect("Тариф (А+Б)".match(literalPhrase("(А+Б)"))).toEqual(["(А+Б)"]);
  });
  it("does not wipe an optional field when the new text is too long", () => {
    const expanded = {
      ...method,
      steps: [{ ...stage, instruction: "policy", example: "10 ".repeat(80).trim() }],
    };
    const [item] = buildDecisionGraph(
      { ...change, next: "a".repeat(900) },
      [expanded],
      [],
      [],
      [],
    ).targets;
    expect(item?.node.options).toEqual(["review"]);
    expect(item?.method).toBeUndefined();
  });
  it("follows a directed cycle once and never treats shared staff as a dependency", () => {
    const a = task("first", "third", "Тариф 10");
    const b = { ...task("second", "first", "Summary"), effect: "confirmed", operation: "Sent" };
    const c = task("third", "second", "Checklist");
    const alone = task("fourth", null, "Unrelated");
    const graph = buildDecisionGraph(change, [], [], [a, b, c, alone], []);
    expect(graph.targets.map((t) => t.node.id)).toEqual(["first", "second", "third"]);
    expect(graph.targets[1]?.node).toMatchObject({
      state: "sent",
      options: ["review"],
      parent: "task/first",
    });
    const changed = buildDecisionGraph(
      change,
      [],
      [],
      [{ ...a, trigger: IsoDateTime.make("2027-01-01T01:00:00.000Z") }, b, c, alone],
      [],
    );
    expect(graph.targets[1]?.node.proof).not.toBe(changed.targets[1]?.node.proof);
  });
});

const trace = (id: string, old = false): StageTrace => ({
  id,
  revision: 1,
  version: old ? 1 : 2,
  name: id,
  position: 0,
  profile: stageProfile(stage),
  receives: false,
  agent: old ? other : agent,
  updated: time,
  score: {
    total: 1,
    finished: 1,
    first: 1,
    changes: 0,
    reviews: 1,
    failures: 0,
    tokens: 100,
    wait: old ? 0 : 60000,
    execution: 5000,
    elapsed: old ? 5000 : 65000,
  },
});
describe("Comparing historical steps", () => {
  it("uses restored cases only when the complete expanded method including child versions matches", () => {
    const child = { id: "child_id", name: "Tax", version: 1 };
    const origin = { id: method.id, name: method.name, version: method.version };
    const previous = { ...origin, version: 1 };
    const steps = [{ ...stage, path: [origin, child] }];
    const old = { ...stage, path: [previous, child] };
    const matches = (s: typeof old) =>
      sameRestoredPlan(method, steps, { method: previous, stages: [s] });
    expect(matches(old)).toBe(true);
    expect(matches({ ...old, agentId: other })).toBe(false);
    expect(matches({ ...old, checks: "new check" })).toBe(false);
    expect(matches({ ...old, path: [previous, { ...child, version: 2 }] })).toBe(false);
    const cases = [
      { id: "old", method: previous, stages: [{ path: [previous], receivePrevious: false }] },
    ];
    const samples = [{ ...trace("old"), version: 1 }];
    const take = (ids: Set<string>) =>
      studyMethod(method, samples, new Map([[agent, time]]), cases, ids)[0]!.current;
    expect(take(new Set())).toHaveLength(0);
    expect(take(new Set(["old"]))[0]?.version).toBe(1);
  });
  it("charges overlapping agents once, excludes approval gaps and refuses partial measurements", () => {
    const t = (n: number) => "2027-01-01T00:00:00." + String(n).padStart(3, "0") + "Z";
    expect(
      activeTime([
        { started: t(0), ended: t(100) },
        { started: t(25), ended: t(80) },
        { started: t(80), ended: t(125) },
        { started: t(980), ended: t(990) },
      ]),
    ).toBe(135);
    expect(activeTime([{ started: time, ended: null }])).toBeNull();
    const b = trace("b");
    expect(
      scoreSamples([trace("a"), { ...b, score: { ...b.score, tokens: null } }]).tokens,
    ).toBeNull();
  });
  it("does not recommend a new agent when only review lag or input access changed", () => {
    const cases = ["a", "b"].map((id) => ({
      id,
      method: { id: method.id, version: 2 },
      stages: [{ path: [{ id: method.id }], receivePrevious: false }],
    }));
    const list = [trace("a"), trace("b"), trace("c", true), trace("d", true)];
    const versions = new Map([
      [agent, time],
      [other, time],
    ]);
    const get = (items: StageTrace[]) => studyMethod(method, items, versions, cases)[0]!.step;
    expect(get(list).suggestion).toBe("wait");
    const faster = list.map((t) =>
      t.agent === other ? { ...t, score: { ...t.score, execution: 1500 } } : t,
    );
    expect(get(faster).candidate).toBe(other);
    expect(
      get(faster.map((t) => ({ ...t, receives: t.agent === other }))).candidate,
    ).toBeUndefined();
    versions.set(other, IsoDateTime.make("2027-01-02T00:00:00.000Z"));
    expect(get(faster).candidate).toBeUndefined();
  });
});
