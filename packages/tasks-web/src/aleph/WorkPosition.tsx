import {
  createContext,
  use,
  useSyncExternalStore,
  useCallback,
  useState,
  useLayoutEffect,
  type Dispatch,
  type SetStateAction,
} from "react";

// Remember UI positions only, scoped to a signed-in session and project.
// Deep links update the visible work center without mutating Up's global filter.
type Place = { environment: string; project: string };
let visible: Place | undefined;
const listeners = new Set<() => void>();
function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}
function publish(place: Place | undefined) {
  visible = place;
  for (const notify of listeners) notify();
}
export function useVisibleWorkProject(environment: string) {
  return useSyncExternalStore(subscribe, () =>
    visible?.environment === environment ? visible.project : undefined,
  );
}
export function useReportWorkProject(environment: string, project: string | undefined) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the independently mounted Up sidebar pointed at the committed work center project.
  useLayoutEffect(() => {
    if (!project) return;
    const value = { environment, project };
    publish(value);
    return () => {
      if (visible === value) publish(undefined);
    };
  }, [environment, project]);
}

type Spot = { top: number; left: number };
type Page = { scope: string | null; values: Map<string, unknown>; scroll: Map<string, Spot> };
const pages = new Map<string, Page>();
export const WorkPosition = createContext<Page | null>(null);
export function rememberTeam(scope: string, id: string) {
  const page = pages.get(scope) ?? {
    scope,
    values: new Map<string, unknown>(),
    scroll: new Map<string, Spot>(),
  };
  page.values.delete("search");
  page.values.set("selected-roster", id);
  page.scroll.delete("directory:teams");
  pages.set(scope, page);
}
export function resetSearch(scope: string) {
  pages.get(scope)?.values.delete("search");
}
export function useWorkPosition(scope: string | null) {
  const [page] = useState<Page>(
    () => (scope && pages.get(scope)) || { scope, values: new Map(), scroll: new Map() },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- advance navigation memory only for committed, scoped screens.
  useLayoutEffect(() => {
    if (!scope) return;
    pages.delete(scope);
    pages.set(scope, page);
    if (pages.size > 24) pages.delete(pages.keys().next().value!);
  }, [scope, page]);
  return page;
}

// React owns the active view. Stash its last user selection when navigating
// away, rather than retaining hidden trees and their live subscriptions.
export function usePageScope() {
  return use(WorkPosition)?.scope;
}
export function useWorkChoice<T>(key: string, fallback: T): [T, Dispatch<SetStateAction<T>>] {
  const page = use(WorkPosition);
  const [value, set] = useState<T>(() =>
    page?.values.has(key) ? (page.values.get(key) as T) : fallback,
  );
  // Store selection only on commits so abandoned renders cannot overwrite it.
  useSaveChoice(page, key, value);
  return [value, set];
}
function useSaveChoice(page: Page | null, key: string, value: unknown) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retain selected filters on navigation to a different detail pane.
  useLayoutEffect(() => {
    if (!page) return;
    page.values.delete(key);
    page.values.set(key, value);
    if (page.values.size > 120) page.values.delete(page.values.keys().next().value!);
  }, [page, key, value]);
}
export function useWorkScroll(key: string) {
  const page = use(WorkPosition);
  return useCallback(
    (node: HTMLElement | null) => {
      if (!node || !page) return;
      const saved = page.scroll.get(key);
      if (saved) {
        node.scrollLeft = saved.left;
        node.scrollTop = saved.top;
      }
      const remember = () => {
        if (!node.isConnected) return;
        page.scroll.set(key, { left: node.scrollLeft, top: node.scrollTop });
        if (page.scroll.size > 32) page.scroll.delete(page.scroll.keys().next().value!);
      };
      node.addEventListener("scroll", remember, { passive: true });
      return () => {
        node.removeEventListener("scroll", remember);
        remember();
      };
    },
    [key, page],
  );
}
