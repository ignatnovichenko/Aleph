import { canKeepPage, website } from "@t3tools/client-runtime/aleph-browser";
import {
  browserShortcut,
  BROWSER_COMMAND_PREFIX,
  type BrowserCommand,
} from "@t3tools/shared/aleph-browser-keys";
import { useGT } from "gt-react";
import { CircleAlertIcon, RotateCwIcon } from "lucide-react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { previewBridge } from "../components/preview/previewBridge";
import { observeResize } from "../lib/observeResize";
import { BrowserGuest } from "./BrowserGuest";
import { BrowserSession, desktopState, useBrowserState, livePages } from "./browserSession";
import {
  Address,
  FindBar,
  NavigationBar,
  PageMenu,
  Tabs,
  type Navigation,
  type Sheet,
} from "./BrowserControls";
import { BrowsingData, Library, StartPage } from "./Library";
import { Share } from "./Share";
import "./browser.css";

const widthKey = "aleph:personal-browser:width";
const MIN_PANE = 348;
const MIN_CHAT = 486;

function initialWidth() {
  try {
    const width = Number(localStorage.getItem(widthKey));
    if (Number.isFinite(width) && width >= MIN_PANE) return width;
  } catch {
    /* No persistent preferences. */
  }
  return 0;
}

function usePanelSize(visible: boolean) {
  const panel = useRef<HTMLElement>(null);
  const [available, setAvailable] = useState(0);
  const [desired, setDesired] = useState(initialWidth);
  const [expand, setExpand] = useState(false);
  const [drag, setDrag] = useState<{ x: number; width: number } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measure the actual sidebar gap as the rail collapses or changes width
  useLayoutEffect(() => {
    const wrapper = panel.current?.parentElement;
    if (!wrapper || !visible) return;
    const sidebar = wrapper.querySelector<HTMLElement>('[data-slot="sidebar-gap"]');
    const sync = () => {
      const rail = sidebar?.getBoundingClientRect().width ?? 0;
      // The visible rail includes its own gutter. A collapsed rail needs a left gap.
      setAvailable(Math.max(0, Math.round(wrapper.clientWidth - (rail || 7) - 7)));
    };
    sync();
    return observeResize(sidebar ? [wrapper, sidebar] : [wrapper], sync);
  }, [visible]);

  const forced = available < MIN_PANE + MIN_CHAT + 7;
  const full = forced || expand;
  const max = Math.max(MIN_PANE, available - MIN_CHAT - 7);
  const clamp = (width: number) => Math.round(Math.max(MIN_PANE, Math.min(width, max)));
  const width = full ? available : clamp(desired || Math.min(640, available * 0.435));
  function remember(width: number) {
    setDesired(width);
    try {
      localStorage.setItem(widthKey, String(width));
    } catch {
      /* Session only. */
    }
  }
  return {
    panel,
    width,
    max,
    full,
    forced,
    resize: () => setExpand(!expand),
    drag,
    setDrag,
    setDesired,
    clamp,
    remember,
  };
}

export default function BrowserPane({ visible, toggle }: { visible: boolean; toggle: () => void }) {
  const gt = useGT();
  const [session] = useState(() => new BrowserSession());
  const { desk, reports, privateGroup, storageFailed, current } = useBrowserState(session);
  const report = reports.get(current.id);
  const state = desktopState(report);
  const field = useRef<HTMLInputElement>(null);
  const size = usePanelSize(visible);
  const { panel, width, full, forced, max, resize, setDrag, drag, setDesired, clamp, remember } =
    size;
  const [overlay, setOverlay] = useState<{ id: string; url: string; mode: Sheet } | null>(null);
  const pageReady = state?.navStatus.kind === "Success" && state.navStatus.url === current.url;
  const mode =
    visible &&
    overlay?.id === current.id &&
    overlay.url === current.url &&
    (pageReady || (overlay.mode !== "find" && overlay.mode !== "share"))
      ? overlay.mode
      : null;
  // Invalidate a prepared excerpt when the page reloads, even at the same address.
  if (overlay !== null && mode === null) setOverlay(null);
  const [message, setMessage] = useState("");
  const messageTimer = useRef<number | null>(null);
  const error = gt`This action is unavailable. Try again.`;
  const tabLimit = gt`Tab limit reached. Close a tab to open another.`;
  function notice(text: string) {
    if (messageTimer.current !== null) clearTimeout(messageTimer.current);
    setMessage(text);
    messageTimer.current = window.setTimeout(() => setMessage(""), 3800);
  }
  const show = (next: Sheet) => {
    setOverlay(next ? { id: current.id, url: current.url, mode: next } : null);
    setMessage("");
  };
  const dismiss = () => show(null);
  const minimize = () => {
    dismiss();
    session.flush();
    toggle();
  };
  function focus() {
    field.current?.focus();
    field.current?.select();
  }
  function add(url = "", incognito?: boolean) {
    dismiss();
    if (!session.create(url, incognito ?? current.incognito)) notice(tabLimit);
  }
  function close(id: string) {
    if (current.id === id) dismiss();
    if (!current.url && !current.incognito && desk.tabs.length === 1) minimize();
    session.close(id);
  }
  function save() {
    if (current.incognito || !canKeepPage(current.url)) return;
    if (!session.bookmark()) notice(gt`Remove a bookmark to save another page.`);
  }
  function reopen() {
    if (current.incognito) return;
    dismiss();
    if (!session.reopen()) notice(session.hasSpace ? gt`No recently closed tabs` : tabLimit);
  }
  function go(url: string) {
    dismiss();
    session.navigate(url);
  }
  function run(operation: Navigation) {
    if (!previewBridge || !current.url) return;
    if (report === "failed" && (operation === "refresh" || operation === "hardReload"))
      return go(current.url);
    void previewBridge[operation](current.id).catch(() => notice(error));
  }

  const act = useEffectEvent((command: BrowserCommand) => {
    switch (command) {
      case "new":
        add();
        break;
      case "private":
        add("", true);
        break;
      case "toggle":
        minimize();
        break;
      case "close":
        close(current.id);
        break;
      case "address":
        dismiss();
        requestAnimationFrame(focus);
        break;
      case "find":
        if (state?.navStatus.kind === "Success") {
          if (mode === "find")
            panel.current?.querySelector<HTMLInputElement>("[data-ab~=find] input")?.select();
          else show("find");
        }
        break;
      case "bookmark":
        save();
        break;
      case "history":
        if (!current.incognito) show("history");
        break;
      case "reopen":
        reopen();
        break;
      case "back":
        if (state?.canGoBack) run("goBack");
        break;
      case "forward":
        if (state?.canGoForward) run("goForward");
        break;
      case "larger":
        run("zoomIn");
        break;
      case "smaller":
        run("zoomOut");
        break;
      case "reset":
        run("resetZoom");
        break;
      case "reload":
        run("refresh");
        break;
      case "hardReload":
        run("hardReload");
        break;
      case "next":
      case "previous": {
        const offset = desk.tabs.findIndex((tab) => tab.id === current.id);
        const delta = command === "next" ? 1 : -1;
        dismiss();
        session.select(desk.tabs[(offset + delta + desk.tabs.length) % desk.tabs.length]!.id);
      }
    }
  });

  const reachedLimit = useEffectEvent(() => notice(tabLimit));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep personal links and document persistence independent from the active chat
  useEffect(() => {
    const off = previewBridge?.onOpenLink(({ tabId, url, background }) => {
      const source = session.read().desk.tabs.find((tab) => tab.id === tabId);
      if (!source || !website(url)) return;
      if (!session.create(url, source.incognito, background || source.id !== session.current.id))
        reachedLimit();
    });
    window.addEventListener("pagehide", session.flush);
    return () => {
      session.flush();
      if (messageTimer.current !== null) window.clearTimeout(messageTimer.current);
      window.removeEventListener("pagehide", session.flush);
      off?.();
    };
  }, [session]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the host and a focused native page on the same shortcuts without stealing keys from the chat
  useLayoutEffect(() => {
    if (!visible) return;
    const keydown = (event: KeyboardEvent) => {
      if (
        event.isComposing ||
        event.defaultPrevented ||
        !(event.target instanceof Node) ||
        !panel.current?.contains(event.target)
      )
        return;
      if (event.key === "Escape" && mode) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setOverlay(null);
        return;
      }
      const command = browserShortcut(event, navigator.platform.startsWith("Mac"));
      if (!command || command === "toggle") return;
      event.stopImmediatePropagation();
      event.preventDefault();
      if (!event.repeat) act(command);
    };
    window.addEventListener("keydown", keydown, true);
    const off = window.desktopBridge?.onMenuAction((action) => {
      const prefix = BROWSER_COMMAND_PREFIX + session.current.id + ":";
      if (action.startsWith(prefix)) act(action.slice(prefix.length) as BrowserCommand);
    });
    return () => {
      off?.();
      window.removeEventListener("keydown", keydown, true);
    };
  }, [visible, mode, session, panel]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- return native focus to the selected tab or to the app when the user minimizes the browser
  useLayoutEffect(() => {
    if (!visible) {
      if (
        document.activeElement === document.body ||
        panel.current?.contains(document.activeElement)
      ) {
        document
          .querySelector<HTMLElement>("[data-aleph-browser-toggle]")
          ?.focus({ preventScroll: true });
      }
      return;
    }
    const selected = session.read().desk.tabs.find((tab) => tab.id === desk.current);
    if (!selected?.url) {
      field.current?.focus();
      field.current?.select();
    } else if (!panel.current?.contains(document.activeElement))
      panel.current?.focus({ preventScroll: true });
  }, [visible, desk.current, panel, session]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep focus in the browser after the active sheet disappears, without moving focus out of another editor
  useLayoutEffect(() => {
    if (!visible || !panel.current) return;
    if (mode && mode !== "find") {
      const sheet = panel.current.querySelector<HTMLElement>("[data-ab~=sheet]");
      if (sheet && !sheet.contains(document.activeElement)) sheet.focus({ preventScroll: true });
    } else if (document.activeElement === document.body) {
      panel.current.focus({ preventScroll: true });
    }
  }, [mode, visible, panel]);

  const failed = report === "failed" || state?.navStatus.kind === "LoadFailed";
  const loading =
    !!current.url &&
    !failed &&
    (!state || state.navStatus.kind === "Idle" || state.navStatus.kind === "Loading");
  const shared =
    mode === "share" &&
    !current.incognito &&
    canKeepPage(current.url) &&
    state?.navStatus.kind === "Success";
  const hiddenPage = mode !== null && mode !== "find" && !shared;
  const copy = () => {
    if (!current.incognito && current.url)
      void navigator.clipboard.writeText(current.url).then(
        () => notice(gt`Link copied`),
        () => notice(error),
      );
  };
  const external = () => {
    if (!current.incognito && website(current.url))
      void window.desktopBridge
        ?.openExternal(current.url)
        .then((success) => {
          if (!success) notice(error);
        })
        .catch(() => notice(error));
  };

  return (
    <aside
      ref={panel}
      tabIndex={-1}
      aria-label={gt`Personal browser`}
      data-aleph-browser=""
      data-browser-surface-overlay={visible ? current.id : undefined}
      id={visible && full ? "aleph-browser-expanded" : undefined}
      data-expanded={full ? "" : undefined}
      data-private={current.incognito ? "" : undefined}
      data-resizing={drag ? "" : undefined}
      style={{ width }}
      hidden={!visible}
      inert={!visible}
    >
      {!full && (
        <div
          data-ab="edge"
          role="separator"
          aria-label={gt`Browser width`}
          aria-orientation="vertical"
          tabIndex={0}
          aria-valuemin={MIN_PANE}
          aria-valuemax={max}
          aria-valuenow={width}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            setDrag({ x: event.clientX, width });
          }}
          onPointerMove={(event) => {
            if (drag) setDesired(clamp(drag.width - event.clientX + drag.x));
          }}
          onLostPointerCapture={() => {
            if (drag) remember(width);
            setDrag(null);
          }}
          onDoubleClick={() => remember(0)}
          onKeyDown={(event) => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            remember(clamp(width + (event.key === "ArrowLeft" ? 24 : -24)));
          }}
        />
      )}
      <div data-ab="frame">
        <Tabs
          session={session}
          toggle={minimize}
          full={full}
          forced={forced}
          resize={resize}
          add={add}
          close={close}
          menu={
            !current.url && (
              <PageMenu
                session={session}
                state={state}
                show={show}
                run={run}
                add={add}
                reopen={reopen}
                copy={copy}
                external={external}
              />
            )
          }
        />
        {current.url && (
          <NavigationBar
            session={session}
            field={field}
            report={report}
            show={show}
            run={run}
            add={add}
            reopen={reopen}
            save={save}
            error={notice}
            go={go}
            copy={copy}
            external={external}
          />
        )}
        {mode === "find" && <FindBar key={current.id} id={current.id} close={dismiss} />}
        <div data-ab="view">
          {livePages(desk.tabs).map((tab) => (
            <BrowserGuest
              key={tab.id}
              tab={tab}
              session={session}
              group={privateGroup}
              shown={visible && current.id === tab.id && !failed && !hiddenPage}
            />
          ))}
          {!mode && !current.url && (
            <StartPage session={session} go={go} show={show}>
              <Address
                key={current.id}
                tab={current}
                field={field}
                go={go}
                choose={(id) => session.select(id)}
                desk={desk}
                save={save}
                error={notice}
              />
            </StartPage>
          )}
          {!mode && failed && (
            <div data-ab="welcome error">
              <CircleAlertIcon />
              <h2>{gt`This page could not be loaded`}</h2>
              <p>
                {state?.navStatus.kind === "LoadFailed"
                  ? state.navStatus.description
                  : gt`There was a problem starting the page.`}
              </p>
              <button type="button" data-ab="action" onClick={() => run("refresh")}>
                <RotateCwIcon />
                {gt`Try again`}
              </button>
            </div>
          )}
          {loading && !mode && (
            <div data-ab="progress" role="progressbar" aria-label={gt`Loading page`} />
          )}
          {(mode === "bookmarks" || mode === "history") && (
            <Library
              key={mode}
              session={session}
              bookmarks={mode === "bookmarks"}
              go={go}
              close={dismiss}
              show={show}
            />
          )}
          {mode === "privacy" && <BrowsingData session={session} close={dismiss} notice={notice} />}
          {shared && (
            <Share
              key={current.id}
              session={session}
              tab={current}
              close={dismiss}
              done={(open) => {
                dismiss();
                if (open || full) minimize();
                else notice(gt`Added to draft`);
              }}
            />
          )}
          {(message || storageFailed) && (
            <div data-ab="status" role="status">
              {message || gt`Changes could not be saved on this computer.`}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
