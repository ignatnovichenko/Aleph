import "./aleph-pulse-preload.ts";
import { styleAlephPanel } from "./aleph-panel-theme.ts";
import { ipcRenderer } from "electron";
import { showInputReview } from "./aleph-bar-review.ts";
import type { AlephBarSetup } from "@t3tools/contracts/ipc";
import { ALEPH_BAR_PRIVATE, ALEPH_BAR_FINISHED } from "./ipc/channels.ts";

// Isolated preload. Build a static UI first, then assign external window
// metadata to text/value properties. No executable page scripts.
ipcRenderer.once(
  ALEPH_BAR_PRIVATE,
  (
    _event,
    setup: AlephBarSetup & { app: string; anchor: string; primary?: boolean; shortcut?: boolean },
  ) => {
    const ru = setup.language === "ru";
    document.documentElement.lang = setup.language;
    styleAlephPanel(`
    :root{--fg:var(--text);--sub:var(--dim);--shell:var(--wash);--border:var(--edge)}
    body{background:var(--panel);color:var(--fg);margin:0;padding:15px 18px;overflow:auto;user-select:none}
    body:has(> textarea){display:flex;flex-direction:column;min-height:100vh}
    header,section,footer,aside{display:flex;align-items:center;gap:8px}header{-webkit-app-region:drag;margin-bottom:12px}
    header b{font-weight:550;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    header span{font-size:11px;color:var(--sub)}
    button,input,textarea,select{font:inherit;color:inherit;outline:none;border:0;border-radius:8px;-webkit-app-region:no-drag}
    button,select{cursor:pointer;background:var(--paper);padding:7px 11px;font-weight:520;box-shadow:inset 0 0 0 1px var(--edge),var(--shadow);white-space:nowrap}
    button:disabled{opacity:.42;cursor:default}
    button:focus-visible,select:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid var(--ring);outline-offset:1px}
    button:hover,select:hover{background-color:var(--wash)}
    input::placeholder,textarea::placeholder{color:var(--dim)}
    @media(prefers-reduced-motion:no-preference){button{transition:background-color .14s,scale .15s}button:not(:disabled):active{scale:.975}}
    #x{margin-left:auto;background:none;box-shadow:none;font-size:18px;padding:0 6px;color:var(--sub)}
    section input{min-width:0;background:var(--shell);padding:7px 10px;width:40%;text-overflow:ellipsis}
    section input+input{flex:1}
    textarea{flex:1;margin:12px 0;padding:10px 12px;border:1px solid var(--edge);background:var(--paper);overflow:auto;width:100%;min-height:72px;font-size:15px;line-height:1.4;resize:none;border-radius:12px;box-shadow:var(--shadow)}
    textarea:focus-visible{outline:none;border-color:color-mix(in srgb,var(--ring) 60%,var(--edge))}
    footer{border-top:1px solid var(--border);padding-top:10px}
    #more{margin-left:auto;background:none;box-shadow:none}
    #send{background:var(--send);color:var(--on-send);border-radius:8px;box-shadow:var(--shadow)}
    #send:hover:not(:disabled){filter:brightness(.94)}
    aside{margin-top:7px;color:var(--sub);font-size:11px;justify-content:space-between}
  `);
    document.body.innerHTML =
      '<header><b></b><span>Aleph</span><button id="x">×</button></header><section><input id="app" maxlength="256"><input id="anchor" maxlength="256"></section><textarea maxlength="8000" spellcheck="true"></textarea><footer><select></select><button id="more"></button><button id="send"></button></footer><aside><span></span><span></span></aside>';
    const get = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
    const app = get<HTMLInputElement>("#app"),
      anchor = get<HTMLInputElement>("#anchor"),
      request = get<HTMLTextAreaElement>("textarea");
    const mode = get<HTMLSelectElement>("select"),
      send = get<HTMLButtonElement>("#send"),
      more = get<HTMLButtonElement>("#more"),
      close = get<HTMLButtonElement>("#x");
    const hint = get("aside span");
    get("header b").textContent = setup.label;
    app.value = setup.app;
    app.placeholder = ru ? "Приложение" : "Application";
    anchor.value = setup.anchor;
    anchor.placeholder = ru ? "Название документа" : "Document title";
    request.placeholder = ru ? "Что сделать в этом окне?" : "What should I do in this window?";
    for (const field of [app, anchor, request]) field.setAttribute("aria-label", field.placeholder);
    const items = [
      ["guide", ru ? "Подскажи" : "Guide me"],
      ["together", ru ? "Вместе" : "With me"],
      ["perform", ru ? "Сделай за меня" : "Do it for me"],
    ] as const;
    mode.setAttribute("aria-label", ru ? "Режим" : "Mode");
    for (const [id, title] of items) {
      const option = new Option(title, id);
      option.disabled = !setup.canWrite && id !== "guide";
      mode.add(option);
    }
    more.textContent = ru ? "Голос и детали" : "Voice and details";
    send.textContent = ru ? "Отправить ↵" : "Send ↵";
    close.setAttribute("aria-label", ru ? "Закрыть" : "Close");
    get("aside span:last-child").textContent = ru
      ? "Остановить ввод  Ctrl + Alt + K"
      : "Pause input  Ctrl + Alt + K";
    if (setup.shortcut === false)
      get("aside span:last-child").textContent = ru
        ? "Пауза в меню Aleph"
        : "Pause from the Aleph menu";
    let waiting = false;
    const sync = () => {
      send.disabled =
        waiting ||
        !request.value.trim() ||
        !app.value.trim() ||
        (mode.value === "perform" && !anchor.value.trim());
      more.disabled = waiting;
      hint.textContent =
        mode.value === "guide"
          ? ru
            ? "Только чтение · 15 мин"
            : "Read only · 15 min"
          : ru
            ? "До 10 действий · 15 мин"
            : "Up to 10 actions · 15 min";
    };
    sync();
    for (const el of [app, anchor, request, mode]) el.addEventListener("input", sync);
    if (setup.primary) {
      const insert = document.createElement("button");
      insert.style.cssText = "margin-left:auto;font-size:12px;padding:4px 8px";
      insert.textContent = ru ? "Вставить выделение" : "Insert selection";
      insert.title = ru
        ? "Выделенный фрагмент попадёт в редактируемый черновик"
        : "Add the current selection to this draft";
      close.style.marginLeft = "0";
      close.before(insert);
      insert.onclick = () => {
        if (!waiting) {
          insert.disabled = true;
          ipcRenderer.send(ALEPH_BAR_PRIVATE, "selection");
        }
      };
      ipcRenderer.on(ALEPH_BAR_PRIVATE, (_e, value) => {
        if (waiting || !value || typeof value !== "object" || !("selection" in value)) return;
        insert.disabled = false;
        if (!value.selection || typeof value.selection !== "string") {
          hint.textContent = ru
            ? "Нет выделения. Вставьте вручную."
            : "No selection. Paste manually.";
          return;
        }
        const text =
          (request.value ? "\n\n" : "") +
          (ru ? "Выделенный текст" : "Selected text") +
          "\n" +
          value.selection;
        if (request.value.length + text.length > request.maxLength) {
          hint.textContent = ru ? "Слишком длинный фрагмент" : "Selection too long";
          return;
        }
        request.value += text;
        request.focus();
        sync();
      });
    }
    const submit = (kind: "edit" | "send") => {
      if (waiting || (kind === "send" && send.disabled)) return;
      waiting = true;
      sync();
      send.textContent = "…";
      ipcRenderer.send(ALEPH_BAR_PRIVATE, {
        kind,
        app: app.value,
        anchor: anchor.value,
        request: request.value,
        mode: mode.value,
      });
    };
    const dismiss = () => ipcRenderer.send(ALEPH_BAR_PRIVATE, "close");
    close.onclick = dismiss;
    send.onclick = () => submit("send");
    more.onclick = () => submit("edit");
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") dismiss();
      if (
        event.target === request &&
        !event.isComposing &&
        event.key === "Enter" &&
        !event.shiftKey
      ) {
        event.preventDefault();
        submit("send");
      }
    });
    let clearReview: (() => void) | undefined;
    ipcRenderer.on(ALEPH_BAR_FINISHED, (_e, result) => {
      waiting = true;
      clearReview?.();
      clearReview = undefined;
      if (result.status === "review") {
        clearReview = showInputReview(result, ru, (value) =>
          ipcRenderer.send(ALEPH_BAR_PRIVATE, value),
        );
        return;
      }
      const { status, text, canPoint } = result;
      const working = status === "sent";
      const label = working
        ? ru
          ? "В работе"
          : "Working"
        : status === "ready"
          ? ru
            ? "Ответ готов"
            : "Reply ready"
          : status === "paused"
            ? ru
              ? "Ввод на паузе"
              : "Input paused"
            : ru
              ? "Проверьте чат"
              : "Check the chat";
      // Only text nodes for every value supplied by an app or model.
      const row = document.createElement("section");
      row.style.cssText = "height:40px;-webkit-app-region:drag";
      const summary = document.createElement("div");
      summary.style.cssText = "min-width:0;flex:1";
      const name = document.createElement("b");
      name.textContent = "Aleph · " + label;
      const target = document.createElement("div");
      target.textContent = app.value;
      target.style.cssText =
        "white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--sub);font-size:11px";
      summary.append(name, target);
      const action = document.createElement("button");
      const chat = () => ipcRenderer.send(ALEPH_BAR_PRIVATE, "conversation");
      action.textContent = working
        ? ru
          ? "Пауза"
          : "Pause"
        : text
          ? ru
            ? "Показать"
            : "Show"
          : ru
            ? "В чат"
            : "Chat";
      action.onclick = () => {
        if (working) {
          ipcRenderer.send(ALEPH_BAR_PRIVATE, "pause");
          return;
        }
        if (!text) {
          chat();
          return;
        }
        ipcRenderer.send(ALEPH_BAR_PRIVATE, "expand");
        const reply = document.createElement("article");
        reply.dir = "auto";
        reply.style.cssText =
          "user-select:text;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.55;border-top:1px solid var(--border);margin-top:12px;padding-top:12px;max-height:210px;overflow:auto";
        reply.textContent = text;
        document.body.append(reply);
        if (status === "ready") {
          const prepare = document.createElement("button");
          prepare.textContent = ru ? "Передать в работу" : "Use for work";
          prepare.style.marginTop = "8px";
          prepare.onclick = () => ipcRenderer.send(ALEPH_BAR_PRIVATE, "prepare");
          reply.style.maxHeight = "172px";
          document.body.append(prepare);
        }
        if (canPoint) {
          const point = document.createElement("button");
          const showLabel = ru ? "Подсветить в окне" : "Highlight in window";
          point.textContent = showLabel;
          point.style.marginTop = "8px";
          reply.style.maxHeight = "172px";
          point.onclick = () => {
            point.disabled = true;
            point.textContent = ru ? "Ищу элемент…" : "Finding control…";
            ipcRenderer.once(ALEPH_BAR_PRIVATE, (_event, result) => {
              point.disabled = false;
              point.textContent =
                result === "pointed"
                  ? showLabel
                  : ru
                    ? "Проверьте окно и повторите"
                    : "Check window and try again";
            });
            ipcRenderer.send(ALEPH_BAR_PRIVATE, "point");
            window.setTimeout(() => {
              if (point.disabled) {
                point.textContent = showLabel;
                point.disabled = false;
              }
            }, 6000);
          };
          document.body.append(point);
        }
        action.textContent = ru ? "В чат" : "Chat";
        action.onclick = chat;
      };
      row.append(summary, action, close);
      document.body.replaceChildren(row);
    });
    request.focus();
  },
);
