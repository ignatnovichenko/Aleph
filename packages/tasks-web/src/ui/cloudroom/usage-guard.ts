// Adapted from Cloudroom Director's usage-guard.ts, Apache-2.0.
// https://github.com/davidondrej/cloudroom/blob/bada594721fb52311d975e5194a29651a6507053/gui/plugins/director/src/usage-guard.ts
// See third-party-licenses/aleph/cloudroom/{LICENSE,NOTICE}. Changes for Aleph:
// keep the live peak window itself (including a reported 0), never substitute an
// account or use another window's reset time. Up scopes the windows before this call.
// No plan detection, polling, automatic pauses or fallback.

export const USAGE_MAX_AGE_MS = 15 * 60_000;
export const WARNING_PERCENT = 80;

interface GuardWindow {
  readonly usedPercent: number;
  readonly resetsAt?: string | undefined;
}

export function peakUsage<T extends GuardWindow>(windows: readonly T[], now: number): T | null {
  let peak: T | null = null;
  for (const w of windows) {
    if (!Number.isFinite(w.usedPercent) || w.usedPercent < 0 || w.usedPercent > 100) continue;
    if (w.resetsAt !== undefined && !(Date.parse(w.resetsAt) > now)) continue;
    if (peak === null || w.usedPercent > peak.usedPercent) peak = w;
  }
  return peak;
}
