// Adapted from Pulse packages/bridge/src/mcp-toml.ts at a7fd233.
// Copyright (c) 2026 TheDudeCommits. MIT, see third-party-licenses/aleph/Pulse.txt.
import { isJson, type Json } from "./parser.ts";
import { isRight, put, same, splice, TextError, valueAt } from "./mcp-text.ts";

/** A pair of a name and a value, wherever it is: on its own line, or inside `{ }`. */
interface Pair {
  path: string[];
  start: number;
  value: number;
  end: number;
  data: unknown;
  /** What is in it, when it is written as `{ }`. */ inside?: Pair[];
}
/** What belongs to one `[header]`, or the top of the file. */
interface Block {
  path: string[];
  /** `[[…]]` */ many: boolean;
  start: number;
  /** After its header. */ head: number;
  pairs: Pair[];
}

/** A value that JSON has no word for, such as a date. It is kept the way it is written. */
const AS_WRITTEN = "$toml";
const BARE = /^[\w-]+$/;

class Reader {
  at = 0;
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }

  fail(): never {
    throw TextError.fromMessage(
      `It isn’t valid TOML right now: line ${this.text.slice(0, this.at).split("\n").length}.`,
    );
  }
  peek = (what: string) => this.text.startsWith(what, this.at);
  take(what: string) {
    if (!this.peek(what)) this.fail();
    this.at += what.length;
  }
  match(pattern: RegExp): RegExpExecArray | undefined {
    pattern.lastIndex = this.at;
    const found = pattern.exec(this.text);
    if (found) this.at = pattern.lastIndex;
    return found ?? undefined;
  }
  space = () => void this.match(/[ \t]*/y);
  comment = () => {
    if (this.match(/#[^\n]*/y)?.[0].match(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/))
      this.fail();
  };
  /** Also over the ends of lines and comments, inside `[ ]`. */
  gap() {
    for (;;) {
      this.match(/(?:[ \t]|\r?\n)*/y);
      if (!this.peek("#")) return;
      this.comment();
    }
  }
  endOfLine() {
    this.space();
    this.comment();
    if (this.at < this.text.length && !this.match(/\r?\n/y)) this.fail();
  }

  private escape(): string {
    const [, plain, short, long] =
      this.match(/\\(?:([btnfre"\\])|x([0-9a-fA-F]{2})|u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8}))/y) ??
      this.fail();
    if (plain)
      return { b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", e: "\u001b", '"': '"', "\\": "\\" }[
        plain
      ]!;
    const code = parseInt(short ?? long ?? this.text.slice(this.at - 8, this.at), 16);
    if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) this.fail();
    return String.fromCodePoint(code);
  }

  /** The four ways to write a string. */
  string(): string {
    const quote = this.text[this.at]!;
    const long = this.peek(quote.repeat(3));
    this.at += long ? 3 : 1;
    if (long) this.match(/\r?\n/y);
    let value = "";
    for (;;) {
      if (this.at >= this.text.length) this.fail();
      if (long ? this.peek(quote.repeat(3)) : this.peek(quote)) {
        if (!long) {
          this.at += 1;
          return value;
        }
        // Up to two more quotation marks may belong to the text itself.
        const marks = this.match(quote === '"' ? /"{3,5}/y : /'{3,5}/y)![0].length;
        return value + quote.repeat(marks - 3);
      }
      if (quote === '"' && this.peek("\\")) {
        if (long && this.match(/\\[ \t]*\r?\n(?:[ \t]|\r?\n)*/y)) continue;
        value += this.escape();
        continue;
      }
      const plain = this.match(
        long
          ? /[^"'\\\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+|["'\\]/y
          : /[^"'\\\u0000-\u0008\u000a-\u001f\u007f]+|["'\\]/y,
      );
      if (!plain) this.fail();
      value += plain[0];
    }
  }

  key(): string[] {
    const path: string[] = [];
    do {
      this.space();
      path.push(
        this.peek('"') || this.peek("'")
          ? this.peek('"""') || this.peek("'''")
            ? this.fail()
            : this.string()
          : (this.match(/[\w-]+/y) ?? this.fail())[0],
      );
      this.space();
    } while (this.match(/\./y));
    return path;
  }

  pair(above: string[]): Pair {
    const start = this.at;
    const path = [...above, ...this.key()];
    this.take("=");
    this.space();
    const value = this.at;
    const { data, inside } = this.value(path);
    return { path, start, value, end: this.at, data, ...(inside && { inside }) };
  }

  private value(path: string[]): { data: unknown; inside?: Pair[] } {
    if (this.peek('"') || this.peek("'")) return { data: this.string() };
    if (this.match(/\[/y)) {
      const data: unknown[] = [];
      for (this.gap(); !this.match(/\]/y); this.gap()) {
        data.push(this.value(path).data);
        this.gap();
        if (!this.match(/,/y) && !this.peek("]")) this.fail();
      }
      return { data };
    }
    if (this.match(/\{/y)) {
      const inside: Pair[] = [];
      for (this.gap(); !this.match(/\}/y); this.gap()) {
        inside.push(this.pair(path));
        this.gap();
        if (!this.match(/,/y) && !this.peek("}")) this.fail();
      }
      const tree = new Tree(this);
      for (const pair of inside) tree.add(pair, path.length);
      return { data: tree.plain(), inside };
    }
    const word = (
      this.match(
        /\d{4}-\d\d-\d\d(?:[Tt ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:[Zz]|[+-]\d\d:\d\d)?)?|\d\d:\d\d(?::\d\d(?:\.\d+)?)?|[+-]?[\w.]+(?:[+-]\d[\d_]*)?/y,
      ) ?? this.fail()
    )[0];
    if (word === "true" || word === "false") return { data: word === "true" };
    if (/^[+-]?(?:0|[1-9](?:_?\d)*)$/.test(word)) {
      const number = Number(word.replaceAll("_", ""));
      return { data: Number.isSafeInteger(number) ? number : { [AS_WRITTEN]: word } };
    }
    if (/^[+-]?(?:0|[1-9](?:_?\d)*)(?:\.\d(?:_?\d)*)?(?:[eE][+-]?\d(?:_?\d)*)?$/.test(word)) {
      const number = Number(word.replaceAll("_", ""));
      return {
        data:
          Number.isInteger(number) || !Number.isFinite(number) ? { [AS_WRITTEN]: word } : number,
      };
    }
    if (
      /^(?:0x[\da-fA-F](?:_?[\da-fA-F])*|0o[0-7](?:_?[0-7])*|0b[01](?:_?[01])*|[+-]?(?:inf|nan)|\d{4}-.*|\d\d:.*)$/.test(
        word,
      )
    )
      return { data: { [AS_WRITTEN]: word } };
    return this.fail();
  }
}

/** How a table came to be decides what may still be added to it. */
interface Table {
  how: "above" | "header" | "dotted" | "closed";
  entries: Map<string, Table | Table[] | { data: unknown }>;
}
const isTable = (node: unknown): node is Table =>
  typeof node === "object" && node !== null && "entries" in node;

/** Puts the pieces together, and notices what is there twice. */
class Tree {
  private readonly root: Table = { how: "header", entries: new Map() };
  private readonly reader: Reader;
  constructor(reader: Reader) {
    this.reader = reader;
  }

  private down(from: Table, path: string[], how: "above" | "dotted"): Table {
    let at = from;
    for (const name of path) {
      const next = at.entries.get(name);
      if (!next) {
        const made: Table = { how, entries: new Map() };
        at.entries.set(name, made);
        at = made;
      } else if (Array.isArray(next)) {
        if (how === "dotted") this.reader.fail();
        at = next.at(-1)!;
      } else if (
        !isTable(next) ||
        next.how === "closed" ||
        (how === "dotted" && next.how !== "dotted")
      )
        this.reader.fail();
      else at = next;
    }
    return at;
  }

  header({ path, many }: Block): Table {
    const above = this.down(this.root, path.slice(0, -1), "above");
    const name = path.at(-1)!;
    const there = above.entries.get(name);
    const made: Table = { how: "header", entries: new Map() };
    if (many) {
      if (there && !Array.isArray(there)) this.reader.fail();
      if (Array.isArray(there)) there.push(made);
      else above.entries.set(name, [made]);
      return made;
    }
    if (!there) {
      above.entries.set(name, made);
      return made;
    }
    if (!isTable(there) || there.how !== "above") this.reader.fail();
    there.how = "header";
    return there;
  }

  /** `known` is how much of its path is that of the table it is in. */
  add(pair: Pair, known: number, table = this.root) {
    const own = pair.path.slice(known);
    const at = this.down(table, own.slice(0, -1), "dotted");
    if (at.entries.has(own.at(-1)!)) this.reader.fail();
    at.entries.set(own.at(-1)!, { data: pair.data });
  }

  plain(): Json {
    const turn = (table: Table): Json => {
      const data: Json = {};
      for (const [name, node] of table.entries)
        put(
          data,
          name,
          Array.isArray(node) ? node.map(turn) : isTable(node) ? turn(node) : node.data,
        );
      return data;
    };
    return turn(this.root);
  }
}

interface Doc {
  data: Json;
  blocks: Block[];
}

function parse(text: string): Doc {
  const reader = new Reader(text);
  const tree = new Tree(reader);
  const root: Block = { path: [], many: false, start: 0, head: 0, pairs: [] };
  const blocks = [root];
  let table: Table | undefined;
  reader.match(/\uFEFF/y);
  root.start = root.head = reader.at;
  while (reader.at < text.length) {
    reader.space();
    if (reader.peek("[")) {
      const start = reader.at;
      const many = reader.peek("[[");
      reader.take(many ? "[[" : "[");
      const path = reader.key();
      reader.take(many ? "]]" : "]");
      const block: Block = { path, many, start, head: reader.at, pairs: [] };
      table = tree.header(block);
      blocks.push(block);
    } else if (!reader.peek("#") && !/^(?:\r?\n|$)/.test(text.slice(reader.at, reader.at + 2))) {
      const block = blocks.at(-1)!;
      const pair = reader.pair(block.path);
      tree.add(pair, block.path.length, table);
      block.pairs.push(pair);
    }
    reader.endOfLine();
  }
  return { data: tree.plain(), blocks };
}

export const readToml = (text: string): Json => parse(text).data;

/* Writing */

const quote = (text: string) => JSON.stringify(text).replaceAll("\u007f", "\\u007f");
const keyOf = (name: string) => (BARE.test(name) ? name : quote(name));
function write(data: unknown): string {
  if (typeof data === "string") return quote(data);
  if (typeof data === "boolean" || (typeof data === "number" && Number.isFinite(data)))
    return String(data);
  if (Array.isArray(data)) return `[${data.map(write).join(", ")}]`;
  if (!isJson(data)) throw TextError.fromMessage("It has a value that TOML has no way to write.");
  if (typeof data[AS_WRITTEN] === "string") return data[AS_WRITTEN];
  const pairs = Object.entries(data).map(([name, value]) => `${keyOf(name)} = ${write(value)}`);
  return pairs.length ? `{ ${pairs.join(", ")} }` : "{}";
}

const begins = (path: string[], with_: string[]) =>
  with_.length <= path.length && with_.every((name, index) => name === path[index]);
const isGroup = (data: unknown): data is Json => isJson(data) && !(AS_WRITTEN in data);

/** From the first letter of its line to the first of the next. */
const lineStart = (text: string, at: number) => text.lastIndexOf("\n", at - 1) + 1;
const lineEnd = (text: string, at: number) => {
  const end = text.indexOf("\n", at);
  return end < 0 ? text.length : end + 1;
};

/** Takes whole lines out, and one of two empty places that would come together. */
function without(text: string, from: number, to: number): string {
  const start = lineStart(text, from);
  let end = lineEnd(text, to);
  if (!start || /\n[ \t]*\r?\n$/.test(text.slice(0, start)))
    end += /^(?:[ \t]*\r?\n)*/.exec(text.slice(end))![0].length;
  return text.slice(0, start) + text.slice(end);
}

function change(text: string, path: string[], value: unknown): string {
  const doc = parse(text);
  const before = valueAt(doc.data, path);
  if (same(before, value)) return text;
  const line = text.includes("\r\n") ? "\r\n" : "\n";
  const unlike = () =>
    TextError.fromMessage("It is written in a way that can’t be changed from here.");
  const name = path.at(-1)!;
  const above = path.slice(0, -1);
  const lines = doc.blocks.flatMap(({ pairs }) => pairs);

  // Inside `{ }`, where a line has the group that it is in.
  const around = lines.find((pair) => pair.path.length < path.length && begins(path, pair.path));
  if (around) {
    let pairs = around.inside;
    let group = around;
    for (;;) {
      const next = pairs?.find((pair) => begins(path, pair.path));
      if (!next || next.path.length === path.length) break;
      group = next;
      pairs = next.inside;
    }
    if (!pairs) throw unlike();
    const index = pairs.findIndex((pair) => same(pair.path, path));
    const found = pairs[index];
    if (found && value !== undefined)
      return splice(text, { from: found.value, to: found.end, text: write(value) });
    if (found)
      return pairs.length === 1
        ? splice(text, { from: group.value, to: group.end, text: "{}" })
        : splice(
            text,
            index
              ? { from: pairs[index - 1]!.end, to: found.end, text: "" }
              : { from: found.start, to: pairs[1]!.start, text: "" },
          );
    if (
      value === undefined ||
      pairs.some((pair) => begins(pair.path, path)) ||
      group.path.length !== above.length
    )
      throw unlike();
    const added = `${keyOf(name)} = ${write(value)}`;
    return pairs.length
      ? splice(text, { from: pairs.at(-1)!.end, to: pairs.at(-1)!.end, text: `, ${added}` })
      : splice(text, { from: group.value, to: group.end, text: `{ ${added} }` });
  }

  const exact = lines.find((pair) => same(pair.path, path));
  if (exact)
    return value === undefined
      ? without(text, exact.start, exact.end)
      : splice(text, { from: exact.value, to: exact.end, text: write(value) });

  if (before !== undefined) {
    // Spread over several lines: under headers of its own, or as `name.key = …`.
    const blocks = doc.blocks.filter((block) => block.path.length && begins(block.path, path));
    if (
      blocks.some(({ many, path: own }) => many && own.length === path.length) ||
      !isGroup(before)
    )
      throw unlike();
    if (value === undefined) {
      const pieces = [
        ...blocks.map(({ start, head, pairs }) => ({ from: start, to: pairs.at(-1)?.end ?? head })),
        ...doc.blocks
          .filter((block) => !blocks.includes(block))
          .flatMap(({ pairs }) =>
            pairs
              .filter((pair) => begins(pair.path, path))
              .map(({ start, end }) => ({ from: start, to: end })),
          ),
      ];
      return pieces
        .sort((a, b) => b.from - a.from)
        .reduce((now, { from, to }) => without(now, from, to), text);
    }
    if (!isGroup(value)) throw unlike();
    let next = text;
    for (const key of Object.keys(before))
      if (!Object.hasOwn(value, key)) next = change(next, [...path, key], undefined);
    for (const [key, one] of Object.entries(value))
      if (!same(before[key], one)) next = change(next, [...path, key], one);
    return next;
  }

  if (value === undefined) return text;
  /** After this line, with the same space in front. */
  const after = (at: number, from: number, added: string) => {
    const end = lineEnd(text, at);
    const indent = /^[ \t]*/.exec(text.slice(lineStart(text, from)))![0];
    return splice(text, {
      from: end,
      to: end,
      text: `${text[end - 1] === "\n" ? "" : line}${indent}${added}${line}`,
    });
  };
  const home = doc.blocks.find((block) => !block.many && same(block.path, above));
  // A server gets a header of its own, at the end of the file.
  if (above.length === 1 && isGroup(value)) {
    const pairs = Object.entries(value)
      .map(([key, one]) => `${keyOf(key)} = ${write(one)}${line}`)
      .join("");
    return `${text}${!text.trim() ? "" : text.endsWith("\n") ? line : line + line}[${above.map(keyOf).join(".")}.${keyOf(name)}]${line}${pairs}`;
  }
  const added = `${keyOf(name)} = ${write(value)}`;
  if (home?.pairs.length) return after(home.pairs.at(-1)!.end, home.pairs.at(-1)!.start, added);
  if (home?.path.length) return after(home.head, home.start, added);
  if (home) {
    // The first line that is no longer the top of the file. What is written right above a header belongs to it.
    const first = doc.blocks[1];
    let at = first ? lineStart(text, first.start) : text.length;
    while (first && at > home.start && /^[ \t]*#/.test(text.slice(lineStart(text, at - 1), at)))
      at = lineStart(text, at - 1);
    return splice(text, {
      from: at,
      to: at,
      text: `${at && text[at - 1] !== "\n" && at > home.start ? line : ""}${added}${line}${first ? line : ""}`,
    });
  }
  // `[a.b.c]` is there without `[a.b]`, or `b.c = …` without a header.
  const dotted = doc.blocks
    .filter((block) => block.path.length < above.length)
    .flatMap((block) =>
      block.pairs.filter((pair) => begins(pair.path, above)).map((pair) => ({ block, pair })),
    )
    .at(-1);
  if (dotted)
    return after(
      dotted.pair.end,
      dotted.pair.start,
      `${path.slice(dotted.block.path.length).map(keyOf).join(".")} = ${write(value)}`,
    );
  const inner = doc.blocks.find((block) => begins(block.path, above));
  if (!inner) throw unlike();
  const start = lineStart(text, inner.start);
  return splice(text, {
    from: start,
    to: start,
    text: `[${above.map(keyOf).join(".")}]${line}${added}${line}${line}`,
  });
}

/** Puts a value in, in the way the file is written, or takes it out. */
export function changeToml(source: string, path: string[], value: unknown): string {
  const result = change(source, path, value);
  if (result !== source && !isRight(readToml(source), readToml(result), path, value))
    throw TextError.fromMessage("It is written in a way that can’t be changed from here.");
  return result;
}
