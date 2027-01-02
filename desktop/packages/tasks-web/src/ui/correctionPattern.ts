import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { CorrectionPreview } from "@t3tools/tasks-contracts/v1";
export interface Candidate {
  readonly worker: string;
  readonly project: string | null;
  readonly address: Omit<CorrectionPreview, "step" | "text">;
  readonly repeated?: boolean;
}

// No correction text or task ids in storage or analytics. This cache disappears
// on reload. One batch counts once per recipient even with several tasks.
const last = new Map<string, string>();
export async function noticeCorrections(
  environment: EnvironmentId,
  session: string,
  text: string,
  batch: readonly Candidate[],
) {
  const members = new Map(
    batch
      .filter((row) => !row.address.taskId.startsWith("aleph-case:"))
      .map((row) => [
        JSON.stringify([environment, session, row.address.projectId, row.address.agentId]),
        row,
      ]),
  );
  if (!members.size) return [];
  let fingerprint: string | undefined;
  try {
    const bytes = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(text.trim().replace(/\s+/gu, " ")),
    );
    fingerprint = Array.from(new Uint8Array(bytes)).join(".");
  } catch {
    /* no pattern recognition in insecure web contexts */
  }
  return [...members].map(([key, row]) => {
    if (!fingerprint) return row;
    const id = key + "." + fingerprint;
    const previous = last.get(id);
    last.delete(id);
    last.set(id, row.address.taskId);
    if (last.size > 256) last.delete(last.keys().next().value!);
    return { ...row, repeated: !!previous && previous !== row.address.taskId };
  });
}
