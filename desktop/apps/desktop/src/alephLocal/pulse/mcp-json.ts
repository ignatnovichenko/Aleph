// Adapted from Pulse packages/bridge/src/mcp-json.ts at a7fd233.
// Copyright (c) 2026 TheDudeCommits. MIT, see third-party-licenses/aleph/Pulse.txt.
import { isJson, type Json } from "./parser.ts";
import { isRight, splice, TextError, valueAt } from "./mcp-text.ts";

interface Member {
  name: string;
  start: number;
  value: number;
  end: number;
}

const BLANK = /[ \t\r\n]/;
const skip = (text: string, at: number) => {
  while (BLANK.test(text[at] ?? "")) at += 1;
  return at;
};
const endOfString = (text: string, at: number) => {
  for (at += 1; text[at] !== '"'; at += 1) if (text[at] === "\\") at += 1;
  return at + 1;
};

/** Where the value that begins here ends. The text is known to be right by now. */
function endOf(text: string, at: number): number {
  if (text[at] === '"') return endOfString(text, at);
  if (text[at] !== "{" && text[at] !== "[") {
    while (at < text.length && !/[\s,\]}]/.test(text[at]!)) at += 1;
    return at;
  }
  for (let depth = 0; ;) {
    const mark = text[at]!;
    if (mark === '"') {
      at = endOfString(text, at);
      continue;
    }
    if (mark === "{" || mark === "[") depth += 1;
    else if (mark === "}" || mark === "]") depth -= 1;
    at += 1;
    if (!depth) return at;
  }
}

/** What is in the object that begins here. */
function membersOf(text: string, open: number): { members: Member[]; close: number } {
  const members: Member[] = [];
  let at = skip(text, open + 1);
  while (text[at] !== "}") {
    const start = at;
    at = endOfString(text, at);
    const name = JSON.parse(text.slice(start, at)) as string;
    const value = skip(text, skip(text, at) + 1);
    const end = endOf(text, value);
    members.push({ name, start, value, end });
    at = skip(text, end);
    if (text[at] === ",") at = skip(text, at + 1);
  }
  return { members, close: at };
}

const bare = (text: string) => text.replace(/^\uFEFF/, "");

/** An empty file counts as an empty object. */
export function readJson(text: string): Json {
  if (!bare(text).trim()) return {};
  let data: unknown;
  // Its own message would have a piece of the file in it.
  try {
    data = JSON.parse(bare(text));
  } catch {
    throw TextError.fromMessage("It isn’t valid JSON right now.");
  }
  if (!isJson(data)) throw TextError.fromMessage("It isn’t a JSON object.");
  return data;
}

/** The white space that a line begins with. Nothing when there is something else in front. */
const indentAt = (text: string, at: number) =>
  /(?:^|\n)([ \t]*)$/.exec(text.slice(Math.max(0, at - 200), at))?.[1];

/** Puts a value in, in the way the file is written, or takes it out. */
export function changeJson(source: string, path: string[], value: unknown): string {
  const before = readJson(source);
  if (value === undefined && valueAt(before, path) === undefined) return source;
  const text = bare(source).trim() ? source : "{}\n";
  const line = text.includes("\r\n") ? "\r\n" : "\n";
  let open = text.indexOf("{");
  const first = membersOf(text, open).members[0];
  const unit = (first && indentAt(text, first.start)) || "  ";
  const oneLine = first ? !text.slice(0, first.start).includes("\n") : false;
  const write = (data: unknown, indent: string) =>
    oneLine
      ? JSON.stringify(data)
      : JSON.stringify(data, null, unit).replaceAll("\n", line + indent);
  let result: string | undefined;
  for (let depth = 0; result === undefined; depth += 1) {
    const { members, close } = membersOf(text, open);
    const name = path[depth]!;
    const found = members.filter((member) => member.name === name);
    if (found.length > 1) throw TextError.fromMessage(`It has ${JSON.stringify(name)} twice.`);
    const [member] = found;
    const last = members.at(-1);
    const indent = (last && indentAt(text, last.start)) ?? unit.repeat(depth + 1);
    if (member && depth + 1 < path.length) {
      if (text[member.value] !== "{")
        throw TextError.fromMessage(`Its ${JSON.stringify(name)} isn’t what it should be.`);
      open = member.value;
    } else if (member && value === undefined) {
      const next = members[members.indexOf(member) + 1];
      result = splice(
        text,
        next
          ? { from: member.start, to: next.start, text: "" }
          : {
              from: members.length > 1 ? members.at(-2)!.end : open + 1,
              to: members.length > 1 ? member.end : close,
              text: "",
            },
      );
    } else if (member)
      result = splice(text, { from: member.value, to: member.end, text: write(value, indent) });
    else {
      const inner = path
        .slice(depth + 1)
        .reduceRight<unknown>((data, key) => ({ [key]: data }), value);
      const added = `${JSON.stringify(name)}:${oneLine ? "" : " "}${write(inner, indent)}`;
      if (last)
        result = splice(text, {
          from: last.end,
          to: last.end,
          text: `,${oneLine ? "" : line + indent}${added}`,
        });
      else
        result = splice(text, {
          from: open + 1,
          to: close,
          text: oneLine ? added : `${line}${indent}${added}${line}${unit.repeat(depth)}`,
        });
    }
  }
  if (!isRight(before, readJson(result), path, value))
    throw TextError.fromMessage("It is written in a way that can’t be changed from here.");
  return result;
}
