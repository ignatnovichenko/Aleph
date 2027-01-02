import * as Schema from "effect/Schema";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { WorkspaceStage, WorkspaceStep, TaskAgentId } from "@t3tools/tasks-contracts/v1";
import { usePrimaryEnvironmentId } from "../../../../apps/web/src/state/environments.ts";
import { useEnvironmentSessionId } from "../../../../apps/web/src/state/session.ts";
import { isElectron } from "../../../../apps/web/src/env.ts";
import type { FilePick } from "./Fields.tsx";

export type DraftStage = Omit<WorkspaceStage, "agentId"> & { agentId: TaskAgentId | null };
export type DraftStep = DraftStage | Extract<WorkspaceStep, { kind: "include" }>;
export type DraftRow = { key: string; step: DraftStep; picks: readonly FilePick[] };
export type WorkDraft = {
  id: string;
  revision: number;
  name: string;
  rows: readonly DraftRow[];
  /** A non-zero version can only update exactly the revision the person edited. */
  baseVersion: number;
  fromChat: boolean;
};
export type DraftInfo = Pick<WorkDraft, "id" | "revision" | "name" | "baseVersion" | "fromChat"> & {
  updatedAt: number;
  steps: number;
  files: number;
  scope: string;
};

// A local Electron profile has its own persistent storage partition. An authenticated
// remote connection must never reuse another browser session's draft or its file data.
export function useDraftScope(environmentId: EnvironmentId, projectId: ProjectId) {
  const local = usePrimaryEnvironmentId() === environmentId && isElectron;
  const session = useEnvironmentSessionId(environmentId);
  return local || session
    ? JSON.stringify([environmentId, projectId, local ? "desktop" : session])
    : null;
}

let cache: Promise<IDBDatabase> | undefined;
export function openDraftDatabase() {
  if (!cache) {
    cache = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("aleph.workspace.drafts", 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore("content");
        req.result.createObjectStore("info").createIndex("scope", "scope");
      };
      req.onsuccess = () => {
        req.result.onversionchange = () => {
          req.result.close();
          cache = undefined;
        };
        resolve(req.result);
      };
      req.onerror = () => {
        cache = undefined;
        reject(req.error);
      };
    });
  }
  return cache;
}
function read<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export async function listWorkDrafts(scope: string) {
  const db = await openDraftDatabase();
  const records: DraftInfo[] = await read(
    db.transaction("info").objectStore("info").index("scope").getAll(scope),
  );
  return records.sort((a, b) => b.updatedAt - a.updatedAt);
}
export async function loadWorkDraft(scope: string, id: string): Promise<WorkDraft | undefined> {
  const db = await openDraftDatabase();
  return read(db.transaction("content").objectStore("content").get([scope, id]));
}
export class DraftConflict extends Schema.TaggedError<DraftConflict>()("DraftConflict", {}) {}
export const draftsChanged = "aleph.workspace.drafts.changed";

async function change(scope: string, id: string, revision: number, data: WorkDraft | null) {
  const db = await openDraftDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["info", "content"], "readwrite");
    const info = tx.objectStore("info"),
      content = tx.objectStore("content");
    const key = [scope, id];
    const current = info.get(key);
    let error: unknown;
    current.onsuccess = () => {
      if ((current.result?.revision ?? 0) !== revision) {
        error = new DraftConflict();
        tx.abort();
        return;
      }
      try {
        if (!data) {
          info.delete(key);
          content.delete(key);
          return;
        }
        const meta: DraftInfo = {
          scope,
          id,
          revision: data.revision,
          name: data.name,
          fromChat: data.fromChat,
          baseVersion: data.baseVersion,
          updatedAt: Date.now(),
          steps: data.rows.length,
          files: data.rows.reduce(
            (n, r) =>
              n +
              r.picks.filter((p) => !p.replaces).length +
              (r.step.kind === "stage" ? r.step.templates.length : 0),
            0,
          ),
        };
        info.put(meta, key);
        content.put(data, key);
      } catch (e) {
        error = e;
        tx.abort();
      }
    };
    tx.onabort = () => reject(error ?? tx.error);
    tx.oncomplete = () => resolve();
  });
  window.dispatchEvent(new CustomEvent(draftsChanged));
}

const snapshots = new WeakMap<File, File>();
async function snapshot(file: File) {
  const copy = snapshots.get(file);
  if (copy) return copy;
  const stored = new File([await file.arrayBuffer()], file.name, {
    type: file.type,
    lastModified: file.lastModified,
  });
  snapshots.set(file, stored);
  snapshots.set(stored, stored);
  return stored;
}
export async function saveWorkDraft(scope: string, draft: WorkDraft) {
  // Chromium can clone a disk-backed File by reference. Freeze a private copy
  // on first save, so moving the source later never substitutes other bytes.
  const rows = await Promise.all(
    draft.rows.map(async (row) => ({
      ...row,
      picks: await Promise.all(
        row.picks.map(async (pick) => ({ ...pick, file: await snapshot(pick.file) })),
      ),
    })),
  );
  const data = { ...draft, rows, revision: draft.revision + 1 };
  await change(scope, data.id, draft.revision, data);
  return data;
}
export function removeWorkDraft(scope: string, id: string, revision: number) {
  return change(scope, id, revision, null);
}
