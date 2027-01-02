// Isolated world in the top frame of a tab activated by the owner.
// Only labels of eligible *empty* controls can cross this boundary.
(() => {
  const prior = globalThis.__alephTab;
  // Reopening an unshared popup can follow a page update (e.g. a SPA).
  if (prior?.connected()) return prior.describe();
  prior?.clear();
  const href = location.href;
  const allowed = () =>
    location.href === href &&
    window.top === window &&
    (location.protocol === "https:" ||
      (location.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)));
  if (!allowed()) return null;

  const privateArea =
    "[data-private],[data-sensitive],[data-1p-ignore],[data-lpignore],[data-bwignore],[aria-hidden=true],[hidden],[inert]";
  const unsafeSelection =
    privateArea +
    ",input,textarea,[contenteditable],[role=textbox],[role=searchbox],select,script,style";
  const sensitive =
    /pass(?:word|code)?|секрет|парол|пин.?код|однораз|cv[c2]|cvv|card.?number|cc.?num|карт[ыа]|credit.?card|token|key|auth|iban|secret|otp|verification|код подтверж|токен|api.?key|session|ssn|payment|security|login|логин|wallet|seed|one.?time|pin\b|страхов|паспорт|passport|банк|сч[её]т[ау]? (?:карт|получ)|swift|routing.?number|private|ключ|mfa|2fa|captcha|recovery/i;
  const labelOf = (node) =>
    (
      node.getAttribute("aria-label") ||
      node.labels?.[0]?.innerText ||
      node.getAttribute("placeholder") ||
      ""
    )
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 90);
  function eligible(n, label) {
    if (
      !n.isConnected ||
      n.ownerDocument !== document ||
      !allowed() ||
      !(n instanceof HTMLTextAreaElement || (n instanceof HTMLInputElement && n.type === "text")) ||
      n.value !== "" ||
      n.disabled ||
      n.readOnly ||
      n.maxLength === 0 ||
      !label ||
      labelOf(n) !== label ||
      n.matches(":disabled") ||
      n.closest(privateArea) ||
      n.labels?.[0]?.closest(privateArea) ||
      n.form?.querySelector(
        'input[type="password" i], [autocomplete^="cc-" i], [autocomplete="one-time-code" i]',
      ) ||
      !["", "on", "off"].includes((n.autocomplete || "").toLowerCase()) ||
      sensitive.test(
        [n.id, n.name, n.placeholder, n.autocomplete, n.getAttribute("aria-label"), label].join(
          " ",
        ),
      )
    )
      return false;
    const rect = n.getBoundingClientRect(),
      style = getComputedStyle(n);
    return (
      rect.width >= 20 &&
      rect.height >= 12 &&
      style.visibility === "visible" &&
      Number(style.opacity) > 0 &&
      (!n.checkVisibility || n.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
    );
  }
  const slots = new Map();
  for (const n of Array.from(
    document.querySelectorAll("textarea,input:not([type]),input[type='text' i]"),
  ).slice(0, 120)) {
    const label = labelOf(n);
    if (!eligible(n, label)) continue;
    slots.set("f" + (slots.size + 1), { node: n, label });
    if (slots.size >= 12) break;
  }
  const token = crypto.randomUUID();
  let active = true,
    connected = false;
  const describe = () => {
    if (!active || !allowed()) return null;
    const selected = window.getSelection();
    const outsideInput = (t) =>
      t && !(t.nodeType === 1 ? t : t.parentElement)?.closest(unsafeSelection);
    let excerpt = "";
    if (
      selected &&
      !selected.isCollapsed &&
      outsideInput(selected.anchorNode) &&
      outsideInput(selected.focusNode)
    ) {
      const range = selected.rangeCount ? selected.getRangeAt(0) : null;
      if (range && !range.cloneContents().querySelector(unsafeSelection))
        excerpt = selected.toString().slice(0, 6000);
    }
    return {
      token,
      origin: location.origin,
      excerpt,
      fields: [...slots]
        .filter(([, v]) => eligible(v.node, v.label))
        .map(([id, { label, node }]) => ({
          id,
          label,
          max: node.maxLength > 0 ? Math.min(node.maxLength, 3000) : 3000,
        })),
    };
  };
  let accent;
  function paint(node) {
    accent?.cancel();
    node.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    const frames = [
      { outline: "3px solid #347bea", outlineOffset: "3px" },
      { outline: "3px solid #347bea", outlineOffset: "3px", offset: 0.8 },
      { outline: "3px solid transparent", outlineOffset: "3px" },
    ];
    accent = node.animate(frames, { duration: 2500 });
  }
  function handle(message, sender, reply) {
    if (sender.id !== chrome.runtime.id || sender.tab || !active || message?.token !== token)
      return;
    if (message.action === "revoke") {
      clear();
      reply({ ok: true });
      return;
    }
    if (!allowed()) {
      clear();
      reply({ ok: false });
      return;
    }
    if (message.action === "check") {
      if (message.connect) connected = true;
      reply({ ok: true });
      return;
    }
    const field = slots.get(message.id);
    if (!field || field.label !== message.label || !eligible(field.node, field.label)) {
      reply({ ok: false });
      return;
    }
    const n = field.node;
    if (message.action === "point") {
      paint(n);
      reply({ ok: true });
      return;
    }
    if (
      message.action !== "insert" ||
      typeof message.value !== "string" ||
      !message.value.trim() ||
      message.value.length > 3000 ||
      (n.maxLength >= 0 && message.value.length > n.maxLength) ||
      (n instanceof HTMLInputElement && /[\r\n]/.test(message.value)) ||
      document.visibilityState !== "visible"
    ) {
      reply({ ok: false });
      return;
    }
    // Consume this exact node before firing application event handlers.
    slots.delete(message.id);
    const proto =
      n instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(n, message.value);
    n.dispatchEvent(new Event("input", { bubbles: true }));
    if (n.isConnected && n.value === message.value)
      n.dispatchEvent(new Event("change", { bubbles: true }));
    const ok = allowed() && n.isConnected && n.value === message.value;
    if (ok) paint(n);
    reply({ ok, attempted: true });
  }
  function clear() {
    if (!active) return;
    active = false;
    chrome.runtime.onMessage.removeListener(handle);
    delete globalThis.__alephTab;
    clearTimeout(timer);
    for (const ev of ["pagehide", "popstate", "hashchange"]) removeEventListener(ev, clear, true);
    window.navigation?.removeEventListener("currententrychange", clear);
    slots.clear();
    accent?.cancel();
    void chrome.runtime.sendMessage({ action: "left", token }).catch(() => {});
  }
  const timer = setTimeout(clear, 15 * 60 * 1000);
  chrome.runtime.onMessage.addListener(handle);
  for (const ev of ["pagehide", "popstate", "hashchange"]) addEventListener(ev, clear, true);
  window.navigation?.addEventListener("currententrychange", clear);
  globalThis.__alephTab = { describe, clear, connected: () => connected && active && allowed() };
  return describe();
})();
