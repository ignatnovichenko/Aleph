// Type surface used by the Up adapter. Upstream implementation is unmodified.
export class Lanes {
  run<T>(
    key: string | null,
    fn: (entry: { waitedMs: number }) => T | Promise<T>,
    options?: { label?: string; signal?: AbortSignal; shared?: boolean },
  ): Promise<T>;
  snapshot(): { running: (string | null)[]; waiting: (string | null)[] };
}
