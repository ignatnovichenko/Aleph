import { useEffect, useMemo, useState } from "react";
import { openDraftDatabase } from "../workspaces/drafts.ts";
import type { Session } from "./Demonstration.tsx";

// Three-part keys cannot collide with normal two-part workspace drafts. Keep
// images out of the small index that is read when the desktop gallery opens.
type Entry = { key: string; name: string; count: number; at: number; version: number };
type Saved = { session: Session; version: number };
const index = (scope: string, id: string) => [scope, "lesson-index", id];
const body = (scope: string, id: string) => [scope, "lesson", id];
function result<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((ok, fail) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
}
export async function savedLessons(scope: string): Promise<Entry[]> {
  const db = await openDraftDatabase();
  const range = IDBKeyRange.bound(index(scope, ""), [scope, "lesson-index", []]);
  const data: Entry[] = await result(
    db.transaction("content").objectStore("content").getAll(range),
  );
  return data.sort((a, b) => b.at - a.at);
}
export async function loadLesson(scope: string, id: string): Promise<Session> {
  const db = await openDraftDatabase();
  const saved: Saved | undefined = await result(
    db.transaction("content").objectStore("content").get(body(scope, id)),
  );
  if (
    !saved ||
    saved.session.key !== id ||
    !saved.session.steps?.some((t) => t.key === saved.session.selected)
  )
    throw new Error();
  return {
    ...saved.session,
    version: saved.version,
    phase: saved.session.phase === "live" ? "paused" : saved.session.phase,
  };
}
async function write(scope: string, id: string, version: number, session: Session | null) {
  const db = await openDraftDatabase();
  return new Promise<number>((resolve, reject) => {
    const tx = db.transaction("content", "readwrite");
    const store = tx.objectStore("content");
    const last = store.get(index(scope, id));
    tx.oncomplete = () => resolve(version + 1);
    tx.onabort = () => reject(tx.error ?? new Error("Recording changed in another window"));
    last.onsuccess = () => {
      if ((last.result?.version ?? 0) !== version) {
        tx.abort();
        return;
      }
      if (!session) {
        store.delete(body(scope, id));
        store.delete(index(scope, id));
        return;
      }
      store.put({ session, version: version + 1 }, body(scope, id));
      store.put(
        {
          key: id,
          name: session.name,
          count: session.steps.length,
          at: Date.now(),
          version: version + 1,
        } satisfies Entry,
        index(scope, id),
      );
    };
  });
}
export function discardLesson(scope: string, entry: Entry) {
  return write(scope, entry.key, entry.version, null);
}

// Serialize writes, including the final delete. An older autosave must never
// resurrect a discarded lesson or overwrite a second window's edit.
function makeWriter(scope: string, id: string, version: number) {
  let pending: Session | undefined;
  let timer: ReturnType<typeof setTimeout>;
  let queue: Promise<unknown> = Promise.resolve();
  let closed = false;
  const flush = () => {
    clearTimeout(timer);
    const item = pending;
    pending = undefined;
    if (item && !closed)
      queue = queue
        .catch(() => {})
        .then(async () => {
          version = await write(scope, id, version, item);
        });
    return queue;
  };
  return {
    schedule(item: Session, done: (ok: boolean) => void) {
      if (closed) return;
      pending = item;
      clearTimeout(timer);
      timer = setTimeout(
        () =>
          void flush().then(
            () => done(true),
            () => done(false),
          ),
        230,
      );
    },
    flush,
    async remove() {
      closed = true;
      pending = undefined;
      clearTimeout(timer);
      await queue.catch(() => {});
      await write(scope, id, version, null);
    },
  };
}
export function useLessonDraft(scope: string | null, session: Session | null) {
  const id = session?.key;
  const version = session?.version ?? 0;
  const journal = useMemo(
    () => (scope && id ? makeWriter(scope, id, version) : null),
    [scope, id, version],
  );
  const [last, record] = useState<{ item: Session; ok: boolean }>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- persist the redacted lesson whenever a control or the manual input stream changes.
  useEffect(() => {
    if (!journal || !session) return;
    let live = true;
    journal.schedule(session, (ok) => {
      if (live) record({ item: session, ok });
    });
    return () => {
      live = false;
    };
  }, [journal, session]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- flush pending edits to IndexedDB before navigation or window teardown.
  useEffect(() => {
    if (!journal) return;
    const flush = () => void journal.flush().catch(() => {});
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", flush);
      flush();
    };
  }, [journal]);
  const status = !journal
    ? "failed"
    : last?.item === session
      ? last.ok
        ? "saved"
        : "failed"
      : "saving";
  return { journal, status };
}
