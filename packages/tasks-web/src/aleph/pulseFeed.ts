import { useState, useEffect, useMemo, useSyncExternalStore } from "react";
import type { Bot, LeadScope } from "@t3tools/tasks-contracts/v1";
import { BOTS_RPC_METHODS } from "@t3tools/tasks-contracts/v1";
import { useExperimentalFeatureRpcPermission } from "../../../../apps/web/src/extensionApi.ts";
import { useNowMinute } from "../../../../apps/web/src/hooks/useNowMinute.ts";
import { readTasksWebClient } from "../environmentApi.ts";
import { useDraftScope } from "../workspaces/drafts.ts";
import { sourceNotice, buildRows, overview, type Overview } from "./workCenterModel.ts";
import { requests, useUrgentRequests, visibleRequests, readSnooze } from "./RequestInbox.tsx";
import type { Place } from "./Station.tsx";

function listenSnooze(wake: () => void) {
  window.addEventListener("aleph-inbox-snooze", wake);
  window.addEventListener("storage", wake);
  return () => {
    window.removeEventListener("aleph-inbox-snooze", wake);
    window.removeEventListener("storage", wake);
  };
}

// A compact strip only loads details for one visible result. Other work is
// indexed without bodies, with one coalesced delta per burst from the scheduler.
export function usePulseFeed(place: Place, bots: readonly Bot[], lead: Bot | undefined) {
  const { environmentId, projectId } = place;
  const [snapshot, set] = useState<{ data: Overview; scopeKey: string }>();
  const scopeKey = JSON.stringify([lead?.agent.id, lead?.lead?.revision]);
  const data = snapshot?.scopeKey === scopeKey ? snapshot.data : undefined;
  const [offline, fail] = useState(false);
  const staff = useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.staff);
  const methods = useExperimentalFeatureRpcPermission(environmentId, BOTS_RPC_METHODS.workspaces);
  const agentId = lead?.agent.id,
    leadRevision = lead?.lead?.revision;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- background native widget subscribes only while explicitly pinned.
  useEffect(() => {
    let closed = false,
      busy = false,
      full = true,
      again = false;
    let before: Overview | undefined;
    const scope: LeadScope | null =
      agentId && leadRevision !== undefined ? { agentId, leadRevision, projectId } : null;
    const ids = new Set<Overview["tasks"][number]["id"]>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    function schedule() {
      if (!timer && !closed)
        timer = setTimeout(() => {
          timer = undefined;
          void fetchNow();
        }, 650);
    }
    async function fetchNow() {
      if (closed) return;
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      const delta = before && !full ? { before: before.tasks, ids: [...ids] } : undefined;
      full = false;
      ids.clear();
      try {
        before = await overview(
          environmentId,
          projectId,
          scope,
          methods,
          false,
          () => closed,
          delta,
          staff,
        );
        if (!closed) {
          set({ scopeKey, data: before });
          fail(false);
        }
      } catch {
        if (!closed) {
          fail(true);
          full = true;
        }
      } finally {
        busy = false;
        if (again) {
          again = false;
          schedule();
        }
      }
    }
    let sequence: number | undefined;
    const off = readTasksWebClient(environmentId).tasks.subscribe(
      (c) => {
        if (
          c.kind === "sync" ||
          c.listSettingsChanged ||
          !c.taskIds.length ||
          (sequence !== undefined && c.sequence !== sequence + 1)
        )
          full = true;
        sequence = c.sequence;
        for (const id of c.taskIds) ids.add(id);
        schedule();
      },
      () => {
        full = true;
        if (!closed) fail(true);
      },
    );
    const reconcile = () => {
      full = true;
      schedule();
    };
    window.addEventListener("focus", reconcile);
    const retry = setInterval(() => {
      if (full) schedule();
    }, 12000);
    void fetchNow();
    return () => {
      closed = true;
      off();
      clearTimeout(timer);
      clearInterval(retry);
      window.removeEventListener("focus", reconcile);
    };
  }, [environmentId, projectId, methods, staff, agentId, leadRevision, scopeKey]);
  const rows = useMemo(() => (data ? buildRows(data, bots) : []), [data, bots]);
  const { urgent, talking } = useUrgentRequests(environmentId, projectId, bots);
  const minute = useNowMinute();
  const key = useDraftScope(environmentId, projectId);
  const snooze = useSyncExternalStore(listenSnooze, () => readSnooze("snooze-" + key));
  const queue = useMemo(() => {
    const now = Date.parse(minute + "Z");
    return visibleRequests(requests(urgent, rows, now), snooze, now, rows);
  }, [minute, urgent, rows, snooze]);
  const running = rows.filter((r) => r.lane === "running");
  // Preserve an explicit selection by identity when the scheduler reorders the
  // inbox. A resolved item returns the strip to the most urgent question.
  const [picked, pick] = useState<string>();
  const deck = offline
    ? []
    : queue.length
      ? queue
      : rows.filter((r) => r.lane === "done").concat(running);
  const position = picked
    ? Math.max(
        0,
        deck.findIndex((r) => r.key === picked),
      )
    : 0;
  const row = deck[position];
  const move = (offset: -1 | 1) => {
    if (deck.length > 1) pick(deck[(position + offset + deck.length) % deck.length]?.key);
  };
  const task = sourceNotice(row) || row?.variants ? undefined : row?.task;
  const [output, show] = useState<{ key: string; text: string }>();
  const taskId = task?.id,
    updatedAt = task?.updatedAt;
  const revision = taskId + "@" + updatedAt;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- discard late task bodies on a revision change.
  useEffect(() => {
    if (!taskId || row?.lane === "running") return;
    let alive = true;
    void readTasksWebClient(environmentId)
      .tasks.items({ ids: [taskId] })
      .then(({ tasks }) => {
        const fresh = tasks.find(
          (t) =>
            t.id === taskId &&
            t.projectId === projectId &&
            !t.archivedAt &&
            t.updatedAt === updatedAt,
        );
        const result = fresh?.output?.trim();
        if (alive && fresh)
          show({
            key: revision,
            text: (result && !result.includes("(run task-agent-run-")
              ? result
              : fresh.description || ""
            ).slice(0, 320),
          });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [taskId, updatedAt, environmentId, projectId, revision, row?.lane]);
  return {
    row,
    move,
    position: row ? position + 1 : 0,
    total: deck.length,
    waiting: queue.length,
    working: running.length + talking.size,
    offline,
    ready: !!data,
    preview: task && output?.key === revision ? output.text : undefined,
  };
}
