import type { DesktopPreviewTabState } from "@t3tools/contracts/ipc";
import {
  addressMatches,
  browserAddress,
  canKeepPage,
  type BrowserDesk,
  type BrowserMatch,
  type BrowserTab,
} from "@t3tools/client-runtime/aleph-browser";
import { resolveSearchUrlTemplate } from "@t3tools/shared/preview";
import { useGT } from "gt-react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ArrowUpRightIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  ExpandIcon,
  GlobeIcon,
  HistoryIcon,
  InfoIcon,
  LockKeyholeIcon,
  MinimizeIcon,
  MinusIcon,
  PanelTopIcon,
  PinIcon,
  PinOffIcon,
  PlusIcon,
  RotateCwIcon,
  SearchIcon,
  MessageSquarePlusIcon,
  Settings2Icon,
  ShieldCheckIcon,
  StarIcon,
  Undo2Icon,
  Volume2Icon,
  VolumeXIcon,
  XIcon,
} from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type RefObject,
  type ReactNode,
} from "react";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
} from "../components/ui/menu";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { observeResize } from "../lib/observeResize";
import { getClientSettings } from "../hooks/useSettings";
import { previewBridge } from "../components/preview/previewBridge";
import {
  desktopState,
  useBrowserState,
  type BrowserSession,
  type PageReport,
} from "./browserSession";

export function Tool({
  label,
  shortcut,
  children,
  ...props
}: ComponentProps<"button"> & { label: string; shortcut?: string }) {
  return (
    <SharedTooltipTrigger
      label={shortcut ? label + "  " + shortcut : label}
      side="bottom"
      render={<button type="button" data-ab="tool" aria-label={label} {...props} />}
    >
      {children}
    </SharedTooltipTrigger>
  );
}

export function Tabs({
  session,
  toggle,
  full,
  resize,
  forced,
  add,
  close,
  menu,
}: {
  menu?: ReactNode;
  session: BrowserSession;
  toggle: () => void;
  full: boolean;
  forced: boolean;
  resize: () => void;
  add: (url?: string, incognito?: boolean) => void;
  close: (id: string) => void;
}) {
  const gt = useGT();
  const { desk, reports } = useBrowserState(session);
  const selected = useRef<HTMLButtonElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the selected tab within the horizontally scrollable strip
  useLayoutEffect(() => {
    const lane = strip.current;
    const active = lane?.children.item(desk.tabs.findIndex((tab) => tab.id === desk.current));
    if (!lane || !active) return;
    const edges = () => {
      lane.toggleAttribute("data-more-left", lane.scrollLeft > 1);
      lane.toggleAttribute(
        "data-more-right",
        lane.scrollWidth - lane.clientWidth - lane.scrollLeft > 1,
      );
    };
    const reveal = () => {
      if (!lane.clientWidth) return;
      const frame = lane.getBoundingClientRect();
      const bounds = active.getBoundingClientRect();
      const inset = Math.min(24, Math.max(3, (frame.width - bounds.width) / 2));
      if (bounds.right > frame.right - inset) lane.scrollLeft += bounds.right - frame.right + inset;
      else if (bounds.left < frame.left + inset)
        lane.scrollLeft += bounds.left - frame.left - inset;
      edges();
    };
    // A clipped close control looks like a button for the next (visible)
    // tab. Keep the title clickable, reveal controls only when in view.
    const crops = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          entry.target.toggleAttribute("data-clipped", entry.intersectionRatio < 0.9);
        }
      },
      { root: lane, threshold: 0.9 },
    );
    for (const tab of lane.children) crops.observe(tab);
    reveal();
    lane.addEventListener("scroll", edges, { passive: true });
    const disconnect = observeResize([active, lane], reveal);
    return () => {
      disconnect();
      crops.disconnect();
      lane.removeEventListener("scroll", edges);
    };
  }, [desk.current, desk.tabs]);
  return (
    <div data-ab="tabs">
      <div
        data-ab="scroll"
        role="tablist"
        aria-label={gt`Tabs`}
        ref={strip}
        onWheel={(event) => {
          if (!event.deltaX && strip.current) strip.current.scrollLeft += event.deltaY;
        }}
      >
        {desk.tabs.map((tab, i) => {
          const active = desk.current === tab.id;
          const state = desktopState(reports.get(tab.id));
          const title = tab.title || (tab.incognito ? gt`Private tab` : gt`New tab`);
          const icon = state?.favicon;
          return (
            <div
              data-ab="tab"
              data-active={active ? "" : undefined}
              key={tab.id}
              onAuxClick={(event) => {
                if (event.button === 1) close(tab.id);
              }}
            >
              <SharedTooltipTrigger
                label={title}
                side="bottom"
                render={
                  <button
                    type="button"
                    ref={active ? selected : undefined}
                    role="tab"
                    aria-selected={active}
                    tabIndex={active ? 0 : -1}
                    onClick={() => session.select(tab.id)}
                    onKeyDown={(event) => {
                      const count = desk.tabs.length;
                      const dest =
                        event.key === "ArrowRight"
                          ? (i + 1) % count
                          : event.key === "ArrowLeft"
                            ? (i + count - 1) % count
                            : event.key === "Home"
                              ? 0
                              : event.key === "End"
                                ? count - 1
                                : null;
                      if (dest !== null) {
                        event.preventDefault();
                        session.select(desk.tabs[dest]!.id);
                        requestAnimationFrame(() => selected.current?.focus());
                      }
                      if (event.key === "Delete") close(tab.id);
                    }}
                  />
                }
              >
                {tab.incognito ? (
                  <ShieldCheckIcon aria-label={gt`Private tab`} />
                ) : tab.pinned ? (
                  <PinIcon aria-label={gt`Pinned`} />
                ) : icon?.pageUrl === tab.url && icon.dataUrl.startsWith("data:image/") ? (
                  <img src={icon.dataUrl} alt="" draggable={false} />
                ) : (
                  <GlobeIcon />
                )}
                <bdi>{title}</bdi>
              </SharedTooltipTrigger>
              {(state?.audible || state?.audioMuted) && (
                <Tool
                  label={state.audioMuted ? gt`Unmute tab` : gt`Mute tab`}
                  onClick={() =>
                    void previewBridge
                      ?.setAudioMuted(tab.id, !state.audioMuted)
                      .catch(() => undefined)
                  }
                >
                  {state.audioMuted ? <VolumeXIcon /> : <Volume2Icon />}
                </Tool>
              )}
              <Tool label={gt`Close tab`} shortcut="Ctrl+W" onClick={() => close(tab.id)}>
                <XIcon />
              </Tool>
            </div>
          );
        })}
      </div>
      <Tool label={gt`New tab`} shortcut="Ctrl+T" onClick={() => add()}>
        <PlusIcon />
      </Tool>
      <span data-ab="spacer" className="drag-region" />
      {menu}
      {!forced && (
        <Tool label={full ? gt`Show beside chat` : gt`Expand browser`} onClick={resize}>
          {full ? <MinimizeIcon /> : <ExpandIcon />}
        </Tool>
      )}
      <Tool label={gt`Minimize browser`} shortcut="Ctrl+Shift+U" onClick={toggle}>
        <MinusIcon />
      </Tool>
    </div>
  );
}

export function Address({
  tab,
  desk,
  field,
  go,
  choose,
  save,
  error,
}: {
  tab: BrowserTab;
  desk: BrowserDesk;
  field: RefObject<HTMLInputElement | null>;
  go: (url: string) => void;
  choose: (id: string) => void;
  save: () => void;
  error: (text: string) => void;
}) {
  const gt = useGT();
  const [edit, setEdit] = useState<string | null>(null);
  const [index, highlight] = useState(-1);
  const choices = edit === null ? [] : addressMatches(desk, edit);
  const listId = useId();
  const saved = desk.bookmarks.some((p) => p.url === tab.url);
  const secure = tab.url.startsWith("https:");
  const label = gt`Search or enter an address`;
  const accept = (choice?: BrowserMatch) => {
    const url =
      choice?.url ?? browserAddress(edit ?? tab.url, resolveSearchUrlTemplate(getClientSettings()));
    if (!url) {
      error(
        gt`Enter a web address or a search. Only HTTP and HTTPS links without credentials are supported.`,
      );
      return;
    }
    field.current?.closest<HTMLElement>("[data-aleph-browser]")?.focus({ preventScroll: true });
    setEdit(null);
    highlight(-1);
    if (choice?.id) choose(choice.id);
    else go(url);
  };
  return (
    <div data-ab="address">
      {tab.incognito ? (
        <ShieldCheckIcon aria-label={gt`Private tab`} />
      ) : !tab.url || edit !== null ? (
        <SearchIcon />
      ) : secure ? (
        <LockKeyholeIcon aria-label="HTTPS" />
      ) : (
        <InfoIcon aria-label="HTTP" />
      )}
      <input
        ref={field}
        type="text"
        role="combobox"
        dir="ltr"
        spellCheck={false}
        aria-autocomplete="list"
        aria-label={label}
        placeholder={label}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        aria-expanded={choices.length > 0}
        aria-controls={choices.length ? listId : undefined}
        aria-activedescendant={choices[index] ? listId + index : undefined}
        value={edit ?? tab.url}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={(event) => {
          setEdit(null);
          highlight(-1);
          event.currentTarget.scrollLeft = 0;
        }}
        onChange={(event) => {
          setEdit(event.target.value);
          highlight(-1);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") {
            event.preventDefault();
            accept(choices[index]);
          }
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setEdit(null);
            highlight(-1);
            field.current
              ?.closest<HTMLElement>("[data-aleph-browser]")
              ?.focus({ preventScroll: true });
          }
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (edit === null) setEdit("");
            const count = choices.length;
            highlight((old) =>
              event.key === "ArrowDown"
                ? old >= count - 1
                  ? -1
                  : old + 1
                : old < 0
                  ? count - 1
                  : old - 1,
            );
          }
        }}
      />
      {!tab.url &&
        (edit ? (
          <Tool
            label={gt`Go`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => accept()}
          >
            <ArrowUpRightIcon />
          </Tool>
        ) : (
          <kbd>Ctrl L</kbd>
        ))}
      {tab.url && !tab.incognito && canKeepPage(tab.url) && (
        <Tool
          label={saved ? gt`Remove bookmark` : gt`Bookmark this page`}
          shortcut="Ctrl+D"
          aria-pressed={saved}
          onClick={save}
        >
          <StarIcon fill={saved ? "currentColor" : "none"} />
        </Tool>
      )}
      {choices.length > 0 && (
        <div data-ab="suggestions" role="listbox" id={listId} aria-label={gt`Suggestions`}>
          {choices.map((item, i) => (
            <button
              type="button"
              key={item.url}
              role="option"
              aria-selected={i === index}
              id={listId + i}
              tabIndex={-1}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => accept(item)}
            >
              {item.kind === "tab" ? (
                <PanelTopIcon />
              ) : item.kind === "bookmark" ? (
                <StarIcon />
              ) : (
                <HistoryIcon />
              )}
              <span>
                <bdi>{item.title}</bdi>
                <small dir="ltr">{item.url}</small>
              </span>
              {item.kind === "tab" ? <small>{gt`Switch`}</small> : <ArrowUpRightIcon />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export type Sheet = "history" | "bookmarks" | "share" | "privacy" | "find" | null;
export type Navigation =
  | "goBack"
  | "goForward"
  | "refresh"
  | "stopLoading"
  | "hardReload"
  | "zoomIn"
  | "zoomOut"
  | "resetZoom";

export function PageMenu({
  session,
  state,
  show,
  run,
  add,
  reopen,
  copy,
  external,
}: {
  session: BrowserSession;
  state: DesktopPreviewTabState | undefined;
  show: (sheet: Sheet) => void;
  run: (operation: Navigation) => void;
  add: (url: string, incognito: boolean) => void;
  reopen: () => void;
  copy: () => void;
  external: () => void;
}) {
  const gt = useGT();
  const { desk, current: tab } = useBrowserState(session);
  return (
    <Menu>
      <SharedTooltipTrigger
        label={gt`Browser menu`}
        side="bottom"
        render={<MenuTrigger aria-label={gt`Browser menu`} data-ab="tool" />}
      >
        <EllipsisIcon />
      </SharedTooltipTrigger>
      <MenuPopup align="end" className="min-w-[14rem]" data-aleph-browser-menu="">
        <MenuItem onClick={() => add("", !tab.incognito)}>
          {tab.incognito ? <GlobeIcon /> : <ShieldCheckIcon />}
          {tab.incognito ? gt`New regular tab` : gt`New private tab`}
          {!tab.incognito && <MenuShortcut>Ctrl+Shift+N</MenuShortcut>}
        </MenuItem>
        <MenuItem disabled={!desk.closed.length || tab.incognito} onClick={reopen}>
          <Undo2Icon />
          {gt`Reopen closed tab`}
          <MenuShortcut>Ctrl+Shift+T</MenuShortcut>
        </MenuItem>
        {tab.url && (
          <>
            <MenuItem onClick={() => add(tab.url, tab.incognito)}>
              <CopyIcon />
              {gt`Duplicate tab`}
            </MenuItem>
            {!tab.incognito && canKeepPage(tab.url) && (
              <MenuItem onClick={() => session.pin()}>
                {tab.pinned ? <PinOffIcon /> : <PinIcon />}
                {tab.pinned ? gt`Unpin tab` : gt`Pin tab`}
              </MenuItem>
            )}
            <MenuSeparator />
            <MenuItem onClick={() => show("find")} disabled={state?.navStatus.kind !== "Success"}>
              <SearchIcon />
              {gt`Find on page`}
              <MenuShortcut>Ctrl+F</MenuShortcut>
            </MenuItem>
            <div className="flex items-center justify-between gap-1 px-2 py-1">
              <span className="text-sm">{gt`Zoom`}</span>
              <div className="flex items-center">
                <Tool disabled={!state} label={gt`Zoom out`} onClick={() => run("zoomOut")}>
                  <MinusIcon />
                </Tool>
                <button
                  type="button"
                  data-ab="zoom"
                  disabled={!state}
                  aria-label={gt`Reset zoom`}
                  onClick={() => run("resetZoom")}
                >
                  {Math.round((state?.zoomFactor ?? 1) * 100)}%
                </button>
                <Tool disabled={!state} label={gt`Zoom in`} onClick={() => run("zoomIn")}>
                  <PlusIcon />
                </Tool>
              </div>
            </div>
            {!tab.incognito && (
              <>
                <MenuItem onClick={copy}>
                  <CopyIcon />
                  {gt`Copy link`}
                </MenuItem>
                <MenuItem onClick={external}>
                  <ExternalLinkIcon />
                  {gt`Open in system browser`}
                </MenuItem>
              </>
            )}
          </>
        )}
        {!tab.incognito && (
          <>
            <MenuSeparator />
            <MenuItem onClick={() => show("bookmarks")}>
              <StarIcon />
              {gt`Bookmarks`}
            </MenuItem>
            <MenuItem onClick={() => show("history")}>
              <HistoryIcon />
              {gt`History`}
              <MenuShortcut>Ctrl+H</MenuShortcut>
            </MenuItem>
            <MenuItem onClick={() => show("privacy")}>
              <Settings2Icon />
              {gt`Browsing data`}
            </MenuItem>
          </>
        )}
      </MenuPopup>
    </Menu>
  );
}

export function NavigationBar(props: {
  session: BrowserSession;
  field: RefObject<HTMLInputElement | null>;
  report: PageReport;
  show: (sheet: Sheet) => void;
  run: (operation: Navigation) => void;
  add: (url?: string, incognito?: boolean) => void;
  reopen: () => void;
  save: () => void;
  error: (text: string) => void;
  go: (url: string) => void;
  copy: () => void;
  external: () => void;
}) {
  const { session, field, go, save, error, report, show, run } = props;
  const gt = useGT();
  const { desk, current: tab } = useBrowserState(session);
  const state = desktopState(report);
  const loading = state?.navStatus.kind === "Loading";
  const failed = report === "failed";
  const share =
    !tab.incognito &&
    canKeepPage(tab.url) &&
    state?.navStatus.kind === "Success" &&
    state.navStatus.url === tab.url;
  return (
    <div data-ab="nav">
      <Tool label={gt`Back`} disabled={!state?.canGoBack} onClick={() => run("goBack")}>
        <ChevronLeftIcon />
      </Tool>
      <Tool label={gt`Forward`} disabled={!state?.canGoForward} onClick={() => run("goForward")}>
        <ChevronRightIcon />
      </Tool>
      <Tool
        label={loading ? gt`Stop loading` : gt`Reload`}
        disabled={!tab.url || (!state && !failed)}
        onClick={() => (failed ? go(tab.url) : run(loading ? "stopLoading" : "refresh"))}
      >
        {loading ? <XIcon /> : <RotateCwIcon />}
      </Tool>
      <Address
        key={tab.id}
        tab={tab}
        field={field}
        go={go}
        choose={(id) => session.select(id)}
        desk={desk}
        save={save}
        error={error}
      />
      {!tab.incognito && (
        <Tool
          label={gt`Share with a chat`}
          disabled={!share}
          data-ab-share=""
          onClick={() => show("share")}
        >
          <MessageSquarePlusIcon />
        </Tool>
      )}
      <PageMenu {...props} state={state} />
    </div>
  );
}

export function FindBar({ id, close }: { id: string; close: () => void }) {
  const gt = useGT();
  const [value, setValue] = useState("");
  const [count, setCount] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const find = (text: string, forward: boolean, newSession: boolean) => {
    if (!text) {
      setCount("");
      void previewBridge?.stopFindInPage(id).catch(() => undefined);
    } else {
      void previewBridge?.findInPage(id, text, { forward, newSession }).catch(() => setCount(""));
    }
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scope Chromium find events and highlighting to the visible search row
  useEffect(() => {
    field.current?.focus();
    const off = previewBridge?.onFindResult((result) => {
      if (result.tabId === id) setCount(result.activeMatchOrdinal + " / " + result.matches);
    });
    return () => {
      off?.();
      void previewBridge?.stopFindInPage(id).catch(() => undefined);
    };
  }, [id]);
  return (
    <div data-ab="find">
      <SearchIcon />
      <input
        ref={field}
        aria-label={gt`Find on page`}
        placeholder={gt`Find on page`}
        value={value}
        onChange={(event) => {
          setValue(event.target.value);
          find(event.target.value, true, true);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            find(value, !event.shiftKey, false);
          }
        }}
      />
      <small role="status">{value && count}</small>
      <Tool disabled={!value} label={gt`Previous match`} onClick={() => find(value, false, false)}>
        <ArrowUpIcon />
      </Tool>
      <Tool disabled={!value} label={gt`Next match`} onClick={() => find(value, true, false)}>
        <ArrowDownIcon />
      </Tool>
      <Tool label={gt`Close`} onClick={close}>
        <XIcon />
      </Tool>
    </div>
  );
}
