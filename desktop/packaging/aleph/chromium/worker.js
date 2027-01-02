// Nothing is written to storage. Native messaging keeps this worker alive
// only while the owner has active, short-lived shares.
const pages = new Map();
let port = null,
  linked = false;
const tell = (page, message) =>
  chrome.tabs
    .sendMessage(page.tab, { token: page.token, ...message }, { documentId: page.doc })
    .catch(() => null);
const recent = new Map();
const badge = (tab, text) => {
  void chrome.action.setBadgeText({ tabId: tab, text }).catch(() => {});
};
function publish() {
  void chrome.runtime.sendMessage({ type: "refresh" }).catch(() => {});
}
function remove(tab, local = true) {
  const page = pages.get(tab);
  if (!page) return;
  pages.delete(tab);
  clearTimeout(page.timer);
  badge(tab, "");
  if (local && port) port.postMessage({ kind: "drop", token: page.token });
  void tell(page, { action: "revoke" });
  if (!pages.size && port) {
    port.disconnect();
    port = null;
    linked = false;
  }
  publish();
}
function connect() {
  if (port) return;
  const native = chrome.runtime.connectNative("one.lab.aleph");
  port = native;
  native.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    if (port !== native) return;
    port = null;
    linked = false;
    for (const tab of [...pages.keys()]) {
      recent.set(tab, "offline");
      remove(tab, false);
    }
    publish();
  });
  native.onMessage.addListener((msg) => {
    if (port !== native) return;
    if (msg.kind === "connected") {
      linked = true;
      publish();
      return;
    }
    const p = [...pages.values()].find((x) => x.token === msg.token);
    if (!p) return;
    if (msg.kind === "drop") {
      remove(p.tab, false);
      return;
    }
    if (msg.kind === "ack") {
      p.ready = true;
      badge(p.tab, "•");
      publish();
      return;
    }
    if (msg.kind !== "draft" || !p.ready || p.until < Date.now()) return;
    for (const f of p.fields) if (!f.used) delete f.value;
    if (typeof msg.answer === "string") p.answer = msg.answer.slice(0, 6000);
    for (const suggestion of msg.values ?? []) {
      const field = p.fields.find((f) => f.id === suggestion.id);
      if (
        field &&
        !field.used &&
        typeof suggestion.value === "string" &&
        suggestion.value.length <= field.max
      )
        field.value = suggestion.value;
    }
    p.revision++;
    badge(p.tab, "1");
    publish();
  });
}
function current(page) {
  if (page && page.until <= Date.now()) {
    remove(page.tab);
    return null;
  }
  return page;
}
async function request(m) {
  const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!active?.id || active.incognito || active.id !== m.tab) throw Error();
  const tab = active.id;
  const page = current(pages.get(tab));
  if (m.action === "state") {
    const error = recent.get(tab);
    recent.delete(tab);
    if (page && !(await tell(page, { action: "check" }))?.ok) {
      if (pages.get(tab) === page) remove(tab);
      return { error: "expired" };
    }
    const p = current(pages.get(tab));
    return {
      page: p
        ? {
            origin: p.origin,
            ready: linked && p.ready,
            answer: p.answer,
            fields: p.fields,
            token: p.token,
            revision: p.revision,
            until: p.until,
          }
        : null,
      others: [...pages.values()]
        .filter((x) => x.tab !== tab && x.ready)
        .map((x) => ({ tab: x.tab, origin: x.origin })),
      error,
    };
  }
  if (m.action === "drop") {
    if (page && m.token !== page.token) return { error: "expired" };
    remove(tab);
    return { ok: true };
  }
  if (m.action === "clear") {
    for (const k of [...pages.keys()]) remove(k);
    return { ok: true };
  }
  if (m.action === "share") {
    if (page || pages.size >= 8) return { error: "limit" };
    const p = {
      tab,
      doc: m.doc,
      token: m.token,
      origin: m.origin,
      fields: m.fields,
      until: Date.now() + 15 * 60 * 1000,
      ready: false,
      revision: 0,
      answer: "",
    };
    if (!(await tell(p, { action: "check", connect: true }))?.ok) return { error: "expired" };
    if (pages.has(tab) || pages.size >= 8) return { error: "limit" };
    connect();
    pages.set(tab, p);
    p.timer = setTimeout(
      () => {
        if (pages.get(tab) === p) remove(tab);
      },
      15 * 60 * 1000,
    );
    port.postMessage({
      kind: "share",
      token: p.token,
      origin: p.origin,
      fields: p.fields,
      excerpt: m.excerpt,
      note: m.note,
    });
    return { ok: true };
  }
  if (!page || !page.ready || page.token !== m.token || page.revision !== m.revision)
    return { error: "expired" };
  const field = page.fields.find((f) => f.id === m.id && !f.used);
  if (
    (m.action === "insert" && !page.revision) ||
    !field ||
    field.busy ||
    !["point", "insert"].includes(m.action)
  )
    return { error: "expired" };
  field.busy = true;
  const inserting = m.action === "insert";
  const result = await tell(page, {
    action: m.action,
    id: field.id,
    label: field.label,
    value: m.value,
  });
  if (inserting) {
    // If a renderer went away after an attempted write, do not replay it.
    if (!result || result.attempted) field.used = true;
    if (pages.get(tab) === page && port)
      port.postMessage({
        kind: "receipt",
        token: page.token,
        id: field.id,
        state: result?.ok ? "inserted" : !result || result.attempted ? "check" : "changed",
      });
  }
  field.busy = false;
  if (!result?.ok) return { error: !result || result.attempted ? "uncertain" : "changed" };
  return { ok: true };
}
chrome.runtime.onMessage.addListener((m, sender, done) => {
  if (sender.id !== chrome.runtime.id) return;
  if (sender.tab) {
    const p = pages.get(sender.tab.id);
    if (p && m?.action === "left" && sender.documentId === p.doc && m.token === p.token)
      remove(p.tab);
    return;
  }
  if (sender.url !== chrome.runtime.getURL("popup.html")) return;
  void request(m).then(done, () => done({ error: "unavailable" }));
  return true;
});
chrome.tabs.onRemoved.addListener((tab) => {
  recent.delete(tab);
  remove(tab);
});
chrome.tabs.onReplaced.addListener((_new, tab) => remove(tab));
chrome.tabs.onUpdated.addListener((tab, change) => {
  if (change.status === "loading" || change.url) remove(tab);
});
