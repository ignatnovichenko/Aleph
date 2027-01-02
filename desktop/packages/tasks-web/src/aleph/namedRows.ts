// An included method can occur twice, and store packages have names but
// no local IDs. Keep keys stable when an unrelated row is inserted.
export function namedRows<T extends { readonly name: string }>(values: readonly T[]) {
  const seen = new Map<string, number>();
  return values.map((value) => {
    const occurrence = (seen.get(value.name) ?? 0) + 1;
    seen.set(value.name, occurrence);
    return { value, key: value.name + ":" + occurrence };
  });
}
