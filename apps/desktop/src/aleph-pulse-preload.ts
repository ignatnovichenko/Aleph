import { ipcRenderer } from "electron";
import type { AlephPulse, AlephPulseAction } from "@t3tools/contracts/ipc";
import { ALEPH_PULSE } from "./ipc/channels.ts";

// Sandboxed text-only panel. Render model output as text, never markup.
function pulse(first: AlephPulse) {
  const ru = first.ru;
  document.documentElement.lang = ru ? "ru" : "en";
  const css = document.createElement("style");
  css.textContent = `
  *{box-sizing:border-box}
  :root{font:13px -apple-system,BlinkMacSystemFont,"Inter","Segoe UI",sans-serif;color-scheme:dark;--dim:#b3b5bb;--edge:#ffffff18;--s:#fff1}
  body{margin:0;color:#fafafa;user-select:none;overflow:hidden;padding:2px}
  main{background:linear-gradient(112deg,#28292d,#141518);height:40px;padding:0 6px;border:1px solid #ffffff20;border-radius:22px;overflow:hidden;box-shadow:0 1px 3px #0004}
  .open{height:calc(100vh - 4px);overflow-y:auto;border-radius:20px;padding:0 14px}
  header,footer,#ask{display:flex;align-items:center;gap:6px}
  header{height:38px}
  #handle{padding:9px 5px 9px 9px;-webkit-app-region:drag;cursor:grab}
  #handle span{display:block;width:8px;height:8px;border-radius:50%;background:#999}
  [data-state=work] #handle span{background:#75ddb7;box-shadow:0 0 0 4px #75ddb713}
  [data-state=wait] #handle span{background:#ffbf69;box-shadow:0 0 0 4px #ffbf691c}
  [data-state=mic] #handle span{background:#ff867c}
  button,textarea{font:inherit;color:inherit;outline:none;border:none}
  button{font-size:12px;padding:6px 9px;border-radius:14px;background:none;cursor:pointer;line-height:16px;flex-shrink:0}
  button:hover{background:#ffffff18}
  button:focus-visible,textarea:focus-visible{outline:2px solid #b0caf5;outline-offset:-2px}
  #source,#pager{display:flex;align-items:center;gap:4px}
  #project{flex:1}
  #pager{font-size:11px;line-height:20px;font-variant-numeric:tabular-nums;color:var(--dim)}
  #pager button{height:22px;width:24px;padding:0;line-height:18px;font-size:17px}
  #pager span{min-width:32px;text-align:center}
  #summary, #open{text-align:left;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
  #summary{min-width:0;flex:1;padding-left:4px;font-weight:550;font-variant-numeric:tabular-nums;letter-spacing:-.15px}
  #summary:hover{background:none;color:#ccc}
  button:focus-visible,textarea:focus-visible{outline:2px solid #bad7ff;outline-offset:-2px}
  button:disabled{opacity:.42;cursor:default}
  #close,#toggle{font-size:17px;width:26px;padding:0;line-height:26px;color:var(--dim)}
  #panel{display:none}.open #panel{display:block}
  #open{padding:9px 12px;width:100%;border-radius:12px;background:#ffffff0b;height:90px}
  #open:hover{background:var(--s)}
  #open b,#open span{display:block;overflow:hidden;text-overflow:ellipsis}
  #open b{font-size:13px;font-weight:550}
  #open span{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;font-size:12px;color:var(--dim);margin-top:5px;line-height:16px;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;max-height:48px}
  #open:disabled{opacity:1}
  #project,#note{height:22px;color:var(--dim);font-size:11px;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;line-height:22px}
  #entry{border-radius:14px;border:1px solid var(--edge);background:#121316;padding:7px 8px 6px;margin-top:8px}
  #ask{min-height:28px}
  #send{margin-left:auto;background:#fafafa;color:#15161a;font-weight:550}
  textarea{padding:3px 4px;line-height:17px;height:44px;background:transparent;resize:none;width:100%;display:block}
  footer{margin:2px -5px 4px} #pause{color:#ffb49a;margin-left:auto}
  #mic{background:var(--s)} #meter{display:flex;gap:2px;align-items:center;height:20px}
  i{display:block;width:2px;border-radius:3px;background:#ff948b} [hidden]{display:none!important}
  @media(forced-colors:active){main{border:1px solid ButtonBorder}}
  `;
  document.head.append(css);
  document.body.innerHTML =
    '<main><header><div id="handle"><span></span></div><button id="summary"></button><button id="toggle"></button><button id="close">×</button></header><div id="panel"><div id="source"><div id="project"></div><div id="pager"><button id="prev">‹</button><span aria-live="polite"></span><button id="next">›</button></div></div><button id="open"><b></b><span></span></button><div id="entry"><textarea rows="2" maxlength="8000"></textarea><div id="ask"><button id="mic"></button><div id="meter"></div><button id="cancel"></button><button id="send"></button></div></div><div id="note" role="status"></div><footer><button id="lead"></button><button id="inbox"></button><button id="pause"></button></footer></div></main>';
  const main = document.querySelector("main")!;
  const field = document.querySelector("textarea")!;
  const el = (id: string) => document.getElementById(id)!;
  const btn = (id: string) => el(id) as HTMLButtonElement;
  const bars = Array.from({ length: 18 }, () => document.createElement("i"));
  el("meter").append(...bars);
  let live = first,
    expanded = false,
    last = 0;
  let inputVersion = "";
  const act = (action: AlephPulseAction["action"]) =>
    ipcRenderer.send(ALEPH_PULSE, {
      scope: first.scope,
      action,
      item: live.item,
      text: field.value,
    });
  const label = (id: string, text: string) => {
    const node = el(id);
    node.title = text;
    node.setAttribute("aria-label", text);
  };
  const expand = (v: boolean) => {
    expanded = v;
    main.classList.toggle("open", v);
    btn("toggle").textContent = v ? "⌃" : "⌄";
    btn("summary").setAttribute("aria-expanded", String(v));
    label("toggle", v ? (ru ? "Свернуть" : "Collapse") : ru ? "Развернуть" : "Expand");
    ipcRenderer.send(ALEPH_PULSE, { scope: first.scope, expanded: v });
  };
  const sync = () => {
    btn("send").disabled =
      live.busy || live.paused || !live.lead || field.readOnly || !field.value.trim();
  };
  function render(next: AlephPulse) {
    live = next;
    const { lead, project, waiting, working, paused, voice, busy, note, update } = live;
    const rec = voice === "recording",
      locked = rec || voice === "busy";
    if (update && last !== update.id) {
      if (field.value === inputVersion) field.value = update.text;
      last = update.id;
    }
    const progress = (ru ? "В работе · " : "Working · ") + working;
    const count = (ru ? "Ждут решения · " : "Needs you · ") + waiting;
    main.dataset.state = rec ? "mic" : paused || waiting ? "wait" : working ? "work" : "";
    btn("summary").textContent = rec
      ? ru
        ? "Идёт запись"
        : "Recording"
      : voice === "busy"
        ? ru
          ? "Обработка речи…"
          : "Processing voice…"
        : paused
          ? ru
            ? "Работа на паузе"
            : "Work paused"
          : waiting
            ? count + (working ? "    /    " + progress : "")
            : working
              ? progress + "  ·  " + project
              : "Aleph  ·  " + project;
    label("summary", project + " · " + progress + " · " + count);
    el("project").textContent = project + (lead ? "   /   " + lead : "");
    el("project").title = el("project").textContent;
    el("pager").hidden = live.total < 2;
    el("pager").querySelector("span")!.textContent = live.position + " / " + live.total;
    btn("open").disabled = !live.item;
    btn("open").querySelector("b")!.textContent = live.title;
    btn("open").querySelector("span")!.textContent = live.preview.replace(/\s+/gu, " ").trim();
    btn("open").title = [live.title, live.preview].filter(Boolean).join("\n");
    field.placeholder = lead
      ? ru
        ? "Что поручить главному агенту?"
        : "Message " + lead
      : ru
        ? "Выберите главного агента в Aleph"
        : "Choose a lead in Aleph";
    field.setAttribute("aria-label", field.placeholder);
    field.readOnly = locked || busy || !lead;
    el("meter").hidden = !rec;
    btn("mic").hidden = voice === "off" || !lead;
    btn("mic").textContent = rec
      ? ru
        ? "Закончить"
        : "Stop"
      : voice === "busy"
        ? "…"
        : ru
          ? "Диктовать"
          : "Dictate";
    btn("mic").disabled = busy || voice === "busy";
    btn("lead").disabled = !lead;
    btn("cancel").hidden = !locked;
    btn("pause").hidden = !live.allowPause;
    btn("pause").disabled = paused;
    el("note").textContent =
      note ||
      (busy
        ? ru
          ? "Отправляю…"
          : "Sending…"
        : rec
          ? ru
            ? "Запись появится в черновике"
            : "A transcript will appear here"
          : ru
            ? "Shift + Enter для новой строки"
            : "Shift + Enter for a new line");
    el("note").title = el("note").textContent;
    sync();
  }
  btn("close").onclick = () => act("close");
  label("close", ru ? "Закрыть панель" : "Unpin panel");
  el("handle").title = ru ? "Перетащите панель" : "Drag to move";
  btn("summary").onclick = btn("toggle").onclick = () => expand(!expanded);
  label("prev", ru ? "Назад" : "Previous");
  label("next", ru ? "Дальше" : "Next");
  btn("prev").onclick = () => act("previous");
  btn("next").onclick = () => act("next");
  btn("open").onclick = () => act("view");
  btn("lead").textContent = ru ? "В чат" : "Chat";
  btn("lead").onclick = () => act("lead");
  btn("inbox").textContent = ru ? "Входящие" : "Inbox";
  btn("inbox").onclick = () => act("inbox");
  btn("cancel").textContent = ru ? "Отмена" : "Cancel";
  btn("cancel").onclick = () => act("cancel");
  btn("mic").onclick = () => {
    inputVersion = field.value;
    act("voice");
  };
  btn("send").textContent = ru ? "Отправить ↵" : "Send ↵";
  btn("send").onclick = () => {
    if (!btn("send").disabled) {
      inputVersion = field.value;
      btn("send").disabled = true;
      act("message");
    }
  };
  btn("pause").textContent = ru ? "Пауза для всех" : "Pause all";
  btn("pause").onclick = () => act("pause");
  field.oninput = sync;
  field.onkeydown = (e) => {
    if (!e.isComposing && e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      btn("send").click();
    }
  };
  document.addEventListener("keydown", (event) => {
    if (
      expanded &&
      !el("pager").hidden &&
      !event.isComposing &&
      event.target !== field &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.shiftKey &&
      (event.key === "ArrowLeft" || event.key === "ArrowRight")
    ) {
      event.preventDefault();
      act(event.key === "ArrowLeft" ? "previous" : "next");
    }
    if (event.key === "Escape" && !event.isComposing) {
      if (!btn("cancel").hidden) act("cancel");
      else if (expanded) expand(false);
    }
  });
  let levels = bars.map(() => 0);
  expand(false);
  render(first);
  return (value: AlephPulse | number) => {
    if (typeof value !== "number") {
      render(value);
      return;
    }
    levels = [...levels.slice(1), value];
    bars.forEach((b, i) => {
      b.style.height = 2 + Math.round(17 * (levels[i] ?? 0)) + "px";
    });
  };
}
let paint: ReturnType<typeof pulse> | undefined;
ipcRenderer.on(ALEPH_PULSE, (_event, state: AlephPulse | number) => {
  if (paint) paint(state);
  else if (state && typeof state === "object") paint = pulse(state);
});
