import type { PoolMessage } from "@t3tools/contracts/ipc";
import { describe, expect, it } from "vite-plus/test";
import { combine, refreshHistory } from "./poolTimeline";

const page = (start: number): PoolMessage[] =>
  Array.from({ length: 32 }, (_, i) => ({ id: String(start + i), text: "message", role: "user" }));

describe("A paged Codex conversation", () => {
  const initial = {
    older: page(1),
    latest: { messages: page(33), more: "middle" },
    before: undefined,
  };
  it("keeps the message pushed off a full page by a concurrent reply", () => {
    const next = refreshHistory(initial, { messages: page(34), more: "new-middle" });
    const all = combine(next.older, next.latest.messages ?? []);
    expect(all.map((m) => m.id)).toEqual(Array.from({ length: 65 }, (_, i) => String(i + 1)));
    expect(next.before).toBeUndefined();
  });
  it("requests a contiguous page after a gap", () => {
    const next = refreshHistory(initial, { messages: page(98), more: "new-middle" });
    expect(next.older).toEqual([]);
    expect(next.before).toBe("new-middle");
  });
});
