import { resolveAddressBarInput } from "@t3tools/shared/preview";

/**
 * The user's own pages. This data never belongs to an agent, a server preview
 * session, a project, or a chat. Persist plain destinations, not Chromium data.
 */
export interface BrowserPage {
  readonly url: string;
  readonly title: string;
}
export interface BrowserTab extends BrowserPage {
  readonly id: string;
  readonly incognito: boolean;
  readonly pinned: boolean;
  /** A restored page stays dormant until explicitly selected. */
  readonly live: boolean;
}
export interface BrowserDesk {
  readonly tabs: readonly BrowserTab[];
  readonly current: string;
  readonly bookmarks: readonly BrowserPage[];
  readonly recent: readonly BrowserPage[];
  readonly closed: readonly BrowserPage[];
}
export const MAX_BROWSER_TABS = 48;
const MAX_RECENT = 120;
const MAX_BOOKMARKS = 300;
const MAX_CLOSED = 16;

export function website(input: unknown): string | null {
  if (typeof input !== "string" || input.length > 8192 || /[\u0000-\u001f\u007f]/u.test(input))
    return null;
  try {
    const url = new URL(input);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    return url.href.length <= 8192 ? url.href : null;
  } catch {
    return null;
  }
}

export function browserAddress(input: string, searchTemplate: string): string | null {
  const clean = input.trim();
  if (!clean || clean.length > 8192 || /[\u0000-\u001f\u007f]/u.test(clean)) return null;
  // Do not turn another protocol or credentials pasted into the bar into a search.
  if (
    /^[a-z][a-z0-9+.-]*:/i.test(clean) &&
    !/^https?:\/\//i.test(clean) &&
    !/^[^/\s@]+:\d+(?:[/?#]|$)/.test(clean)
  )
    return null;
  if (/^(?:https?:)?(?:\/\/)?[^/\s?#]*:[^/\s?#]*@/i.test(clean)) return null;
  try {
    return website(resolveAddressBarInput(clean, searchTemplate));
  } catch {
    return null;
  }
}

function pageTitle(title: unknown, url: string): string {
  const text =
    typeof title === "string"
      ? title
          .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, " ")
          .trim()
          .slice(0, 180)
      : "";
  return text || (url && new URL(url).hostname);
}

// A redirect through a login page must not put a one-time credential in
// bookmarks, local history, a restored tab, or a draft prepared for a model.
export function canKeepPage(url: string): boolean {
  if (!website(url)) return false;
  const parsed = new URL(url);
  const isSensitive = (values: URLSearchParams) =>
    Array.from(values.keys()).some((key) =>
      /^(?:code|accesstoken|idtoken|token|key|apikey|refreshtoken|authtoken|password|signature|xamzsignature|xgoogsignature|auth|secret|clientsecret|ticket|session(?:id)?|samlresponse)$/i.test(
        key.replace(/[-_]/g, ""),
      ),
    );
  return (
    !isSensitive(parsed.searchParams) &&
    !isSensitive(new URLSearchParams(parsed.hash.slice(1).replace(/^.*?\?/, "")))
  );
}

function cleanPage(value: unknown): BrowserPage | null {
  if (!value || typeof value !== "object" || !("url" in value)) return null;
  const url = website(value.url);
  if (!url || !canKeepPage(url)) return null;
  return { url, title: pageTitle("title" in value ? value.title : "", url) };
}

function readPages(input: unknown, limit: number): BrowserPage[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const result: BrowserPage[] = [];
  for (const raw of input.slice(0, limit)) {
    const page = cleanPage(raw);
    if (page && !seen.has(page.url)) {
      result.push(page);
      seen.add(page.url);
    }
  }
  return result;
}

export function browserTab(id: string, url = "", incognito = false, title = ""): BrowserTab {
  const address = website(url) ?? "";
  return {
    id,
    url: address,
    title: pageTitle(title, address),
    incognito,
    pinned: false,
    live: true,
  };
}
export function restoreDesk(serialized: string | null, nextId: () => string): BrowserDesk {
  let saved: Record<string, unknown> = {};
  if (serialized) {
    try {
      const data: unknown = JSON.parse(serialized);
      if (typeof data === "object" && data && "version" in data && data.version === 1)
        saved = data as Record<string, unknown>;
    } catch {
      /* Corrupt UI preferences must never break application startup. */
    }
  }
  const tabs: BrowserTab[] = [];
  let current = "";
  if (Array.isArray(saved.tabs)) {
    for (const raw of saved.tabs.slice(0, MAX_BROWSER_TABS)) {
      const page = cleanPage(raw);
      if (!page || raw.incognito) continue;
      const tab = {
        ...browserTab(nextId(), page.url, false, page.title),
        live: false,
        pinned: raw.pinned === true,
      };
      if (raw.current === true) current = tab.id;
      tabs.push(tab);
    }
  }
  if (tabs.length === 0) tabs.push(browserTab(nextId()));
  return {
    tabs,
    current: current || tabs[0]!.id,
    recent: readPages(saved.recent, MAX_RECENT),
    bookmarks: readPages(saved.bookmarks, MAX_BOOKMARKS),
    closed: [],
  };
}

export function serializeDesk(desk: BrowserDesk): string {
  const tabs = desk.tabs.flatMap((tab) => {
    const page = tab.incognito ? null : cleanPage(tab);
    return page ? [{ ...page, pinned: tab.pinned, current: tab.id === desk.current }] : [];
  });
  return JSON.stringify({ version: 1, tabs, bookmarks: desk.bookmarks, recent: desk.recent });
}

export function changeTab(
  desk: BrowserDesk,
  id: string,
  delta: Partial<Pick<BrowserTab, "pinned" | "live" | "url" | "title">>,
): BrowserDesk {
  const tab = desk.tabs.find((item) => item.id === id);
  if (!tab || (delta.pinned && tab.incognito)) return desk;
  const tabs = desk.tabs.map((item) => (item === tab ? { ...item, ...delta } : item));
  if (delta.pinned !== undefined) tabs.sort((a, b) => Number(b.pinned) - Number(a.pinned));
  return { ...desk, tabs };
}

export function selectTab(desk: BrowserDesk, id: string): BrowserDesk {
  const tab = desk.tabs.find((item) => item.id === id);
  if (!tab) return desk;
  return { ...(tab.live ? desk : changeTab(desk, id, { live: true })), current: id };
}

export function addTab(desk: BrowserDesk, tab: BrowserTab, background = false): BrowserDesk {
  if (desk.tabs.length >= MAX_BROWSER_TABS) return desk;
  return { ...desk, tabs: [...desk.tabs, tab], current: background ? desk.current : tab.id };
}

function remember(
  pages: readonly BrowserPage[],
  page: BrowserPage,
  limit: number,
): readonly BrowserPage[] {
  if (pages[0]?.url === page.url && pages[0].title === page.title) return pages;
  return [page, ...pages.filter((p) => p.url !== page.url)].slice(0, limit);
}

export function closeBrowserTab(desk: BrowserDesk, id: string, fallbackId: string): BrowserDesk {
  const offset = desk.tabs.findIndex((tab) => tab.id === id);
  const tab = desk.tabs[offset];
  if (!tab) return desk;
  const closed = tab.incognito ? null : cleanPage(tab);
  const tabs = desk.tabs.filter((t) => t !== tab);
  if (!tabs.length) tabs.push(browserTab(fallbackId));
  const next = id === desk.current ? tabs[Math.min(offset, tabs.length - 1)]!.id : desk.current;
  return selectTab(
    { ...desk, tabs, closed: closed ? remember(desk.closed, closed, MAX_CLOSED) : desk.closed },
    next,
  );
}

export function reopenPage(desk: BrowserDesk, id: string): BrowserDesk {
  const [last, ...closed] = desk.closed;
  if (!last || desk.tabs.length >= MAX_BROWSER_TABS) return desk;
  const tab = browserTab(id, last.url, false, last.title);
  if (desk.tabs.length === 1 && !desk.tabs[0]!.url && !desk.tabs[0]!.incognito) {
    return { ...desk, tabs: [tab], current: tab.id, closed };
  }
  return addTab({ ...desk, closed }, tab);
}

export function visitedPage(
  desk: BrowserDesk,
  id: string,
  address: string,
  title: string,
  success: boolean,
  titleOnly = false,
): BrowserDesk {
  const tab = desk.tabs.find((item) => item.id === id);
  const url = website(address);
  if (!tab || !url) return desk;
  const nextTitle = pageTitle(title, url);
  const next =
    tab.url === url && tab.title === nextTitle
      ? desk
      : changeTab(desk, id, { url, title: nextTitle });
  if (!success || tab.incognito || !canKeepPage(url)) return next;
  if (titleOnly) {
    // Background notifications change document.title. Never resurrect a removed
    // entry or reorder the user's history unless a new navigation occurred.
    if (!desk.recent.some((page) => page.url === url && page.title !== nextTitle)) return next;
    return {
      ...next,
      recent: desk.recent.map((page) => (page.url === url ? { url, title: nextTitle } : page)),
    };
  }
  const recent = remember(desk.recent, { url, title: nextTitle }, MAX_RECENT);
  return recent === next.recent ? next : { ...next, recent };
}

export function toggleBookmark(desk: BrowserDesk, id: string): BrowserDesk {
  const tab = desk.tabs.find((item) => item.id === id);
  const page = tab && !tab.incognito ? cleanPage(tab) : null;
  if (!page) return desk;
  const removing = desk.bookmarks.some((p) => p.url === page.url);
  if (!removing && desk.bookmarks.length >= MAX_BOOKMARKS) return desk;
  return {
    ...desk,
    bookmarks: removing
      ? desk.bookmarks.filter((p) => p.url !== page.url)
      : [page, ...desk.bookmarks],
  };
}

export interface BrowserMatch extends BrowserPage {
  readonly kind: "tab" | "bookmark" | "recent";
  readonly id?: string;
}

// Adapted from Pulse packages/overlay/src/web/launch-data.ts, TheDudeCommits
// (MIT, third-party-licenses/aleph/Pulse.txt). Never fold schemes or account boundaries.
const bare = (url: string) => url.toLowerCase().replace(/^https?:\/\/(www\.)?/, "");
function score({ url, title }: BrowserPage, typed: string, words: string[]): number {
  const name = title.toLowerCase();
  const host = new URL(url).hostname.toLowerCase();
  const all = name + " " + url.toLowerCase();
  if (!words.every((word) => all.includes(word))) return 0;
  if (host.startsWith(typed) || name.startsWith(typed) || bare(url).startsWith(bare(typed)))
    return 3;
  return words.every((word) => (" " + name + " " + host.replaceAll(".", " ")).includes(" " + word))
    ? 2
    : 1;
}

export function addressMatches(desk: BrowserDesk, input: string): BrowserMatch[] {
  const active = desk.tabs.find((tab) => tab.id === desk.current);
  if (!active || active.incognito) return [];
  const typed = input.trim().toLowerCase();
  const candidates: BrowserMatch[] = [
    ...desk.tabs
      .filter((tab) => !tab.incognito && tab !== active && canKeepPage(tab.url))
      .map(({ url, title, id }) => ({ url, title, id, kind: "tab" as const })),
    ...desk.bookmarks.map((page) => ({ ...page, kind: "bookmark" as const })),
    ...desk.recent.map((page) => ({ ...page, kind: "recent" as const })),
  ];
  const seen = new Set<string>();
  const distinct = candidates.filter((item) => {
    if (seen.has(item.url)) return false;
    seen.add(item.url);
    return true;
  });
  if (!typed) return distinct.slice(0, 6);
  return distinct
    .map((item) => ({ item, rank: score(item, typed, typed.split(/\s+/)) }))
    .filter((hit) => hit.rank > 0)
    .sort((a, b) => b.rank - a.rank)
    .slice(0, 6)
    .map((hit) => hit.item);
}
