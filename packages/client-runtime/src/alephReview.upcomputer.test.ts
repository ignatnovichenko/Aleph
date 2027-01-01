import { describe, expect, it } from "vite-plus/test";
import {
  appendFrame,
  actionStops,
  actionNeighbours,
  frameAt,
  historyMs,
} from "./desktopTimeline.ts";
import { readDeferrals, isAsleep } from "./requestDeferral.ts";
import { compileRoutine, repeatedFields } from "./desktopRoutines.ts";
import { compareDrafts, reviewOrder } from "./draftReview.ts";

describe("Owner review", () => {
  it("brings an unchanged request back on deadline, added dependents, permission escalation or a finished task", () => {
    const now = Date.parse("2027-01-01T10:00:00Z");
    const state = { key: "case", revision: "r1", until: now + 3600000, event: "task", waiting: 2 };
    const request = { revision: "r1", urgent: false, waiting: 2 };
    const queue = new Set(["task"]);
    expect(isAsleep(state, request, queue, now)).toBe(true);
    expect(isAsleep(state, request, new Set(), now)).toBe(false);
    expect(isAsleep(state, request, queue, state.until)).toBe(false);
    expect(isAsleep(state, { ...request, deadline: "2027-01-01T10:15:00Z" }, queue, now)).toBe(
      false,
    );
    for (const changed of [{ waiting: 3 }, { urgent: true }, { revision: "r2" }])
      expect(isAsleep(state, { ...request, ...changed }, queue, now)).toBe(false);
    expect(readDeferrals("[")).toEqual([]);
  });
  it("navigates two actions on the same captured frame and cannot return an evicted one", () => {
    const frames = [
      { at: 0, events: [{ seq: 1 }], image: "one" },
      { at: 2, events: [{ seq: 2 }, { seq: 3 }], image: "one" },
    ];
    const current = appendFrame(frames, { at: historyMs + 1, events: [{ seq: 4 }], image: "two" });
    const stops = actionStops(current);
    expect(stops.map((s) => s.event.seq)).toEqual([2, 3, 4]);
    expect(actionNeighbours(stops, 2, 2).next?.event.seq).toBe(3);
    expect(actionNeighbours(stops, 2, 3).previous?.event.seq).toBe(2);
    expect(actionNeighbours(stops, null).previous?.event.seq).toBe(4);
    expect(frameAt(current, 1)?.at).toBe(2);
    expect(appendFrame(current, frames[0]!)).toBe(current);
  });
  it("does not stitch unrelated fields across an inaccessible control, app switch or two overlapping partial patterns", () => {
    const a = { app: "editor", signature: "aaa" },
      b = { app: "editor", signature: "bbb" };
    const other = { app: "web", signature: "ccc" };
    const trace = [a, b, a, b, null, other, a, null, b];
    const pattern = repeatedFields(trace).find((p) => p.fields.length === 2);
    expect(pattern?.fields).toEqual([a, b]);
    expect(pattern?.count).toBe(2);
    expect(compileRoutine(pattern!.fields).steps.map((s) => s.parameter)).toEqual([
      "value1",
      "value2",
    ]);
    expect(
      repeatedFields([a, null, b, null, a, null, b, null, a, other, a, other]).every(
        (p) => p.fields.length === 1,
      ),
    ).toBe(true);
  });
  it("keeps the author mapping stable across an incoming update and never loses either draft in the diff", () => {
    const rows = [{ taskId: "a" }, { taskId: "b" }, { taskId: "c" }];
    expect(reviewOrder(rows, "reviewer")).toEqual(reviewOrder(rows.toReversed(), "reviewer"));
    const left = "Цена 200,50 ₽.\r\nДата 10.02.2027",
      right = "Цена 200,05 ₽.\nДата 11.02.2027";
    const diff = compareDrafts(left, right);
    expect(diff.left.map((s) => s.value).join("")).toBe(left);
    expect(diff.right.map((s) => s.value).join("")).toBe(right);
    expect(diff.changes).toBeGreaterThan(1);
    expect(compareDrafts("a ".repeat(60000), "b ".repeat(60000)).grouped).toBe(true);
  });
});
