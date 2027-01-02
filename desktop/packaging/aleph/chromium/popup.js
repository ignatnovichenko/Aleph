const ru = chrome.i18n.getUILanguage().startsWith("ru");
const t = (r, e) => (ru ? r : e);
document.documentElement.lang = ru ? "ru" : "en";
const root = document.querySelector("main"),
  foot = document.querySelector("footer"),
  statusNode = document.querySelector("#status");
const message = (text) => {
  document.querySelector("#alert").textContent = text;
};
let tab,
  busy = false,
  version = 0,
  dirty = false;
function node(host, tag, text) {
  const n = document.createElement(tag);
  if (text) n.textContent = text;
  host.append(n);
  return n;
}
function button(host, label, run, primary = false) {
  const b = node(host, "button", label);
  if (primary) b.className = "solid";
  b.onclick = async () => {
    if (busy) return;
    busy = true;
    b.disabled = true;
    try {
      await run();
    } catch {
      message(error("unavailable"));
    } finally {
      busy = false;
      b.disabled = false;
    }
  };
  return b;
}
function text(host, value, max, placeholder) {
  const n = node(host, "textarea");
  n.setAttribute("aria-label", placeholder);
  n.placeholder = placeholder;
  n.maxLength = max;
  n.value = value || "";
  n.rows = value?.length > 120 ? 4 : 2;
  n.oninput = () => {
    dirty = true;
  };
  return n;
}
const error = (code) =>
  ({
    offline: t(
      "Откройте в Aleph раздел «Вкладки браузера» и подключите Chromium.",
      "Open Browser tabs in Aleph and connect Chromium.",
    ),
    expired: t(
      "Вкладка или ответ изменились. Откройте расширение заново.",
      "The tab or reply changed. Reopen this panel.",
    ),
    limit: t("Можно подключить до восьми вкладок.", "Share up to eight tabs."),
    changed: t("Поле изменилось или уже заполнено.", "The field changed or is no longer empty."),
    uncertain: t(
      "Проверьте поле на странице. Ввод не повторится.",
      "Inspect the page. Aleph will not retry the input.",
    ),
    unavailable: t(
      "Откройте обычную страницу HTTPS и выделите текст. Внутренние страницы браузера и инкогнито недоступны.",
      "Select text on an HTTPS page. Private and internal pages are unavailable.",
    ),
  })[code] || t("Проверьте вкладку.", "Check this tab.");
const send = (payload) => chrome.runtime.sendMessage({ ...payload, tab });
async function render(force = false) {
  if (dirty && !force) {
    message(
      t(
        "Есть обновление. Сохраните правку перед повторным открытием.",
        "An update is available. Keep your edit before reopening.",
      ),
    );
    return;
  }
  const tick = ++version;
  const state = await send({ action: "state" });
  if (tick !== version || (dirty && !force)) return;
  dirty = false;
  root.replaceChildren();
  foot.replaceChildren();
  if (state.error) message(error(state.error));
  else message("");
  if (state.others?.length) {
    node(foot, "span", t("Другие вкладки · ", "Other tabs · ") + state.others.length);
    button(foot, t("Отключить все", "Disconnect all"), async () => {
      await send({ action: "clear" });
      window.close();
    });
  }
  if (state.page) {
    const p = state.page;
    statusNode.textContent = p.ready
      ? t("Подключено", "Connected")
      : t("Подключение…", "Connecting…");
    node(root, "h3", p.origin);
    if (p.answer) node(root, "article", p.answer);
    if (!p.answer && !p.fields.some((f) => f.value))
      node(
        root,
        "p",
        t(
          "Добавьте ещё вкладку или выберите агента в Aleph. Доступ до ",
          "Add another tab or choose an agent in Aleph. Shared until ",
        ) + new Date(p.until).toLocaleTimeString(),
      );
    for (const f of p.fields) {
      node(root, "h3", f.label + (f.used ? t(" · Проверьте страницу", " · Check page") : ""));
      if (f.used) continue;
      if (!p.revision) {
        button(root, t("Показать поле", "Show field"), async () => {
          const result = await send({
            action: "point",
            token: p.token,
            revision: p.revision,
            id: f.id,
          });
          message(result?.ok ? t("Поле подсвечено", "Field highlighted") : error(result?.error));
        });
        continue;
      }
      const draft = text(
        root,
        f.value,
        f.max,
        t("Проверьте или введите текст", "Review or enter a draft"),
      );
      const group = node(root, "section");
      const execute = async (action) => {
        if (action === "insert" && !draft.value.trim()) return;
        const result = await send({
          action,
          token: p.token,
          revision: p.revision,
          id: f.id,
          value: draft.value,
        });
        if (!result?.ok) {
          message(error(result?.error));
          return;
        }
        if (action === "point") {
          message(t("Поле подсвечено", "Field highlighted"));
          return;
        }
        draft.readOnly = true;
        group.replaceChildren();
        node(group, "small", t("Вставлено. Проверьте страницу.", "Inserted. Check the page."));
      };
      button(group, t("Показать поле", "Show field"), () => execute("point"));
      const insert = button(
        group,
        t("Вставить в поле", "Insert in field"),
        () => execute("insert"),
        true,
      );
      insert.disabled = !draft.value.trim();
      draft.addEventListener("input", () => {
        insert.disabled = !draft.value.trim();
      });
    }
    if (p.revision && p.fields.length)
      node(
        root,
        "p",
        t(
          "Ввод может вызвать автосохранение. Форму отправляете вы.",
          "Typing may trigger autosave. Only you submit the form.",
        ),
      );
    button(foot, t("Отключить вкладку", "Disconnect tab"), async () => {
      const result = await send({ action: "drop", token: p.token });
      if (!result?.ok) {
        message(error(result?.error));
        return;
      }
      window.close();
    });
    return;
  }
  statusNode.textContent = t("Текущая вкладка", "Current tab");
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId: tab },
    files: ["page.js"],
  });
  if (tick !== version) return;
  const page = frame?.result;
  if (!page || !frame.documentId) throw Error();
  node(root, "h3", page.origin);
  node(
    root,
    "p",
    t(
      "Проверьте фрагмент. Не передавайте пароли и личные данные.",
      "Review the excerpt. Omit passwords and private data.",
    ),
  );
  const excerpt = text(
    root,
    page.excerpt,
    6000,
    t(
      "Выделите фрагмент на странице или вставьте его сюда",
      "Select text on the page or paste it here",
    ),
  );
  const checks = [];
  if (page.fields.length) {
    node(
      root,
      "h3",
      t("Какие поля можно предложить заполнить?", "Which fields can receive suggestions?"),
    );
    for (const f of page.fields) {
      const label = node(root, "label"),
        check = node(label, "input");
      check.type = "checkbox";
      node(label, "span", f.label);
      checks.push([f, check]);
    }
  }
  const note = text(
    root,
    "",
    1000,
    t("Что поручить агенту?", "What would you like the agent to do?"),
  );
  const group = node(root, "section");
  const share = button(
    group,
    t("Передать в Aleph", "Share with Aleph"),
    async () => {
      const fields = checks.filter(([, c]) => c.checked).map(([f]) => f);
      if (!excerpt.value.trim() && !fields.length) return;
      const result = await send({
        action: "share",
        doc: frame.documentId,
        token: page.token,
        origin: page.origin,
        fields,
        excerpt: excerpt.value.trim(),
        note: note.value.trim(),
      });
      if (result.error) {
        message(error(result.error));
        return;
      }
      dirty = false;
      await render(true);
    },
    true,
  );
  const sync = () => {
    share.disabled = !excerpt.value.trim() && !checks.some(([, c]) => c.checked);
  };
  for (const [, c] of checks)
    c.onchange = () => {
      dirty = true;
      sync();
    };
  excerpt.addEventListener("input", sync);
  sync();
  node(
    foot,
    "span",
    t(
      "На 15 минут или до ухода со страницы. Агент получает данные только после вашего решения в Aleph.",
      "15 minutes or until you leave. Review in Aleph before sharing with an agent.",
    ),
  );
}
chrome.runtime.onMessage.addListener((m, sender) => {
  if (sender.id === chrome.runtime.id && !sender.tab && m?.type === "refresh" && tab)
    void render().catch(() => message(error("unavailable")));
});
chrome.tabs
  .query({ active: true, currentWindow: true })
  .then(([active]) => {
    if (!active?.id || active.incognito) throw Error();
    tab = active.id;
    return render();
  })
  .catch(() => message(error("unavailable")));
