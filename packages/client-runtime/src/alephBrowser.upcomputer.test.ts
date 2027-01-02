import { describe, expect, it } from "vite-plus/test";
import {
  addTab,
  addressMatches,
  browserAddress,
  browserTab,
  canKeepPage,
  changeTab,
  closeBrowserTab,
  reopenPage,
  restoreDesk,
  selectTab,
  serializeDesk,
  toggleBookmark,
  visitedPage,
} from "./alephBrowser.ts";

const site = "https://example.org/report";
const other = "https://example.org/report/march";
const fresh = () => restoreDesk(null, () => "first");
const regular = () => visitedPage(fresh(), "first", site, "Отчёт за март", true);

describe("personal browser", () => {
  it("uses the chosen search engine without sending pasted credentials or other protocols to it", () => {
    const search = "https://example.org/?q=%s";
    expect(browserAddress("a b", search)).toBe("https://example.org/?q=a%20b");
    expect(browserAddress("localhost:3478/a", search)).toBe("http://localhost:3478/a");
    for (const raw of [
      "file:///tmp/x",
      "javascript:void(0)",
      "http://name:pw@example.org/",
      "name:pw@example.org",
      "data:text/html,x",
    ])
      expect(browserAddress(raw, search)).toBeNull();
  });

  it("keeps a private visit out of all saved data, tab suggestions and undo", () => {
    const start = toggleBookmark(regular(), "first");
    const opened = addTab(start, browserTab("private", other, true));
    const visit = visitedPage(opened, "private", other, "Classified", true);
    expect(addressMatches(visit, "")).toEqual([]);
    expect(changeTab(visit, "private", { pinned: true })).toBe(visit);
    expect(toggleBookmark(visit, "private")).toBe(visit);
    expect(addressMatches(selectTab(visit, "first"), "Classified")).toEqual([]);
    expect(serializeDesk(visit)).not.toContain("Classified");
    expect(restoreDesk(serializeDesk(visit), () => "new").tabs).toHaveLength(1);
    expect(closeBrowserTab(visit, "private", "fallback").closed).toHaveLength(0);
  });

  it("skips sign-in redirects and ignores late reports for a closed tab", () => {
    for (const url of [
      site + "?code=secret",
      site + "?accessToken=secret",
      site + "?session_id=secret",
      site + "#access-token=secret",
      site + "#access_token=secret",
      site + "#/login?ID_TOKEN=secret",
    ]) {
      expect(canKeepPage(url)).toBe(false);
      const during = visitedPage(regular(), "first", url, "Sign in", true);
      expect(serializeDesk(during)).not.toContain("secret");
      expect(toggleBookmark(during, "first")).toBe(during);
      const done = closeBrowserTab(during, "first", "blank");
      expect(done.current).toBe("blank");
      expect(done.closed).toEqual([]);
      expect(visitedPage(done, "first", other, "Old guest", true)).toBe(done);
    }
  });

  it("does not restore forgotten history or reorder pages for background title changes", () => {
    const desk = visitedPage(
      addTab(regular(), browserTab("second")),
      "second",
      other,
      "Other",
      true,
    );
    const changed = visitedPage(desk, "first", site, "Updated", true, true);
    expect(changed.recent).toEqual([
      { url: other, title: "Other" },
      { url: site, title: "Updated" },
    ]);
    const cleared = { ...changed, recent: [] };
    const again = visitedPage(cleared, "first", site, "(1) Updated", true, true);
    expect(again.recent).toEqual([]);
    expect(again.tabs[0]?.title).toBe("(1) Updated");
  });

  it("de-duplicates suggestions, restores the selected tab lazily and keeps pins", () => {
    const saved = toggleBookmark(regular(), "first");
    const desk = addTab(saved, browserTab("second", other, false, "Другой"));
    const pinned = changeTab(desk, "second", { pinned: true });
    expect(addressMatches(pinned, "ОТЧЁТ март")).toEqual([
      expect.objectContaining({ kind: "tab", id: "first" }),
    ]);
    let index = 0;
    const restored = restoreDesk(serializeDesk(pinned), () => String(++index));
    expect(restored.current).toBe("1");
    expect(restored.tabs[0]).toMatchObject({ url: other, pinned: true, live: false });
    expect(selectTab(restored, "1").tabs.map((t) => t.live)).toEqual([true, false]);
    const closed = closeBrowserTab(restored, "1", "blank");
    expect(closed.tabs[0]).toMatchObject({ id: "2", url: site, live: true });
    expect(reopenPage(closed, "third").tabs[1]).toMatchObject({ url: other, live: true });
  });

  it("starts clean with malformed or unsupported persistent state", () => {
    for (const raw of [
      "{",
      '{"version":99}',
      '{"version":1,"tabs":[0,{"url":"file:///x"},null,{"url":"https://example.org/","incognito":true}]}',
    ])
      expect(restoreDesk(raw, () => "first")).toEqual(fresh());
  });
});
