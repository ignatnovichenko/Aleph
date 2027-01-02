import type { BrowserPage } from "@t3tools/client-runtime/aleph-browser";
import { useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  CompassIcon,
  HistoryIcon,
  GlobeIcon,
  SearchIcon,
  ShieldCheckIcon,
  StarIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { previewBridge } from "../components/preview/previewBridge";
import { Tool, type Sheet } from "./BrowserControls";
import { useBrowserState, ordinaryProfile, personal, type BrowserSession } from "./browserSession";

function PageMark({ url }: { url: string }) {
  const name = new URL(url).hostname.replace(/^www\./, "");
  const local = name === "localhost" || /^[0-9.]+$/.test(name) || name.startsWith("[");
  return (
    <span data-ab="monogram" aria-hidden>
      {local ? <GlobeIcon /> : name.slice(0, 1).toUpperCase()}
    </span>
  );
}

function Destinations({
  pages,
  go,
  remove,
}: {
  pages: readonly BrowserPage[];
  go: (url: string) => void;
  remove?: (url: string) => void;
}) {
  const gt = useGT();
  return (
    <ul data-ab="pages">
      {pages.map(({ url, title }) => (
        <li key={url}>
          <SharedTooltipTrigger
            label={url}
            render={<button type="button" onClick={() => go(url)} />}
          >
            <PageMark url={url} />
            <span>
              <bdi>{title}</bdi>
              <small dir="ltr">{url.replace(/^https?:\/\//, "")}</small>
            </span>
            {!remove && <ArrowUpRightIcon />}
          </SharedTooltipTrigger>
          {remove && (
            <Tool label={gt`Remove`} onClick={() => remove(url)}>
              <XIcon />
            </Tool>
          )}
        </li>
      ))}
    </ul>
  );
}

export function StartPage({
  session,
  show,
  go,
  children,
}: {
  session: BrowserSession;
  show: (sheet: Sheet) => void;
  go: (url: string) => void;
  children: ReactNode;
}) {
  const gt = useGT();
  const { desk, current } = useBrowserState(session);
  const privateTab = current.incognito;
  const empty = privateTab || (!desk.bookmarks.length && !desk.recent.length);
  return (
    <div data-ab="home" data-empty={empty ? "" : undefined}>
      <div>
        <div data-ab="welcome">
          {empty && (privateTab ? <ShieldCheckIcon /> : <CompassIcon />)}
          {empty && <h2>{privateTab ? gt`Private tab` : gt`Personal browser`}</h2>}
          {children}
          {privateTab ? (
            <p>{gt`Pages stay out of history and chat. Close all private tabs to end this session. Sites and your network can still see activity.`}</p>
          ) : (
            empty && (
              <p>{gt`Keep pages open as you switch chats. You choose what to share with each agent.`}</p>
            )
          )}
        </div>
        {!privateTab && desk.bookmarks.length > 0 && (
          <>
            <button type="button" data-ab="section" onClick={() => show("bookmarks")}>
              <StarIcon />
              {gt`Bookmarks`}
              <small>{desk.bookmarks.length}</small>
              <ArrowUpRightIcon />
            </button>
            <Destinations pages={desk.bookmarks.slice(0, 4)} go={go} />
          </>
        )}
        {!privateTab && desk.recent.length > 0 && (
          <>
            <button type="button" data-ab="section" onClick={() => show("history")}>
              <HistoryIcon />
              {gt`Recently visited`}
              <small>{desk.recent.length}</small>
              <ArrowUpRightIcon />
            </button>
            <Destinations pages={desk.recent.slice(0, 5)} go={go} />
          </>
        )}
      </div>
    </div>
  );
}

export function SheetFrame({
  title,
  children,
  close,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  const gt = useGT();
  return (
    <section data-ab="sheet" tabIndex={-1} aria-label={title}>
      <header>
        <h2>{title}</h2>
        <Tool label={gt`Close`} onClick={close}>
          <XIcon />
        </Tool>
      </header>
      {children}
    </section>
  );
}

export function Library({
  session,
  bookmarks,
  go,
  close,
  show,
}: {
  session: BrowserSession;
  bookmarks: boolean;
  go: (url: string) => void;
  close: () => void;
  show: (sheet: Sheet) => void;
}) {
  const gt = useGT();
  const [query, search] = useState("");
  const kind = bookmarks ? "bookmarks" : "recent";
  const list = useBrowserState(session).desk[kind];
  const pages = list.filter((page) =>
    (page.title + " " + page.url).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  return (
    <SheetFrame title={bookmarks ? gt`Bookmarks` : gt`History`} close={close}>
      <div data-ab="filter">
        <SearchIcon />
        <input
          aria-label={gt`Filter pages`}
          placeholder={gt`Filter pages`}
          value={query}
          onChange={(event) => search(event.target.value)}
        />
      </div>
      <Destinations pages={pages} go={go} remove={(url) => session.forget(kind, url)} />
      {pages.length === 0 && (
        <p>
          {list.length
            ? gt`No matching pages`
            : bookmarks
              ? gt`Use the star in the address bar to save a page.`
              : gt`Your recent pages will appear here.`}
        </p>
      )}
      {!bookmarks && list.length > 0 && (
        <button type="button" data-ab="action" onClick={() => show("privacy")}>
          <Trash2Icon />
          {gt`Clear browsing data`}
        </button>
      )}
    </SheetFrame>
  );
}

export function BrowsingData({
  session,
  close,
  notice,
}: {
  session: BrowserSession;
  close: () => void;
  notice: (message: string) => void;
}) {
  const gt = useGT();
  const [pending, setPending] = useState(false);
  const [selected, setSelected] = useState({ history: true, logins: false, cache: false });
  const [error, setError] = useState(false);
  async function clear() {
    if (pending || !previewBridge) return;
    setPending(true);
    setError(false);
    try {
      if (selected.logins) await previewBridge.clearCookies(personal, ordinaryProfile);
      if (selected.cache) await previewBridge.clearCache(personal, ordinaryProfile);
      if (selected.history && !session.clearRecent()) {
        setError(true);
      } else {
        close();
        notice(gt`Selected data cleared`);
      }
    } catch {
      setError(true);
    }
    setPending(false);
  }
  return (
    <SheetFrame title={gt`Browsing data`} close={close}>
      <p>{gt`This only affects your personal browser on this computer. Bookmarks, open tabs and agent profiles are kept.`}</p>
      {(["history", "logins", "cache"] as const).map((key) => (
        <label data-ab="check" key={key}>
          <input
            type="checkbox"
            checked={selected[key]}
            disabled={pending}
            onChange={(event) => setSelected({ ...selected, [key]: event.target.checked })}
          />
          <span>
            {key === "history"
              ? gt`History and recently closed tabs`
              : key === "logins"
                ? gt`Cookies and site data. This can sign you out.`
                : gt`Cached files`}
          </span>
        </label>
      ))}
      {error && <p role="alert">{gt`Some data could not be cleared. Try again.`}</p>}
      <div data-ab="buttons">
        <button
          type="button"
          data-ab="action"
          disabled={pending}
          onClick={close}
        >{gt`Cancel`}</button>
        <button
          type="button"
          data-ab="action"
          data-primary=""
          disabled={pending || !Object.values(selected).some(Boolean)}
          onClick={() => void clear()}
        >{gt`Clear selected data`}</button>
      </div>
    </SheetFrame>
  );
}
