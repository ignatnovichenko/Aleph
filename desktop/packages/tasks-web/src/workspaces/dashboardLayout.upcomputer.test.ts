import { expect, it } from "vite-plus/test";
import {
  aggregate,
  amountInHundredths,
  arrange,
  initialLayout,
  interpret,
  readLayout,
  serializeLayout,
} from "./dashboardLayout.ts";

it("treats a chart from a spreadsheet as one panel and keeps the remaining order on edits", () => {
  const result = interpret(
    initialLayout(),
    "Покажи этапы, агентов, файлы и сводку из таблицы в две колонки",
  );
  expect(result).toEqual({
    panels: ["stages", "agents", "documents", "sheet"],
    filter: "all",
    columns: 2,
  });
  const revised = interpret(result!, "Убери агентов и добавь расходы в одну колонку")!;
  expect(revised.panels).toEqual(["stages", "documents", "sheet", "usage"]);
  expect(revised.columns).toBe(1);
  const moved = arrange(revised, "usage", "stages");
  expect(interpret(moved, "Оставь только дела на проверке")).toEqual({
    ...moved,
    filter: "review",
  });
  expect(interpret(moved, "Two columns, active only")).toEqual({
    ...moved,
    columns: 2,
    filter: "active",
  });
  expect(interpret(moved, "Publish everything")).toBeNull();
});

it("imports a layout without any row, case, address or executable data", () => {
  const view = initialLayout(),
    plain = serializeLayout(view);
  expect(readLayout(plain)).toEqual(view);
  for (const extra of [
    { rows: [1] },
    { project: "other" },
    { url: "file://path" },
    { columns: 3 },
    { panels: ["activity", "activity"] },
    { panels: ["unknown"] },
    { filter: "open" },
  ]) {
    expect(
      readLayout(JSON.stringify({ format: "aleph.view/1", view: { ...view, ...extra } })),
    ).toBeNull();
  }
  expect(readLayout(plain.repeat(100))).toBeNull();
});

it("keeps the original source row indices, sums in cents and refuses ambiguous values and overflow", () => {
  const r = aggregate(
    [
      ["Север", "1 800,25"],
      ["Юг", "560.80"],
      ["Север", "960,55"],
      ["Центр", "1\u00a0320,00"],
      ["Север", "n/a"],
      ["Юг", "-0,05"],
    ],
    0,
    1,
  );
  expect(r?.total).toBe(464155);
  expect(r?.groups[0]).toEqual(["Север", { value: 276080, rows: [0, 2] }]);
  expect(r?.missing).toBe(1);
  expect(r?.omitted).toEqual([4]);
  for (const x of ["=1+1", "1,240", "1e4", "7 0", "10%", "1.2.3"])
    expect(amountInHundredths(x)).toBeNull();
  expect(
    aggregate(
      Array.from({ length: 100 }, () => ["A", "999999999999.99"]),
      0,
      1,
    ),
  ).toBeNull();
});
