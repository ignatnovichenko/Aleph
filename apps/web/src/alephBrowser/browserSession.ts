import type { ElectronWebview } from "../browser/electronWebview";
import {
  addTab,
  browserTab,
  changeTab,
  closeBrowserTab,
  MAX_BROWSER_TABS,
  reopenPage,
  restoreDesk,
  selectTab,
  serializeDesk,
  toggleBookmark,
  visitedPage,
  website,
  type BrowserDesk,
  type BrowserTab,
} from "@t3tools/client-runtime/aleph-browser";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  DEFAULT_BROWSER_PROFILE_ID,
  INCOGNITO_BROWSER_PROFILE_ID,
} from "@t3tools/contracts/browserProfile";
import type { DesktopPreviewTabState } from "@t3tools/contracts/ipc";
import { BROWSER_TAB_PREFIX } from "@t3tools/shared/aleph-browser-keys";
import { randomUUID } from "../lib/utils";
import { useSyncExternalStore } from "react";
import { previewBridge } from "../components/preview/previewBridge";

const storageKey = "aleph:personal-browser:1";
const newId = () => BROWSER_TAB_PREFIX + randomUUID();
export const personal = EnvironmentId.make("aleph-browser-local-v1");
export const ordinaryProfile = DEFAULT_BROWSER_PROFILE_ID;
export const privateProfile = INCOGNITO_BROWSER_PROFILE_ID;

function readDesk() {
  let saved: string | null = null;
  try {
    saved = window.localStorage.getItem(storageKey);
  } catch {
    /* local storage can be unavailable */
  }
  const desk = restoreDesk(saved, newId);
  return selectTab(desk, desk.current);
}

export interface PageConnection {
  readonly element: ElectronWebview;
  readonly open: (url: string) => void;
}

export type PageReport = DesktopPreviewTabState | "failed" | undefined;

interface Snapshot {
  desk: BrowserDesk;
  reports: ReadonlyMap<string, PageReport>;
  privateGroup: EnvironmentId;
  storageFailed: boolean;
}

export function useBrowserState(session: BrowserSession) {
  const snapshot = useSyncExternalStore(session.subscribe, session.read);
  const { desk } = snapshot;
  const current = desk.tabs.find((tab) => tab.id === desk.current)!;
  return { ...snapshot, current };
}

// One instance per main app window. Use Chromium via the existing Up preview
// bridge, without a thread subscription or server registration.
export class BrowserSession {
  private snapshot: Snapshot = {
    desk: readDesk(),
    reports: new Map(),
    privateGroup: EnvironmentId.make(newId()),
    storageFailed: false,
  };
  private readonly subscribers = new Set<() => void>();
  readonly views = new Map<string, PageConnection>();
  private timer: number | null = null;
  private saved: string | null = null;
  readonly subscribe = (listener: () => void) => {
    this.subscribers.add(listener);
    return () => {
      this.subscribers.delete(listener);
    };
  };
  readonly read = () => this.snapshot;
  get current() {
    const { desk } = this.snapshot;
    return desk.tabs.find((tab) => tab.id === desk.current)!;
  }
  get hasSpace() {
    return this.snapshot.desk.tabs.length < MAX_BROWSER_TABS;
  }

  private update(patch: Partial<Snapshot>) {
    const dirty = patch.desk && patch.desk !== this.snapshot.desk;
    this.snapshot = { ...this.snapshot, ...patch };
    if (dirty && this.timer === null) this.timer = window.setTimeout(this.flush, 200);
    for (const listener of this.subscribers) listener();
  }

  readonly flush = () => {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
    const serialized = serializeDesk(this.snapshot.desk);
    if (serialized === this.saved && !this.snapshot.storageFailed) return true;
    try {
      localStorage.setItem(storageKey, serialized);
      this.saved = serialized;
      if (this.snapshot.storageFailed) this.update({ storageFailed: false });
      return true;
    } catch {
      if (!this.snapshot.storageFailed) this.update({ storageFailed: true });
      return false;
    }
  };

  select(id: string) {
    this.update({ desk: selectTab(this.snapshot.desk, id) });
  }

  create(url = "", incognito = this.current.incognito, background = false) {
    if (!this.hasSpace || (url && !website(url))) return false;
    this.update({
      desk: addTab(this.snapshot.desk, browserTab(newId(), url, incognito), background),
    });
    return true;
  }

  close(id: string) {
    const { desk, reports, privateGroup } = this.snapshot;
    const next = closeBrowserTab(desk, id, newId());
    if (next === desk) return;
    const endPrivate =
      desk.tabs.some((item) => item.incognito) && !next.tabs.some((item) => item.incognito);
    const remaining = new Map(reports);
    remaining.delete(id);
    this.update({
      desk: next,
      reports: remaining,
      ...(endPrivate ? { privateGroup: EnvironmentId.make(newId()) } : {}),
    });
    if (endPrivate) {
      // A new private group uses a different memory partition even if cleanup has not finished yet.
      void previewBridge?.clearCookies(privateGroup, privateProfile).catch(() => undefined);
      void previewBridge?.clearCache(privateGroup, privateProfile).catch(() => undefined);
    }
  }

  reopen() {
    const { desk } = this.snapshot;
    const next = reopenPage(desk, newId());
    if (next === desk) return false;
    this.update({ desk: next });
    return true;
  }

  pin() {
    const tab = this.current;
    this.update({ desk: changeTab(this.snapshot.desk, tab.id, { pinned: !tab.pinned }) });
  }

  bookmark() {
    const { desk } = this.snapshot;
    const next = toggleBookmark(desk, desk.current);
    if (next === desk) return false;
    this.update({ desk: next });
    return true;
  }

  forget(kind: "bookmarks" | "recent", url: string) {
    const { desk } = this.snapshot;
    this.update({ desk: { ...desk, [kind]: desk[kind].filter((page) => page.url !== url) } });
    this.flush();
  }

  clearRecent() {
    this.update({ desk: { ...this.snapshot.desk, recent: [], closed: [] } });
    return this.flush();
  }

  navigate(address: string) {
    const url = website(address);
    if (!url) return;
    const { desk } = this.snapshot;
    const id = desk.current;
    const view = this.views.get(id);
    if (view && this.snapshot.reports.get(id) !== "failed") {
      view.open(url);
      return;
    }
    // A blank, dormant or crashed page has no usable webContents. Replace
    // just that slot. Old replies must never be able to modify the new page.
    const next = {
      ...browserTab(newId(), url, this.current.incognito),
      pinned: this.current.pinned,
    };
    const reports = new Map(this.snapshot.reports);
    reports.delete(id);
    this.update({
      desk: {
        ...desk,
        current: next.id,
        tabs: desk.tabs.map((tab) => (tab.id === id ? next : tab)),
      },
      reports,
    });
  }

  readonly report = (id: string, value: PageReport) => {
    const { desk, reports } = this.snapshot;
    if (!desk.tabs.some((tab) => tab.id === id)) return;
    const previous = reports.get(id);
    const before = previous && previous !== "failed" ? previous.navStatus : null;
    const status = value && value !== "failed" ? value.navStatus : null;
    const changed =
      status &&
      status.kind !== "Idle" &&
      (!before ||
        before.kind === "Idle" ||
        before.kind !== status.kind ||
        before.url !== status.url ||
        before.title !== status.title);
    const next = changed
      ? visitedPage(
          desk,
          id,
          status.url,
          status.title,
          status.kind === "Success",
          before?.kind === "Success" && before.url === status.url,
        )
      : desk;
    this.update({ desk: next, reports: new Map(reports).set(id, value) });
  };
}

export function desktopState(report: PageReport) {
  return report && report !== "failed" ? report : undefined;
}

export function livePages(tabs: readonly BrowserTab[]) {
  // Electron destroys a guest that's reordered in the DOM. Pinned tabs can
  // move freely in the tab strip, but these page hosts keep a fixed order.
  return tabs.filter((tab) => tab.live && !!tab.url).toSorted((a, b) => a.id.localeCompare(b.id));
}
