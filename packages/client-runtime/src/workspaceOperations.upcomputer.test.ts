import { expect, it } from "vite-plus/test";
import {
  exactSelection,
  prepareBatchRows,
  readBatchGrid,
  reviewPassages,
} from "./workspaceOperations.ts";

it("keeps quoted rows intact and selects only the two reviewed columns", () => {
  const text = '\ufeffName;Private;Terms\r\n"Order; one";omit;"One, two\nthree"\r\nTwo;omit;Other';
  const value = prepareBatchRows(readBatchGrid(text, "csv"), true, 0, 2, "Agreed");
  expect(value.rows).toEqual([
    { name: "Order; one", instructions: "Agreed\n\nOne, two\nthree" },
    { name: "Two", instructions: "Agreed\n\nOther" },
  ]);
  expect(readBatchGrid('A,B\n"unfinished', "csv").error).toBeTruthy();
  expect(
    prepareBatchRows(readBatchGrid("Order\n".repeat(501), "lines"), false, 0, 1, "").tooLarge,
  ).toBe(true);
});

it("keeps offsets for repeated sentences and textarea line endings", () => {
  const text = "  Count 10.25. Count 10.25.\r\n🎯 50.";
  const claims = reviewPassages(text);
  expect(claims.map((c) => c.text)).toEqual(["Count 10.25.", "Count 10.25.", "🎯 50."]);
  for (const item of claims)
    expect(text.slice(item.start, item.start + item.text.length)).toBe(item.text);
  const from = text.replace("\r\n", "\n").indexOf("🎯");
  expect(exactSelection(text, from, from + 2)).toEqual({ start: text.indexOf("🎯"), text: "🎯" });
});
