// Adapted from Pulse packages/bridge/src/parser.ts at a7fd233.
// Copyright (c) 2026 TheDudeCommits. MIT, see third-party-licenses/aleph/Pulse.txt.
export type Json = Record<string, unknown>;
export const isJson = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
export const str = (value: unknown) => (typeof value === "string" ? value : undefined);
