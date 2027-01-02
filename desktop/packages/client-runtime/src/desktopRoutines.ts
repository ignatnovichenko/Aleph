type Address = { app: string; signature: string };
// The trace is opt-in. Compile only non-overlapping repetitions of the
// same ordered set of fields. An inaccessible control breaks the sequence.
export function repeatedFields<T extends Address>(input: readonly (T | null)[]) {
  const rows = input.slice(-96);
  const groups = new Map<string, { key: string; fields: T[]; count: number; through: number }>();
  for (let i = 0; i < rows.length; i++) {
    const fields: T[] = [];
    for (const field of rows.slice(i, i + 8)) {
      if (!field || fields.some((f) => f.signature === field.signature || f.app !== field.app))
        break;
      fields.push(field);
      const key = fields.map((f) => f.signature).join(".");
      const group = groups.get(key);
      if (!group)
        groups.set(key, { key, fields: [...fields], count: 1, through: i + fields.length });
      else if (i >= group.through) {
        group.count++;
        group.through = i + fields.length;
      }
    }
  }
  const found = Array.from(groups.values())
    .filter((g) => g.count > 1)
    .sort(
      (a, b) =>
        (b.count - 1) * b.fields.length - (a.count - 1) * a.fields.length ||
        b.fields.length - a.fields.length,
    );
  const top: typeof found = [];
  for (const item of found) {
    if (top.some((earlier) => earlier.key.includes(item.key) && earlier.count >= item.count))
      continue;
    top.push(item);
    if (top.length >= 8) break;
  }
  return top;
}
export function compileRoutine<T extends Address>(fields: readonly T[]) {
  return {
    version: 1 as const,
    steps: fields.map((target, i) => ({
      op: "fill-empty" as const,
      target,
      parameter: "value" + (i + 1),
    })),
  };
}
