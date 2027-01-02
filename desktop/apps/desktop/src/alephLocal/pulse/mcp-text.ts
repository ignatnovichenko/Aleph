// Adapted from Pulse packages/bridge/src/mcp-text.ts at a7fd233.
// Copyright (c) 2026 TheDudeCommits. MIT, see third-party-licenses/aleph/Pulse.txt.
import * as Schema from "effect/Schema";
import { isJson, type Json } from "./parser.ts";

/* What the editors of both kinds of settings files share. Each changes one value in the text, and leaves every other byte as it is. */

/** Why a file can't be read or changed here. Never says what is in the file: it could be a secret. */
export class TextError extends Schema.TaggedError<TextError>()("LocalConfigTextError", {
  message: Schema.String,
}) {
  static fromMessage(message: string) {
    return new TextError({ message });
  }
}

export interface Splice {
  from: number;
  to: number;
  text: string;
}
export const splice = (source: string, { from, to, text }: Splice) =>
  source.slice(0, from) + text + source.slice(to);

/** The same data, whatever the order of the names in it. */
export function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((one, index) => same(one, b[index]));
  if (!isJson(a) || !isJson(b)) return false;
  const names = Object.keys(a);
  return (
    names.length === Object.keys(b).length &&
    names.every((name) => Object.hasOwn(b, name) && same(a[name], b[name]))
  );
}

/** Also for a name like "__proto__", which a plain assignment would take for something else. */
export const put = (into: Json, name: string, value: unknown) =>
  void Object.defineProperty(into, name, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });

export function valueAt(data: unknown, path: string[]): unknown {
  let at = data;
  for (const name of path) {
    if (!isJson(at) || !Object.hasOwn(at, name)) return undefined;
    at = at[name];
  }
  return at;
}

/** A copy of the data with this one value in it, or without it. */
function withValue(data: unknown, [name, ...rest]: string[], value: unknown): Json {
  const next: Json = {};
  for (const [key, old] of Object.entries(isJson(data) ? data : {})) put(next, key, old);
  const inner = rest.length ? withValue(next[name!], rest, value) : value;
  if (
    inner === undefined ||
    (rest.length && value === undefined && !Object.keys(inner as Json).length)
  )
    delete next[name!];
  else put(next, name!, inner);
  return next;
}

/** Whether a changed text says exactly what it should. An empty group may stay behind or not. */
export function isRight(before: unknown, after: unknown, path: string[], value: unknown) {
  const tidy = (data: unknown) => (value === undefined ? withValue(data, path, undefined) : data);
  return (
    same(valueAt(after, path), value) &&
    same(
      tidy(after),
      value === undefined ? withValue(before, path, undefined) : withValue(before, path, value),
    )
  );
}
