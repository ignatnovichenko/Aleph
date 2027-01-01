// A portable layout is a closed vocabulary of views. It cannot carry
// case data, project IDs, free text, URLs, markup, permissions or code.
export const panels = [
  "activity",
  "stages",
  "cases",
  "decisions",
  "agents",
  "documents",
  "usage",
  "desktops",
  "sheet",
  "quality",
] as const;
export type Panel = (typeof panels)[number];
export const slices = ["all", "active", "review", "done"] as const;
export type Filter = (typeof slices)[number];
export type Layout = { panels: Panel[]; filter: Filter; columns: 1 | 2 };
export const initialLayout = (): Layout => ({
  panels: ["activity", "decisions", "stages", "agents"],
  filter: "all",
  columns: 2,
});
const format = "aleph.view/1";
export function decodeLayout(input: unknown): Layout | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const fields = input as Record<string, unknown>;
  if (Object.keys(fields).some((k) => !["panels", "filter", "columns"].includes(k))) return null;
  const parts = fields.panels;
  if (
    !Array.isArray(parts) ||
    !parts.length ||
    parts.length > panels.length ||
    new Set(parts).size !== parts.length ||
    !parts.every((p) => panels.includes(p)) ||
    !slices.includes(fields.filter as Filter) ||
    (fields.columns !== 1 && fields.columns !== 2)
  )
    return null;
  return { panels: parts.slice(), filter: fields.filter as Filter, columns: fields.columns };
}
export function readLayout(text: string | null) {
  if (!text || text.length > 2048) return null;
  try {
    const data = JSON.parse(text);
    if (
      !data ||
      typeof data !== "object" ||
      data.format !== format ||
      Object.keys(data).length !== 2
    )
      return null;
    return decodeLayout(data.view);
  } catch {
    return null;
  }
}
export function serializeLayout(layout: Layout) {
  const view = decodeLayout(layout);
  if (!view) throw Error();
  return JSON.stringify({ format, view }, null, 2);
}
const patterns: Record<Panel, RegExp> = {
  activity: /динамик|активност|график|тренд|последн.{0,8}дн|за неделю|activity|chart|trend|week/i,
  stages: /этап|шаг|маршрут|процесс|воронк|ступен|фаз|flow|steps?|stage|pipeline/i,
  cases: /список|дела|дело|делу|задач|кейс|case|tasks?|list/i,
  decisions:
    /решени|входящ|проверк|согласован|подтвержден|ожида|вопрос|approv|decision|inbox|waiting|review/i,
  agents: /агент|команд|исполнител|сотрудник|нагрузк|люд(и|ей)|agent|team|people|owners/i,
  documents:
    /документ|файл|артефакт|материал|источник|вложен|file|document|material|source|artifact/i,
  usage: /затрат|расход|бюджет|токен|стоимост|деньг|потреблен|usage|spend|cost|tokens?|budget/i,
  desktops: /рабочи[йех].{0,6}стол|экра[н]|столы|desktop|screen|monitor/i,
  sheet:
    /данны.{0,8}из|выручк|продаж|по категори|сумм[ауые]|таблиц|сводн|сводк.{0,8}(?:из|по) данн|table|csv|tsv|excel|sheet|revenue|sales|by categor/i,
  quality:
    /качеств|возврат|ошибк|сроки|врем[яе]|скорост|правк|quality|return|error|speed|timing|duration/i,
};
export function arrange(view: Layout, from: Panel, to: Panel): Layout {
  const order = view.panels.slice();
  const a = order.indexOf(from),
    b = order.indexOf(to);
  if (a < 0 || b < 0 || a === b) return view;
  order.splice(a, 1);
  order.splice(b, 0, from);
  return { ...view, panels: order };
}
export function interpret(view: Layout, raw: string): Layout | null {
  const text = raw.toLowerCase().replaceAll("ё", "е").trim();
  if (!text) return null;
  if (/^(сбро[сш].*|верни исходный вид|reset|default)$/.test(text)) return initialLayout();
  let hits = panels
    .flatMap((p) => {
      const i = text.search(patterns[p]);
      return i < 0 ? [] : [{ p, i }];
    })
    .sort((a, b) => a.i - b.i);
  if (
    hits.some((h) => ["usage", "quality", "sheet"].includes(h.p)) &&
    !/активност|динамик[ауи]|тренд|activity|trend/.test(text)
  )
    hits = hits.filter((h) => h.p !== "activity");
  const columns =
    /(?:в |по |^)(?:од(?:ну|ин|на)|1)\s*(?:колон|столб)|one column|single column|вертикально/.test(
      text,
    )
      ? 1
      : /дв[аеух].{0,6}(?:колон|столб)|2\s*(?:колон|столб)|two columns?|side by side|рядом/.test(
            text,
          )
        ? 2
        : null;
  const filter: Filter | null =
    /только.{0,15}(?:актив|в работе|текущ)|active only|only active/.test(text)
      ? "active"
      : /только.{0,18}(?:на проверк|ждут|решени|согласован)|review only|only pending/.test(text)
        ? "review"
        : /только.{0,10}(?:заверш|готов|закрыт)|completed only|only done/.test(text)
          ? "done"
          : /все (?:дела|статусы)|без фильтр|all cases|clear filter/.test(text)
            ? "all"
            : null;
  if (!columns && !filter && !hits.length) return null;
  if (
    hits.some((h) => h.p === "cases") &&
    !/сводн|сводк|из таблиц|csv|tsv|excel|sheet|сумм|продаж|выручк/.test(text)
  )
    hits = hits.filter((h) => h.p !== "sheet");
  if (filter && !/входящ|inbox/.test(text)) hits = hits.filter((h) => h.p !== "decisions");
  const next = { ...view, columns: columns ?? view.columns, filter: filter ?? view.filter };
  if (!hits.length) return next;
  const remove = /убер|скро|скры|удал|без (?!фильтр)|remove|hide|without/;
  const additive =
    /добав|еще|плюс|покажи еще|add |also |include|оставь как|первым|сначала|вверх|top |first/.test(
      text,
    );
  const first = /перв|сначала|вверх|top |first|слева/.test(text);
  const append = /последн(?:им|ей)(?:\s|$)|вниз|внизу|справа|last (?![0-9])|bottom/.test(text);
  if (
    hits.length === 1 &&
    filter &&
    !additive &&
    !remove.test(text) &&
    ["decisions", "cases"].includes(hits[0]!.p)
  )
    return next;
  const omitted = new Set<Panel>(),
    include: Panel[] = [];
  let exclude = false,
    prior = 0;
  for (const { p, i } of hits) {
    const before = text.slice(prior, i);
    if (remove.test(before)) exclude = true;
    else if (/добав|покаж|остав|верни|add|show|keep/.test(before)) exclude = false;
    if (exclude) omitted.add(p);
    else include.push(p);
    prior = i;
  }
  const preserve = additive || omitted.size > 0 || first || append;
  const rest = preserve ? view.panels.filter((p) => !omitted.has(p) && !include.includes(p)) : [];
  return decodeLayout({
    ...next,
    panels: first || !preserve ? [...include, ...rest] : [...rest, ...include],
  });
}
export function amountInHundredths(value: string) {
  const number = value.trim().replace(/[\u00a0\u202f]/g, " ");
  if (!/^[+-]?(?:\d{1,12}|\d{1,3}(?: \d{3}){1,3})(?:[,.]\d{1,2})?$/.test(number)) return null;
  const [integer, fraction = ""] = number.replaceAll(" ", "").split(/[,.]/);
  if (!integer) return null;
  const result = Math.abs(Number(integer)) * 100 + Number(fraction.padEnd(2, "0"));
  return integer.startsWith("-") ? -result : result;
}
export function aggregate(input: readonly (readonly string[])[], group: number, sum: number) {
  const result = new Map<string, { value: number; rows: number[] }>();
  const omitted: number[] = [];
  let total = 0;
  for (const [index, row] of input.entries()) {
    const key = row[group]?.trim(),
      amount = amountInHundredths(row[sum] ?? "");
    if (!key || amount === null) {
      omitted.push(index);
      continue;
    }
    const point = result.get(key) ?? { value: 0, rows: [] };
    if (!Number.isSafeInteger(point.value + amount) || !Number.isSafeInteger(total + amount))
      return null;
    point.rows.push(index);
    point.value += amount;
    total += amount;
    result.set(key, point);
  }
  return {
    total,
    missing: omitted.length,
    omitted,
    groups: [...result.entries()].sort((a, b) => Math.abs(b[1].value) - Math.abs(a[1].value)),
  };
}
